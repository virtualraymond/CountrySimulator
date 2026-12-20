# NativeServices.cs (act)

- C# file: `Unity/Assets/Simulation/Native/NativeServices.cs`
- JavaScript reference: `core/services.js`
- Model: claude-opus-5-5 (high effort); 10689 tokens in, 14344 out, about $0.33
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## Changes

1. **MonthEnd: one pass over each recipe's outputs, cached per recipe.** Area: algorithmic complexity and caching. Before, each building scanned its outputs once for every active service, and recomputed its wage/input/running cost from scratch. Now each distinct `Recipe` is planned once. The plan holds its first matching output per active service and its `PerCapacity`. The cost is cached per (recipe, state). The cost sum uses the same terms in the same order, and each cell still gets exactly one addition per building. The JSON reads `capacity` and `StateOf` stay, because they depend on other files. Estimated 2–5× on the in-file part of MonthEnd when many buildings share a recipe (unmeasured).
2. **Run: removed the closure over `nation` from the hot loop.** Area: hot-path restructuring and allocations. The construction lambdas captured `nation`. That moved it into a heap display class allocated at method entry. Every `nation[s]` in the per-(service × state) loop then went through a field load on that class. The lambdas now capture a block-local copy, `nat`, so the hot loop reads a plain local array. The LINQ, `ToLookup`/`GroupBy` and the evaluation order of the construction branch are unchanged, so `Construction` receives the same types. Estimated 1–3% of Run's in-file overhead (unmeasured).
3. **Run: per-service values hoisted out of the state loop.** Area: hoisting invariant work. `names[k]=="lodging"` and `Running(names[k])` (up to 4 string compares on non-interned JSON strings) ran once per state; they now run once per service. `names.Length` is held in a local. Estimated <1–2% (unmeasured).
4. **MonthEnd: one-time floor initialisation without LINQ.** Area: allocations. `Enumerable.Repeat/SelectMany/ToArray` is replaced by a direct fill using per-service defaults. It runs only on the first call, so the gain is negligible (unmeasured).
5. **MonthEnd: `active` LINQ array replaced by a `bool[]` mask.** Area: allocations. This removes an enumerator and a closure allocation. Negligible gain (unmeasured).

## Risks

