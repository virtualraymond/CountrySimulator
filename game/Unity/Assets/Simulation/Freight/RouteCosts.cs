using System;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    // A search and its allocation pass share the same posted prices and carriers.
    // Book arrays are borrowed for that interval. No state is changed by a quote.
    public sealed class RouteCosts
    {
        public const double MinimumMargin = .03;

        public sealed class Book
        {
            public int[] Nation;
            public double[] Expected, ServicePrice, Par, RailCapacity, RailWeight, OverseasPrice, TradeAdvantage;
            public byte[] Steam, LegacyRail, Agreements;
            public sbyte[] OverseasSide, Law, ImportLevel, ExportLevel, Union;
            public bool Free;
            public readonly HashSet<(int nation, int good)> Embargoes = new HashSet<(int, int)>();
            public readonly HashSet<(int importer, int exporter, int good)> WarPoints = new HashSet<(int, int, int)>();

            // Accept just the relevant world columns encoded with saves/codec.js,
            // plus ports.steam and the railNet capacity and seller weights.
            public static Book FromPacket(GameTables tables, JObject packet)
            {
                T[] Column<T>(string key) => packet[key] is JObject data ? (T[])SaveArrays.Decode(data) : null;
                var book = new Book {
                    Nation = Column<int>("nation"), Expected = Column<double>("pe"),
                    ServicePrice = Column<double>("servicePrice"), Par = Column<double>("par"),
                    RailCapacity = Column<double>("cap"), RailWeight = Column<double>("w"),
                    LegacyRail = Column<byte>("legacy"), Steam = Column<byte>("steam"),
                    Free = (bool?)packet["free"] == true, OverseasPrice = Column<double>("ask"),
                    OverseasSide = Column<sbyte>("side"), Law = Column<sbyte>("tariffLevel"),
                    ImportLevel = Column<sbyte>("tariffImp"), ExportLevel = Column<sbyte>("tariffExp"),
                    Union = Column<sbyte>("union"), Agreements = Column<byte>("agree"),
                    TradeAdvantage = Column<double>("tradeAdv")
                };
                if (packet["exceptions"] is JArray exceptions)
                    foreach (var e in exceptions)
                    {
                        if ((string)e["kind"] != "embargo") continue;
                        int n = tables["nations"].IndexOf((string)e["nation"]);
                        int g = tables["goods"].IndexOf((string)e["good"]);
                        if (n >= 0 && g >= 0) book.Embargoes.Add((n, g));
                    }
                if (packet["warPts"] is JArray points)
                    foreach (var x in points)
                        book.WarPoints.Add(((int)x["importer"], (int)x["exporter"], (int)x["good"]));
                return book;
            }
        }

        // Invert the landed quote including its required margin exactly once.
        public static double MaximumBid(double destination,double landed,double source,double conversion)
        {
            if (!(conversion>0 && conversion<double.PositiveInfinity && destination>0 &&
                  source>=0 && landed>=0)) return 0;
            double bid=source+(destination-landed)/conversion;
            return bid>0 && bid<double.PositiveInfinity ? bid : 0;
        }

        public struct Breakdown
        {
            public double SrcPrice, Before, After, SeaUnits, Fx;
            public double Tariff, Subsidy, ExpTariff, ImpSub, Border, Landed, CostUnit, CostN;
            public double Conversion, ToTrader;

            public double MaxBid(double destination) =>
                MaximumBid(destination,Landed,SrcPrice,Conversion);

            // Border is assessed on the posted source quote in NativeDispatch.
            // Repricing the purchase must not also reprice that tax basis.
            public double GrossN(double sourcePrice,bool paid=false)
            {
                double freight=Before*Fx+After;
                double duty=Tariff*Border+ExpTariff*SrcPrice*Fx;
                double purchase=paid ? 0 : sourcePrice*Fx;
                double gross=(purchase+freight+duty)*ToTrader;
                return gross>=0 ? gross : double.PositiveInfinity;
            }
        }

        readonly Book book;
        readonly RouteUnits graph;
        readonly int goods, nations, serviceCount;
        readonly int[] service;

        public RouteCosts(GameTables tables, RouteUnits graph, Book book)
        {
            this.book = book;
            this.graph = graph;
            goods = tables["goods"].Count;
            nations = tables["nations"].Count;
            var rows = tables.Has("services") ? tables.Rows("services") :
                tables.Rows("goods").Where((_, i) => MarketOrder.ServiceSlot(tables, i));
            var ids = rows.Select(row => (string)row["id"]).ToArray();
            serviceCount = ids.Length;
            int cart = Array.IndexOf(ids, "haulage"), ship = Array.IndexOf(ids, "shipping");
            service = new[] { cart, cart, cart, Array.IndexOf(ids, "railfreight"), ship, ship };
        }

        public int NationOfEnd(int state) => state < 0 ? Tariffs.Gold : book.Nation[state];

        public double SourcePrice(int src, int good)
        {
            if (src >= 0) return book.Expected[src * goods + good];
            int i = (-1 - src) * goods + good;
            return book.OverseasSide != null && book.OverseasSide[i] == -1 ?
                book.OverseasPrice[i] : double.PositiveInfinity;
        }

        public double ServicePrice(int state, int mode)
        {
            if ((uint)mode >= service.Length) return double.NaN;
            int slot = service[mode];
            return slot < 0 ? 0 : book.ServicePrice[state * serviceCount + slot];
        }

        int Law(int n) => n < 0 || book.Law == null ? 0 : book.Law[n];
        int Level(int n, int good, sbyte[] levels) => n < 0 ? 0 :
            levels != null ? levels[n * goods + good] : Law(n) == 0 ? 0 : 1;

        // The political tariff hook uses the bloc leader's law for outside
        // trade, and drops retaliation once the per-good order already covers it.
        public double ImportTariff(int importer, int exporter, int good)
        {
            if (importer == exporter || importer < 0) return 0;
            int law = Law(importer), level = Level(importer, good, book.ImportLevel);
            int leader = book.Union?[importer] ?? -1;
            bool internalTrade = leader >= 0 && exporter >= 0 && leader == book.Union[exporter];
            int effective = leader >= 0 && !internalTrade ? Law(leader) : law;
            int agreement = exporter < 0 || book.Agreements == null ? 0 : book.Agreements[importer * nations + exporter];
            double factor = internalTrade ? 0 : agreement switch { 1 => .7, 2 => .4, 3 => 0, _ => 1 };
            double war = level < 2 && book.WarPoints.Contains((importer, exporter, good)) ? .25 : 0;
            return Tariffs.TariffRate(importer, exporter, law, level, book.Embargoes.Contains((importer, good)), effective, factor, war);
        }

        public Breakdown Quote(int trader, int src, int dst, RouteUnits.Route path, RouteUnits.Steps units = null)
        {
            int g = path.Good, srcN = NationOfEnd(src), dstN = NationOfEnd(dst);
            double before = 0, after = 0;
            units ??= graph.UnitsOf(path, book.Steam, book.Free);
            void Add(int state, double cost)
            {
                int n = book.Nation[state];
                if (n == dstN) after += cost;
                else before += cost * Tariffs.FxRate(book.Par, n, srcN);
            }
            void Rail(int leg, int start, double load)
            {
                void Seller(int state, double share) => Add(state, load * share * ServicePrice(state, RouteUnits.Rail));
                if (book.LegacyRail?[leg] > 0 || !(book.RailCapacity?[leg] > 0))
                {
                    Seller(start, 1);
                    return;
                }
                var edge = graph.GetLeg(leg);
                double a = book.RailWeight[2 * leg], b = book.RailWeight[2 * leg + 1];
                if (!(b > 0)) Seller(edge.From, 1);
                else if (!(a > 0)) Seller(edge.To, 1);
                else if (b > a) { Seller(edge.To, b); Seller(edge.From, a); }
                else { Seller(edge.From, a); Seller(edge.To, b); }
            }

            for (int i = 0; i < path.Legs.Length; i++)
            {
                int mode = path.LegMode == null ? path.Modes[i] : i < path.LegMode.Length ? path.LegMode[i] : -1;
                int s = units.Start[i];
                double load = RouteUnits.StepUnits(units, path, i, mode);
                double share = 1;
                if (path.LegMode != null && path.LegShare != null && mode != RouteUnits.Road)
                    share = i < path.LegShare.Length ? path.LegShare[i] : double.NaN;
                if (load > 0)
                {
                    if (mode == RouteUnits.Rail) Rail(path.Legs[i], s, share * load);
                    else Add(s, share * load * ServicePrice(s, mode));
                }
                if (share < 1 && units.Road[i] > 0)
                    Add(s, (1 - share) * units.Road[i] * ServicePrice(s, RouteUnits.Road));
            }
            double sea = 0;
            if (path.Sea != null && !book.Free)
            {
                sea = graph.SeaUnitsOf(g, path.Sea);
                int port = path.Sea.Port;
                double cost = sea > 0 ? sea * ServicePrice(port, RouteUnits.Sea) : 0;
                before += cost * Tariffs.FxRate(book.Par, book.Nation[port], srcN);
            }
            double advantage = trader >= 0 ? book.TradeAdvantage?[trader] ?? 0 : 0;
            if (advantage != 0) { before /= 1 + advantage; after /= 1 + advantage; }

            double price = SourcePrice(src, g), fx = Tariffs.FxRate(book.Par, srcN, dstN);
            var quote = new Breakdown { SrcPrice = price, Before = before, After = after, SeaUnits = sea, Fx = fx };
            double margin;
            if (srcN == dstN)
            {
                margin = MinimumMargin * price;
                quote.Landed = price + before + after + margin;
            }
            else
            {
                int exports = Level(srcN, g, book.ExportLevel);
                quote.Tariff = Math.Max(0, ImportTariff(dstN, srcN, g));
                quote.Subsidy = Tariffs.SubsidyRate(srcN, exports);
                quote.ExpTariff = Tariffs.ExportTariffRate(srcN, Law(srcN), exports);
                quote.ImpSub = Tariffs.ImportSubventionRate(dstN, Law(dstN), Level(dstN, g, book.ImportLevel));
                var parts = Tariffs.LandedInto(price, before, after, fx, quote.Tariff, quote.Subsidy, MinimumMargin,
                    quote.ExpTariff, quote.ImpSub);
                quote.Border = parts.border;
                quote.Landed = parts.landed;
                margin = parts.margin;
            }
            quote.CostUnit = quote.Landed - margin;
            quote.ToTrader = Tariffs.FxRate(book.Par, dstN, trader);
            quote.CostN = quote.CostUnit * quote.ToTrader;
            // NativeDispatch fixes both duty bases when the route is quoted.
            quote.Conversion = srcN==dstN ? 1+MinimumMargin :
                fx*(1/(1-Tariffs.ExchangeFee)+MinimumMargin);
            return quote;
        }
    }
}
