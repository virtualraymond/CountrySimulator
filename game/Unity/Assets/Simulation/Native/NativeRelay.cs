using System;
using System.Collections.Generic;
using System.Linq;
using System.IO;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static class NativeRelay
    {
        // Before opening orders, advertise from the unmodified market and rail network.
        public static void Freeze(NativeWorld w, JObject scratch) => Freeze(w,scratch,false);

        internal static void Freeze(NativeWorld w, JObject scratch,bool defer)
        {
            scratch.Remove("offers");
            scratch.Remove("openingPacket");
            var trade = w.State["trade"] as JObject;
            if (Scalar.OptionalFlag(trade?["network"]) != true) return;
            var tables = NativeData.Tables(w.Data);
            int n = tables["states"].Count, goods = tables["goods"].Count, week = Scalar.Integer(w.State["week"]);
            int stride = week == 0 && TradeRows.Get(w).Count == 0 ? 1 : Math.Max(1, Math.Min(4, (n + 15) / 16));
            int first = GameDate.Slot(week, 4);
            if (first >= stride) return;

            var book = NativeRoutes.Book(w);
            var inventory = NativeTraders.Inventory(w);
            var spare = Array.ConvertAll(w.Column<double>(inventory["spare"]), x => x > 0);
            var makers = Array.ConvertAll(w.Column<byte>(inventory["makers"]), x => x != 0);
            var markets = w.State["markets"];
            var flow = w.Column<double>(markets["flowAvg"]);
            var wanted = markets["localWanted"] is JObject column ? w.Column<double>(column) : null;
            var imports = new double[goods * book.Par.Length];
            var exports = new double[imports.Length];
            for (int i = 0; i < imports.Length; i++)
            {
                int nation = i / goods;
                imports[i] = Tariffs.ImportSubventionRate(nation, book.Law?[nation] ?? 0, book.ImportLevel?[i] ?? 0);
                exports[i] = Tariffs.SubsidyRate(nation, book.ExportLevel?[i] ?? 0);
            }
            var price = new double[n * goods];
            var demand = new bool[price.Length];
            for (int i = 0; i < price.Length; i++)
            {
                int s = i / goods;
                price[i] = book.Expected[i] * book.Par[book.Nation[s]];
                demand[i] = s % stride == first && (flow[i] > 0 || wanted?[i] > 0);
            }
            // Bulk, general and fine have identical mode weights.
            var classes = new JArray(0, 0, 0, RouteUnits.Local, RouteUnits.Self);
            var transport = new TransportEdges(w, book, NativeRoutes.Ports(w));
            var packet = OfferPacket.Assemble(tables, stride, first, spare, makers, book.Par,
                imports, exports, book.Nation, price, demand, classes, transport);
            if (defer) scratch["openingPacket"] = packet;
            else scratch["offers"] = RelayOffers.Run(packet);
        }

        // After arrivals, recheck each advertised path against current stock, policy and closures.
        public static void Run(NativeWorld w, JObject scratch, Dictionary<string, JObject> byKey,
            Action<int, int, int, RouteUnits.Route, RouteCosts.Breakdown> keep)
            => Run(w,scratch,byKey.ToDictionary(x=>x.Key,x=>TradeRow.Read(w,x.Value)),keep);

        internal static void Run(NativeWorld w, JObject scratch, Dictionary<string, TradeRow> byKey,
            Action<int, int, int, RouteUnits.Route, RouteCosts.Breakdown> keep, RouteCosts.Book pricing=null)
        {
            if (scratch["openingPacket"] is JObject opening)
            {
                scratch.Remove("openingPacket");
                scratch["offers"] = RelayOffers.Run(opening);
            }
            else if (scratch["offers"] == null) Freeze(w, scratch);
            if (!(scratch["offers"] is JObject offers)) return;
            var bytes = (byte[])offers["data"];
            if (bytes.Length == 0) return;
            var trade = w.State["trade"];
            var tables = NativeData.Tables(w.Data);
            var book = pricing ?? NativeRoutes.Book(w);
            var levels = NativeRoutes.Ports(w);
            var open = new TransportEdges(w, book, levels).OpenModes();
            var inventory = scratch["inventory"];
            var spare = w.Column<double>(inventory["spare"]);
            var makers = w.Column<byte>(inventory["makers"]);
            // A market that locals leave short may pay up to the ceiling.
            var gap = w.Column<double>(inventory["gap"]);
            var bases = w.Column<double>(w.State["markets"]["base"]);
            var limits = (double[])book.Expected.Clone();
            for (int i = 0; i < limits.Length; i++)
                if (gap[i] > FlowPlanning.Minimum) limits[i] = Math.Max(limits[i], bases[i] * Markets.PriceCurve.Ceiling);
            var sell = new byte[spare.Length];
            for (int i = 0; i < sell.Length; i++)
                if (spare[i] > 0 || makers[i] != 0) sell[i] = 1;
            bool Available(int leg, int m) => m == RouteUnits.Sea ||
                (m == RouteUnits.Coast ? levels[leg] > 0 : (open[leg] & (1 << m)) != 0);
            var incumbents = new Dictionary<(int, int, int), RouteUnits.Route>();
            foreach (var item in byKey)
            {
                var r = item.Value;
                int src = r.Src, dst = r.Dst, g = r.Good, nation = r.Nation;
                if (!(r.Flow > 0) || src < 0 || dst < 0 || nation != book.Nation[dst] ||
                    item.Key != NativeRoutes.Key(tables, nation, src, dst, g)) continue;
                var path = r.Path;
                bool valid = true;
                for (int j = 0; j < path.Legs.Length; j++)
                    if (!Available(path.Legs[j], path.Modes[j])) { valid = false; break; }
                if (valid) incumbents[(g, dst, src)] = path;
            }
            using var reader = new BinaryReader(new MemoryStream(bytes, false));
            ReviewOffers.Select(tables, book, trade["overrides"] as JArray, trade["exceptions"] as JArray,
                3, sell, Available, incumbents, reader, true,
                (src, dst, path, cost) => keep(book.Nation[dst], src, dst, path, cost), limits);
        }
    }
}
