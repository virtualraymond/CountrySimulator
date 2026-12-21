using System;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;
using Route = Ledger.Simulation.RouteUnits.Route;
using Voyage = Ledger.Simulation.RouteUnits.Voyage;
using Quote = Ledger.Simulation.RouteCosts.Breakdown;

namespace Ledger.Simulation
{
    public static partial class NativeRoutes
    {
        const int KeepCount = 3;
        static double Cut(double bound) => bound * (1 - 1e-9);

        internal static bool MissingPort(Route path,bool[] shipping)
        {
            if(shipping==null)return false;
            for(int i=0;i<path.Modes.Length;i++)
                if(path.Modes[i]==RouteUnits.Coast && !shipping[path.Legs[i]])return true;
            return false;
        }

        internal static bool Active(TradeRow r) => r.Shipped>0 || (!r.Shipped.HasValue && r.Seed>0) || r.Waiting>0 ||
            r.Arrived>0 || r.SeedWeeks>0 || r.Guaranteed>=0;

        // One focus slot per sweep across all stocked sources and reachable
        // regions. Price leaders and actual incumbents compete independently.
        internal static int Focus(int count,int week) => count>0 ? week/4%count : -1;

        sealed class Candidate
        {
            public int Src, Dst, Nation;
            public Route Path;
            public Quote Cost;
        }

        static int Compare(Candidate a, Candidate b)
        {
            int price = a.Cost.Landed.CompareTo(b.Cost.Landed);
            return price != 0 ? price : a.Src.CompareTo(b.Src);
        }

        // The save already persists the week. Each destination returns once per four
        // weeks, so its cursor must advance by sweep, independent of the slice.
        internal static bool Explore(int index,int count,int week,int states)
        {
            if(states<=16 || count<=KeepCount) return true;
            int start=(int)((long)(week/4)*KeepCount%count);
            return (index-start+count)%count<KeepCount;
        }

        // Most searches stop after a prefix. Use the original tuple comparison
        // (double bound, then ascending state) even when trimming the heap.
        sealed class OfferHeap
        {
            readonly (double Bound,int Src)[] entries;
            int count;

            public OfferHeap(int states) => entries = new (double,int)[states];
            public void Reset() => count = 0;
            public void Add(double bound,int src) => entries[count++] = (bound,src);

            void Sink(int i)
            {
                var item = entries[i];
                for (int child = 2*i+1; child < count; child = 2*i+1)
                {
                    if (child+1 < count && entries[child+1].CompareTo(entries[child]) < 0) child++;
                    if (entries[child].CompareTo(item) >= 0) break;
                    entries[i] = entries[child];
                    i = child;
                }
                entries[i] = item;
            }

            public void Build()
            {
                for (int i = count/2-1; i >= 0; i--) Sink(i);
            }

            public bool Pop(out double bound,out int src)
            {
                if (count == 0) { bound = 0; src = 0; return false; }
                (bound,src) = entries[0];
                entries[0] = entries[--count];
                if (count > 0) Sink(0);
                return true;
            }

        }

        static string ClosedLandLeg(byte[] closed,Route path)
        {
            if(closed!=null)
                for(int i=0;i<path.Legs.Length;i++)
                {
                    int leg=path.Legs[i];
                    if(path.Modes[i]<=RouteUnits.Rail && (uint)leg<closed.Length && closed[leg]!=0)
                        return "closed_leg";
                }
            return null;
        }

        public static void Run(NativeWorld w, JArray reasons, JObject scratch) => Run(w,reasons,scratch,null);

