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
        readonly bool unsafeFloor, costsOnly;
        readonly Dictionary<int,Graph> graphs = new Dictionary<int,Graph>();
        readonly int[] active;
        readonly bool[] queued;
        double[] spare, current;

        sealed class Graph
        {
            public readonly int[] Start;
            public readonly Edge[] Edges;
            public readonly Row[] Rows;
            public readonly double[][] Departure;
            public int[][] Ports;
            public double[] Arrival, BestDeparture;

            public Graph(List<Edge>[] lists)
            {
                Departure=new double[lists.Length][];
                Rows = new Row[(lists.Length+63)/64];
                Start = new int[lists.Length+1];
                for (int i=0;i<lists.Length;i++) Start[i+1]=Start[i]+lists[i].Count;
                Edges = new Edge[Start[lists.Length]];
                for (int i=0;i<lists.Length;i++) lists[i].CopyTo(Edges,Start[i]);
            }
        }

        struct Edge
        {
            public int To, Leg, Mode;
            public double Cost;
        }

        sealed class Row
        {
            public double[] Cost, Floor;
            public int[] From, Leg;
            public sbyte[] Mode;
            public readonly bool[] Ready = new bool[64];

            public Row(int cells,bool costsOnly)
            {
                Cost=new double[cells];
                if (costsOnly) return;
                Floor=new double[cells];
                From=new int[cells]; Leg=new int[cells]; Mode=new sbyte[cells];
            }
        }

        public NativePaths(NativeWorld w, RouteCosts.Book book) : this(w,book,false) { }

        internal NativePaths(NativeWorld w, RouteCosts.Book book,bool costsOnly)
        {
            this.costsOnly=costsOnly;
            var tables = NativeData.Tables(w.Data);
            units = new RouteUnits(tables);
            gold = book.Nation.Select(n => book.Par?[n] ?? 1).ToArray();
            if (w.State["legs"]?["passBuilt"] is Newtonsoft.Json.Linq.JObject marker)
            {
                var built = w.Column<byte>(marker);
                for (int i = 0; i < built.Length; i++)
                {
                    if (built[i] == 0 || Scalar.OptionalFlag(tables["legs"][i]["needsPass"]) != true) continue;
                    var edge = units.GetLeg(i);
                    if (edge.Road < 2.5 || edge.Rail < 3.5) unsafeFloor = true;
                }
            }
            active = new int[gold.Length];
            queued = new bool[gold.Length];
            current = new double[gold.Length];
            spare = new double[gold.Length];
            var transport = new TransportEdges(w, book, NativeRoutes.Ports(w));
            for (int g = 0; g < tables["goods"].Count; g++)
            {
                int kind = Kind(g);
                if (!graphs.ContainsKey(kind)) graphs.Add(kind, Read(transport,kind));
            }
        }

        // Bulk, general and fine share the same unit multipliers.
        internal int Kind(int good) => units.ClassAt(good) < Local ? Bulk : units.ClassAt(good);

        Graph Read(TransportEdges transport,int kind)
        {
            var graph = new List<Edge>[gold.Length];
            for (int i=0;i<graph.Length;i++) graph[i]=new List<Edge>();
            var ports = new List<(int state, bool steam, double arrival, double price, double par)>();
            transport.Visit(kind,(s,to,leg,cost,mode) =>
                graph[s].Add(new Edge { To=to, Leg=leg, Cost=cost, Mode=mode }),
                (s,steam,arrival,price,par) => ports.Add((s,steam,arrival,price,par)));
            var result=new Graph(graph);
            // All ports in a zone have the same sailing time from a given source.
            // The only destination-specific term left is the inbound coast price.
            var groups=ports.GroupBy(p=>units.SailingZone(p.state))
                .Select(g=>g.Select(p=>p.state).ToArray()).ToArray();
            result.Ports=groups;
            result.Arrival=new double[gold.Length];
            result.BestDeparture=new double[groups.Length];
            foreach (var a in ports)
            {
                result.Arrival[a.state]=a.arrival;
                double Price(double amount) => amount == 0 || amount == Inf ? amount : amount * a.price;
                double coast = Price(units.LegUnits(-1, Coast, 1, 1, kind, a.steam));
                var row=result.Departure[a.state]=new double[groups.Length];
                for (int z=0;z<groups.Length;z++)
                {
                    double sail=Price(units.LegUnits(-1, Sea, 1, 1, kind, a.steam,
                        units.SeaHopWeeks(a.state,groups[z][0])));
                    row[z]=(coast+sail)*a.par;
                }
            }
            return result;
        }

        Row Solve(int good, int src)
        {
            int kind = Kind(good), n = gold.Length;
            var graph = graphs[kind];
            // Lazy blocks keep sparse forecast queries from allocating a full matrix.
            int first=src & ~63, offset=(src-first)*n;
            var row=graph.Rows[src/64] ??= new Row(Math.Min(64,n-first)*n,costsOnly);
            if (row.Ready[src-first]) return row;
            var edges = graph.Edges;
            var start = graph.Start;
            var best=graph.BestDeparture;
            Array.Fill(best,Inf);
            var cur = current;
            Array.Fill(cur, Inf);
            var next = spare;
            int count = 1;
            active[0] = src;
            cur[src] = 0;
            for (int round = 0; round < Limit && count > 0; round++)
            {
                Array.Copy(cur, next, n);
                for (int i=0;i<count;i++)
                {
                    int u=active[i];
                    double baseCost=cur[u];
                    for (int j=start[u];j<start[u+1];j++)
                    {
                        ref readonly var edge = ref edges[j];
                        int v = edge.To;
                        double cost = baseCost + edge.Cost;
                        if (!(cost < next[v])) continue;
                        next[v] = cost;
                        if (costsOnly) continue;
                        row.From[offset+v] = u;
                        row.Leg[offset+v] = edge.Leg;
                        row.Mode[offset+v] = (sbyte)edge.Mode;
                    }
                    var depart=graph.Departure[u];
                    if (depart==null) continue;
                    for (int z=0;z<depart.Length;z++)
                    {
                        // Strict improvement preserves the first predecessor on ties.
                        // A prior departure already considered every port except its
                        // own origin, whose existing cost is lower than a round trip.
                        double outbound=baseCost+depart[z];
                        if (!(outbound<best[z])) continue;
                        best[z]=outbound;
                        foreach (int v in graph.Ports[z])
                        {
                            if (u==v) continue;
                            double cost=outbound+graph.Arrival[v];
                            if (!(cost<next[v])) continue;
                            next[v]=cost;
                            if (costsOnly) continue;
                            row.From[offset+v]=u;
                            row.Leg[offset+v]=-1;
                            row.Mode[offset+v]=(sbyte)Sea;
                        }
                    }
                }
                count=0;
                for (int v = 0; v < n; v++) if (next[v] != cur[v]) active[count++]=v;
                (cur, next) = (next, cur);
            }
            spare = next;
            current = cur;
            for (int v = 0; v < n; v++) row.Cost[offset+v] = cur[v] / gold[v];

            if (costsOnly) { row.Ready[src-first]=true; return row; }

            // Unlimited costs screen candidates only. Keep the bounded
            // predecessor tree unchanged when cheaper long walks exist.
            // Reuse the frontier as a ring. At most one pending entry per state.
            int head=0, tail=count==n ? 0 : count;
            for (int i=0;i<count;i++) queued[active[i]]=true;
            while (count>0)
            {
                int u=active[head];
                if (++head==n) head=0;
                count--;
                queued[u] = false;
                for (int j=start[u];j<start[u+1];j++)
                {
                    ref readonly var edge = ref edges[j];
                    int v = edge.To;
                    double cost = cur[u] + edge.Cost;
                    if (!(cost < cur[v])) continue;
                    cur[v] = cost;
                    if (!queued[v]) { active[tail]=v; if (++tail==n) tail=0; count++; queued[v] = true; }
                }
                var depart=graph.Departure[u];
                if (depart==null) continue;
                for (int z=0;z<depart.Length;z++)
                {
                    double outbound=cur[u]+depart[z];
                    if (!(outbound<best[z])) continue;
                    best[z]=outbound;
                    foreach (int v in graph.Ports[z])
                    {
                        if (u==v) continue;
                        double cost=outbound+graph.Arrival[v];
                        if (!(cost<cur[v])) continue;
                        cur[v]=cost;
                        if (!queued[v]) { active[tail]=v; if (++tail==n) tail=0; count++; queued[v]=true; }
                    }
                }
            }
            for (int v = 0; v < n; v++) row.Floor[offset+v] = unsafeFloor ? 0 : cur[v] / gold[v];
            row.Ready[src-first]=true;
            return row;
        }

        internal bool Reachable(int good,int src,int dst,out double floor)
        {
            var row=Solve(good,src);
            floor=row.Floor[(src&63)*gold.Length+dst];
            return !double.IsPositiveInfinity(row.Cost[(src&63)*gold.Length+dst]);
        }

        public double Floor(int good, int src, int dst) => Solve(good, src).Floor[(src&63)*gold.Length+dst];
        internal ReadOnlySpan<double> CostsFrom(int good,int src) => Solve(good,src).Cost.AsSpan((src&63)*gold.Length,gold.Length);
        public double Cost(int good, int src, int dst) => Solve(good, src).Cost[(src&63)*gold.Length+dst];

        public Route Path(int good, int src, int dst)
        {
            var row = Solve(good, src);
            if (row.Cost[(src&63)*gold.Length+dst] == Inf) return null;
            var legs = new List<int>();
            var modes = new List<int>();
            var dir = new List<int>();
            void Step(int leg, int mode, int direction)
            {
                legs.Add(leg);
                modes.Add(mode);
                dir.Add(direction);
            }
            int offset=(src&63)*gold.Length;
            int land = 0, count = 0;
            for (int v = dst; v != src; v = row.From[offset+v])
            {
                if (++count > gold.Length) throw new InvalidDataException("Freight path loop");
                int u = row.From[offset+v];
                if (row.Mode[offset+v] == Sea)
                {
                    Step(v, Coast, 0);
                    Step(-1, Sea, 0);
                    Step(u, Coast, 0);
                }
                else
                {
                    if (++land > Limit) return null;
                    int l = row.Leg[offset+v];
                    Step(l, row.Mode[offset+v], units.GetLeg(l).From == u ? 1 : -1);
                }
            }
            legs.Reverse();
            modes.Reverse();
            dir.Reverse();
            return new Route { Good = good, Legs = legs.ToArray(), Modes = modes.ToArray(), Dir = dir.ToArray() };
        }
    }
}
