using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using static Ledger.Simulation.RouteUnits;

namespace Ledger.Simulation
{
    // Freeze one search book. Equal-cost alternatives retain the first
    // predecessor reached in state, then map-leg, then port order.
    public sealed class NativePaths
    {
        const int Limit = 8;
        const double Inf = double.PositiveInfinity;
        readonly RouteUnits units;
        readonly double[] gold;
        readonly bool unsafeFloor;
        readonly Dictionary<int,List<Edge>[]> graphs = new Dictionary<int,List<Edge>[]>();
        readonly Dictionary<(int kind,int src), Row> rows = new Dictionary<(int,int), Row>();

        struct Edge
        {
            public int To, Leg, Mode;
            public double Cost, Arrival;
        }

        sealed class Row
        {
            public double[] Cost, Floor;
            public int[] From, Leg, Mode;
        }

        public NativePaths(NativeWorld w, RouteCosts.Book book)
        {
            var tables = NativeData.Tables(w.Data);
            units = new RouteUnits(tables);
            gold = book.Nation.Select(n => book.Par?[n] ?? 1).ToArray();
            if (w.State["legs"]?["passBuilt"] is Newtonsoft.Json.Linq.JObject marker)
            {
                var built = w.Column<byte>(marker);
                for (int i = 0; i < built.Length; i++)
                {
                    if (built[i] == 0 || (bool?)tables["legs"][i]["needsPass"] != true) continue;
                    var edge = units.GetLeg(i);
                    if (edge.Road < 2.5 || edge.Rail < 3.5) unsafeFloor = true;
                }
            }
            var transport = new TransportEdges(w, book, NativeRoutes.Ports(w));
            for (int g = 0; g < tables["goods"].Count; g++)
            {
                int kind = Kind(g);
                if (!graphs.ContainsKey(kind)) graphs.Add(kind, Read(transport.Build(kind)));
            }
        }

        // Bulk, general and fine share the same unit multipliers.
        internal int Kind(int good) => units.ClassAt(good) < Local ? Bulk : units.ClassAt(good);

        List<Edge>[] Read(byte[] data)
        {
            using var r = new BinaryReader(new MemoryStream(data));
            int n = r.ReadInt32(), kind = r.ReadInt32();
            var graph = new List<Edge>[n];
            var start = new int[n+1];
            for (int i = 0; i <= n; i++) start[i] = r.ReadInt32();
            for (int u = 0; u < n; u++)
            {
                graph[u] = new List<Edge>();
                for (int j = start[u]; j < start[u+1]; j++)
                    graph[u].Add(new Edge { To = r.ReadInt32(), Leg = r.ReadInt32(),
                        Cost = r.ReadDouble(), Mode = r.ReadSByte() });
            }
            for (int u = 0; u < n; u++) r.ReadInt16();
            int count = r.ReadInt32();
            var ports = new (int state, bool steam, double arrival, double price, double par)[count];
            for (int i = 0; i < count; i++)
            {
                int state = r.ReadInt32();
                r.ReadInt32(); // zone, already indexed by RouteUnits
                ports[i] = (state, r.ReadBoolean(), r.ReadDouble(), r.ReadDouble(), r.ReadDouble());
            }
            foreach (var a in ports)
            {
                double Price(double amount) => amount == 0 || amount == Inf ? amount : amount * a.price;
                double coast = Price(units.LegUnits(-1, Coast, 1, 1, kind, a.steam));
                foreach (var b in ports)
                {
                    if (a.state == b.state) continue;
                    double sail = Price(units.LegUnits(-1, Sea, 1, 1, kind, a.steam,
                        units.SeaHopWeeks(a.state, b.state)));
                    graph[a.state].Add(new Edge { To = b.state, Mode = Sea, Leg = -1,
                        Cost = (coast + sail) * a.par, Arrival = b.arrival });
                }
            }
            return graph;
        }

        Row Solve(int good, int src)
        {
            int kind = Kind(good), n = gold.Length;
            if (rows.TryGetValue((kind, src), out var row)) return row;
            var graph = graphs[kind];
            row = new Row { From = new int[n], Leg = new int[n], Mode = new int[n] };
            var cur = Enumerable.Repeat(Inf, n).ToArray();
            var next = new double[n];
            var active = new List<int> { src };
            cur[src] = 0;
            for (int round = 0; round < Limit && active.Count > 0; round++)
            {
                Array.Copy(cur, next, n);
                foreach (int u in active)
                    foreach (var edge in graph[u])
                    {
                        int v = edge.To;
                        double cost = cur[u] + edge.Cost + edge.Arrival;
                        if (!(cost < next[v])) continue;
                        next[v] = cost;
                        row.From[v] = u;
                        row.Leg[v] = edge.Leg;
                        row.Mode[v] = edge.Mode;
                    }
                active.Clear();
                for (int v = 0; v < n; v++) if (next[v] != cur[v]) active.Add(v);
                (cur, next) = (next, cur);
            }
            row.Cost = new double[n];
            for (int v = 0; v < n; v++) row.Cost[v] = cur[v] / gold[v];

            // Unlimited costs screen candidates only. Keep the bounded
            // predecessor tree unchanged when cheaper long walks exist.
            var queue = new Queue<int>(active);
            var queued = new bool[n];
            foreach (int v in active) queued[v] = true;
            while (queue.Count != 0)
            {
                int u = queue.Dequeue();
                queued[u] = false;
                foreach (var edge in graph[u])
                {
                    int v = edge.To;
                    double cost = cur[u] + edge.Cost + edge.Arrival;
                    if (!(cost < cur[v])) continue;
                    cur[v] = cost;
                    if (!queued[v]) { queue.Enqueue(v); queued[v] = true; }
                }
            }
            for (int v = 0; v < n; v++) cur[v] = unsafeFloor ? 0 : cur[v] / gold[v];
            row.Floor = cur;
            rows.Add((kind, src), row);
            return row;
        }

        public double Floor(int good, int src, int dst) => Solve(good, src).Floor[dst];
        internal ReadOnlySpan<double> CostsFrom(int good,int src) => Solve(good,src).Cost;
        public double Cost(int good, int src, int dst) => Solve(good, src).Cost[dst];

        public Route Path(int good, int src, int dst)
        {
            var row = Solve(good, src);
            if (row.Cost[dst] == Inf) return null;
            var legs = new List<int>();
            var modes = new List<int>();
            var dir = new List<int>();
            void Step(int leg, int mode, int direction)
            {
                legs.Add(leg);
                modes.Add(mode);
                dir.Add(direction);
            }
            int land = 0, count = 0;
            for (int v = dst; v != src; v = row.From[v])
            {
                if (++count > gold.Length) throw new InvalidDataException("Freight path loop");
                int u = row.From[v];
                if (row.Mode[v] == Sea)
                {
                    Step(v, Coast, 0);
                    Step(-1, Sea, 0);
                    Step(u, Coast, 0);
                }
                else
                {
                    if (++land > Limit) return null;
                    int l = row.Leg[v];
                    Step(l, row.Mode[v], units.GetLeg(l).From == u ? 1 : -1);
                }
            }
            legs.Reverse();
            modes.Reverse();
            dir.Reverse();
            return new Route { Good = good, Legs = legs.ToArray(), Modes = modes.ToArray(), Dir = dir.ToArray() };
        }
    }
}
