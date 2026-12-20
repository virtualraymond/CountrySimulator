# NativeTraders.cs (act)

- C# file: `Unity/Assets/Simulation/Native/NativeTraders.cs`
- JavaScript reference: `core/trade/traders.js`
- Model: claude-opus-5-5 (high effort); 72148 tokens in, 17754 out, about $0.64
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

The file is mostly glue over types defined elsewhere (`GameTables`, `MarketGoods`, `TradeValues`, `Shelf`, `TradeRows`). The large structural wins, such as replacing JSON building records with dense arrays, would need other files to change; they are listed under Risks. The changes below stay inside this file and keep results bit-identical.

## 1. Changes

Ranked by expected gain. All speedups are estimates and unmeasured.

1. **Hot-path hoisting, `ComputeInventory` building loop.** `t["goods"]` was looked up once per lot in every building's `held` and `outAvg`. It is now looked up once per call. Each building's row base `s*width` is computed once, and `b["capacity"]` / `b["moth"]` are read once each instead of twice. Estimated 1.3–2× on inventory accumulation.
2. **Allocations / enumerators, `Spoil` trader-held pass.** The old code went through `stocked.Values<int>()`, an iterator state machine behind interface dispatch on every element. Each source now has its own loop: an index loop over the `JArray` using the same Newtonsoft conversion, a direct `foreach` over `Orders.Stocked`, and a direct `foreach` over `held.Positions()`. Each cell's `held[j]` and `j % cells` are read once. Estimated 1.2–1.5× on that pass.
3. **Hot-path hoisting, `Spoil` lots.** The goods table is fetched once, and `SpoilRates` is cached in a local instead of being fetched per lot. In the JSON fallback, `BuildingMetrics.StateOf(b)` used to run per spoiled lot; it now runs at most once per building, and still only when a loss actually happens. Estimated 1.1–1.3×.
4. **Arithmetic, `ComputeInventory` final loop and `Spoil` store loop.** `i % width` is replaced by a wrapping counter. `flow[i]` and `own[i]` are read once. The `?.`/`??` nullable lifting becomes a plain null check with the same values and the same operation order. Estimated 1.1–1.3× on those loops.
5. **Data access, dims.** `Area(w)` used to re-run `Width(w)`, costing three JSON path lookups. Width and cell count now come from one `dims` lookup per call. This is a small constant gain.
6. **Allocations, `Settle`.** The `new[]{"In","Out"}` array and the two string concatenations per call are gone. The work is unrolled into a helper with literal keys and the same evaluation order. The `yearly` loop uses a wrapping counter instead of `%`, except when width is 0, which keeps the original `DivideByZeroException`. Small gain.

## 2. Risks

- **Change 1:** assumes the `GameTables["goods"]` indexer is a pure lookup, so calling it once returns the same table every time. It was already invariant for the whole call.
- **Change 3:** assumes `goods.SpoilRates` and `Tables(w)` return the same values on every access (the original called `Tables(w)` twice). `MarketGoods` is still built once per call.
- **Change 2:** `Orders.Stocked` is still consulted only when `stockedTraders` is absent. A null `Stocked` still falls back to `held.Positions()`, exactly as `??` did.
- **Not done, would need other files to change:**
  - Caching `MarketGoods` per tables. It is unknown whether `MarketGoods` is mutable.
  - Keeping a dense per-building good-index array instead of walking `JObject` properties. This needs changes in `NativeWorld`/`BuildingMetrics`.
  - Caching `goods` id→index on `Shelf` items. This needs changes to the `Shelf` type.

  These would be the order-of-magnitude changes.

## 3. Optimised file

