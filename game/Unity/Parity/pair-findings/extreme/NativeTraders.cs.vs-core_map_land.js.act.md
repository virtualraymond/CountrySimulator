# NativeTraders.cs (act)

- C# file: `Unity/Assets/Simulation/Native/NativeTraders.cs`
- JavaScript reference: `core/map/land.js`
- Model: claude-opus-5-5 (high effort); 7313 tokens in, 10296 out, about $0.24
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## Changes

This file has no structural hotspot such as a quadratic scan or a per-call parse. Its cost is dominated by per-item JSON and table lookups inside the building loops, so the gains below are moderate constant factors. All estimates are unmeasured.

1. **Hot-path hoisting (ComputeInventory `Accumulate`)**: `t["goods"]` was looked up for every lot of every building. It is now resolved once per call, and `s*width` is computed once per building. Estimated 1.2–1.6× on the building-accumulation loop.
2. **Hot-path hoisting (Spoil)**: `Tables(w)` was called twice and is now called once. `goods.SpoilRates` is read once into a local instead of once per lot or cell. In the JObject fallback path, `BuildingMetrics.StateOf(b)` ran once per spoiling lot; it now runs once per inventory, computed lazily the first time it is needed. That keeps the same exception behaviour when nothing spoils. Estimated 1.1–1.4× on the spoil loops.
3. **Integer-division removal (inventory gap/spare loop, Spoil store loop, Settle yearly loop)**: `i % width` (and `j % cells`, used twice) is replaced by a wrapping counter, or computed once. The original modulo path is kept when width ≤ 0, so edge-case exceptions are unchanged. Estimated 1.05–1.2× on those loops.
4. **Fewer repeated JToken lookups (ComputeInventory)**: `b["capacity"]` and `b["moth"]` were each looked up twice per building. Each token is now fetched once and passed to the same `Scalar` calls. Estimated 1.05× on the building loop.
5. **Fewer repeated indexer reads**: `held[j]` was read twice per position in both inventory and spoil, and is now cached in a local. Estimated small, about 1.02–1.05×.
6. **Allocations (Settle)**: removed the `new[] {"In","Out"}` array and the per-iteration string concatenation; the keys are now fixed literals. Negligible gain overall, but it removes three allocations per call.

The floating-point expressions are evaluated in the original order with the original operands. This includes the explicit `- 0` when `wait` is null and the original `Math.Max` calls.

## Risks

- **Hoisting `goods.SpoilRates`** assumes the property returns the same, unmutated rate array throughout one `Spoil` call. This is the evident intent of the code; if it is not true, revert that hoist.
- **Caching `held[j]`** assumes the `TradeValues` indexer getter has no side effects.

Possible larger gains that would need other files to change:
- Pre-resolving shelf good ids to integer indices in `NativeWorld.Shelf`.
- Giving `TradeRows` and `held.Positions()` allocation-free struct enumerators.

