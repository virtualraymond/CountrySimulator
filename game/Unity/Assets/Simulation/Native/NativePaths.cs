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

        internal sealed class SourceColumn
        {
            internal readonly int[] Src;
            internal readonly double[] Floor;
            internal int Count;
            internal SourceColumn(int capacity)
            {
                Src=new int[capacity];
                Floor=new double[capacity];
            }
        }

        // Scheduled trade and investment searches each own a separate set of
        // blocks. Standalone queries never borrow a campaign's matrices.
        internal sealed class RouteStorage
        {
            internal NativeFreight.Planner.Cells Freight;
            internal double[] BoughtVolume;
            internal List<TradeRow>[] Pending;
            internal NativeRoutes.Factors[] Factors;
            internal NativeTraders.InventoryScratch Inventory;
            internal readonly Dictionary<ulong,TradeRow> ByKey=new();
            internal readonly List<(TradeRow Route,int WasKept)> Changes=new();
            readonly Dictionary<int,Row[]> blocks=new Dictionary<int,Row[]>();
            // Sources are snapshots scoped to one scheduled search. Reuse
            // only their storage. Reachability and all costs are recomputed.
            readonly List<SourceColumn> columns=new();
            internal readonly List<(int Kind,int Dst,SourceColumn Column)> Requests=new();
            internal SourceColumn Column(int index,int capacity)
            {
                if(index==columns.Count)columns.Add(new SourceColumn(capacity));
                var column=columns[index];
                column.Count=0;
                return column;
            }
            int size;
            internal Row[] Begin(int kind,int states)
            {
                if(size!=states){blocks.Clear();columns.Clear();Requests.Clear();size=states;}
                if(!blocks.TryGetValue(kind,out var rows))
                    return blocks[kind]=new Row[(states+63)/64];
                foreach(var row in rows)
                {
                    if(row==null)continue;
                    Array.Clear(row.Ready,0,row.Ready.Length);
                    // Costs and floors are overwritten for every destination.
                    // Predecessors are only written for reachable states.
                    // Solve replaces every cost. Each reachable non-source vertex
                    // gets all three predecessor fields on its first relaxation.
                    // Reconstruction checks cost and stops before reading the source.
                }
                return rows;
            }
        }

        sealed class Graph
        {
            public readonly int[] Start;
            public readonly Edge[] Edges;
            public readonly Row[] Rows;
            public readonly double[][] Departure;
            public int[][] Ports;
            public double[] Arrival;
            public bool Prepared;

            public Graph(List<Edge>[] lists,Row[] rows)
            {
                Departure=new double[lists.Length][];
                Rows = rows??new Row[(lists.Length+63)/64];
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
            var edges = graph.Edges;
            var start = graph.Start;
            if(workspace.Departures.Length<graph.Ports.Length)
                workspace.Departures=new double[graph.Ports.Length];
            var best=workspace.Departures;
            var active=workspace.Active;
            var queued=workspace.Queued;
            Array.Fill(best,Inf);
            var cur = workspace.First;
            Array.Fill(cur, Inf);
            var next = workspace.Second;
            Array.Fill(next,Inf);
            var changed=workspace.Changed;
            int count = 1;
            active[0] = src;
            next[src]=cur[src]=0;
            for (int round = 0; round < Limit && count > 0; round++)
            {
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
                        changed[v>>5]|=1u<<(v&31);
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
                            changed[v>>5]|=1u<<(v&31);
                            if (costsOnly) continue;
                            row.From[offset+v]=u;
                            row.Leg[offset+v]=-1;
                            row.Mode[offset+v]=(sbyte)Sea;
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
            for (int v = 0; v < n; v++) row.Cost[offset+v] = cur[v] / gold[v];

            if (costsOnly) { row.Ready[src-first]=true; return row; }

            if (unsafeFloor)
            {
                Array.Clear(row.Floor,offset,n);
                row.Ready[src-first]=true;
                return row;
            }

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
            for (int v = 0; v < n; v++) row.Floor[offset+v] = cur[v] / gold[v];
            row.Ready[src-first]=true;
            return row;
        }

        internal SourceColumn AllocateColumn() =>
            storage?.Column(columnCount++,gold.Length)??new SourceColumn(gold.Length);

        internal SourceColumn Sources(int good,int destination)
        {
            var graph=graphs[Kind(good)];
            PrepareSources(graph);
            var result=AllocateColumn();
            FillColumn(graph,destination,result);
            return result;
        }

        internal void FillColumns(List<(int Kind,int Dst,SourceColumn Column)> requests,int count)
        {
            if(requests.Count==0)return;
            bool prepared=true;
            var kinds=new HashSet<int>();
            foreach(var request in requests)
            {
                if(!kinds.Add(request.Kind))continue;
                var graph=graphs[request.Kind];
                PrepareSources(graph);
                prepared&=graph.Prepared;
            }
            count=prepared ? Math.Min(8,Math.Min(count,requests.Count)) : 1;
            void Fill(int worker)
            {
                for(int i=worker;i<requests.Count;i+=count)
                {
                    var request=requests[i];
                    FillColumn(graphs[request.Kind],request.Dst,request.Column);
                }
            }
            // An unprepared graph still needs the shared serial workspace.
            if(count==1)Fill(0);
            else System.Threading.Tasks.Parallel.For(0,count,Fill);
        }

        void FillColumn(Graph graph,int destination,SourceColumn result)
        {
            int n=gold.Length,count=0;
            var sources=result.Src;
            var floors=result.Floor;
            for(int src=0;src<n;src++)
            {
                double floor=0;
                if(src!=destination)
                {
                    var row=graph.Prepared ? graph.Rows[src/64] : Solve(graph,src,serial);
                    int cell=(src&63)*n+destination;
                    if(double.IsPositiveInfinity(row.Cost[cell]))continue;
                    floor=row.Floor[cell];
                }
                sources[count]=src;
                floors[count++]=floor;
            }
            result.Count=count;
        }

        public double Floor(int good, int src, int dst) => Solve(good, src).Floor[(src&63)*gold.Length+dst];
        internal ReadOnlySpan<double> CostsFrom(int good,int src) => Solve(good,src).Cost.AsSpan((src&63)*gold.Length,gold.Length);
        public double Cost(int good, int src, int dst) => Solve(good, src).Cost[(src&63)*gold.Length+dst];

        public Route Path(int good, int src, int dst) => Path(good,src,dst,null);

        // Only transient, uncommitted offers supply a reusable route.
        internal Route Path(int good, int src, int dst, Route spare, Route[] scratch=null, Route[] recycle=null)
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
            // Scratch routes are consumed immediately for pricing only.
            if(scratch!=null && steps<scratch.Length) spare=scratch[steps]??=new Route();
            // Ranking offers coexist until the destination is resolved. Unlike
            // immediate pricing scratch, remove the matching path on checkout.
            // Retain at most one displaced, uncommitted path per length.
            else if(recycle!=null && steps<recycle.Length && spare?.Legs.Length!=steps)
            {
                var match=recycle[steps];
                if(spare!=null && spare.Legs.Length<recycle.Length && recycle[spare.Legs.Length]==null)
                {
                    recycle[spare.Legs.Length]=spare;
                    spare=null;
                }
                if(match!=null)
                {
                    recycle[steps]=null;
                    spare=match;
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