        internal static void Run(NativeWorld w,JArray reasons,JObject scratch,RouteCosts.Book pricing)
        {
            using var routeScope = TradeRows.Open(w);
            var t = NativeData.Tables(w.Data);
            var trade = (JObject)w.State["trade"];
            int states = t["states"].Count, goods = t["goods"].Count;
            int week = Scalar.Integer(w.State["week"]), slice = ((week % 4) + 4) % 4;
            int stride = Math.Max(1, Math.Min(4, (states + 15) / 16));
            if (stride==1) slice=0;
            if (slice >= stride) return;
            var prior = TradeRows.Get(w);
            bool all = stride == 1 || (week == 0 && prior.Count == 0);
            bool InSlice(int dst) => all || (dst < 0 ? ~dst : dst) % stride == slice;
            int expected = all ? prior.Count : prior.Count / stride;
            var byKey=w.RouteBuffers?.ByKey??new Dictionary<(int,int,int,int),TradeRow>(expected);
            var changed=w.RouteBuffers?.Changes??new List<(TradeRow Route,int WasKept)>(expected);
            byKey.Clear();
            changed.Clear();
            var routes=prior;
            // Stable compaction leaves unread rows untouched and keeps ties in
            // the same encounter order used for search and notifications.
            int write=0;
            for(int read=0;read<prior.Count;read++)
            {
                var old=prior[read];
                bool active = InSlice(old.Dst);
                if (active && old.Kept == 0 && !Active(old)) continue;
                if(write!=read)routes[write]=old;
                write++;
                if (!active) continue;
                byKey[(old.Nation,old.Src,old.Dst,old.Good)] = old;
                changed.Add((old, old.Kept));
                old.Kept = 0;
            }

            if(write<routes.Count)routes.RemoveRange(write,routes.Count-write);
            var graph = RouteUnits.For(t);
            var book = pricing ?? Book(w);
            var costs = new RouteCosts(t, graph, book);
            var closed = Values<byte>(w, (w.State["legs"] as JObject)?["closed"]);
            var policy=new Tariffs.Policy(t,trade["overrides"],trade["exceptions"]);
            bool Blocked(int src, int dst, Route path) =>
                policy.Block(costs.NationOfEnd(src),costs.NationOfEnd(dst),src,path.Good)!=null ||
                ClosedLandLeg(closed,path)!=null;
            double Price(int dst, int g) => dst >= 0 ? book.Expected[dst * goods + g] : Bid(w, ~dst, g);

            bool Keep(int n, int src, int dst, Route path, Quote cost)
            {
                var key = (n,src,dst,path.Good);
                if (!byKey.TryGetValue(key, out var row))
                {
                    row = new TradeRow { Key=Key(t,n,src,dst,path.Good), Nation=n, Good=path.Good,
                        Src=src, Dst=dst, Guaranteed=-1, Noted=0 };
                    if (dst < 0) row.Avg52 = 0;
                    byKey.Add(key,row);
                    routes.Add(row);
                    changed.Add((row,0));
                }
                // Planned units depend only on immutable path data. Keep them
                // when the search returns the same trip. UnitsOf also checks
                // the active map, freight policy and steam at every port.
                var priorPath=row.Path;
                if(priorPath!=null && priorPath.Good==path.Good &&
                    (priorPath.Sea==path.Sea || (priorPath.Sea!=null && path.Sea!=null &&
                    priorPath.Sea.Port==path.Sea.Port && priorPath.Sea.Region==path.Sea.Region &&
                    priorPath.Sea.SailWeeks==path.Sea.SailWeeks && priorPath.Sea.Steam==path.Sea.Steam)) &&
                    priorPath.Legs.AsSpan().SequenceEqual(path.Legs) && priorPath.Dir.AsSpan().SequenceEqual(path.Dir) &&
                    priorPath.Modes.AsSpan().SequenceEqual(path.Modes))
                    priorPath.LegMode=null;
                else
                {
                    row.Path=new Route { Good=path.Good,Legs=path.Legs,Dir=path.Dir,Modes=path.Modes,
                        Sea=path.Sea };
                }
                int size=path.Legs.Length + (path.Sea != null ? 1 : 0);
                if (row.Fill?.Length==size) Array.Clear(row.Fill,0,size);
                else row.Fill=new double[size];
                row.Kept = 1;
                StoreCosts(row,cost,Price(dst,path.Good));
                return priorPath!=row.Path;
            }

            var ports = SeaPorts(w,t,book);
            if (Scalar.OptionalFlag(trade["network"]) == true && !ports.Any(p => p.Count != 0))
            {
                NativeRelay.Run(w,scratch,byKey.Values.ToDictionary(r=>r.Key),(n,s,d,p,q)=>Keep(n,s,d,p,q),book);
                scratch.Remove("offers");
            }
            else
            {
                // Only pre-existing flow affects the margin exception. Preserve signed
                // overseas endpoints and the original string keys for orders and saves.
                // Keep only changes prices, paths and flags. New rows start
                // with zero flow, so the route index also answers this query.
                bool Flowing(int n,int src,int dst,int g) =>
                    byKey.TryGetValue((n,src,dst,g),out var route) && Active(route);
                var paths = new NativePaths(w,book,false,w.RouteBuffers);
                var bounds = new OfferHeap(states);
                // A path class shares the same frozen graph across goods. Include
                // the destination for local port exports, but skip it on imports.
                var columns = new Dictionary<(int,int),List<(int Src,double Floor)>>();
                List<(int Src,double Floor)> Sources(int good,int dst)
                {
                    var key = (paths.Kind(good),dst);
                    if (columns.TryGetValue(key,out var column)) return column;
                    column=paths.Sources(good,dst);
                    columns.Add(key,column);
                    return column;
                }
                var shelf = w.Column<double>(scratch["inventory"]["shelf"]??scratch["inventory"]["spare"]);
                var frontier=new int[states+ports.Length];
                NativePaths surface=null;
                bool[] shippingOpen=null;
                if(!book.Free && scratch.Annotation<ProductionPlan>()!=null)
                {
                    shippingOpen=new bool[states];
                    foreach(var (state,port) in Transport(w).Ports)
                        if(Open(port)>0 && BuildingMetrics.Read(port,BuildingMetrics.Field.Run)>0)
                            shippingOpen[state]=true;
                }
                long deferred=0,inspected=0,selected=0,selectedFallbacks=0;
                double deferredGap=0;
                int staticDelay=0;
                var gap = w.Column<double>(scratch["inventory"]["gap"]);
                int Law(int n) => book.Law?[n] ?? 0;
                int Level(int n,int g,sbyte[] levels) => levels != null ? levels[n*goods+g] : Law(n) == 0 ? 0 : 1;
                double Subsidy(int n,int g) => Tariffs.SubsidyRate(n,Level(n,g,book.ExportLevel));
                // Offers survive only until this destination is ranked. The quote
                // is a value, so every offer can use the same transient step buffer.
                var steps=new RouteUnits.Steps();
                var offers=new List<Candidate>();
                int used=0;
                Candidate Offer(int n,int src,int dst,int g,Voyage sea = null)
                {
                    int a = src < 0 ? sea.Port : src, b = dst < 0 ? sea.Port : dst;
                    if(used==offers.Count)offers.Add(new Candidate());
                    var offer=offers[used];
                    var path = a == b ? new Route { Good = g } : paths.Path(g,a,b,offer.Path);
                    if (path == null) return null;
                    // A failed sea/rail itinerary gets a fresh surface-only quote.
                    // Keep the stable route key and replace the whole itinerary,
                    // never count the two paths as independent destination needs.
                    if(sea==null && graph.ClassAt(g)!=RouteUnits.Self && (MissingPort(path,shippingOpen) ||
                        byKey.TryGetValue((n,src,dst,g),out var previous) &&
                        previous.FreightWait>0 && (Array.IndexOf(path.Modes,RouteUnits.Sea)>=0 ||
                        Array.IndexOf(path.Modes,RouteUnits.Rail)>=0)))
                    {
                        surface??=new NativePaths(w,book,false,surfaceOnly:true);
                        var other=surface.Path(g,a,b);
                        if(other!=null && !Blocked(src,dst,other))
                        {
                            var alternate=costs.Quote(n,src,dst,other,graph.StepUnitsNow(other,book.Steam,book.Free,steps));
                            if(alternate.Landed<Price(dst,g))path=other;
                        }
                    }
                    path.Sea=sea;
                    used++;
                    offer.Nation=n; offer.Src=src; offer.Dst=dst; offer.Path=path;
                    offer.Cost=costs.Quote(n,src,dst,path,graph.StepUnitsNow(path,book.Steam,book.Free,steps));
                    return offer;
                }
                bool Worth(Candidate c,double price) => c != null && (c.Cost.Landed < price ||
                    c.Cost.CostUnit < price && Flowing(c.Nation,c.Src,c.Dst,c.Path.Good)) && !Blocked(c.Src,c.Dst,c.Path);
                void Commit(Candidate c)
                {
                    var path=c.Path;
                    // A retained path owns its arrays through later weeks and
                    // save captures. Never lend them to a subsequent offer.
                    if(Keep(c.Nation,c.Src,c.Dst,path,c.Cost))
                        c.Path=null;
                }
                // Currency rates are fixed for the search. For a given good,
                // every destination in a country uses the same trade policy.
                // Keep the original order of all floating point operations.
                int countries=t["nations"].Count;
                var exchange=new double[countries][];
                var multiplier=new double[countries][];
                var priced=new int[countries][];
                for(int dn=0;dn<countries;dn++)
                {
                    var rates=exchange[dn]=new double[countries];
                    multiplier[dn]=new double[countries];
                    priced[dn]=new int[countries];
                    for(int sn=0;sn<countries;sn++)rates[sn]=Tariffs.FxRate(book.Par,sn,dn);
                }
                var ordering=Comparer<Candidate>.Create(Compare);
                var top=new List<Candidate>();
                var exports=new List<Candidate>();
                var seen=new HashSet<int>();
                var sourcePrice=new double[states];
                var subsidy=new double[countries];
                for (int g = 0; g < goods; g++)
                {
                    if (graph.ClassAt(g) == RouteUnits.Local) continue;
                    for(int s=0;s<states;s++)sourcePrice[s]=book.Expected[s*goods+g];
                    for(int n=0;n<countries;n++)subsidy[n]=Subsidy(n,g);
                    for (int d = 0; d < states; d++)
                    {
                        if (!InSlice(d)) continue;
                        int dn = book.Nation[d];
                        var rates=exchange[dn];
                        var factors=multiplier[dn];
                        var stamps=priced[dn];
                        double pd=sourcePrice[d];
                        bool plain = !book.Free && book.TradeAdvantage[dn] == 0;
                        top.Clear(); used=0;
                        for (int r = 0; r < ports.Length; r++)
                        {
                            if (double.IsPositiveInfinity(costs.SourcePrice(~r,g))) continue;
                            Candidate best = null;
                            foreach (var port in ports[r])
                            {
                                var c = Offer(dn,~r,d,g,port);
                                if (Worth(c,pd) && (best == null || c.Cost.Landed < best.Cost.Landed)) best = c;
                            }
                            if (Worth(best,pd)) top.Add(best);
                        }
                        top.Sort(ordering);
                        seen.Clear();
                        int eligible=0;
                        bounds.Reset();
                        double subvention=Tariffs.ImportSubventionRate(dn,Law(dn),Level(dn,g,book.ImportLevel));
                        double bulk=graph.BulkAt(g);
                        foreach (var (s,floor) in Sources(g,d))
                        {
                            if (s == d) continue;
                            int sn = book.Nation[s];
                            double x = sourcePrice[s] * rates[sn];
                            double cut = sn == dn ? 0 : subvention;
                            if (double.IsPositiveInfinity(floor)) continue;
                            double shipping = bulk * floor;
                            double minimum = (x * (1 - (sn == dn ? 0 : subsidy[sn])) + shipping) * (1-cut);
                            if (Cut(minimum) >= pd) continue;
                            if (plain)
                            {
                                if (sn != dn)
                                {
                                    if(stamps[sn]!=g+1)
                                    {
                                        double duty=costs.ImportTariff(dn,sn,g);
                                        double export=Tariffs.ExportTariffRate(sn,Law(sn),Level(sn,g,book.ExportLevel));
                                        factors[sn]=(1+duty-cut)/(1-Tariffs.ExchangeFee)+export-subsidy[sn];
                                        stamps[sn]=g+1;
                                    }
                                    minimum=x*factors[sn]+shipping*(1-cut);
                                }
                                if (Cut(minimum) >= pd || (Cut(minimum + RouteCosts.MinimumMargin*x) >= pd && !Flowing(dn,s,d,g))) continue;
                            }
                            if(shelf[s*goods+g]>0)frontier[eligible++]=s;
                            bounds.Add(minimum + RouteCosts.MinimumMargin*x,s);
                        }
                        // Neither shelf stock nor estimated production guarantees delivery.
                        // Retain the price leaders plus an independent window in source order.
                        int available=eligible;
                        foreach(var c in top)frontier[available++]=c.Src;
                        int reviewed=0;
                        void Inspect(int source)
                        {
                            if(!seen.Add(source))return;
                            if(shelf[source*goods+g]>0)reviewed++;
                            var candidate=Offer(dn,source,d,g);
                            if(Worth(candidate,pd))top.Insert(~top.BinarySearch(candidate,ordering),candidate);
                        }
                        for(int i=0;i<eligible;i++)
                            if(Explore(i,eligible,week,states))Inspect(frontier[i]);
                        bounds.Build();
                        while(bounds.Pop(out double bound,out int source))
                        {
                            if(states>16 && top.Count>=KeepCount && Cut(bound)>top[KeepCount-1].Cost.Landed)break;
                            Inspect(source);
                        }
                        // Remove leaders and active incumbents BEFORE rotating.
                        // A cheap but blocked leader cannot consume the fallback slot.
                        int alternatives=0;
                        if(states>16)
                        {
                            for(int i=0;i<available;i++)
                            {
                                int src=frontier[i];
                                bool leader=false;
                                for(int j=0;j<KeepCount && j<top.Count;j++)
                                    if(top[j].Src==src){leader=true;break;}
                                if(!leader && !Flowing(dn,src,d,g))frontier[alternatives++]=src;
                            }
                        }
                        int focus=Focus(alternatives,week);
                        int fallback=int.MinValue;
                        for(int i=0;i<KeepCount && i<alternatives && fallback==int.MinValue;i++)
                        {
                            int src=frontier[(focus+i)%alternatives];
                            if(src>=0)Inspect(src);
                            for(int j=KeepCount;j<top.Count;j++)
                                if(top[j].Src==src){fallback=src;break;}
                        }
                        long before=deferred;
                        deferred+=eligible-reviewed;
                        inspected+=seen.Count+available-eligible;
                        for(int i=0;i<top.Count;i++)
                        {
                            var c=top[i];
                            if(states<=16 || i<KeepCount || c.Src==fallback)
                            {
                                Commit(c);
                                selected++;
                                if(c.Src==fallback)selectedFallbacks++;
                            }
                            else if(!Flowing(dn,c.Src,d,g))deferred++;
                        }
                        if(deferred>before)
                        {
                            deferredGap+=Math.Max(0,gap[d*goods+g]);
                            staticDelay=Math.Max(staticDelay,4*Math.Max(0,alternatives-1));
                        }
                    }
                    for (int r = 0; r < ports.Length; r++)
                    {
                        double bid = Price(~r,g);
                        if (!InSlice(~r) || bid <= 0) continue;
                        exports.Clear(); used=0;
                        foreach (var port in ports[r])
                        {
                            // The browser ranks sources by a lower bound in gold. Even
                            // with free freight the bound includes the port's sea cost,
                            // so scanning every quote can select a different supplier.
                            int p = port.Port;
                            double par = book.Par?[book.Nation[p]] ?? 1;
                            double units = graph.SeaUnitsOf(g,port);
                            double sea = units > 0 ? units * costs.ServicePrice(p,RouteUnits.Sea) * par : 0;
                            double minimum = double.PositiveInfinity;
                            bounds.Reset();
                            foreach (var (s,floor) in Sources(g,p))
                            {
                                int sn = book.Nation[s];
                                double x = sourcePrice[s] * (book.Par?[sn] ?? 1);
                                double bound = x * (1 - subsidy[sn]) + sea +
                                    (s == p ? 0 : graph.BulkAt(g) * floor * par);
                                bounds.Add(bound + RouteCosts.MinimumMargin*x,s);
                                minimum = Math.Min(minimum,bound);
                            }
                            if (Cut(minimum) >= bid) continue;
                            bounds.Build();
                            Candidate best = null;
                            while (bounds.Pop(out double bound,out int s))
                            {
                                if (best != null && Cut(bound) > best.Cost.Landed) break;
                                var c = Offer(book.Nation[s],s,~r,g,port);
                                if (Worth(c,bid) && (best == null || Compare(c,best) < 0)) best = c;
                            }
                            if (Worth(best,bid)) exports.Add(best);
                        }
                        seen.Clear();
                        foreach (var c in exports.OrderBy(c => c.Cost.Landed).ThenBy(c => c.Src))
                            if (seen.Add(c.Src)) Commit(c);
                    }
                }
                if(w.FreightAudit!=null)w.FreightAudit.Result["search"]=new JObject {
                    ["inspectedSources"]=inspected,["selectedSources"]=selected,["selectedFallbacks"]=selectedFallbacks,
                    ["deferred"]=deferred,["maxStaticDelayWeeks"]=staticDelay,["destinationGap"]=deferredGap };
            }

            foreach (var (row,wasKept) in changed)
            {
                int n = row.Nation, g = row.Good, src = row.Src, dst = row.Dst;
                // A desired order can stay positive forever behind a missing
                // carrier. Only movement, owned cargo or a protected commitment
                // justifies retaining it outside this sweep's discovery window.
                if(row.Kept==0 && !Active(row)) row.Flow=0;
                if (row.Kept == 0 && Active(row))
                {
                    var path = row.Path;
                    if (!Blocked(src,dst,path))
                    {
                        var quote = costs.Quote(n,src,dst,path);
                        if (Price(dst,g) >= quote.CostUnit)
                        {
                            row.Kept = 1;
                            StoreCosts(row,quote,Price(dst,g));
                        }
                    }
                }
                if (wasKept == row.Kept) continue;
                double fx = Tariffs.FxRate(book.Par,costs.NationOfEnd(src),costs.NationOfEnd(dst));
                double price=row.SrcPrice;
                new ReportEvent {
                    Kind="trade", Actor=Scalar.Text(t["nations"][n]["id"]), Act=row.Kept!=0 ? "route" : "drop",
                    Target="good", Item=Scalar.Text(t["goods"][g]["id"]), From=End(t,src), To=End(t,dst),
                    Amount=row.Landed, A=price, B=row.CostUnit-price*fx,
                    C=row.Tariff, D=fx, E=row.Margin
                }.Emit(reasons);
            }
            byKey.Clear();
            changed.Clear();
        }

