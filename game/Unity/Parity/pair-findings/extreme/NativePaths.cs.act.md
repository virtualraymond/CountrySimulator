# NativePaths.cs (act)

- C# file: `Unity/Assets/Simulation/Native/NativePaths.cs`
- JavaScript reference: `core/progress/paths.js`
- Model: claude-opus-5-5 (high effort); 10715 tokens in, 11995 out, about $0.28
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

**Note on the reference.** `core/progress/paths.js` covers national goals and forks (`GOALS`, `goalValue`, `weekly`, `yearEnd`). It contains no freight shortest-path logic, so it cannot serve as the behavioural reference for `NativePaths.cs`. I therefore treated the current C# as the reference and made only changes that give bit-identical results:
- same relaxation order;
- same strict-`<` tie-breaking;
- same floating-point expressions;
- same exceptions;
- same public and internal signatures.

The search is already well structured: bounded Bellman–Ford with a bitset frontier, then SPFA, lazy 64-row blocks and parallel prepare. An order-of-magnitude change would need different algorithmic semantics, so none is offered. The remaining gains are in data layout and hot-loop memory traffic.

## 1. Changes

1. **Edge array split into separate columns** (data layout). `Edge` was a 24-byte struct `{To, Leg, Mode, Cost}`. The graph now stores separate `To[]`, `Cost[]`, `Leg[]` and `Mode[]` (sbyte) arrays. The SPFA pass and the costs-only search touch only `To` and `Cost`, so 12 bytes per edge are streamed instead of 24. Estimated 1.15–1.4× on `Solve` edge relaxation (unmeasured).
2. **Port groups flattened** (data layout). The jagged `int[][] Ports` is replaced, for the hot loop, by `PortStart[]` and `PortState[]`. This removes a per-zone array dereference and bounds setup in both passes. `Ports` is still kept for sizing. Estimated 1.05–1.2× on sea-heavy graphs (unmeasured).
3. **Invariant loads hoisted** (hot-path restructuring). The following are now read once per call into locals:
   - `row.From`, `row.Leg`, `row.Mode`, `row.Cost`;
   - `graph.Departure` and `graph.Arrival`;
   - the `costsOnly` field.
   
   `start[u+1]` is read once per node. In the SPFA departure loop, `cur[u]` is read once after the edge loop; the port loop skips `u` and cannot change it. This avoids repeated field and indirection loads per relaxation. Estimated 1.05–1.15× (unmeasured).
4. **Departure buffer filled only up to this graph's zone count** (allocations and memory traffic). The workspace buffer is shared across graphs and can be longer than the current graph needs. Entries past this graph's zones are never read. Negligible to small gain (unmeasured).
5. **Floor row with `unsafeFloor`** (hot-path specialisation). The per-cell branch is replaced by a single `Array.Clear`, which writes +0.0, the same bits as the literal `0`. Tiny gain (unmeasured).

## 2. Risks

None. Every change keeps:
- the iteration order and strict-improvement tie-breaking;
- the double arithmetic: no reciprocal, and no reordering of additions or divisions;
- the `(sbyte)` mode casts, applied once at build time instead of at each write;
- all visible types and signatures.

The SPFA edge loop still re-reads `cur[u]` on every edge. This preserves the current behaviour if a self-loop edge ever lowers `cur[u]` in the middle of the loop.

## 3. Optimised file

