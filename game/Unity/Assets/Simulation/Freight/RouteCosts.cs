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
            internal PostedRates Posted;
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

        // The live search and its following allocation read a single posted
        // book. Refill these scratch tables before starting any search worker.
        // Packet readers and standalone calculations retain the scalar path.
        internal sealed class PostedRates
        {
            internal readonly (double Duty,double ImportSub,double Export,double Subsidy)[] Orders;
            internal readonly double[] Factors;
            internal readonly double[][] Exchange;
            internal readonly (int Nation,double Price)[] Haulage;

            internal PostedRates(int nations,int goods,int states)
            {
                Orders=new (double,double,double,double)[nations*goods];
                Factors=new double[nations*nations];
                Exchange=new double[nations][];
                for(int i=0;i<nations;i++)Exchange[i]=new double[nations];
                Haulage=new (int,double)[states];
            }
        }

        internal PostedRates Prepare(PostedRates reuse,int states)
        {
            book.Posted=null;
            int cells=nations*goods;
            if(book.Nation?.Length!=states || book.ServicePrice?.Length!=states*serviceCount ||
                book.Law?.Length!=nations || book.ImportLevel?.Length!=cells ||
                book.ExportLevel?.Length!=cells || book.Par?.Length!=nations ||
                (book.Union!=null && book.Union.Length!=nations) ||
                (book.Agreements!=null && book.Agreements.Length!=nations*nations))return null;
            var rates=reuse;
            if(rates==null || rates.Exchange.Length!=nations || rates.Orders.Length!=cells ||
                rates.Haulage.Length!=states)rates=new PostedRates(nations,goods,states);
            for(int n=0;n<nations;n++)
            {
                int leader=book.Union?[n]??-1;
                if(leader>=nations)return null;
                int law=Law(n), effective=leader<0 ? law : Law(leader);
                var exchange=rates.Exchange[n];
                for(int other=0;other<nations;other++)
                {
                    exchange[other]=Tariffs.FxRate(book.Par,other,n);
                    rates.Factors[n*nations+other]=Treaty(n,other,leader>=0 && leader==book.Union[other]);
                }
                for(int g=0;g<goods;g++)
                {
                    int cell=n*goods+g, imports=book.ImportLevel[cell], exports=book.ExportLevel[cell];
                    // Inside a union the treaty factor is zero, independent
                    // of the effective law. Exceptional war orders stay scalar.
                    rates.Orders[cell]=(
                        Tariffs.TariffRate(n,Tariffs.Gold,law,imports,false,effective),
                        Tariffs.ImportSubventionRate(n,law,imports),
                        Tariffs.ExportTariffRate(n,law,exports),
                        Tariffs.SubsidyRate(n,exports));
                }
            }
            for(int s=0;s<states;s++)
            {
                int seller=book.Nation[s];
                if((uint)seller>=(uint)nations)return null;
                rates.Haulage[s]=(seller,ServicePrice(s,RouteUnits.Road));
            }
            return book.Posted=rates;
        }

        public struct Breakdown
        {
            public double SrcPrice, Before, After, SeaUnits, Fx;
            public double Tariff, Subsidy, ExpTariff, ImpSub, Border, Landed, CostUnit, CostN;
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

        double Treaty(int importer,int exporter,bool internalTrade)
        {
            int agreement = exporter < 0 || book.Agreements == null ? 0 : book.Agreements[importer * nations + exporter];
            return internalTrade ? 0 : agreement switch { 1 => .7, 2 => .4, 3 => 0, _ => 1 };
        }

        // The political tariff hook uses the bloc leader's law for outside
        // trade, and drops retaliation once the per-good order already covers it.
        public double ImportTariff(int importer, int exporter, int good)
        {
            if (importer == exporter || importer < 0) return 0;
            if(book.Embargoes.Count!=0 && book.Embargoes.Contains((importer,good)))return -1;
            if(book.Posted is PostedRates posted && exporter>=0 &&
                (book.WarPoints.Count==0 || !book.WarPoints.Contains((importer,exporter,good))))
                return posted.Orders[importer*goods+good].Duty*posted.Factors[importer*nations+exporter];
            int law = Law(importer), level = Level(importer, good, book.ImportLevel);
            // Without a positive order or a war increment, every bloc
            // and treaty multiplier applies to zero. Preserve embargo above.
            if(level<=0 && book.WarPoints.Count==0)return 0;
            int leader = book.Union?[importer] ?? -1;
            bool internalTrade = leader >= 0 && exporter >= 0 && leader == book.Union[exporter];
            int effective = leader >= 0 && !internalTrade ? Law(leader) : law;
            double factor=Treaty(importer,exporter,internalTrade);
            double war = level < 2 && book.WarPoints.Count!=0 && book.WarPoints.Contains((importer, exporter, good)) ? .25 : 0;
            return Tariffs.TariffRate(importer, exporter, law, level, false, effective, factor, war);
        }

        internal (double Before,double After) LandCharges(int srcN,int dstN,RouteUnits.Route path,RouteUnits.Steps units)
        {
            double before = 0, after = 0;
            units ??= graph.UnitsOf(path, book.Steam, book.Free);
            var haulage=book.Posted?.Haulage;
            var exchange=srcN>=0 ? book.Posted?.Exchange[srcN] : null;
            void AddLand(int state,int mode,double load)
            {
                if(haulage!=null && (uint)mode<RouteUnits.Rail)
                {
                    // Road, river and canal all bill the same haulage seller.
                    // Keep load * price before conversion, in route order.
                    var seller=haulage[state];
                    double cost=load*seller.Price;
                    if(seller.Nation==dstN)after+=cost;
                    else before+=cost*(exchange!=null && seller.Nation>=0 ? exchange[seller.Nation] :
                        Tariffs.FxRate(book.Par,seller.Nation,srcN));
                }
                else Add(state,load*ServicePrice(state,mode));
            }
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

            // An unallocated route always uses its planned mode, full share
            // and no fallback. Accumulate charges in the original leg order.
            if(path.LegMode==null)
            {
                var starts=units.Start;
                var plan=units.Plan;
                for(int i=0;i<path.Legs.Length;i++)
                {
                    double load=plan[i];
                    if(!(load>0))continue;
                    int mode=path.Modes[i],state=starts[i];
                    if(mode==RouteUnits.Rail)Rail(path.Legs[i],state,load);
                    else AddLand(state,mode,load);
                }
                return (before,after);
            }
            // Live retained routes normally have complete vectors. Keep
            // malformed/partial packets on the original checked path below.
            int count=path.Legs.Length;
            var modes=path.LegMode;
            var shares=path.LegShare;
            if(haulage!=null && exchange!=null && modes.Length==count && shares?.Length==count)
            {
                for(int i=0;i<count;i++)
                {
                    int mode=modes[i],state=units.Start[i];
                    double load=mode==path.Modes[i] ? units.Plan[i] : units.Road[i];
                    double share=mode==RouteUnits.Road ? 1 : shares[i];
                    if(load>0)
                    {
                        if((uint)mode<RouteUnits.Rail)
                        {
                            var seller=haulage[state];
                            double cost=share*load*seller.Price;
                            if(seller.Nation==dstN)after+=cost;
                            else before+=cost*exchange[seller.Nation];
                        }
                        else if(mode==RouteUnits.Rail)Rail(path.Legs[i],state,share*load);
                        else Add(state,share*load*ServicePrice(state,mode));
                    }
                    if(share<1 && units.Road[i]>0)
                        AddLand(state,RouteUnits.Road,(1-share)*units.Road[i]);
                }
                return (before,after);
            }
            for (int i = 0; i < path.Legs.Length; i++)
            {
                int mode = i < path.LegMode.Length ? path.LegMode[i] : -1;
                int s = units.Start[i];
                double load = RouteUnits.StepUnits(units, path, i, mode);
                double share = 1;
                if (path.LegShare != null && mode != RouteUnits.Road)
                    share = i < path.LegShare.Length ? path.LegShare[i] : double.NaN;
                if (load > 0)
                {
                    if (mode == RouteUnits.Rail) Rail(path.Legs[i], s, share * load);
                    else AddLand(s,mode,share*load);
                }
                if (share < 1 && units.Road[i] > 0)
                    AddLand(s,RouteUnits.Road,(1-share)*units.Road[i]);
            }
            return (before,after);
        }

        internal double SeaCharge(int srcN,RouteUnits.Voyage voyage,double sea)
        {
            int port = voyage.Port;
            double cost = sea > 0 ? sea * ServicePrice(port, RouteUnits.Sea) : 0;
            return cost * Tariffs.FxRate(book.Par, book.Nation[port], srcN);
        }

        public Breakdown Quote(int trader, int src, int dst, RouteUnits.Route path, RouteUnits.Steps units = null)
        {
            return QuoteFor(trader,src,dst,path,units,NationOfEnd(src),NationOfEnd(dst));
        }

        internal Breakdown QuoteFor(int trader,int src,int dst,RouteUnits.Route path,RouteUnits.Steps units,
            int srcN,int dstN)
        {
            int g = path.Good;
            var (before,after)=LandCharges(srcN,dstN,path,units);
            double sea = 0;
            if (path.Sea != null && !book.Free)
            {
                sea = graph.SeaUnitsOf(g, path.Sea);
                before += SeaCharge(srcN,path.Sea,sea);
            }
            double advantage = trader >= 0 ? book.TradeAdvantage?[trader] ?? 0 : 0;
            if (advantage != 0) { before /= 1 + advantage; after /= 1 + advantage; }

            var posted=book.Posted;
            double price=SourcePrice(src,g);
            double fx=posted!=null && srcN>=0 && dstN>=0 ? posted.Exchange[dstN][srcN] :
                Tariffs.FxRate(book.Par,srcN,dstN);
            var quote = new Breakdown { SrcPrice = price, Before = before, After = after, SeaUnits = sea, Fx = fx };
            double margin;
            if (srcN == dstN)
            {
                margin = MinimumMargin * price;
                quote.Landed = price + before + after + margin;
            }
            else
            {
                if(posted!=null && srcN>=0 && dstN>=0)
                {
                    quote.Tariff=Math.Max(0,ImportTariff(dstN,srcN,g));
                    var origin=posted.Orders[srcN*goods+g];
                    quote.Subsidy=origin.Subsidy;
                    quote.ExpTariff=origin.Export;
                    quote.ImpSub=posted.Orders[dstN*goods+g].ImportSub;
                }
                else
                {
                    int exports = Level(srcN, g, book.ExportLevel);
                    quote.Tariff = Math.Max(0, ImportTariff(dstN, srcN, g));
                    quote.Subsidy = Tariffs.SubsidyRate(srcN, exports);
                    quote.ExpTariff = Tariffs.ExportTariffRate(srcN, Law(srcN), exports);
                    quote.ImpSub = Tariffs.ImportSubventionRate(dstN, Law(dstN), Level(dstN, g, book.ImportLevel));
                }
                var parts = Tariffs.LandedInto(price, before, after, fx, quote.Tariff, quote.Subsidy, MinimumMargin,
                    quote.ExpTariff, quote.ImpSub);
                quote.Border = parts.border;
                quote.Landed = parts.landed;
                margin = parts.margin;
            }
            quote.CostUnit = quote.Landed - margin;
            double conversion=posted!=null && dstN>=0 && trader>=0 ? posted.Exchange[trader][dstN] :
                Tariffs.FxRate(book.Par,dstN,trader);
            quote.CostN=quote.CostUnit*conversion;
            return quote;
        }
    }
}
