# NativeServicesConstruction.cs (act)

- C# file: `Unity/Assets/Simulation/Native/NativeServicesConstruction.cs`
- JavaScript reference: `core/services.js`
- Model: claude-opus-5-5 (high effort); 12309 tokens in, 25804 out, about $0.57
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## Changes

Ranked from largest to smallest expected gain. All speedups are estimates and unmeasured.

1. **PostSites: duplicate `ProjectRate` removed** (hot-path restructuring). Each site computed `ProjectRate` twice: once directly and once inside `SitePlan`. Nothing that `ProjectRate` reads changes between the two calls, so a private `SitePlan(w, site, rate)` overload reuses the first result. This halves the tech lookups per site. Estimate: about 1.3–1.6x for the per-site loop.

2. **PostSites: LINQ sort replaced** (allocations / algorithmic constant factor). `Any()`, `OrderByDescending().ThenByDescending()` and the tuple enumerator are replaced by one pass that fills a struct key array, then `Array.Sort` with a struct-free comparer. Keys are computed in the same order as LINQ: all `front` values first, then all `priority` values. The final tie-break is the original index, so the order exactly matches LINQ's stable sort. Estimate: about 2–4x on the sort step, with fewer GC objects per call.

3. **ServiceOf / CpPrice: service-axis lookup cached** (caching / data layout). `Names(tables)` is no longer rebuilt and searched on every call. The index of "construction" and the axis length are cached per `GameTables` object, the same way the JS reference caches `serviceIndex` per tables object in a `WeakMap`. `PointQty`'s weekly rebuild benefits too. Estimate: about 5–20x per call if `Names` allocates.

4. **ProjectRate: per-call allocations and repeated lookups removed** (allocations / hoisting).
   - The `new[]{...}` tech-id array becomes a static array.
   - `techs["index"]` is hoisted out of the loop.
   - The rows count is read once, lazily, at the same point where the original first read it.
   - Estimate: about 1.5–2x per call.

5. **Queue: allocations removed** (allocations).
   - Three `List<int>` per call are replaced by thread-static reusable `int[]`/`bool[]` buffers.
   - A static fill helper makes the public pass and the private pass in the same order as before.
   - Estimate: about 1.2–1.5x.

6. **SiteSpeed: closure removed** (allocations). The `FirstOrDefault(lambda)` closure allocation per call becomes an indexed loop for `JArray`, with a plain `foreach` fallback over the same enumerator otherwise. Estimate: about 1.2x per call.

7. **PointQty: lighter weekly rebuild** (data layout / allocations).
   - The `Cast/Where/ToLookup` rebuild becomes a single loop into `Dictionary<int,List<JObject>>`. The call order of `KindOf` and `StateOf` is unchanged.
   - `Construction` now passes its already-resolved tables to an internal overload, so they are not resolved once per state.
   - Estimate: about 1.2–2x on the rebuild, small per call.

8. **Construction: small tidy-ups** (allocations / hoisting).
   - `states.Select().ToArray()` becomes a loop.
   - The `bill` `JObject` is only allocated when `n >= 0`.
   - The `t["goods"]` table and the state row offset are hoisted out of the inner loop.
   - Estimate: about 1.1x.

9. **Bill: closure removed** (allocations). The `Array.Find(lambda)` closure per building becomes a loop. The null-array exception type is preserved. Estimate: small, since this runs on a weekly rebuild only.

## Risks

- **Change 2 (single enumeration of `sites`):** the source is now enumerated once instead of twice. This only differs if the caller passes an enumerable with side effects or one that yields different items on re-enumeration. For any pure query or collection the result is identical.
- **Change 3 (service-axis cache):** this assumes `Names(tables)` is fixed for a given `GameTables` object, which the JS reference also assumes. If tables are changed in place after first use, the cached index would be stale.
- **Left out on purpose (needs confirmation from other files):** `ProjectRate` and `SiteSpeed` could be cached per state across a whole `PostSites` call. That would be the next big gain for nations with many sites. It is only safe if `NativeFinance.Draw` never writes tech, diplomacy, politics or bureau data, which I cannot verify from this file.