- **Change 1, recipe cache identity:** the cache is keyed by object reference. If `Recipes.ForBuilding` returns a new `Recipe` on every call, results are still identical, but the cache stops helping. It then allocates one small plan per building, which costs a little performance but does not change any result. A null recipe still throws `NullReferenceException` from `recipe.Outputs`, as before.
- **Change 4:** a negative state count still throws `ArgumentOutOfRangeException`, matching `Enumerable.Repeat`.
- **Other changes:** none.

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
        static readonly System.Runtime.CompilerServices.ConditionalWeakTable<GameTables,string[]> ServiceNames =
            new System.Runtime.CompilerServices.ConditionalWeakTable<GameTables,string[]>();
        internal static string[] Names(GameTables tables) => ServiceNames.GetValue(tables,BuildNames);
        static string[] BuildNames(GameTables t) => (t.Has("services") ? t.Rows("services") :
            t.Rows("goods").Where((row,i) => MarketOrder.ServiceSlot(t,i))).Select(x => Scalar.Text(x["id"])).ToArray();

        static bool Running(string id) => id == "haulage" || id == "railfreight" || id == "shipping" || id == "construction";

        static double Read(NativeWorld w, JToken marker, int index, double fallback = 0)
        {
            if (marker == null || marker.Type == JTokenType.Null || index < 0) return fallback;
            if (marker is JArray a) return index < a.Count ? Scalar.OptionalReal(a[index]) ?? fallback : fallback;
            var values = w.Column(marker);
            return index < values.Length ? NativeWorld.NumberAt(values, index) : fallback;
        }

        sealed class RefEq : IEqualityComparer<Recipe>
        {
            internal static readonly RefEq Instance = new RefEq();
            public bool Equals(Recipe a, Recipe b) => ReferenceEquals(a, b);
            public int GetHashCode(Recipe r) => System.Runtime.CompilerServices.RuntimeHelpers.GetHashCode(r);
        }

        sealed class RecipePlan
        {
            internal int[] Ks;          // active service indices with a valid first output
            internal double[] Per;      // that output's PerCapacity
            internal double[] Cost;     // per state, lazily computed
            internal bool[] Has;
        }

        static RecipePlan BuildPlan(Recipe recipe, bool[] isActive, int nK, int count)
        {
            var seen = new bool[nK];
            var ks = new List<int>(4);
            var per = new List<double>(4);
            foreach (var f in recipe.Outputs)
            {
                if (!f.IsService) continue;
                int idx = f.Index;
                if ((uint)idx >= (uint)nK || !isActive[idx] || seen[idx]) continue;
                seen[idx] = true;
                if (!(f.PerCapacity > 0)) continue;
                ks.Add(idx);
                per.Add(f.PerCapacity);
            }
            var plan = new RecipePlan { Ks = ks.ToArray(), Per = per.ToArray() };
            if (plan.Ks.Length > 0)
            {
                plan.Cost = new double[count];
                plan.Has = new bool[count];
            }
            return plan;
        }

        public static void MonthEnd(NativeWorld w, JArray reasons, JObject scratch)
        {
            var t = NativeData.Tables(w.Data);
            var names = Names(t);
            int nK = names.Length;
            var sv = w.State["services"];
            var recipes = Recipes.Shared(t);
            var price = w.Column<double>(w.State["markets"]["price"]);
            var local = w.Column<double>(sv["price"]);
            var basis = w.Column<double>(sv["base"]);
            int count = Scalar.Integer(w.State["dims"]["nStates"]);
            if (sv["floor"] == null)
            {
                if (count < 0) throw new ArgumentOutOfRangeException("count");
                var defaults = new double[nK];
                for (int k = 0; k < nK; k++) defaults[k] = Running(names[k]) ? .7 : .25;
                var init = new double[count*nK];
                for (int s = 0, o = 0; s < count; s++)
                    for (int k = 0; k < nK; k++, o++) init[o] = defaults[k];
                sv["floor"] = w.AddColumn(init);
            }
            var floor = w.Column<double>(sv["floor"]);
            var wages = w.Column<double>(w.State["labour"]["wage"]);
            int goods = price.Length / count, professions = wages.Length / count;
            // Resolve the recipe once per building, then accumulate in original
            // building order for each service. Only the first matching output counts.
            var isActive = new bool[nK];
            bool any = false;
            for (int k = 0; k < nK; k++)
                if (Running(names[k])) { isActive[k] = true; any = true; }
            if (!any) return;
            var costs = new double[basis.Length];
            var outputs = new double[basis.Length];
            var plans = new Dictionary<Recipe, RecipePlan>(RefEq.Instance);
            foreach (JObject building in w.State["buildings"])
            {
                double capacity = Scalar.Real(building["capacity"]);
                if (!(capacity > 0)) continue;
                int s = BuildingMetrics.StateOf(building);
                if ((uint)s >= (uint)count) continue;
                var recipe = recipes.ForBuilding(building);
                RecipePlan plan;
                if (recipe == null || !plans.TryGetValue(recipe, out plan))
                {
                    plan = BuildPlan(recipe, isActive, nK, count);
                    plans[recipe] = plan;
                }
                var ks = plan.Ks;
                if (ks.Length == 0) continue;
                double cost;
                if (plan.Has[s]) cost = plan.Cost[s];
                else
                {
                    cost = 0;
                    int sw = s*professions, sl = s*nK, sg = s*goods;
                    foreach (var job in recipe.Staff) cost += wages[sw+job.Profession]*job.PerCapacity;
                    foreach (var f in recipe.Inputs) cost += (f.IsService ? local[sl+f.Index] : price[sg+f.Index])*f.PerCapacity;
                    foreach (var f in recipe.Running) cost += (f.IsService ? local[sl+f.Index] : price[sg+f.Index])*f.PerCapacity;
                    plan.Cost[s] = cost;
                    plan.Has[s] = true;
                }
                var per = plan.Per;
                int row = s*nK;
                for (int j = 0; j < ks.Length; j++)
                {
                    int cell = row+ks[j];
                    costs[cell] += cost*capacity;
                    outputs[cell] += per[j]*capacity;
                }
            }
            for (int k = 0; k < nK; k++)
            {
                if (!isActive[k]) continue;
                for (int s = 0; s < count; s++)
                {
                    int cell = s*nK+k;
                    floor[cell] = outputs[cell] > 0 && basis[cell] > 0
                        ? Math.Min(1.75*.999, Math.Max(.25,costs[cell]/outputs[cell]/basis[cell])) : .7;
                }
            }
        }

        public static void Run(NativeWorld w, JArray reasons, JObject scratch)
        {
            var t = NativeData.Tables(w.Data);
            var names = Names(t);
            int nK = names.Length;
            var sv = w.State["services"];
            var nation = w.Column<int>(w.State["states"]["nation"]);
            var book = NativeClearing.Buffers(w,scratch).Book;
            var columns=new ServiceColumns(w,sv);
            var floors=new NativeWorld.NumericColumn(w,sv["floor"]);
            bool rent=Scalar.OptionalFlag(w.State["pop"]?["on"])??false;
            var rents=new NativeWorld.NumericColumn(w,rent?w.State["pop"]["rentCap"]:null);
            int player=NativeData.Tables(w.Data)["nations"].IndexOf(w.Nation??"");
            var observe=player>=0 ? NativeOrderTally.ForPlayer(w,player) : null;
            var laws=w.Column<sbyte>(w.State["nations"]["econ"]);
            var policies=new RationPolicy[laws.Length+1];
            var seen=new int[policies.Length];
            var bases=columns.Base;
            var currentPrices=w.Column<double>(sv["price"]);
            NativePosting.Week production=null;
            NativeHouseholds.Orders households=null;
            var freight=scratch.Annotation<NativeTraders.FreightOrders>();
            var curve=new PriceCurve(PriceCurve.ServiceCover,4,true);
            int nStates = nation.Length;
            int lawCount = laws.Length;
            for (int k = 0; k < nK; k++)
            {
                string id = names[k];
                if (id == "construction")
                {
                    var recipes = Recipes.Shared(t);
                    // Block-local copy so lambdas do not hoist the hot-loop array into a closure.
                    var nat = nation;
                    var states = Enumerable.Range(0,nat.Length);
                    // A national construction market covers exactly its member
                    // states. Unowned states clear individually, in state order.
                    int Market(int state) => (uint)state>=(uint)nat.Length ? int.MinValue :
                        nat[state]>=0 ? nat[state] : ~state;
                    var sites=(w.State["sites"] as JArray)?.Cast<JObject>()
                        .Select((site,i)=>(site,i)).Where(x=>Live(x.site))
                        .ToLookup(x=>Market(Scalar.Integer(x.site["state"])));
                    foreach (int s in states.Where(s => nat[s] < 0))
                        Construction(w,reasons,scratch,book,recipes,columns,new[]{s},k,-1,sites?[~s]);
                    foreach (var group in states.Where(s => nat[s] >= 0).GroupBy(s => nat[s]))
                        Construction(w,reasons,scratch,book,recipes,columns,group.ToArray(),k,group.Key,sites?[group.Key]);
                    continue;
                }
                bool lodging = id == "lodging";
                double floorDefault = Running(id) ? .7 : .25;
                for (int s = 0; s < nStates; s++)
                {
                    book.Reset(s,k,true);
                    int cell = s*nK+k;
                    production??=NativePosting.Active(w,reasons,scratch);
                    if(production.Plan.ServiceSellers[cell]?.Count>0)
                        NativePosting.PostServiceSells(production,book,s,k);
                    if(production.Plan.ServiceBuyers[cell]?.Count>0)
                        NativePosting.PostBuys(production,book,s,k,true);
                    NativeHouseholds.Post(w,households??=NativeHouseholds.OrdersFor(w,scratch),book,s,k,true);
                    NativeTraders.PostFreightBuys(w,book,freight,currentPrices,cell);
                    double cap = lodging ? rents.At(s) : 0;
                    double basis = bases[cell];
                    double floor = floors.At(cell,floorDefault)*basis;
                    int ns = nation[s];
                    int slot=(uint)ns<(uint)lawCount ? ns : lawCount;
                    if(seen[slot]!=k+1)
                    {
                        policies[slot]=NativeClearing.Policy(w,reasons,scratch,book);
                        seen[slot]=k+1;
                    }
                    book.ClearUniform(basis,curve,policies[slot],current:currentPrices[cell],
                        cap:cap>0 ? cap : double.PositiveInfinity,floor:floor);
                    if(player>=0 && ns==player)observe(book);
                    NativeClearing.SettleBook(w,reasons,scratch,book,book.Price);
                    Record(w,reasons,book,columns,cell,id,book.Price);
                }
            }
        }

        sealed class ServiceColumns
        {
            internal readonly double[] Base,Price,Expected,Last,Supply,Orders,Demand,Sold,Fill;
            internal readonly sbyte[] Bands;
            internal ServiceColumns(NativeWorld w,JToken sv)
            {
                double[] Field(string key)=>w.Column<double>(sv[key]);
                Supply=Field("supply");
                if(sv["sellOrd"]==null)sv["sellOrd"]=w.AddColumn(new double[Supply.Length]);
                Base=Field("base");Price=Field("price");Expected=Field("pe");Last=Field("lastPrice");
                Orders=Field("sellOrd");Demand=Field("demand");Sold=Field("sold");Fill=Field("fill");
                Bands=w.Column<sbyte>(sv["band"]);
            }
        }

        static void Record(NativeWorld w,JArray reasons,OrderBook book,ServiceColumns columns,int i,string id,double price)
        {
            double sold = 0;
            if(book.UniformFills) sold=book.BuyerFill;
            else foreach (ref readonly var order in book.Buyers) sold += order.Got;
            double sell = columns.Supply[i] = book.OfferAtPrice ?? book.SellTotal;
            columns.Orders[i] = book.NormalTotal;
            double buy = columns.Demand[i] = book.BuyTotal;
            columns.Sold[i] = sold;
            columns.Fill[i] = buy > 0 ? sold/buy : 1;
            columns.Last[i] = columns.Price[i];
            columns.Price[i] = price;
            var bands = columns.Bands;
            var expected = columns.Expected;
            if (id == "construction")
            {
                columns.Base[i] = expected[i] = price;
                bands[i] = 0;
                return;
            }
            expected[i] += .5*(price-expected[i]);
            int band = book.Rationed > 1e-12 && price >= columns.Base[i]*1.75*(1-1e-9) ? 1 :
                book.SellTotal > 0 && book.SoldTotal <= 0 ? -1 : 0;
            if (bands[i] == band) return;
            bands[i] = (sbyte)band;
            new ReportEvent { Kind="price",Actor=Scalar.Text(w.Data["states"]["rows"][book.State]["id"]),
                Act=band>0 ? "ceiling" : band<0 ? "floor" : "normal",Target="service",Item=id,
                Amount=price,A=buy,B=sell,C=buy>=sell?1:0 }.Emit(reasons);
        }
    }
}
```