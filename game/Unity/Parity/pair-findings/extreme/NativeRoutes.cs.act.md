# NativeRoutes.cs (act)

- C# file: `Unity/Assets/Simulation/Native/NativeRoutes.cs`
- JavaScript reference: `core/trade/traders.js`
- Model: claude-opus-5-5 (high effort); 75063 tokens in, 16719 out, about $0.63
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## Changes

1. **Cached coverage index in the bound-pop loop** (algorithmic / hot path). `Covered(top, need)` used to rescan the whole sorted `top` list on every heap pop. Its result can only change when `top` changes, which happens only at `Insert`. It is now recomputed only after an insert, and the cached value is reused for `last` after the loop. The summation is unchanged: the same order and the same operands. Estimated 1.3–2× on the per-destination search loop (unmeasured).
2. **Specialised heap comparison** (hot path). `ValueTuple<double,int>.CompareTo` goes through generic `Comparer<T>.Default` on each element. That is slow on Mono. It is replaced by an inlined `double.CompareTo` followed by an int comparison. This is exactly the tuple's comparison semantics, NaN included. Estimated 1.5–3× on heap build, pop and sink (unmeasured).
3. **Region sell-price check hoisted out of the destination loop** (loop-invariant hoisting). `costs.SourcePrice(~r, g)` depends only on `(r, g)`. It was evaluated once per in-slice destination and is now evaluated once per good into a reused `bool[]`. Estimated 1.1–1.3× on the import loop when there are many regions (unmeasured).
4. **Export ranking without LINQ** (allocations). `exports.OrderBy(Landed).ThenBy(Src)` allocated a buffer, key arrays and delegates per region per good. It is replaced by an in-place stable insertion sort using `Compare`, which is the same key order, with ties left in encounter order as `OrderBy` does. Removes several allocations per region per good; roughly 1.05–1.2× on the export pass (unmeasured).
5. **Index loops and hoisted `graph.BulkAt(g)`** (hot path, enumerator removal). `foreach` over `List<…>` and source columns now uses indexed `for` loops. `BulkAt` is read once per good instead of per destination and per (port, source). Small constant-factor gain, about 1.02–1.1× (unmeasured).
6. **`SeaPorts` and `ports.Any` without LINQ or delegates** (allocations). `Enumerable.Range/Select/ToArray`, the per-building capturing `Outputs.Any` lambda and `ports.Any` are now plain loops. `t["overseas_regions"]` is read once. This is a one-off setup saving: negligible to about 1.05× (unmeasured).

## Risks

- Change 3 assumes `RouteCosts.SourcePrice` is a pure read of the book or region prices for the duration of `Run`. Neither `Quote` nor `Keep` modifies those prices. If it were impure, the hoist would change results; that cannot be confirmed from this file.
- Change 6 assumes the `GameTables` indexer `t["overseas_regions"]` is a pure lookup.
- All other changes keep the operation order and results identical: none.

