using System;
using System.Collections.Generic;
using System.IO;
using System.Runtime.CompilerServices;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static class Repricing
    {
        static readonly ConditionalWeakTable<GameTables, RouteUnits> Graphs =
            new ConditionalWeakTable<GameTables, RouteUnits>();

        public static JObject Run(JObject packet, GameTables tables)
        {
            var graph = Graphs.GetValue(tables, t => new RouteUnits(t));
            var book = RouteCosts.Book.FromPacket(tables, (JObject)packet["book"]);
            int goods = tables["goods"].Count;
            book.Expected = new double[book.Nation.Length * goods];
            var costs = new RouteCosts(tables, graph, book);
            using var stream = new MemoryStream(Convert.FromBase64String((string)packet["data"]), false);
            using var reader = new BinaryReader(stream);
            using var bytes = new MemoryStream();
            using var writer = new BinaryWriter(bytes);

            // Reuse one path per length. StepUnitsNow fills a scratch buffer,
            // so the cache of a saved route never retains these mutable arrays.
            var paths = new Dictionary<int, RouteUnits.Route>();
            var steps = new RouteUnits.Steps();
            var sea = new RouteUnits.Voyage();
            while (stream.Position < stream.Length)
            {
                int n = reader.ReadInt16(), src = reader.ReadInt16(), dst = reader.ReadInt16(), good = reader.ReadUInt16();
                if (src >= 0) book.Expected[src * goods + good] = reader.ReadDouble();
                double destination = reader.ReadDouble();
                int count = reader.ReadUInt16(), port = reader.ReadInt16();
                if (!paths.TryGetValue(count, out var path))
                {
                    paths[count] = path = new RouteUnits.Route {
                        Legs = new int[count], Modes = new int[count], Dir = new int[count],
                        LegMode = new int[count], LegShare = new double[count]
                    };
                }
                path.Good = good;
                path.Sea = null;
                if (port >= 0)
                {
                    sea.Port = port;
                    sea.SailWeeks = reader.ReadDouble();
                    sea.Steam = reader.ReadBoolean();
                    path.Sea = sea;
                }
                for (int i = 0; i < count; i++)
                {
                    path.Legs[i] = reader.ReadInt16();
                    int code = reader.ReadByte();
                    path.Modes[i] = code & 7;
                    path.LegMode[i] = (code >> 3) & 7;
                    path.Dir[i] = (code & 64) != 0 ? 1 : -1;
                    path.LegShare[i] = (code & 128) == 0 ? 1 : reader.ReadDouble();
                }
                graph.StepUnitsNow(path, book.Steam, book.Free, steps);
                var quote = costs.Quote(n, src, dst, path, steps);
                Write(writer, quote, destination);
            }
            return new JObject { ["data"] = Convert.ToBase64String(bytes.GetBuffer(), 0, (int)bytes.Length) };
        }

        static void Write(BinaryWriter w, RouteCosts.Breakdown q, double destination)
        {
            int flags = (q.CostN != q.CostUnit ? 1 : 0) | (q.Border != 0 ? 2 : 0) |
                (q.Tariff != 0 ? 4 : 0) | (q.Subsidy != 0 ? 8 : 0) | (q.ExpTariff != 0 ? 16 : 0) |
                (q.ImpSub != 0 ? 32 : 0) | (q.SeaUnits != 0 ? 64 : 0);
            w.Write((byte)flags);
            w.Write(q.Landed);
            w.Write(q.CostUnit);
            if ((flags & 1) != 0) w.Write(q.CostN);
            if ((flags & 2) != 0) w.Write(q.Border);
            w.Write(q.SrcPrice);
            if ((flags & 4) != 0) w.Write(q.Tariff);
            if ((flags & 8) != 0) w.Write(q.Subsidy);
            if ((flags & 16) != 0) w.Write(q.ExpTariff);
            if ((flags & 32) != 0) w.Write(q.ImpSub);
            if ((flags & 64) != 0) w.Write(q.SeaUnits);
            w.Write(q.Before * q.Fx + q.After);
            w.Write(destination - q.Landed);
        }
    }
}
