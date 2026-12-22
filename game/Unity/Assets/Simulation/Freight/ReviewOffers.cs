using System;
using System.Collections.Generic;
using System.IO;
using System.Runtime.CompilerServices;
using Newtonsoft.Json.Linq;
using Path = Ledger.Simulation.RouteUnits.Route;

namespace Ledger.Simulation
{
    public static class ReviewOffers
    {
        static readonly ConditionalWeakTable<GameTables, RouteUnits> Graphs =
            new ConditionalWeakTable<GameTables, RouteUnits>();

        sealed class Offer
        {
            public int Src, Dst;
            public Path Path;
            public RouteCosts.Breakdown Price;
        }

        static Path Allocate(int g, int count) => new Path {
            Good = g, Legs = new int[count], Modes = new int[count], Dir = new int[count]
        };

        public static JObject Run(JObject packet, GameTables tables)
        {
            var raw = (JObject)packet["book"];
            var book = RouteCosts.Book.FromPacket(tables, raw);
            byte[] Column(string key) => Convert.FromBase64String((string)packet[key]);
            var ports = Column("ports");
            var open = Column("open");
            var sell = Column("sell");
            using var stream = new MemoryStream();
            using var writer = new BinaryWriter(stream);
            bool Available(int leg, int m) => m == RouteUnits.Sea ||
                (m == RouteUnits.Coast ? ports[leg] != 0 : (open[leg] & (1 << m)) != 0);

            using var reader = new BinaryReader(new MemoryStream(Column("data"), false));
            int Read() => reader.ReadInt16();
            var incumbents = new Dictionary<(int, int, int), Path>();
            int old = (int)packet["old"];
            for (int k = 0; k < old; k++)
            {
                int g = Read(), dst = Read(), src = Read(), count = Read();
                var path = Allocate(g, count);
                path.LegMode = new int[count];
                path.LegShare = new double[count];
                bool valid = true;
                for (int i = 0; i < count; i++)
                {
                    int leg = Read(), code = reader.ReadByte();
                    path.Legs[i] = leg;
                    path.Modes[i] = code & 7;
                    path.Dir[i] = (code & 64) != 0 ? 1 : -1;
                    path.LegMode[i] = (code >> 3) & 7;
                    path.LegShare[i] = (code & 128) == 0 ? 1 : reader.ReadDouble();
                    if (!Available(leg, path.Modes[i])) valid = false;
                }
                if (valid) incumbents[(g, dst, src)] = path;
            }

            Select(tables, book, packet["overrides"] as JArray, raw["exceptions"] as JArray,
                (int)packet["keep"], sell, Available, incumbents, reader, false,
                (src, dst, path, price) => Write(writer, new Offer { Src = src, Dst = dst, Path = path, Price = price }));
            return new JObject { ["data"] = Convert.ToBase64String(stream.GetBuffer(), 0, (int)stream.Length) };
        }