        static List<Voyage>[] SeaPorts(NativeWorld w,GameTables t,RouteCosts.Book book)
        {
            if (!t.Has("overseas_regions") || !((w.State["continent"] as JObject)?["overseas"] is JObject ocean))
                return Array.Empty<List<Voyage>>();
            int count = w.Column<double>(ocean["purse"]).Length;
            var ports = Enumerable.Range(0,count).Select(_ => new List<Voyage>()).ToArray();
            var recipes = Recipes.Shared(t);
            int shipping = recipes.ServiceIndex("shipping");
            if (shipping < 0) return ports;
            var levels = new double[book.Nation.Length];
            foreach (JObject building in w.State["buildings"])
                if (recipes.ForBuilding(building).Outputs.Any(o => o.IsService && o.Index == shipping))
                    levels[Scalar.Integer(building["state"])] += Open(building);
            for (int s = 0; s < levels.Length; s++)
            {
                string zone = Scalar.Text(t["states"][s]["seaZone"]);
                if (levels[s] <= 0 || string.IsNullOrEmpty(zone)) continue;
                for (int r = 0; r < count; r++)
                    if (Scalar.OptionalReal(t["overseas_regions"][r]["sailWeeks"]?[zone]) is double weeks)
                        ports[r].Add(new Voyage { Port = s, Region = r, SailWeeks = weeks, Steam = book.Steam[s] != 0 });
            }
            return ports;
        }
    }
}