```csharp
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

        sealed class Candidate
        {
            public int Src, Dst, Nation;
            public double Spare;
            public Route Path;
            public Quote Cost;
        }

        static int Compare(Candidate a, Candidate b)
        {
            int price = a.Cost.Landed.CompareTo(b.Cost.Landed);
            return price != 0 ? price : a.Src.CompareTo(b.Src);
        }

        static int Covered(List<Candidate> sorted, double gap)
        {
            double sum = 0;
            for (int i = 0; i < sorted.Count; i++)
            {
                sum += sorted[i].Spare;
                if (sum >= gap) return i;
            }
            return -1;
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

            // Same ordering as ValueTuple<double,int>.CompareTo (double.CompareTo, then int).
            static bool Less(in (double Bound,int Src) a, in (double Bound,int Src) b)
            {
                int c = a.Bound.CompareTo(b.Bound);
                return c < 0 || (c == 0 && a.Src < b.Src);
            }

            void Sink(int i)
            {
                var e = entries;
                int n = count;
                var item = e[i];
                for (int child = 2*i+1; child < n; child = 2*i+1)
                {
                    if (child+1 < n && Less(e[child+1], e[child])) child++;
                    if (!Less(e[child], item)) break;
                    e[i] = e[child];
                    i = child;
                }
                e[i] = item;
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

            public void KeepStocked(double[] spare,int goods,int good)
            {
                int retained = 0;
                for (int i = 0; i < count; i++)
                    if (spare[entries[i].Src*goods+good] != 0) entries[retained++] = entries[i];
                count = retained;
                Build();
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

        static bool AnyPort(List<Voyage>[] ports)
        {
            for (int i = 0; i < ports.Length; i++)
                if (ports[i].Count != 0) return true;
            return false;
        }

        public static void Run(NativeWorld w, JArray reasons, JObject scratch)
        {
            using var routeScope = TradeRows.Open(w);
            var t = NativeData.Tables(w.Data);
            var trade = (JObject)w.State["trade"];
            int states = t["states"].Count, goods = t["goods"].Count;
            int week = Scalar.Integer(w.State["week"]), slice = ((week % 4) + 4) % 4;
            int stride = Math.Max(1, Math.Min(4, (states + 15) / 16));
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
                if (active && old.Kept == 0 && !(old.Flow > 0 || old.Waiting > 0)) continue;
                if(write!=read)routes[write]=old;
                write++;
                if (!active) continue;
                byKey[(old.Nation,old.Src,old.Dst,old.Good)] = old;
                changed.Add((old, old.Kept));
                old.Kept = 0;
            }

            if(write<routes.Count)routes.RemoveRange(write,routes.Count-write);
            var graph = RouteUnits.For(t);
            var book = Book(w);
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
                        Sea=path.Sea,LegShare=priorPath?.LegShare };
                }
                int size=path.Legs.Length + (path.Sea != null ? 1 : 0);
                if (row.Fill?.Length==size) Array.Clear(row.Fill,0,size);
                else row.Fill=new double[size];
                row.Kept = 1;
                StoreCosts(row,cost,Price(dst,path.Good));
                return priorPath!=row.Path;
            }

            var ports = SeaPorts(w,t,book);
            if (Scalar.OptionalFlag(trade["network"]) == true && !AnyPort(ports))
            {
                NativeRelay.Run(w,scratch,byKey.Values.ToDictionary(r=>r.Key),(n,s,d,p,q)=>Keep(n,s,d,p,q));
                scratch.Remove("offers");
            }
            else
            {
                // Only pre-existing flow affects the margin exception. Preserve signed
                // overseas endpoints and the original string keys for orders and saves.
                // Keep only changes prices, paths and flags. New rows start
                // with zero flow, so the route index also answers this query.
                bool Flowing(int n,int src,int dst,int g) =>
                    byKey.TryGetValue((n,src,dst,g),out var route) && route.Flow>0;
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
                var spare = w.Column<double>(scratch["inventory"]["spare"]);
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
                    path.Sea=sea;
                    used++;
                    offer.Nation=n; offer.Src=src; offer.Dst=dst; offer.Path=path;
                    offer.Cost=costs.Quote(n,src,dst,path,graph.StepUnitsNow(path,book.Steam,book.Free,steps));
                    offer.Spare=src<0?double.PositiveInfinity:spare[src*goods+g];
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
                var regionShut=new bool[ports.Length];
                for (int g = 0; g < goods; g++)
                {
                    if (graph.ClassAt(g) == RouteUnits.Local) continue;
                    for(int s=0;s<states;s++)sourcePrice[s]=book.Expected[s*goods+g];
                    for(int n=0;n<countries;n++)subsidy[n]=Subsidy(n,g);
                    // The region's sell price depends only on (region, good).
                    for(int r=0;r<ports.Length;r++)regionShut[r]=double.IsPositiveInfinity(costs.SourcePrice(~r,g));
                    double bulk=graph.BulkAt(g);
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
                            if (regionShut[r]) continue;
                            Candidate best = null;
                            var list = ports[r];
                            for (int j = 0; j < list.Count; j++)
                            {
                                var c = Offer(dn,~r,d,g,list[j]);
                                if (c != null && (best == null || c.Cost.Landed < best.Cost.Landed)) best = c;
                            }
                            if (Worth(best,pd)) top.Add(best);
                        }
                        top.Sort(ordering);
                        bounds.Reset();
                        double subvention=Tariffs.ImportSubventionRate(dn,Law(dn),Level(dn,g,book.ImportLevel));
                        var column = Sources(g,d);
                        for (int j = 0; j < column.Count; j++)
                        {
                            var (s,floor) = column[j];
                            if (s == d) continue;
                            int sn = book.Nation[s];
                            double x = sourcePrice[s] * rates[sn];
                            double cut = sn == dn ? 0 : subvention;
                            if (x * (1-cut) >= pd) continue;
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
                                        double duty=Math.Max(0,costs.ImportTariff(dn,sn,g));
                                        double export=Tariffs.ExportTariffRate(sn,Law(sn),Level(sn,g,book.ExportLevel));
                                        factors[sn]=(1+duty-cut)/(1-Tariffs.ExchangeFee)+export-subsidy[sn];
                                        stamps[sn]=g+1;
                                    }
                                    minimum=x*factors[sn]+shipping*(1-cut);
                                }
                                if (Cut(minimum) >= pd || (Cut(minimum + RouteCosts.MinimumMargin*x) >= pd && !Flowing(dn,s,d,g))) continue;
                            }
                            bounds.Add(minimum + RouteCosts.MinimumMargin*x,s);
                        }
                        bounds.Build();
                        double need = Math.Max(0,gap[d*goods+g]);
                        // Coverage changes only when top changes (inserts below).
                        int cover = Covered(top,need);
                        while (bounds.Pop(out double bound,out int s))
                        {
                            int limit = Math.Max(cover,KeepCount-1);
                            if (cover >= 0 && limit < top.Count && Cut(bound) > top[limit].Cost.Landed) break;
                            if (plain && spare[s*goods+g] == 0 && top.Count >= KeepCount && Cut(bound) > top[KeepCount-1].Cost.Landed)
                            {
                                // The retained price can only fall. Later empty
                                // sources cannot enter the top three or fill a gap.
                                bounds.KeepStocked(spare,goods,g);
                                continue;
                            }
                            var candidate = Offer(dn,s,d,g);
                            if (Worth(candidate,pd))
                            {
                                top.Insert(~top.BinarySearch(candidate,ordering),candidate);
                                cover = Covered(top,need);
                            }
                        }
                        int last = cover;
                        if (last < 0) last = top.Count-1;
                        for (int i = 0; i < top.Count && (i < KeepCount || i <= last); i++)
                            if (i < KeepCount || top[i].Spare > 0) Commit(top[i]);
                    }
                    for (int r = 0; r < ports.Length; r++)
                    {
                        double bid = Price(~r,g);
                        if (!InSlice(~r) || bid <= 0) continue;
                        exports.Clear(); used=0;
                        var list = ports[r];
                        for (int pi = 0; pi < list.Count; pi++)
                        {
                            var port = list[pi];
                            // The browser ranks sources by a lower bound in gold. Even
                            // with free freight the bound includes the port's sea cost,
                            // so scanning every quote can select a different supplier.
                            int p = port.Port;
                            double par = book.Par?[book.Nation[p]] ?? 1;
                            double units = graph.SeaUnitsOf(g,port);
                            double sea = units > 0 ? units * costs.ServicePrice(p,RouteUnits.Sea) * par : 0;
                            double minimum = double.PositiveInfinity;
                            bounds.Reset();
                            var column = Sources(g,p);
                            for (int j = 0; j < column.Count; j++)
                            {
                                var (s,floor) = column[j];
                                int sn = book.Nation[s];
                                double x = sourcePrice[s] * (book.Par?[sn] ?? 1);
                                double bound = x * (1 - subsidy[sn]) + sea +
                                    (s == p ? 0 : bulk * floor * par);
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
                                if (c != null && (best == null || Compare(c,best) < 0)) best = c;
                            }
                            if (Worth(best,bid)) exports.Add(best);
                        }
                        // Stable sort by (Landed, Src): the same order as OrderBy().ThenBy().
                        for (int i = 1; i < exports.Count; i++)
                        {
                            var c = exports[i];
                            int j = i;
                            while (j > 0 && Compare(exports[j-1], c) > 0) { exports[j] = exports[j-1]; j--; }
                            exports[j] = c;
                        }
                        seen.Clear();
                        for (int i = 0; i < exports.Count; i++)
                        {
                            var c = exports[i];
                            if (seen.Add(c.Src)) Commit(c);
                        }
                    }
                }
            }

            foreach (var (row,wasKept) in changed)
            {
                int n = row.Nation, g = row.Good, src = row.Src, dst = row.Dst;
                if (row.Kept == 0 && row.Flow > 0)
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
            var ports = new List<Voyage>[count];
            for (int r = 0; r < count; r++) ports[r] = new List<Voyage>();
            var recipes = Recipes.Shared(t);
            int shipping = recipes.ServiceIndex("shipping");
            if (shipping < 0) return ports;
            var levels = new double[book.Nation.Length];
            foreach (JObject building in w.State["buildings"])
            {
                bool ships = false;
                foreach (var o in recipes.ForBuilding(building).Outputs)
                    if (o.IsService && o.Index == shipping) { ships = true; break; }
                if (ships)
                    levels[Scalar.Integer(building["state"])] += Scalar.Real(building["capacity"]);
            }
            var stateRows = t["states"];
            var regions = t["overseas_regions"];
            for (int s = 0; s < levels.Length; s++)
            {
                string zone = Scalar.Text(stateRows[s]["seaZone"]);
                if (levels[s] <= 0 || string.IsNullOrEmpty(zone)) continue;
                for (int r = 0; r < count; r++)
                    if (Scalar.OptionalReal(regions[r]["sailWeeks"]?[zone]) is double weeks)
                        ports[r].Add(new Voyage { Port = s, Region = r, SailWeeks = weeks, Steam = book.Steam[s] != 0 });
            }
            return ports;
        }
    }
}
```