## Optimised file

```csharp
using System;
using System.Collections.Generic;
using System.Linq;
using Ledger.Simulation.Markets;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeServices
    {
        static bool Flag(JToken v) => v != null && v.Type != JTokenType.Null &&
            (v is JContainer || (v.Type == JTokenType.String ? Scalar.Text(v) != "" : Scalar.Flag(v)));
        static bool Live(JObject site) => !Flag(site["done"]) && !Flag(site["abandoned"]);
        static bool PublicSite(JObject site) => Live(site) && Scalar.OptionalInteger(site["ownerType"]) == (int)Holder.Treasury &&
            Scalar.Text(site["purpose"]) == "state";

        public static bool StateFunded(NativeWorld w, JObject site)
        {
            if (site == null || !PublicSite(site) || Flag(site["retool"]) || Flag(site["foreclosed"])) return false;
            int n = Scalar.Integer(site["owner"]);
            var fiscal = w.State["fiscal"];
            return Read(w,fiscal?["worksPaused"],n) != 1 &&
                (Read(w,fiscal?["worksAutoPause"],n) == 0 || Read(w,w.State["nations"]["treasury"],n) > 0);
        }

        static readonly string[] RateTechs = {"S-AD8","S-HE5","P-14","T-12"};

        public static int ProjectRate(NativeWorld w, int s)
        {
            int rate = 20;
            var techs = w.Data["techs"];
            var known = w.State["nations"]?["tech"];
            if (techs == null || known == null) return rate;
            int n = w.Column<int>(w.State["states"]["nation"])[s];
            var index = techs["index"];
            int rows = -1;
            for (int q = 0; q < RateTechs.Length; q++)
            {
                if (index[RateTechs[q]] is JToken idx)
                {
                    if (rows < 0) rows = ((JArray)techs["rows"]).Count;
                    if (Read(w,known,n*rows+Scalar.Integer(idx)) == 1) rate += 5;
                }
            }
            return rate;
        }

        public static double SiteSpeed(NativeWorld w, int s)
        {
            int n = w.Column<int>(w.State["states"]["nation"])[s];
            var d = w.State["diplo"];
            int leader = (int)Read(w,d?["union"],n,-1);
            JToken bloc = null;
            if (leader >= 0)
            {
                var blocs = d?["blocs"];
                if (blocs is JArray arr)
                {
                    for (int q = 0; q < arr.Count; q++)
                    {
                        var x = arr[q];
                        if (Scalar.Integer(x["leader"]) == leader) { bloc = x; break; }
                    }
                }
                else if (blocs != null)
                {
                    foreach (var x in (IEnumerable<JToken>)blocs)
                        if (Scalar.Integer(x["leader"]) == leader) { bloc = x; break; }
                }
            }
            double bonus = Scalar.OptionalInteger(bloc?["principles"]?["construction"]) >= 2 ? .1 : 0;
            return Read(w,w.State["politics"]?["buildMult"],s,1)*(1+bonus)*(1+.1*Read(w,w.State["bureau"]?["s"],n));
        }

        public static double SitePlan(NativeWorld w, JObject site)
        {
            double total = Scalar.OptionalReal(site["crewWeeks"]) ?? 0;
            if (total <= 0 || Flag(site["retool"])) return 0;
            int s = Scalar.Integer(site["state"]);
            double speed = SiteSpeed(w,s), left = Math.Max(0,total-Scalar.Real(site["workDone"]));
            double pace = .5+.5*Math.Min(1,Math.Max(0,Scalar.OptionalReal(site["matFill"]) ?? 1));
            return Math.Min(ProjectRate(w,s)*pace,speed > 0 ? left/speed : left);
        }

        // Same as SitePlan, with ProjectRate(w, state of site) already known (it only reads tech data).
        static double SitePlan(NativeWorld w, JObject site, int rate)
        {
            double total = Scalar.OptionalReal(site["crewWeeks"]) ?? 0;
            if (total <= 0 || Flag(site["retool"])) return 0;
            int s = Scalar.Integer(site["state"]);
            double speed = SiteSpeed(w,s), left = Math.Max(0,total-Scalar.Real(site["workDone"]));
            double pace = .5+.5*Math.Min(1,Math.Max(0,Scalar.OptionalReal(site["matFill"]) ?? 1));
            return Math.Min(rate*pace,speed > 0 ? left/speed : left);
        }

        public static void NoteSiteService(NativeWorld w, JArray reasons, JObject scratch, int id, double got)
        {
            var site = w.State["sites"][id];
            NativeWorld.Put(site,"cpWk",(Scalar.OptionalReal(site["cpWk"]) ?? 0)+got);
        }

        struct SiteKey
        {
            public JObject Site;
            public int I;
            public double Front;
            public bool Priority;
            public int Order;
        }

        // Matches OrderByDescending(front).ThenByDescending(priority) with LINQ's stable (original index) tie-break.
        sealed class SiteKeyOrder : IComparer<SiteKey>
        {
            internal static readonly SiteKeyOrder Instance = new SiteKeyOrder();
            public int Compare(SiteKey a, SiteKey b)
            {
                int c = a.Front.CompareTo(b.Front);
                if (c != 0) return c > 0 ? -1 : 1;
                c = a.Priority.CompareTo(b.Priority);
                if (c != 0) return c > 0 ? -1 : 1;
                return a.Order.CompareTo(b.Order);
            }
        }

        static void PostSites(NativeWorld w, JArray reasons, JObject scratch, OrderBook book,
            IEnumerable<(JObject site,int i)> sites,double price)
        {
            if (!(price >= 0) || sites==null) return;
            var keys = new SiteKey[sites is ICollection<(JObject,int)> c ? Math.Max(c.Count,1) : 8];
            int count = 0;
            foreach (var (site,i) in sites)
            {
                if (count == keys.Length) Array.Resize(ref keys,count*2);
                keys[count].Site = site;
                keys[count].I = i;
                keys[count].Order = count;
                count++;
            }
            if (count == 0) return;
            for (int j = 0; j < count; j++) keys[j].Front = Scalar.OptionalReal(keys[j].Site["front"]) ?? 0;
            for (int j = 0; j < count; j++) keys[j].Priority = Flag(keys[j].Site["priority"]);
            if (count > 1) Array.Sort(keys,0,count,SiteKeyOrder.Instance);

            Dictionary<int,double> reserve = null;
            for (int j = 0; j < count; j++)
            {
                var site = keys[j].Site;
                int i = keys[j].I;
                int rate = ProjectRate(w,Scalar.Integer(site["state"]));
                site["rate"] = rate;
                site["weeks"] = Math.Max(1,Math.Ceiling(Scalar.Real(site["crewWeeks"])/rate));
                double want = SitePlan(w,site,rate);
                NativeWorld.Put(site,"cpAsk",want);
                site["cpPost"] = 0;
                if (want <= 1e-9) continue;
                bool government = StateFunded(w,site);
                double cash = Scalar.Real(site["cash"]), qty = want;
                if (price > 0 && government)
                {
                    int n = Scalar.Integer(site["owner"]);
                    if (Read(w,w.State["fiscal"]?["worksAutoPause"],n) != 0)
                    {
                        reserve ??= new Dictionary<int,double>();
                        reserve.TryGetValue(n,out double used);
                        qty = Math.Min(want,(cash+Math.Max(0,Read(w,w.State["nations"]["treasury"],n)-used))/price);
                        reserve[n] = used+Math.Max(0,qty*price-cash);
                    }
                }
                else if (price > 0) qty = Math.Min(want,Math.Max(0,cash+Scalar.Real(site["credit"]))/price);
                NativeWorld.Put(site,"cpPost",qty);
                if (qty <= 1e-9) continue;
                if (!government && qty*price > cash) NativeFinance.Draw(w,reasons,scratch,i,qty*price-cash);
                if (!government && price > 0) qty = Math.Min(qty,Math.Max(0,Scalar.Real(site["cash"]))/price);
                if (qty > 1e-9) book.AddBuy(Holder.Site,i,qty,price*(Flag(site["priority"]) ? 1.2 : 1),BuyerClass.Site);
            }
        }

        [ThreadStatic] static int[] QueueIndex;
        [ThreadStatic] static bool[] QueuePublic;

        // PostSites has already sorted the queue by front, priority and original index.
        static void Queue(OrderBook book, JArray sites, double? share)
        {
            double got = 0, want = 0, publicWant = 0, privateWant = 0;
            int buyCount = book.BuyCount;
            var idx = QueueIndex;
            var pub = QueuePublic;
            if (idx == null || pub == null || idx.Length < buyCount)
            {
                int cap = Math.Max(buyCount,16);
                QueueIndex = idx = new int[cap];
                QueuePublic = pub = new bool[cap];
            }
            int count = 0;
            for (int i = 0; i < buyCount; i++)
            {
                var order = book.Buyers[i];
                if (order.Type != Holder.Site) continue;
                got += order.Got;
                want += order.Quantity;
                bool isPublic = PublicSite((JObject)sites[order.Id]);
                if (isPublic) publicWant += order.Quantity;
                else privateWant += order.Quantity;
                idx[count] = i;
                pub[count] = isPublic;
                count++;
            }
            if (count < 2 || !(got < want-1e-9)) return;
            if (!share.HasValue) { FillSites(book,idx,pub,count,0,got); return; }
            double g = Math.Min(publicWant,Math.Max(0,Math.Min(1,share.Value))*got);
            double p = Math.Min(privateWant,got-g);
            FillSites(book,idx,pub,count,1,Math.Min(publicWant,got-p));
            FillSites(book,idx,pub,count,2,p);
        }

        // mode 0: every site order; 1: public sites only; 2: private sites only (all in queue order).
        static void FillSites(OrderBook book, int[] idx, bool[] pub, int count, int mode, double units)
        {
            for (int j = 0; j < count; j++)
            {
                if ((mode == 1 && !pub[j]) || (mode == 2 && pub[j])) continue;
                int i = idx[j];
                double q = Math.Min(book.Buyers[i].Quantity,units);
                book.SetSiteFill(i,q);
                units -= q;
            }
        }

        sealed class ServiceAxis
        {
            internal int Construction, Count;
        }

        static readonly System.Runtime.CompilerServices.ConditionalWeakTable<GameTables,ServiceAxis> Axes =
            new System.Runtime.CompilerServices.ConditionalWeakTable<GameTables,ServiceAxis>();

        static ServiceAxis AxisOf(GameTables t) => Axes.GetValue(t,x =>
        {
            var names = Names(x);
            return new ServiceAxis { Construction = Array.IndexOf(names,"construction"), Count = names.Length };
        });

        public static int ServiceOf(NativeWorld w) => AxisOf(NativeData.Tables(w.Data)).Construction;

        public static double CpPrice(NativeWorld w, int s)
        {
            var axis = AxisOf(NativeData.Tables(w.Data));
            int k = axis.Construction;
            return k < 0 ? 0 : Read(w,w.State["services"]?["price"],s*axis.Count+k);
        }

        sealed class BillCache
        {
            internal int Week = -1, Count;
            internal Dictionary<int,List<JObject>> Sectors;
            internal Recipes Recipes;
            internal int Construction;
            internal readonly Dictionary<int,(int g,double qty)[]> Rows = new Dictionary<int,(int,double)[]>();
        }

        static readonly System.Runtime.CompilerServices.ConditionalWeakTable<NativeWorld,BillCache> Bills =
            new System.Runtime.CompilerServices.ConditionalWeakTable<NativeWorld,BillCache>();

        public static (int g,double qty)[] PointQty(NativeWorld w, int s) => PointQty(w,s,NativeData.Tables(w.Data));

        static (int g,double qty)[] PointQty(NativeWorld w, int s, GameTables t)
        {
            var cache = Bills.GetValue(w,_ => new BillCache());
            var buildings = (JArray)w.State["buildings"];
            int week = Scalar.Integer(w.State["week"]);
            if (cache.Week != week || cache.Count != buildings.Count)
            {
                cache.Rows.Clear();
                cache.Week = week;
                cache.Count = buildings.Count;
                var sectors = new Dictionary<int,List<JObject>>();
                foreach (JToken tok in buildings)
                {
                    var b = (JObject)tok;
                    if (BuildingMetrics.KindOf(b) != "construction") continue;
                    int st = BuildingMetrics.StateOf(b);
                    if (!sectors.TryGetValue(st,out var list)) sectors[st] = list = new List<JObject>();
                    list.Add(b);
                }
                cache.Sectors = sectors;
                cache.Recipes ??= global::Ledger.Simulation.Recipes.Shared(t);
                cache.Construction=ServiceOf(w);
            }
            if (!cache.Rows.TryGetValue(s,out var row))
            {
                IEnumerable<JObject> group = cache.Sectors.TryGetValue(s,out var list) ? list : (IEnumerable<JObject>)Array.Empty<JObject>();
                cache.Rows[s] = row = Bill(t,cache.Recipes,group,cache.Construction);
            }
            return row;
        }

        static readonly System.Runtime.CompilerServices.ConditionalWeakTable<GameTables,(int g,double qty)[]> DefaultBills=new();
        internal static (int g,double qty)[] DefaultBill(GameTables tables) =>
            DefaultBills.GetValue(tables,t=>BaseInputs(t).ToArray());

        static (int g,double qty)[] Bill(GameTables t, Recipes recipes, IEnumerable<JObject> sectors, int k)
        {
            Dictionary<int,double> inputs=null;
            double total = 0;
            foreach (var b in sectors)
            {
                if (!(Scalar.OptionalReal(b["built"]) > 0)) continue;
                var r = recipes.ForBuilding(b);
                var outs = r.Outputs;
                if (outs == null) throw new ArgumentNullException("array");
                int oi = -1;
                for (int q = 0; q < outs.Length; q++)
                    if (outs[q].IsService && outs[q].Index == k) { oi = q; break; }
                if (oi < 0) continue;
                var o = outs[oi];
                if (o.PerCapacity <= 0) continue;
                double weight = o.PerCapacity*Scalar.Real(b["built"]);
                total += weight;
                foreach (var x in r.Inputs)
                {
                    if (x.IsService || x.PerCapacity <= 0) continue;
                    inputs??=new Dictionary<int,double>();
                    inputs.TryGetValue(x.Index,out double prior);
                    inputs[x.Index] = prior+weight*x.PerCapacity/o.PerCapacity;
                }
            }
            if(!(total>0))return DefaultBill(t);
            if(inputs==null)return Array.Empty<(int,double)>();
            var result=new (int,double)[inputs.Count];
            int i=0;
            foreach(var pair in inputs)result[i++]=(pair.Key,pair.Value/total);
            return result;
        }

        static IEnumerable<(int g,double qty)> BaseInputs(GameTables t)
        {
            var row = t.Find("methods","construction.timber_and_brick");
            double output = Scalar.OptionalReal(row?["outputs"]?.FirstOrDefault(x => Scalar.Text(x["good"]) == "construction")?["qty"]) ?? 0;
            if (output <= 0) yield break;
            foreach (var x in row["inputs"] ?? new JArray())
            {
                int g = t["goods"].IndexOf(Scalar.Text(x["good"]));
                if (g >= 0) yield return (g,Scalar.Real(x["qty"])/output);
            }
        }

        static void Construction(NativeWorld w, JArray reasons, JObject scratch, OrderBook book, Recipes recipes, ServiceColumns columns,
            int[] states, int k, int n,IEnumerable<(JObject site,int i)> sites)
        {
            var t = NativeData.Tables(w.Data);
            var sv = w.State["services"];
            int first = states[0]*recipes.ServiceCount+k;
            book.Reset(states[0],k,true);
            var offer = new double[states.Length];
            for (int j = 0; j < states.Length; j++)
            {
                int start = book.SellCount;
                NativePosting.PostServiceSells(w,reasons,scratch,book,states[j],k);
                for (int i = start; i < book.SellCount; i++) offer[j] += book.Sellers[i].Quantity;
            }
            foreach (int s in states)
            {
                NativePosting.PostBuys(w,reasons,scratch,book,s,k,true);
                NativeHouseholds.PostServiceBuys(w,reasons,scratch,book,s,k);
            }
            if (n < 0) NativeTraders.PostFreightBuys(w,reasons,scratch,book,states[0],k);
            var prices = w.Column<double>(w.State["markets"]["price"]);
            var goodsTable = t["goods"];
            int goods = goodsTable.Count;
            double sum = 0, weighted = 0, total = 0;
            var qty = new (int g,double qty)[states.Length][];
            for (int j = 0; j < states.Length; j++) qty[j] = PointQty(w,states[j],t);
            for (int j = 0; j < states.Length; j++)
            {
                double cost = 0;
                int row = states[j]*goods;
                var items = qty[j];
                for (int q = 0; q < items.Length; q++) cost += items[q].qty*prices[row+items[q].g];
                sum += cost;
                total += offer[j];
                weighted += offer[j]*cost;
            }
            double price = n < 0 ? sum : total > 0 ? weighted/total : sum/states.Length;
            if (n < 0)
            {
                w.Column<double>(sv["base"])[first] = price;
                w.Column<double>(sv["lastPrice"])[first] = w.Column<double>(sv["price"])[first];
                w.Column<double>(sv["price"])[first] = price;
            }
            PostSites(w,reasons,scratch,book,sites,price);
            if (n >= 0)
            {
                var bill = new JObject();
                for (int j = 0; j < states.Length; j++)
                {
                    double f = total > 0 ? offer[j]/total : 1.0/states.Length;
                    int row = states[j]*goods;
                    var items = qty[j];
                    for (int q = 0; q < items.Length; q++)
                    {
                        var item = items[q];
                        string id = Scalar.Text(goodsTable[item.g]["id"]);
                        NativeWorld.Put(bill,id,(Scalar.OptionalReal(bill[id]) ?? 0)+f*item.qty*prices[row+item.g]);
                    }
                }
                if (scratch["cpBill"] == null) scratch["cpBill"] = new JObject();
                scratch["cpBill"][n.ToString()] = new JObject { ["wage"]=0, ["goods"]=bill };
                w.Column<double>(sv["base"])[first] = price;
            }
            book.ClearFixed();
            var share = w.State["lawFx"]?["stateBuild"];
            Queue(book,(JArray)w.State["sites"],n >= 0 && w.State["politics"] != null && share != null ? Read(w,share,n) : (double?)null);
            NativeClearing.SettleBook(w,reasons,scratch,book,price);
            Record(w,reasons,book,columns,first,"construction",price);
            for(int j=1;j<states.Length;j++)
            {
                int i=states[j]*recipes.ServiceCount+k;
                columns.Price[i]=columns.Price[first];columns.Last[i]=columns.Last[first];
                columns.Expected[i]=columns.Expected[first];columns.Base[i]=columns.Base[first];
                columns.Bands[i]=columns.Bands[first];columns.Supply[i]=columns.Supply[first];
                columns.Demand[i]=columns.Demand[first];columns.Sold[i]=columns.Sold[first];columns.Fill[i]=columns.Fill[first];
            }
        }
    }
}
```