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

            public void KeepStocked(double[] spare,int goods,int good)
            {
                int retained = 0;
                for (int i = 0; i < count; i++)
                    if (spare[entries[i].Src*goods+good] != 0) entries[retained++] = entries[i];
                count = retained;
                Build();
            }
        }

        public static void Run(NativeWorld w, JArray reasons, JObject scratch)
        {
            var t = NativeData.Tables(w.Data);
            var trade = (JObject)w.State["trade"];
            int states = t["states"].Count, goods = t["goods"].Count;
            int week = (int)w.State["week"], slice = ((week % 4) + 4) % 4;
            int stride = Math.Max(1, Math.Min(4, (states + 15) / 16));
            if (slice >= stride) return;
            var prior = (JArray)trade["routes"];
            bool all = stride == 1 || (week == 0 && prior.Count == 0);
            bool InSlice(int dst) => all || (dst < 0 ? ~dst : dst) % stride == slice;
            int expected = all ? prior.Count : prior.Count / stride;
            var byKey = new Dictionary<(int,int,int,int),JObject>(expected);
            var changed = new List<(JObject Route, int WasKept)>(expected);
            // The working world already owns these rows. Detach them in bulk so
            // Newtonsoft does not deep-clone every retained route on insertion.
            var previous = prior.ToArray();
            prior.Clear();
            var routes = prior;
            foreach (JObject old in previous)
            {
                bool active = InSlice((int)old["dst"]);
                if (active && (int)old["kept"] == 0 && !(old.Value<double>("flow") > 0 || old.Value<double>("waiting") > 0)) continue;
                routes.Add(old);
                if (!active) continue;
                byKey[((int)old["nation"],(int)old["src"],(int)old["dst"],(int)old["good"])] = old;
                changed.Add((old, (int)old["kept"]));
                old["kept"] = 0;
            }

            var graph = new RouteUnits(t);
            var book = Book(w);
            var costs = new RouteCosts(t, graph, book);
            var closed = Values<byte>(w, (w.State["legs"] as JObject)?["closed"]);
            bool Blocked(int src, int dst, Route path) =>
                Tariffs.BlockedBy(t, trade["overrides"] as JArray, trade["exceptions"] as JArray, closed,
                    costs.NationOfEnd(src), costs.NationOfEnd(dst), src, path.Good,
                    closed == null ? null : path.Legs.Where((_, i) => path.Modes[i] <= RouteUnits.Rail).ToArray()) != null;
            double Price(int dst, int g) => dst >= 0 ? book.Expected[dst * goods + g] : Bid(w, ~dst, g);

            static void StorePath(JObject row,string key,int[] path)
            {
                if (row[key] is JArray values && values.Count==path.Length)
                {
                    int i=0;
                    while (i<path.Length && (int)values[i]==path[i]) i++;
                    if (i==path.Length) return;
                }
                row[key]=new JArray(path);
            }

            void Keep(int n, int src, int dst, Route path, Quote cost)
            {
                var key = (n,src,dst,path.Good);
                if (!byKey.TryGetValue(key, out var row))
                {
                    row = new JObject { ["key"] = Key(t,n,src,dst,path.Good), ["nation"] = n, ["good"] = path.Good, ["src"] = src, ["dst"] = dst,
                        ["landed"] = 0, ["margin"] = 0, ["flow"] = 0, ["target"] = 0, ["order"] = 0, ["bought"] = 0,
                        ["waiting"] = 0, ["unpaid"] = 0, ["arrived"] = 0, ["firstOrder"] = 0, ["guaranteed"] = -1,
                        ["age"] = 0, ["blocked"] = null, ["noted"] = 0, ["carry"] = null, ["anchor"] = 0 };
                    if (dst < 0) row["avg52"] = 0;
                    byKey.Add(key,row);
                    routes.Add(row);
                    changed.Add((row,0));
                }
                StorePath(row,"legs",path.Legs);
                StorePath(row,"dir",path.Dir);
                StorePath(row,"modes",path.Modes);
                var sea = path.Sea;
                var oldSea=row["sea"] as JObject;
                if (sea==null) row["sea"]=null;
                else if (oldSea==null || (int?)oldSea["port"]!=sea.Port || (int?)oldSea["region"]!=sea.Region ||
                    (double?)oldSea["sailWeeks"]!=sea.SailWeeks || (bool?)oldSea["steam"]!=sea.Steam)
                    row["sea"] = new JObject { ["port"] = sea.Port, ["region"] = sea.Region,
                    ["sailWeeks"] = sea.SailWeeks, ["steam"] = sea.Steam };
                int size=path.Legs.Length + (sea != null ? 1 : 0);
                if (row["fill"] is JArray fill && fill.Count==size)
                {
                    for (int i=0;i<size;i++) if ((double?)fill[i]!=0) fill[i]=0d;
                }
                else row["fill"] = new JArray(new double[size]);
                row.Remove("legMode");
                row["kept"] = 1;
                StoreCosts(row,cost,Price(dst,path.Good));
            }

            var ports = SeaPorts(w,t,book);
            if ((bool?)trade["network"] == true && !ports.Any(p => p.Count != 0))
            {
                NativeRelay.Run(w,scratch,byKey.Values.ToDictionary(r=>(string)r["key"]),Keep);
                scratch.Remove("offers");
            }
            else
            {
                // Only pre-existing flow affects the margin exception. Preserve signed
                // overseas endpoints and the original string keys for orders and saves.
                var flowing = new HashSet<(int Nation,int Src,int Dst,int Good)>();
                foreach (var row in byKey.Values)
                    if ((double?)row["flow"] > 0)
                        flowing.Add(((int)row["nation"],(int)row["src"],(int)row["dst"],(int)row["good"]));
                bool Flowing(int n,int src,int dst,int g) => flowing.Contains((n,src,dst,g));
                var paths = new NativePaths(w,book);
                var bounds = new OfferHeap(states);
                // A path class shares the same frozen graph across goods. Include
                // the destination for local port exports, but skip it on imports.
                var columns = new Dictionary<(int,int),List<(int Src,double Floor)>>();
                List<(int Src,double Floor)> Sources(int good,int dst)
                {
                    var key = (paths.Kind(good),dst);
                    if (columns.TryGetValue(key,out var column)) return column;
                    column = new List<(int,double)>();
                    for (int src = 0; src < states; src++)
                    {
                        if (src == dst) column.Add((src,0));
                        else if (paths.Reachable(good,src,dst,out double floorCost))
                            column.Add((src,floorCost));
                    }
                    columns.Add(key,column);
                    return column;
                }
                var spare = w.Column<double>(scratch["inventory"]["spare"]);
                var gap = w.Column<double>(scratch["inventory"]["gap"]);
                int Law(int n) => book.Law?[n] ?? 0;
                int Level(int n,int g,sbyte[] levels) => levels != null ? levels[n*goods+g] : Law(n) == 0 ? 0 : 1;
                double Subsidy(int n,int g) => Tariffs.SubsidyRate(n,Level(n,g,book.ExportLevel));
                Candidate Offer(int n,int src,int dst,int g,Voyage sea = null)
                {
                    int a = src < 0 ? sea.Port : src, b = dst < 0 ? sea.Port : dst;
                    var p = a == b ? new Route { Good = g } : paths.Path(g,a,b);
                    if (p == null) return null;
                    var path = new Route { Good = g, Legs = p.Legs, Dir = p.Dir, Modes = p.Modes, Sea = sea };
                    return new Candidate { Nation = n, Src = src, Dst = dst, Path = path,
                        Cost = costs.Quote(n,src,dst,path), Spare = src < 0 ? double.PositiveInfinity : spare[src*goods+g] };
                }
                bool Worth(Candidate c,double price) => c != null && (c.Cost.Landed < price ||
                    c.Cost.CostUnit < price && Flowing(c.Nation,c.Src,c.Dst,c.Path.Good)) && !Blocked(c.Src,c.Dst,c.Path);
                void Commit(Candidate c) => Keep(c.Nation,c.Src,c.Dst,c.Path,c.Cost);
                for (int g = 0; g < goods; g++)
                {
                    if (graph.ClassAt(g) == RouteUnits.Local) continue;
                    for (int d = 0; d < states; d++)
                    {
                        if (!InSlice(d)) continue;
                        int dn = book.Nation[d];
                        double pd = Price(d,g);
                        bool plain = !book.Free && book.TradeAdvantage[dn] == 0;
                        var top = new List<Candidate>();
                        for (int r = 0; r < ports.Length; r++)
                        {
                            if (double.IsPositiveInfinity(costs.SourcePrice(~r,g))) continue;
                            Candidate best = null;
                            foreach (var port in ports[r])
                            {
                                var c = Offer(dn,~r,d,g,port);
                                if (c != null && (best == null || c.Cost.Landed < best.Cost.Landed)) best = c;
                            }
                            if (Worth(best,pd)) top.Add(best);
                        }
                        top.Sort(Compare);
                        bounds.Reset();
                        double subvention=Tariffs.ImportSubventionRate(dn,Law(dn),Level(dn,g,book.ImportLevel));
                        double bulk=graph.BulkAt(g);
                        foreach (var (s,floor) in Sources(g,d))
                        {
                            if (s == d) continue;
                            int sn = book.Nation[s];
                            double x = Price(s,g) * Tariffs.FxRate(book.Par,sn,dn);
                            double cut = sn == dn ? 0 : subvention;
                            if (x * (1-cut) >= pd) continue;
                            if (double.IsPositiveInfinity(floor)) continue;
                            double shipping = bulk * floor;
                            double minimum = (x * (1 - (sn == dn ? 0 : Subsidy(sn,g))) + shipping) * (1-cut);
                            if (Cut(minimum) >= pd) continue;
                            if (plain)
                            {
                                if (sn != dn)
                                {
                                    double duty = Math.Max(0,costs.ImportTariff(dn,sn,g));
                                    double export = Tariffs.ExportTariffRate(sn,Law(sn),Level(sn,g,book.ExportLevel));
                                    minimum = x * ((1 + duty - cut) / (1 - Tariffs.ExchangeFee) + export - Subsidy(sn,g)) + shipping * (1-cut);
                                }
                                if (Cut(minimum) >= pd || (Cut(minimum + RouteCosts.MinimumMargin*x) >= pd && !Flowing(dn,s,d,g))) continue;
                            }
                            bounds.Add(minimum + RouteCosts.MinimumMargin*x,s);
                        }
                        bounds.Build();
                        double need = Math.Max(0,gap[d*goods+g]);
                        while (bounds.Pop(out double bound,out int s))
                        {
                            int cover = Covered(top,need), limit = Math.Max(cover,KeepCount-1);
                            if (cover >= 0 && limit < top.Count && Cut(bound) > top[limit].Cost.Landed) break;
                            if (plain && spare[s*goods+g] == 0 && top.Count >= KeepCount && Cut(bound) > top[KeepCount-1].Cost.Landed)
                            {
                                // The retained price can only fall. Later empty
                                // sources cannot enter the top three or fill a gap.
                                bounds.KeepStocked(spare,goods,g);
                                continue;
                            }
                            var candidate = Offer(dn,s,d,g);
                            if (Worth(candidate,pd)) top.Insert(~top.BinarySearch(candidate,Comparer<Candidate>.Create(Compare)),candidate);
                        }
                        int last = Covered(top,need);
                        if (last < 0) last = top.Count-1;
                        for (int i = 0; i < top.Count && (i < KeepCount || i <= last); i++)
                            if (i < KeepCount || top[i].Spare > 0) Commit(top[i]);
                    }
                    for (int r = 0; r < ports.Length; r++)
                    {
                        double bid = Price(~r,g);
                        if (!InSlice(~r) || bid <= 0) continue;
                        var exports = new List<Candidate>();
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
                                double x = Price(s,g) * (book.Par?[sn] ?? 1);
                                double bound = x * (1 - Subsidy(sn,g)) + sea +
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
                                if (c != null && (best == null || Compare(c,best) < 0)) best = c;
                            }
                            if (Worth(best,bid)) exports.Add(best);
                        }
                        var seen = new HashSet<int>();
                        foreach (var c in exports.OrderBy(c => c.Cost.Landed).ThenBy(c => c.Src))
                            if (seen.Add(c.Src)) Commit(c);
                    }
                }
            }

            foreach (var (row,wasKept) in changed)
            {
                int n = (int)row["nation"], g = (int)row["good"], src = (int)row["src"], dst = (int)row["dst"];
                if ((int)row["kept"] == 0 && (double)row["flow"] > 0)
                {
                    var path = Path(w,row);
                    if (!Blocked(src,dst,path))
                    {
                        var quote = costs.Quote(n,src,dst,path);
                        if (Price(dst,g) >= quote.CostUnit)
                        {
                            row["kept"] = 1;
                            StoreCosts(row,quote,Price(dst,g));
                        }
                    }
                }
                if (wasKept == (int)row["kept"]) continue;
                double fx = Tariffs.FxRate(book.Par,costs.NationOfEnd(src),costs.NationOfEnd(dst));
                double price=(double)row["srcPrice"];
                new ReportEvent {
                    Kind="trade", Actor=(string)t["nations"][n]["id"], Act=(int)row["kept"]!=0 ? "route" : "drop",
                    Target="good", Item=(string)t["goods"][g]["id"], From=End(t,src), To=End(t,dst),
                    Amount=(double)row["landed"], A=price, B=(double)row["costUnit"]-price*fx,
                    C=(double)row["tariff"], D=fx, E=(double)row["margin"]
                }.Emit(reasons);
            }
        }

        static List<Voyage>[] SeaPorts(NativeWorld w,GameTables t,RouteCosts.Book book)
        {
            if (!t.Has("overseas_regions") || !((w.State["continent"] as JObject)?["overseas"] is JObject ocean))
                return Array.Empty<List<Voyage>>();
            int count = w.Column<double>(ocean["purse"]).Length;
            var ports = Enumerable.Range(0,count).Select(_ => new List<Voyage>()).ToArray();
            var recipes = new Recipes(t);
            int shipping = recipes.ServiceIndex("shipping");
            if (shipping < 0) return ports;
            var levels = new double[book.Nation.Length];
            foreach (JObject building in w.State["buildings"])
                if (recipes.ForBuilding(building).Outputs.Any(o => o.IsService && o.Index == shipping))
                    levels[(int)building["state"]] += (double)building["capacity"];
            for (int s = 0; s < levels.Length; s++)
            {
                string zone = (string)t["states"][s]["seaZone"];
                if (levels[s] <= 0 || string.IsNullOrEmpty(zone)) continue;
                for (int r = 0; r < count; r++)
                    if ((double?)t["overseas_regions"][r]["sailWeeks"]?[zone] is double weeks)
                        ports[r].Add(new Voyage { Port = s, Region = r, SailWeeks = weeks, Steam = book.Steam[s] != 0 });
            }
            return ports;
        }
    }
}
