# NativePosting.cs (act)

- C# file: `Unity/Assets/Simulation/Native/NativePosting.cs`
- JavaScript reference: `core/production.js`
- Model: claude-opus-5-5 (high effort); 34372 tokens in, 11102 out, about $0.36
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## Changes

1. **Hot-path restructuring / data layout (sector-bid block in `PostBuys`)**: For each construction-sector goods order, the original code did a `JObject` lookup for `scratchSectorBid`, two `w.Column<>` resolutions, a parse of `State["week"]` and the `Nations[s]*G+idx` index. All of these are fixed for the duration of one `PostBuys` call. They are now resolved once, lazily, at the first sector goods order. The column is still created at the same moment as before. Estimated ~3–6x on that block and ~1.5–2x per sector order (unmeasured).
2. **Caching (revenue/cost per recipe within one `PostBuys` call)**: Output value and input cost at expected prices depend only on `(s, recipe)`. Consecutive orders often share a recipe, for example several farms on the same method in one state. The last result is memoised. The sums are formed in the same order, so the doubles are bit-identical. Estimated ~1.2–1.5x on the order loop when recipes repeat (unmeasured).
3. **Hot-path restructuring (expected-price reads)**: A new internal `Week.Expected(s, index, service)` reads the `pe` column directly. It skips the `string key` overload and its two-level string-compare dispatch for each recipe flow. The same null→0 semantics are kept. Estimated ~1.1x on price lookups (unmeasured).
4. **Hoisting (`ConstructionUse(s)`)**: This was called once per sector order with the same `s`. It is now computed once per call on first use. Small gain, sector orders only (unmeasured).
5. **Hoisting (loop invariants)**: `Plan`, `Inputs`, `Store[idx]`/`!service` and the `sector && !service` test are lifted out of the loop. Estimated ~1.05x (unmeasured).
6. **Allocations (`NoteSold`/`Object` helper)**: The helper did a double property lookup and a cast. It now does one lookup and reuses the created instance. Same JSON result. Small gain (unmeasured).
7. **Allocations (`Week` constructor)**: Replaced `Enumerable.Repeat(-1,count).ToArray()` with a plain fill loop. Hoisted `T["goods"]` out of the per-good loop. This is one-time per week, so the gain is negligible but there is no LINQ left.

## Risks

- **Change 2 (recipe memo)**: This assumes no price column is mutated while a single `PostBuys` call is posting orders. The callees in the loop are `Fill`, `GetProducer`, `InOf`, `ConstructionUse` and `AddBuy`. None of them should write prices: they post orders, they do not clear. If any of them does, results could differ.
- **Change 4 (`ConstructionUse` hoist)**: This assumes `ConstructionUse(s)` returns the same value for the same `s` within one call. The JS `cpUse` caches the value per week.

Everything else is behaviour-identical.

## Optimised file