        internal static void Select(GameTables tables, RouteCosts.Book book, JArray overrides, JArray exceptions,
            int keep, byte[] sell, Func<int, int, bool> Available, Dictionary<(int, int, int), Path> incumbents,
            BinaryReader reader, bool fullWidth, Action<int, int, Path, RouteCosts.Breakdown> winner, double[] limits = null)
        {
            var graph = Graphs.GetValue(tables, t => new RouteUnits(t));
            var costs = new RouteCosts(tables, graph, book);
            var buffer = new RouteUnits.Steps();
            int goods = tables["goods"].Count;
            int Read() => fullWidth ? reader.ReadInt32() : reader.ReadInt16();
            // Land closures are already reflected in the mode availability masks.
            bool Blocked(int src, int dst, int g) =>
                Tariffs.BlockedBy(tables, overrides, exceptions, null,
                    book.Nation[src], book.Nation[dst], src, g, null) != null;
            RouteCosts.Breakdown Quote(int src, int dst, Path path) =>
                costs.Quote(book.Nation[dst], src, dst, path, graph.StepUnitsNow(path, book.Steam, book.Free, buffer));

            var best = new SortedDictionary<int, List<Offer>>();
            var scratch = new Dictionary<int, Path>();
            while (reader.BaseStream.Position < reader.BaseStream.Length)
            {
                int g = Read(), dst = Read(), src = Read(), len = Read();
                long start = reader.BaseStream.Position;
                if (sell[src * goods + g] == 0 || Blocked(src, dst, g))
                {
                    reader.BaseStream.Position += (fullWidth ? 12 : 6) * len;
                    continue;
                }
                // Each sea edge expands to loading, sailing and unloading.
                int count = len;
                for (int j = 0; j < len; j++)
                {
                    Read();
                    if (Read() == RouteUnits.Sea) count += 2;
                    Read();
                }
                reader.BaseStream.Position = start;
                if (!scratch.TryGetValue(count, out var route)) scratch[count] = route = Allocate(g, count);
                route.Good = g;
                bool valid = true;
                int next = count, v = dst;
                void Push(int leg, int mode, int dir)
                {
                    route.Legs[--next] = leg;
                    route.Modes[next] = mode;
                    route.Dir[next] = dir;
                    if (!Available(leg, mode)) valid = false;
                }
                for (int j = 0; j < len; j++)
                {
                    int leg = Read(), m = Read(), u = Read();
                    if (m == RouteUnits.Sea)
                    {
                        Push(v, RouteUnits.Coast, 0);
                        Push(-1, m, 0);
                        Push(u, RouteUnits.Coast, 0);
                    }
                    else Push(leg, m, graph.GetLeg(leg).From == u ? 1 : -1);
                    v = u;
                }
                if (!valid) continue;
                var c = Quote(src, dst, route);
                if (!(c.Landed < (limits ?? book.Expected)[dst * goods + g])) continue;
                // Blocks depend only on endpoints and good once all land modes
                // are open. An equally cheap incumbent keeps its itinerary.
                if (incumbents.TryGetValue((g, dst, src), out var prior) && Quote(src, dst, prior).Landed <= c.Landed)
                    continue;

                int key = g * book.Nation.Length + dst;
                if (!best.TryGetValue(key, out var top)) best[key] = top = new List<Offer>(keep);
                int at = top.Count;
                while (at > 0 && (top[at - 1].Price.Landed > c.Landed ||
                    (top[at - 1].Price.Landed == c.Landed && top[at - 1].Src > src))) at--;
                if (at >= keep) continue;
                if (top.Count == keep) top.RemoveAt(keep - 1);
                top.Insert(at, new Offer { Src = src, Dst = dst, Path = route, Price = c });
                scratch.Remove(count);
            }
            foreach (var group in best.Values) foreach (var offer in group)
                winner(offer.Src, offer.Dst, offer.Path, offer.Price);
        }

        static void Write(BinaryWriter w, Offer offer)
        {
            var path = offer.Path;
            w.Write((short)path.Good);
            w.Write((short)offer.Dst);
            w.Write((short)offer.Src);
            w.Write((short)path.Legs.Length);
            for (int i = 0; i < path.Legs.Length; i++)
            {
                w.Write((short)path.Legs[i]);
                w.Write((byte)(path.Modes[i] | ((path.Dir[i] + 1) << 3)));
            }
            // Network destinations are always the merchant's own currency.
            // Overseas region fees only occur in the separate region search.
            var q = offer.Price;
            int flags = (q.Fx != 1 ? 1 : 0) | (q.Tariff != 0 ? 2 : 0) | (q.Subsidy != 0 ? 4 : 0) |
                (q.ExpTariff != 0 ? 8 : 0) | (q.ImpSub != 0 ? 16 : 0) | (q.Border != 0 ? 32 : 0);
            w.Write((byte)flags);
            w.Write(q.SrcPrice);
            w.Write(q.Before);
            w.Write(q.After);
            if ((flags & 1) != 0) w.Write(q.Fx);
            if ((flags & 2) != 0) w.Write(q.Tariff);
            if ((flags & 4) != 0) w.Write(q.Subsidy);
            if ((flags & 8) != 0) w.Write(q.ExpTariff);
            if ((flags & 16) != 0) w.Write(q.ImpSub);
            if ((flags & 32) != 0) w.Write(q.Border);
            w.Write(q.Landed);
            w.Write(q.CostUnit);
        }
    }
}