```csharp
using System;
using System.Linq;
using Ledger.Simulation.Markets;
using Newtonsoft.Json.Linq;
using Catalog = Ledger.Simulation.Inventory.Catalog;

namespace Ledger.Simulation
{
    public static partial class NativeTraders
    {
        static GameTables Tables(NativeWorld w) => NativeData.Tables(w.Data);

        static double[] Values(NativeWorld w, JToken t) => t == null || t.Type == JTokenType.Null ? null : w.Column<double>(t);
        static int Width(NativeWorld w) => Scalar.Integer(w.State["dims"]["nGoods"]);
        static int Area(NativeWorld w) => Width(w) * Scalar.Integer(w.State["dims"]["nStates"]);

        // One dims lookup for both numbers (same values as Width / Area).
        static void Dims(NativeWorld w, out int width, out int cells)
        {
            var dims = w.State["dims"];
            width = Scalar.Integer(dims["nGoods"]);
            cells = width * Scalar.Integer(dims["nStates"]);
        }

        // core/map/land.js level limits used by the inventory maker catalog.
        static readonly JObject Limits = JObject.Parse(@"{
            'farm':['slot','arable'],'opiump':['slot','arable'],'orchard':['slot','arable'],
            'cottonp':['slot','arable','cotton'],'sugarp':['slot','arable','sugar'],
            'tobaccop':['slot','arable','tobacco'],'teap':['slot','arable','tea'],
            'coffeep':['slot','arable','coffee'],'silkp':['slot','arable','silk'],
            'vineyard':['slot','arable','vine'],'stock':['slot','arable','pasture'],
            'timbercamp':['slot','forest'],'fishery':['slot','fish'],
            'rubberp':['dep','rubber'],'coalmine':['dep','coal'],'ironmine':['dep','iron'],
            'goldmine':['dep','gold'],'silvermine':['dep','silver'],'sulfurpit':['dep','sulphur'],
            'derrick':['dep','oil'],'coppermine':['dep','copper']}");

        internal sealed class InventoryScratch
        {
            internal double[] Shelf,Own,Idle,Gap,Spare;
            internal byte[] Makers;
            internal double[] Take(ref double[] buffer,int size,bool reset=true)
            {
                if(buffer==null || buffer.Length!=size)buffer=new double[size];
                else if(reset)Array.Clear(buffer,0,size);
                return buffer;
            }
        }

        static (byte[] makers, double[] shelf, double[] own, double[] gap, double[] spare, double[] idle) ComputeInventory(NativeWorld w,InventoryScratch work=null)
        {
            var t = Tables(w);
            var c = Simulation.Inventory.Catalogs.GetValue(t, x => new Catalog(x, Limits));
            var state = w.State;
            Dims(w, out int width, out int cells);
            var nations = NativeWorld.Integers(w.Column(state["states"]["nation"]));
            var fertility = Values(w, state["states"]["fertility"]) ?? c.Fertility;
            var tech = state["nations"]["tech"] is JObject marker ? w.Column<byte>(marker) : Array.Empty<byte>();
            work??=new InventoryScratch();
            var principles=Array.Empty<JObject>();
            if(state["diplo"]?["union"] is JObject unions)
            {
                var leaders=w.Column(unions);
                principles=new JObject[leaders.Length];
                var byLeader=new System.Collections.Generic.Dictionary<int,JObject>();
                if(state["diplo"]["blocs"] is JArray blocs)foreach(var bloc in blocs)
                {
                    int leader=Scalar.Integer(bloc["leader"]);
                    if(!byLeader.ContainsKey(leader))byLeader.Add(leader,bloc["principles"] as JObject);
                }
                for(int i=0;i<leaders.Length;i++)
                {
                    int id=NativeWorld.IntegerAt(leaders,i);
                    if(id>=0)byLeader.TryGetValue(id,out principles[i]);
                }
            }
            var makers=work.Makers=c.MakerStates(nations,tech,principles,work.Makers);
            var mods = Values(w, state["mods"]["output"]);
            var shelf = work.Take(ref work.Shelf,cells);
            var own = work.Take(ref work.Own,cells);
            var idle = work.Take(ref work.Idle,cells);
            // Invariant for the whole pass: one table lookup instead of one per lot.
            var goodsTable = t["goods"];
            foreach (JObject b in state["buildings"])
            {
                int s = BuildingMetrics.StateOf(b);
                int start = s * width;
                void Accumulate(JToken lots, double[] totals)
                {
                    if (!(lots is JObject items)) return;
                    if(items.Annotation<NativeWorld.Shelf>() is NativeWorld.Shelf row)
                    {
                        for(int k=0;k<row.Count;k++)
                        {
                            var item=row.Items[k];
                            int g=goodsTable.IndexOf(item.Good);
                            if(g>=0)totals[start+g]+=item.Quantity;
                        }
                        return;
                    }
                    foreach (var lot in items.Properties())
                    {
                        int g = goodsTable.IndexOf(lot.Name);
                        if (g >= 0) totals[start + g] += Scalar.Real(lot.Value);
                    }
                }
                Accumulate(b["held"], shelf);
                Accumulate(b["outAvg"], own);
                double idleSales=BuildingMetrics.Read(b,BuildingMetrics.Field.IdleSales)??0;
                var capToken = b["capacity"];
                if (BuildingMetrics.Plot(b) || Scalar.OptionalFlag(b["closed"]) == true || Scalar.OptionalFlag(b["mothballed"]) == true ||
                    !(Scalar.OptionalReal(capToken) > 0 && idleSales > 0)) continue;
                var recipe = c.Recipes.ForBuilding(b);
                double capacity = Scalar.Real(capToken);
                var mothToken = b["moth"];
                if (Scalar.OptionalReal(mothToken) > 0) capacity -= Scalar.Real(mothToken);
                foreach (var output in recipe.Outputs)
                {
                    if (output.IsService) continue;
                    int i = start + output.Index;
                    double full = output.PerCapacity * capacity * mods[i];
                    if (recipe.YieldApplies) full *= fertility[s];
                    idle[i] += full * idleSales;
                }
            }
            var held = w.TradeValues(state["trade"]["held"]);
            foreach (int j in held.Positions())
            {
                double h = held[j];
                if (h > 0) shelf[j % cells] += h;
            }
            var markets = state["markets"];
            var flow = Values(w, markets["flowAvg"]);
            var exports = Values(w, markets["exportAvg"]);
            var wait = Values(w, markets["seedWaitAvg"]);
            var gap = work.Take(ref work.Gap,cells,false);
            var spare = work.Take(ref work.Spare,cells,false);
            var cover = c.Cover;
            // g tracks i % width (cells > 0 implies width > 0).
            for (int i = 0, g = 0; i < cells; i++)
            {
                double f = flow[i], o = own[i];
                gap[i] = f - (wait != null ? wait[i] : 0) - o;
                double excess = Math.Max(0, shelf[i] - cover[g] * f) / 8;
                spare[i] = excess + Math.Max(0, o - Math.Max(0, f - (exports != null ? exports[i] : 0))) + idle[i];
                if (++g == width) g = 0;
            }
            return (makers, shelf, own, gap, spare, idle);
        }

        // UI inspections must not register transient arrays in the published world.
        public static (double[] spare, double[] gap) InventoryValues(NativeWorld w)
        {
            var view = ComputeInventory(w);
            return (view.spare, view.gap);
        }

        public static JObject Inventory(NativeWorld w, bool includeIdle = false)
        {
            // Only the scheduled freight pass retains its inventory through booking.
            // Forecasts, network opening offers and UI inspections get private buffers.
            var workspace=includeIdle && w.RouteBuffers!=null ? w.RouteBuffers.Inventory??=new InventoryScratch() : null;
            var (makers, shelf, own, gap, spare, idle) = ComputeInventory(w,workspace);
            var result = new JObject { ["makers"] = w.AddColumn(makers), ["shelf"] = w.AddColumn(shelf),
                ["own"] = w.AddColumn(own), ["gap"] = w.AddColumn(gap), ["spare"] = w.AddColumn(spare) };
            if (includeIdle) result["idle"] = w.AddColumn(idle);
            return result;
        }

        static void Record(double[] used, double[] spoiled, int i, double loss)
        {
            used[i] += loss;
            spoiled[i] += loss;
        }

        public static void Spoil(NativeWorld w, JArray reasons, JObject scratch)
        {
            using var routeScope = TradeRows.Open(w);
            var tables = Tables(w);
            var goods = new MarketGoods(tables);
            var goodsTable=tables["goods"];
            var rates = goods.SpoilRates;
            Dims(w, out int width, out int cells);
            var state = w.State;
            var trade = state["trade"];
            var used = Values(w, state["flows"]["used"]);
            var spoiled = Values(w, state["flows"]["spoiled"]);
            var stock = Values(w, state["stocks"]["qty"]);
            var input = Values(w, state["stocks"]["inQty"]);
            var store = Values(w, state["stocks"]["store"]);
            foreach (var b in state["buildings"])
            {
                void Lose(JToken items, bool incoming)
                {
                    if (!(items is JObject lots)) return;
                    if(lots.Annotation<NativeWorld.Shelf>() is NativeWorld.Shelf row)
                    {
                        int start=BuildingMetrics.StateOf(b)*width;
                        for(int k=0;k<row.Count;k++)
                        {
                            var item=row.Items[k];
                            int g=goodsTable.IndexOf(item.Good);
                            if(g<0)continue;
                            double q=item.Quantity,loss=q*rates[g];
                            if(!(loss>0))continue;
                            int i=start+g;
                            double left=q-loss;
                            if(left<=1e-12)row.RemoveAt(k--);
                            else row.Items[k].Quantity=left;
                            if(incoming)input[i]-=left<=1e-12?q:loss;
                            else stock[i]-=loss;
                            Record(used,spoiled,i,loss);
                        }
                        return;
                    }
                    // Each lot affects a distinct good. Save the sibling before
                    // removing a depleted entry from the live inventory.
                    int rowStart = 0;
                    bool haveStart = false;
                    for (var entry=lots.First;entry!=null;)
                    {
                        var property=(JProperty)entry;
                        entry=entry.Next;
                        string id=property.Name;
                        int g=goodsTable.IndexOf(id);
                        if (g<0) continue;
                        double q = Scalar.OptionalReal(property.Value) ?? 0, loss = q * rates[g];
                        if (!(loss > 0)) continue;
                        if (!haveStart) { rowStart = BuildingMetrics.StateOf(b) * width; haveStart = true; }
                        int i = rowStart + g;
                        double left = q - loss;
                        if (left <= 1e-12) lots.Remove(id); else NativeWorld.Put(lots, id, left);
                        if (incoming) input[i] -= left <= 1e-12 ? q : loss;
                        else stock[i] -= loss;
                        Record(used, spoiled, i, loss);
                    }
                }
                Lose(b["held"], false);
                Lose(b["inStock"], true);
            }
            if (width > 0)
            {
                for (int i = 0, gw = 0; i < store.Length; i++)
                {
                    int g = gw;
                    if (++gw == width) gw = 0;
                    double loss = store[i] * rates[g];
                    if (!(loss > 0)) continue;
                    store[i] -= loss;
                    stock[i] -= loss;
                    Record(used, spoiled, i, loss);
                }
            }
            else
            {
                for (int i = 0; i < store.Length; i++)
                {
                    double loss = store[i] * rates[i % width];
                    if (!(loss > 0)) continue;
                    store[i] -= loss;
                    stock[i] -= loss;
                    Record(used, spoiled, i, loss);
                }
            }
            var held = w.TradeValues(trade["held"]);
            var stocked = scratch["stockedTraders"] as JArray;
            if (stocked != null) scratch["stockedTraders"] = null;
            void SpoilAt(int j)
            {
                double h = held[j];
                double loss = h * rates[j % width];
                if (!(loss > 0)) return;
                held[j] = h - loss;
                int cell = j % cells;
                stock[cell] -= loss;
                Record(used, spoiled, cell, loss);
            }
            // Clearing only subtracts inventory. Reuse its positive entries in
            // original order, with a dense fallback for standalone settlement.
            bool visited = false;
            if (stocked != null)
            {
                // Same conversion and flattening as JArray.Values<int>().
                for (int k = 0; k < stocked.Count; k++)
                {
                    var token = stocked[k];
                    if (token is JValue) SpoilAt(token.Value<int>());
                    else foreach (var child in token.Children()) SpoilAt(child.Value<int>());
                }
                visited = true;
            }
            else if (scratch.Annotation<Orders>() is Orders orders && ReferenceEquals(orders.Held,held))
            {
                var positions = orders.Stocked;
                if (positions != null)
                {
                    foreach (int j in positions) SpoilAt(j);
                    visited = true;
                }
            }
            if (!visited) foreach (int j in held.Positions()) SpoilAt(j);
            foreach (var r in TradeRows.Get(w))
            {
                int src = r.Src, g = r.Good;
                double rate = rates[g], q = r.Waiting;
                if (src < 0 || !(rate > 0 && q > 0)) continue;
                int i = src * width + g;
                double loss = q * rate;
                r.Waiting = q - loss;
                double unpaid=r.Unpaid;
                if (unpaid != 0) r.Unpaid = unpaid * (1 - rate);
                stock[i] -= loss;
                Record(used, spoiled, i, loss);
            }
        }

        static void PublishWeek(NativeWorld w, JToken trade, string money, string week)
        {
            var amounts = Values(w, trade[money]);
            amounts.CopyTo(Values(w, trade[week]), 0);
            Array.Clear(amounts, 0, amounts.Length);
        }

        public static void Settle(NativeWorld w, JArray reasons, JObject scratch)
        {
            var state = w.State;
            var trade = state["trade"];
            if (trade["moneyIn"] is JObject)
            {
                PublishWeek(w, trade, "moneyIn", "weekIn");
                PublishWeek(w, trade, "moneyOut", "weekOut");
            }
            if (Scalar.Integer(state["week"]) != 0 || state["continent"]["overseas"] is JObject) return;
            var yearly = new double[Width(w)];
            var made = Values(w, state["flows"]["made"]);
            int n = yearly.Length;
            if (n > 0)
            {
                for (int i = 0, g = 0; i < made.Length; i++)
                {
                    yearly[g] += 52 * made[i];
                    if (++g == n) g = 0;
                }
            }
            else for (int i = 0; i < made.Length; i++) yearly[i % yearly.Length] += 52 * made[i];
            // Reference and current prices start equal but must stay independent.
            var overseas=TraderSettlement.Initialize(yearly,Tables(w),(kind,values)=>w.AddColumn((Array)values.Clone(),kind));
            state["continent"]["overseas"] = overseas;
        }
    }
}
```