```csharp
using System;
using Ledger.Simulation.Markets;
using Ledger.Simulation.Production;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativePosting
    {
        internal sealed class Week
        {
            public bool NoReserves;
            NativeHouseholds.PlotInputs plots;
            public NativeHouseholds.PlotInputs Plots=>plots??=new NativeHouseholds.PlotInputs(W);
            public readonly NativeWorld W;
            public readonly GameTables T;
            public readonly ProductionPlan Plan;
            public readonly ProductionInputs Inputs;
            public readonly int G, K, Grain, Sector, Cart;
            public readonly int[] Nations;
            public readonly NativeWorld.NumericColumn Dues;
            public readonly JArray Reasons;
            readonly JArray buildings;
            readonly double[] goodsExpected,servicesExpected,goodsBase,servicesBase,goodsPrice,servicesPrice;
            public readonly bool[] Store;
            // Supply and staffing are fixed before orders are posted. Prices
            // still move within the week and must be read from their columns.
            internal struct Producer
            {
                internal double Capacity,Run,Scale;
                internal bool Ready,Public,Stopped,Sector;
                internal JToken Account;
            }
            readonly Producer[] producers;
            internal readonly double[] Output,PoliticalOutput,Fertility,Made,Offers;
            internal readonly string[] GoodIds;
            internal readonly double[] Bulk;
            internal JToken Account(int index,JObject building) =>
                producers[index].Account??=building["acct"];
            internal readonly JObject ClassByType;
            internal readonly bool HasPolitics;
            internal ref readonly Producer GetProducer(int index,JObject row)
            {
                ref var item=ref producers[index];
                if(!item.Ready)
                {
                    string type=BuildingMetrics.KindOf(row);
                    item.Capacity=Scalar.Real(row["capacity"]);
                    item.Run=(BuildingMetrics.Read(row,BuildingMetrics.Field.Run)??0);
                    item.Scale=Inputs.EconomyOfScale(row);
                    item.Public=Scalar.OptionalFlag(T.Find("buildings",type)?["public"])==true;
                    item.Stopped=Inputs.Stopped(index);
                    item.Sector=type=="construction" && Sector>=0;
                    item.Ready=true;
                }
                return ref item;
            }
            public Week(NativeWorld w, JArray reasons, JObject scratch)
            {
                W = w;
                buildings=(JArray)w.State["buildings"];
                producers=new Producer[buildings.Count];
                // Bind each column once. The price setters mutate its elements during clearing.
                double[] Bind(string group,string field) => w.State[group]?[field] is JObject marker ? w.Column<double>(marker) : null;
                Output=Bind("mods","output");
                PoliticalOutput=Bind("politics","outMult");
                HasPolitics=w.State["politics"] is JObject;
                if(HasPolitics)ClassByType=w.State["politics"]["typeCls"] as JObject;
                Offers=Bind("politics","offerMult");
                Made=Bind("flows","made");
                Fertility=Bind("states","fertility");
                goodsExpected=Bind("markets","pe");
                servicesExpected=Bind("services","pe");
                goodsBase=Bind("markets","base");
                servicesBase=Bind("services","base");
                goodsPrice=Bind("markets","price");
                servicesPrice=Bind("services","price");
                T = NativeData.Tables(w.Data);
                Reasons = reasons;
                Plan = scratch.Annotation<ProductionPlan>() ?? throw new InvalidOperationException("Missing production plan");
                var recipes = Recipes.Shared(T);
                Dues = new NativeWorld.NumericColumn(w,scratch["hh"]?["dues"]);
                Inputs = new ProductionInputs(w.State,T,recipes,Reason,plan:Plan,native:w);
                Nations = w.Column<int>(w.State["states"]["nation"]);
                var goods = T["goods"];
                G = goods.Count;
                K = recipes.ServiceCount;
                Store=new bool[G];
                GoodIds=new string[G];
                Bulk=new double[G];
                for(int i=0;i<G;i++)
                {
                    var good=goods[i];
                    GoodIds[i]=Scalar.Text(good["id"]);
                    Store[i]=Scalar.Text(good["spoil"])!="Never stored";
                    var bulk=good["bulk"];
                    if(bulk?.Type==JTokenType.Float || bulk?.Type==JTokenType.Integer)Bulk[i]=Scalar.Real(bulk);
                }
                Grain = goods.IndexOf(Scalar.Text(T.Find("needs","staple_food")?["goods"]?.First?["good"]) ?? "grain");
                if (Grain < 0) Grain = goods.IndexOf("grain");
                Sector = recipes.ServiceIndex("construction");
                Cart = recipes.ServiceIndex("haulage");
            }
            public JObject Building(int b) => (JObject)buildings[b];
            public void Reason(JObject obj) { obj["week"] = W.State["week"]; Reasons.Add(obj); }
            public void Alert(JObject obj) { obj["week"] = W.State["week"]; ((JArray)W.State["alerts"]).Add(obj); }
            public double Price(int s, Recipe.Flow flow, string key = "pe")
            {
                return Price(s,flow.Index,flow.IsService,key);
            }
            public double Price(int s,int index,bool service,string key)
            {
                var column = service
                    ? key=="pe" ? servicesExpected : key=="base" ? servicesBase : servicesPrice
                    : key=="pe" ? goodsExpected : key=="base" ? goodsBase : goodsPrice;
                return column?[s * (service ? K : G) + index] ?? 0;
            }
            // Expected price ("pe") without the string-key dispatch; same null -> 0 semantics as Price(..., "pe").
            internal double Expected(int s,int index,bool service)
            {
                if(service)
                {
                    var c=servicesExpected;
                    return c==null ? 0 : c[s*K+index];
                }
                var g=goodsExpected;
                return g==null ? 0 : g[s*G+index];
            }
        }

        internal static Week Active(NativeWorld w,JArray reasons,JObject scratch)
        {
            var p = scratch.Annotation<Week>();
            if (p == null) scratch.AddAnnotation(p = new Week(w,reasons,scratch));
            return p;
        }

        static void Add(JToken obj,string key,double value) => NativeWorld.Put(obj,key,(Scalar.OptionalReal(obj[key]) ?? 0) + value);
        static JObject Object(JToken bd,string name)
        {
            if (bd[name] is JObject existing) return existing;
            var created = new JObject();
            bd[name] = created;
            return created;
        }
        static void Fill(JToken bd,int tag,double value)
        {
            if (tag == -1 || tag == -2) return;
            string key = tag >= 0 ? "inFill" : "runFill";
            int i = tag >= 0 ? tag : -3 - tag;
            InputFills.Write(bd,key,i,value);
        }

        public static void PostBuys(NativeWorld w,JArray reasons,JObject scratch,OrderBook book) =>
            PostBuys(w,reasons,scratch,book,book.State,book.Item,book.IsService);

        public static void PostBuys(NativeWorld w,JArray reasons,JObject scratch,OrderBook book,int s,int idx,bool service)
        {
            PostBuys(Active(w,reasons,scratch),book,s,idx,service);
        }

        internal static void PostBuys(Week p,OrderBook book,int s,int idx,bool service)
        {
            var plan = p.Plan;
            var list = service ? plan.ServiceBuyers[s*p.K+idx] : plan.GoodBuyers[s*p.G+idx];
            if (list == null) return;
            var w = p.W;
            var inputs = p.Inputs;
            bool storable = !service && p.Store[idx];

            // Per-call invariants, resolved lazily at first use (same moment as the original per-order code).
            bool useReady = false; double useShare = 0;
            bool sectorReady = false; double[] sectorPrices = null; int[] sectorWeeks = null; int sectorK = 0, sectorWeek = 0;
            bool haveLast = false; Recipe lastRecipe = null; double lastRevenue = 0, lastCost = 0;

            foreach (var order in list)
            {
                int b = order.Building, tag = order.Slot;
                var bd = p.Building(b);
                var recipe = plan.Methods[b];
                ref readonly var producer=ref p.GetProducer(b,bd);
                if (tag != -2 && producer.Stopped) { Fill(bd,tag,tag >= 0 ? 1 : 0); continue; }
                double running = producer.Capacity * producer.Run * producer.Scale;
                double qty = tag == -2 ? plan.Carting[b] : order.Quantity * running;
                bool sector = tag >= 0 && producer.Sector;
                if (sector)
                {
                    if (!useReady) { useShare = inputs.ConstructionUse(s); useReady = true; }
                    qty *= useShare;
                }
                double current = qty;
                if (tag >= 0 && storable && qty > 0)
                    qty = Math.Max(0,qty + (4 * qty - inputs.Stocks.InOf(bd,idx)) / 4);
                if (!(qty > 0)) { Fill(bd,tag,1); continue; }
                double revenue, cost;
                if (haveLast && ReferenceEquals(recipe,lastRecipe)) { revenue = lastRevenue; cost = lastCost; }
                else
                {
                    revenue = 0; cost = 0;
                    foreach (var f in recipe.Outputs) revenue += f.PerCapacity * p.Expected(s,f.Index,f.IsService);
                    foreach (var f in recipe.Inputs) cost += f.PerCapacity * p.Expected(s,f.Index,f.IsService);
                    lastRecipe = recipe; lastRevenue = revenue; lastCost = cost; haveLast = true;
                }
                double bid;
                if (tag >= 0)
                {
                    var slot = recipe.Inputs[tag];
                    bid = (revenue - (cost - order.Quantity * p.Expected(s,slot.Index,slot.IsService))) / order.Quantity;
                }
                else bid = (revenue - cost) * running / qty;
                bool sectorGoods = sector && !service;
                if (sectorGoods || producer.Public)
                {
                    double basis=p.Price(s,idx,service,"base");
                    bid=1.75*(basis!=0?basis:p.Price(s,idx,service,"price"));
                }
                if (!(bid > 0)) bid = 0;
                if (tag <= -3 || (tag >= 0 && service)) Fill(bd,tag,0);
                if (sectorGoods)
                {
                    if (!sectorReady)
                    {
                        if (!(w.State["scratchSectorBid"] is JObject))
                        {
                            int count = p.T["nations"].Count * p.G;
                            var initial = new int[count];
                            for (int i = 0; i < initial.Length; i++) initial[i] = -1;
                            w.State["scratchSectorBid"] = new JObject {
                                ["bid"] = w.AddColumn(new double[count]),
                                ["week"] = w.AddColumn(initial)
                            };
                        }
                        var bids = w.State["scratchSectorBid"];
                        sectorPrices = w.Column<double>(bids["bid"]);
                        sectorWeeks = w.Column<int>(bids["week"]);
                        sectorK = p.Nations[s] * p.G + idx;
                        sectorWeek = Scalar.Integer(w.State["week"]);
                        sectorReady = true;
                    }
                    if (sectorWeeks[sectorK] != sectorWeek || sectorPrices[sectorK] < bid) sectorPrices[sectorK] = bid;
                    sectorWeeks[sectorK] = sectorWeek;
                }
                book.AddBuy(Holder.Building,b,qty,bid,BuyerClass.Building,-1,recipe.TypeIndex,tag,current);
            }
        }

        public static void NoteBuy(NativeWorld w,JArray reasons,JObject scratch,int b,int tag,double ordered,double got,double cost)
        {
            var p = Active(w,reasons,scratch);
            var bd = p.Building(b);
            if (tag <= -3 || (tag >= 0 && p.Plan.Methods[b].Inputs[tag].IsService))
                Fill(bd,tag,ordered > 0 ? Math.Min(1,got / ordered) : 1);
            WeeklyAccount.Add(p.Account(b,bd),WeeklyAccount.Field.Inputs,cost);
        }


        public static void NoteSale(NativeWorld w,JArray reasons,JObject scratch,int b,int idx,bool service,double got,double revenue)
        {
            var p = Active(w,reasons,scratch);
            var bd = p.Building(b);
            var a = p.Account(b,bd);
            WeeklyAccount.Add(a,WeeklyAccount.Field.Sold,got);
            WeeklyAccount.Add(a,WeeklyAccount.Field.Revenue,revenue);
            if (service) return;
            int s = BuildingMetrics.StateOf(bd);
            if (BuildingMetrics.Plot(bd))
            {
                if (idx == p.Grain)
                {
                    double dues = p.Dues.At(s);
                    WeeklyAccount.Add(a,WeeklyAccount.Field.RevDues,revenue * dues);
                    WeeklyAccount.Add(a,WeeklyAccount.Field.RevFood,revenue * (1 - dues));
                }
                else { WeeklyAccount.Add(a,WeeklyAccount.Field.RevFab,revenue); WeeklyAccount.Add(a,WeeklyAccount.Field.SoldFab,got); }
                return;
            }
            if (p.Plan.Methods[b].MainGood?.Index == idx) WeeklyAccount.Add(a,WeeklyAccount.Field.MainSold,got);
            double bulk = p.Bulk[idx];
            if (p.Cart >= 0 && bulk > 0)
                p.Plan.Carting[b] += .01 * bulk * got * (p.Plan.Rail[s] ? .5 : 1);
        }

        public static void NoteSold(NativeWorld w,int b,string id,double got)
        {
            var avg = Object(w.State["buildings"][b],"soldAvg");
            double previous = NativeWorld.Shelf.Read(avg,id) ?? got;
            NativeWorld.Shelf.Write(avg,id,previous + (got - previous) / 13);
        }
    }
}
```