```csharp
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
        // Search buffers belong to one worker. Graph topology is immutable
        // after construction and each source writes exclusively to its own row.
        sealed class Workspace
        {
            internal readonly int[] Active;
            internal readonly bool[] Queued;
            internal readonly uint[] Changed;
            internal readonly double[] First,Second;
            internal double[] Departures=Array.Empty<double>();
            internal Workspace(int size)
            {
                Active=new int[size];Queued=new bool[size];Changed=new uint[(size+31)/32];
                First=new double[size];Second=new double[size];
            }
        }
        readonly Workspace serial;
        Workspace[] workers;

        // Scheduled trade and investment searches each own a separate set of
        // blocks. Standalone queries never borrow a campaign's matrices.
        internal sealed class RouteStorage
        {
            internal NativeFreight.Planner.Cells Freight;
            internal NativeTraders.InventoryScratch Inventory;
            internal readonly Dictionary<(int,int,int,int),TradeRow> ByKey=new();
            internal readonly List<(TradeRow Route,int WasKept)> Changes=new();
            readonly Dictionary<int,Row[]> blocks=new Dictionary<int,Row[]>();
            // Sources are snapshots scoped to one scheduled search. Reuse
            // only their storage. Reachability and all costs are recomputed.
            readonly List<List<(int Src,double Floor)>> columns=new();
            internal List<(int Src,double Floor)> Column(int index,int capacity)
            {
                if(index==columns.Count)columns.Add(new List<(int,double)>(capacity));
                var column=columns[index];
                column.Clear();
                return column;
            }
            int size;
            internal Row[] Begin(int kind,int states)
            {
                if(size!=states){blocks.Clear();columns.Clear();size=states;}
                if(!blocks.TryGetValue(kind,out var rows))
                    return blocks[kind]=new Row[(states+63)/64];
                foreach(var row in rows)
                {
                    if(row==null)continue;
                    Array.Clear(row.Ready,0,row.Ready.Length);
                    // Costs and floors are overwritten for every destination.
                    // Predecessors are only written for reachable states.
                    if(row.From==null)continue;
                    Array.Clear(row.From,0,row.From.Length);
                    Array.Clear(row.Leg,0,row.Leg.Length);
                    Array.Clear(row.Mode,0,row.Mode.Length);
                }
                return rows;
            }
        }

        sealed class Graph
        {
            public readonly int[] Start;
            // Structure-of-arrays edge storage: the relaxation loops stream
            // only To and Cost; Leg and Mode are touched on improvements.
            public readonly int[] To;
            public readonly double[] Cost;
            public readonly int[] Leg;
            public readonly sbyte[] Mode;
            public readonly Row[] Rows;
            public readonly double[][] Departure;
            public int[][] Ports;
            // Flattened Ports: zone z covers PortState[PortStart[z]..PortStart[z+1]).
            public int[] PortStart;
            public int[] PortState;
            public double[] Arrival;
            public bool Prepared;

            public Graph(List<Edge>[] lists,Row[] rows)
            {
                Departure=new double[lists.Length][];
                Rows = rows??new Row[(lists.Length+63)/64];
                Start = new int[lists.Length+1];
                for (int i=0;i<lists.Length;i++) Start[i+1]=Start[i]+lists[i].Count;
                int total=Start[lists.Length];
                To=new int[total]; Cost=new double[total]; Leg=new int[total]; Mode=new sbyte[total];
                for (int i=0;i<lists.Length;i++)
                {
                    var list=lists[i];
                    int k=Start[i];
                    for (int e=0;e<list.Count;e++,k++)
                    {
                        var edge=list[e];
                        To[k]=edge.To; Cost[k]=edge.Cost; Leg[k]=edge.Leg; Mode[k]=(sbyte)edge.Mode;
                    }
                }
            }
        }

        struct Edge
        {
            public int To, Leg, Mode;
            public double Cost;
        }

        internal sealed class Row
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

        readonly RouteStorage storage;
        int columnCount;
        public NativePaths(NativeWorld w, RouteCosts.Book book) : this(w,book,false) { }

        internal NativePaths(NativeWorld w, RouteCosts.Book book,bool costsOnly,RouteStorage storage=null)
        {
            this.costsOnly=costsOnly;
            this.storage=storage;
            var tables = NativeData.Tables(w.Data);
            units = RouteUnits.For(tables);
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
            serial=new Workspace(gold.Length);
            var transport = new TransportEdges(w, book, NativeRoutes.Ports(w));
            for (int g = 0; g < tables["goods"].Count; g++)
            {
                int kind = Kind(g);
                if (!graphs.ContainsKey(kind)) graphs.Add(kind, Read(transport,kind,storage));
            }
        }

        // Bulk, general and fine share the same unit multipliers.
        internal int Kind(int good) => units.ClassAt(good) < Local ? Bulk : units.ClassAt(good);

        Graph Read(TransportEdges transport,int kind,RouteStorage storage)
        {
            var graph = new List<Edge>[gold.Length];
            for (int i=0;i<graph.Length;i++) graph[i]=new List<Edge>();
            var ports = new List<(int state, bool steam, double arrival, double price, double par)>();
            transport.Visit(kind,(s,to,leg,cost,mode) =>
                graph[s].Add(new Edge { To=to, Leg=leg, Cost=cost, Mode=mode }),
                (s,steam,arrival,price,par) => ports.Add((s,steam,arrival,price,par)));
            var result=new Graph(graph,storage?.Begin(kind,graph.Length));
            // All ports in a zone have the same sailing time from a given source.
            // The only destination-specific term left is the inbound coast price.
            var groups=ports.GroupBy(p=>units.SailingZone(p.state))
                .Select(g=>g.Select(p=>p.state).ToArray()).ToArray();
            result.Ports=groups;
            var portStart=new int[groups.Length+1];
            for (int z=0;z<groups.Length;z++) portStart[z+1]=portStart[z]+groups[z].Length;
            var portState=new int[portStart[groups.Length]];
            for (int z=0;z<groups.Length;z++) Array.Copy(groups[z],0,portState,portStart[z],groups[z].Length);
            result.PortStart=portStart;
            result.PortState=portState;
            result.Arrival=new double[gold.Length];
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

        internal bool PrepareGood(int good)
        {
            var graph=graphs[Kind(good)];
            PrepareSources(graph);
            return graph.Prepared;
        }

        void PrepareSources(Graph graph)
        {
            if(graph.Prepared || gold.Length<256)return;
            int count=Math.Min(8,Math.Min(graph.Rows.Length,Math.Max(1,Environment.ProcessorCount/2)));
            if(count<2)return;
            if(workers==null)
            {
                workers=new Workspace[count];
                workers[0]=serial;
                for(int i=1;i<count;i++)workers[i]=new Workspace(gold.Length);
            }
            // A destination column visits every source. Split whole blocks so
            // no two workers initialize the same lazy row storage.
            System.Threading.Tasks.Parallel.For(0,count,worker=>
            {
                for(int block=worker;block<graph.Rows.Length;block+=count)
                {
                    int end=Math.Min(gold.Length,(block+1)*64);
                    for(int src=block*64;src<end;src++)Solve(graph,src,workers[worker]);
                }
            });
            graph.Prepared=true;
        }

        Row Solve(int good,int src)=>Solve(graphs[Kind(good)],src,serial);

        // Index of the single set bit after multiplication by the de Bruijn
        // constant. Unity's runtime lacks BitOperations.TrailingZeroCount.
        static readonly byte[] BitIndex={
            0,1,28,2,29,14,24,3,30,22,20,15,25,17,4,8,
            31,27,13,23,21,19,16,7,26,12,18,6,11,5,10,9
        };

        Row Solve(Graph graph,int src,Workspace workspace)
        {
            int n=gold.Length;
            // Lazy blocks keep sparse forecast queries from allocating a full matrix.
            int first=src & ~63, offset=(src-first)*n;
            var row=graph.Rows[src/64] ??= new Row(Math.Min(64,n-first)*n,costsOnly);
            if (row.Ready[src-first]) return row;
            bool only=costsOnly;
            var start = graph.Start;
            var to = graph.To;
            var edgeCost = graph.Cost;
            var edgeLeg = graph.Leg;
            var edgeMode = graph.Mode;
            var departure = graph.Departure;
            var portStart = graph.PortStart;
            var portState = graph.PortState;
            var arrival = graph.Arrival;
            var from = row.From;
            var legOut = row.Leg;
            var modeOut = row.Mode;
            int zones=graph.Ports.Length;
            if(workspace.Departures.Length<zones)
                workspace.Departures=new double[zones];
            var best=workspace.Departures;
            var active=workspace.Active;
            var queued=workspace.Queued;
            // Only indices below this graph's zone count are ever read.
            Array.Fill(best,Inf,0,zones);
            var cur = workspace.First;
            Array.Fill(cur, Inf);
            var next = workspace.Second;
            Array.Fill(next,Inf);
            var changed=workspace.Changed;
            int count = 1;
            active[0] = src;
            next[src]=cur[src]=0;
            const sbyte SeaMode=(sbyte)Sea;
            for (int round = 0; round < Limit && count > 0; round++)
            {
                for (int i=0;i<count;i++)
                {
                    int u=active[i];
                    double baseCost=cur[u];
                    int end=start[u+1];
                    for (int j=start[u];j<end;j++)
                    {
                        int v = to[j];
                        double cost = baseCost + edgeCost[j];
                        if (!(cost < next[v])) continue;
                        next[v] = cost;
                        changed[v>>5]|=1u<<(v&31);
                        if (only) continue;
                        from[offset+v] = u;
                        legOut[offset+v] = edgeLeg[j];
                        modeOut[offset+v] = edgeMode[j];
                    }
                    var depart=departure[u];
                    if (depart==null) continue;
                    for (int z=0;z<depart.Length;z++)
                    {
                        // Strict improvement preserves the first predecessor on ties.
                        // A prior departure already considered every port except its
                        // own origin, whose existing cost is lower than a round trip.
                        double outbound=baseCost+depart[z];
                        if (!(outbound<best[z])) continue;
                        best[z]=outbound;
                        for (int k=portStart[z],ke=portStart[z+1];k<ke;k++)
                        {
                            int v=portState[k];
                            if (u==v) continue;
                            double cost=outbound+arrival[v];
                            if (!(cost<next[v])) continue;
                            next[v]=cost;
                            changed[v>>5]|=1u<<(v&31);
                            if (only) continue;
                            from[offset+v]=u;
                            legOut[offset+v]=-1;
                            modeOut[offset+v]=SeaMode;
                        }
                    }
                }
                count=0;
                // Publish only strict improvements after the complete round.
                // Increasing block and bit order preserves the tie-break order.
                for(int block=0;block<changed.Length;block++)
                {
                    uint bits=changed[block];
                    if(bits==0)continue;
                    changed[block]=0;
                    while(bits!=0)
                    {
                        uint lowest=bits & unchecked(0u-bits);
                        int v=(block<<5)+BitIndex[unchecked(lowest*0x077CB531u)>>27];
                        active[count++]=v;
                        cur[v]=next[v];
                        bits&=bits-1;
                    }
                }
            }
            var rowCost=row.Cost;
            for (int v = 0; v < n; v++) rowCost[offset+v] = cur[v] / gold[v];

            if (only) { row.Ready[src-first]=true; return row; }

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
                int end=start[u+1];
                for (int j=start[u];j<end;j++)
                {
                    int v = to[j];
                    double cost = cur[u] + edgeCost[j];
                    if (!(cost < cur[v])) continue;
                    cur[v] = cost;
                    if (!queued[v]) { active[tail]=v; if (++tail==n) tail=0; count++; queued[v] = true; }
                }
                var depart=departure[u];
                if (depart==null) continue;
                // The port loop skips u, so cur[u] is constant across it.
                double cu=cur[u];
                for (int z=0;z<depart.Length;z++)
                {
                    double outbound=cu+depart[z];
                    if (!(outbound<best[z])) continue;
                    best[z]=outbound;
                    for (int k=portStart[z],ke=portStart[z+1];k<ke;k++)
                    {
                        int v=portState[k];
                        if (u==v) continue;
                        double cost=outbound+arrival[v];
                        if (!(cost<cur[v])) continue;
                        cur[v]=cost;
                        if (!queued[v]) { active[tail]=v; if (++tail==n) tail=0; count++; queued[v]=true; }
                    }
                }
            }
            var floor=row.Floor;
            if (unsafeFloor) Array.Clear(floor,offset,n);
            else for (int v = 0; v < n; v++) floor[offset+v] = cur[v] / gold[v];
            row.Ready[src-first]=true;
            return row;
        }

        internal List<(int Src,double Floor)> Sources(int good,int destination)
        {
            var graph=graphs[Kind(good)];
            PrepareSources(graph);
            int n=gold.Length;
            var result=storage?.Column(columnCount++,n)??new List<(int,double)>(n);
            for(int src=0;src<n;src++)
            {
                if(src==destination){result.Add((src,0));continue;}
                var row=graph.Prepared ? graph.Rows[src/64] : Solve(graph,src,serial);
                int cell=(src&63)*n+destination;
                if(!double.IsPositiveInfinity(row.Cost[cell]))result.Add((src,row.Floor[cell]));
            }
            return result;
        }

        public double Floor(int good, int src, int dst) => Solve(good, src).Floor[(src&63)*gold.Length+dst];
        internal ReadOnlySpan<double> CostsFrom(int good,int src) => Solve(good,src).Cost.AsSpan((src&63)*gold.Length,gold.Length);
        public double Cost(int good, int src, int dst) => Solve(good, src).Cost[(src&63)*gold.Length+dst];

        public Route Path(int good, int src, int dst) => Path(good,src,dst,null);

        // Only transient, uncommitted offers supply a reusable route.
        internal Route Path(int good, int src, int dst, Route spare)
        {
            var row = Solve(good, src);
            if (row.Cost[(src&63)*gold.Length+dst] == Inf) return null;
            int offset=(src&63)*gold.Length;
            int land=0, count=0, steps=0;
            // The predecessor chain is frozen. Count coastal transfers before
            // allocating so we can write straight into the final route arrays.
            for(int v=dst;v!=src;v=row.From[offset+v])
            {
                if(++count>gold.Length)throw new InvalidDataException("Freight path loop");
                if(row.Mode[offset+v]==Sea)steps+=3;
                else
                {
                    if(++land>Limit)return null;
                    steps++;
                }
            }
            var path=spare??new Route();
            path.Good=good;
            path.Sea=null;
            if(path.Legs.Length!=steps)
            {
                path.Legs=steps==0?Array.Empty<int>():new int[steps];
                path.Modes=steps==0?Array.Empty<int>():new int[steps];
                path.Dir=steps==0?Array.Empty<int>():new int[steps];
            }
            var legs=path.Legs;
            var modes=path.Modes;
            var dir=path.Dir;
            for(int v=dst;v!=src;v=row.From[offset+v])
            {
                int u=row.From[offset+v],mode=row.Mode[offset+v];
                if(mode==Sea)
                {
                    steps-=3;
                    legs[steps]=u; legs[steps+1]=-1; legs[steps+2]=v;
                    modes[steps]=Coast; modes[steps+1]=Sea; modes[steps+2]=Coast;
                    dir[steps]=dir[steps+1]=dir[steps+2]=0;
                }
                else
                {
                    int leg=row.Leg[offset+v];
                    legs[--steps]=leg;
                    modes[steps]=mode;
                    dir[steps]=units.GetLeg(leg).From==u?1:-1;
                }
            }
            return path;
        }
    }
}
```