Neither was done here.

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
            int width = Width(w), cells = Area(w);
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
                        var rowItems=row.Items;
                        int count=row.Count;
                        for(int k=0;k<count;k++)
                        {
                            var item=rowItems[k];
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
                if (BuildingMetrics.Plot(b) || Scalar.OptionalFlag(b["closed"]) == true || Scalar.OptionalFlag(b["mothballed"]) == true)
                    continue;
                var capacityToken = b["capacity"];
                if (!(Scalar.OptionalReal(capacityToken) > 0 && idleSales > 0)) continue;
                var recipe = c.Recipes.ForBuilding(b);
                double capacity = Scalar.Real(capacityToken);
                var mothToken = b["moth"];
                if (Scalar.OptionalReal(mothToken) > 0) capacity -= Scalar.Real(mothToken);
                bool yieldApplies = recipe.YieldApplies;
                foreach (var output in recipe.Outputs)
                {
                    if (output.IsService) continue;
                    int i = start + output.Index;
                    double full = output.PerCapacity * capacity * mods[i];
                    if (yieldApplies) full *= fertility[s];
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
            bool wrap = width > 0;
            for (int i = 0, gc = 0; i < cells; i++)
            {
                int gi = wrap ? gc : i % width;
                double fl = flow[i], o = own[i];
                double wv = wait != null ? wait[i] : 0;
                gap[i] = fl - wv - o;
                double excess = Math.Max(0, shelf[i] - cover[gi] * fl) / 8;
                double ex = exports != null ? exports[i] : 0;
                spare[i] = excess + Math.Max(0, o - Math.Max(0, fl - ex)) + idle[i];
                if (wrap && ++gc == width) gc = 0;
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

        public static void Spoil(NativeWorld w, JArray reasons, JObject scratch)
        {
            using var routeScope = TradeRows.Open(w);
            var tables = Tables(w);
            var goods = new MarketGoods(tables);
            var goodsTable=tables["goods"];
            var rates = goods.SpoilRates;
            int width = Width(w), cells = Area(w);
            var state = w.State;
            var trade = state["trade"];
            var used = Values(w, state["flows"]["used"]);
            var spoiled = Values(w, state["flows"]["spoiled"]);
            var stock = Values(w, state["stocks"]["qty"]);
            var input = Values(w, state["stocks"]["inQty"]);
            var store = Values(w, state["stocks"]["store"]);
            void Record(int i, double loss)
            {
                used[i] += loss;
                spoiled[i] += loss;
            }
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
                            Record(i,loss);
                        }
                        return;
                    }
                    // Each lot affects a distinct good. Save the sibling before
                    // removing a depleted entry from the live inventory.
                    bool haveStart=false;
                    int lotStart=0;
                    for (var entry=lots.First;entry!=null;)
                    {
                        var property=(JProperty)entry;
                        entry=entry.Next;
                        string id=property.Name;
                        int g=goodsTable.IndexOf(id);
                        if (g<0) continue;
                        double q = Scalar.OptionalReal(property.Value) ?? 0, loss = q * rates[g];
                        if (!(loss > 0)) continue;
                        if (!haveStart) { lotStart = BuildingMetrics.StateOf(b) * width; haveStart = true; }
                        int i = lotStart + g;
                        double left = q - loss;
                        if (left <= 1e-12) lots.Remove(id); else NativeWorld.Put(lots, id, left);
                        if (incoming) input[i] -= left <= 1e-12 ? q : loss;
                        else stock[i] -= loss;
                        Record(i, loss);
                    }
                }
                Lose(b["held"], false);
                Lose(b["inStock"], true);
            }
            int storeLength = store.Length;
            if (width > 0)
            {
                for (int i = 0, g = 0; i < storeLength; i++, g = (g + 1 == width) ? 0 : g + 1)
                {
                    double loss = store[i] * rates[g];
                    if (!(loss > 0)) continue;
                    store[i] -= loss;
                    stock[i] -= loss;
                    Record(i, loss);
                }
            }
            else
            {
                for (int i = 0; i < storeLength; i++)
                {
                    double loss = store[i] * rates[i % width];
                    if (!(loss > 0)) continue;
                    store[i] -= loss;
                    stock[i] -= loss;
                    Record(i, loss);
                }
            }
            var held = w.TradeValues(trade["held"]);
            var stocked = scratch["stockedTraders"] as JArray;
            if (stocked != null) scratch["stockedTraders"] = null;
            // Clearing only subtracts inventory. Reuse its positive entries in
            // original order, with a dense fallback for standalone settlement.
            System.Collections.Generic.IEnumerable<int> positions=stocked?.Values<int>();
            if (positions==null && scratch.Annotation<Orders>() is Orders orders && ReferenceEquals(orders.Held,held))
                positions=orders.Stocked;
            foreach (int j in positions ?? held.Positions())
            {
                double h = held[j];
                double loss = h * rates[j % width];
                if (!(loss > 0)) continue;
                held[j] = h - loss;
                int cell = j % cells;
                stock[cell] -= loss;
                Record(cell, loss);
            }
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
                Record(i, loss);
            }
        }

        static void RollWeek(NativeWorld w, JToken trade, string moneyKey, string weekKey)
        {
            var amounts = Values(w, trade[moneyKey]);
            amounts.CopyTo(Values(w, trade[weekKey]), 0);
            Array.Clear(amounts, 0, amounts.Length);
        }

        public static void Settle(NativeWorld w, JArray reasons, JObject scratch)
        {
            var state = w.State;
            var trade = state["trade"];
            if (trade["moneyIn"] is JObject)
            {
                RollWeek(w, trade, "moneyIn", "weekIn");
                RollWeek(w, trade, "moneyOut", "weekOut");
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
            else
            {
                for (int i = 0; i < made.Length; i++) yearly[i % n] += 52 * made[i];
            }
            // Reference and current prices start equal but must stay independent.
            var overseas=TraderSettlement.Initialize(yearly,Tables(w),(kind,values)=>w.AddColumn((Array)values.Clone(),kind));
            state["continent"]["overseas"] = overseas;
        }
    }
}
```