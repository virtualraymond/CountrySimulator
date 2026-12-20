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
            foreach (JObject b in state["buildings"])
            {
                int s = BuildingMetrics.StateOf(b);
                void Accumulate(JToken lots, double[] totals)
                {
                    if (!(lots is JObject items)) return;
                    if(items.Annotation<NativeWorld.Shelf>() is NativeWorld.Shelf row)
                    {
                        for(int k=0;k<row.Count;k++)
                        {
                            var item=row.Items[k];
                            int g=t["goods"].IndexOf(item.Good);
                            if(g>=0)totals[s*width+g]+=item.Quantity;
                        }
                        return;
                    }
                    foreach (var lot in items.Properties())
                    {
                        int g = t["goods"].IndexOf(lot.Name);
                        if (g >= 0) totals[s * width + g] += Scalar.Real(lot.Value);
                    }
                }
                Accumulate(b["held"], shelf);
                Accumulate(b["outAvg"], own);
                double idleSales=BuildingMetrics.Read(b,BuildingMetrics.Field.IdleSales)??0;
                if (BuildingMetrics.Plot(b) || Scalar.OptionalFlag(b["closed"]) == true || Scalar.OptionalFlag(b["mothballed"]) == true ||
                    !(Scalar.OptionalReal(b["capacity"]) > 0 && idleSales > 0)) continue;
                var recipe = c.Recipes.ForBuilding(b);
                double capacity = Scalar.Real(b["capacity"]);
                if (Scalar.OptionalReal(b["moth"]) > 0) capacity -= Scalar.Real(b["moth"]);
                foreach (var output in recipe.Outputs)
                {
                    if (output.IsService) continue;
                    int i = s * width + output.Index;
                    double full = output.PerCapacity * capacity * mods[i];
                    if (recipe.YieldApplies) full *= fertility[s];
                    idle[i] += full * idleSales;
                }
            }
            var held = w.TradeValues(state["trade"]["held"]);
            foreach (int j in held.Positions()) if (held[j] > 0) shelf[j % cells] += held[j];
            var markets = state["markets"];
            var flow = Values(w, markets["flowAvg"]);
            var exports = Values(w, markets["exportAvg"]);
            var wait = Values(w, markets["seedWaitAvg"]);
            var gap = work.Take(ref work.Gap,cells,false);
            var spare = work.Take(ref work.Spare,cells,false);
            for (int i = 0; i < cells; i++)
            {
                gap[i] = flow[i] - (wait?[i] ?? 0) - own[i];
                double excess = Math.Max(0, shelf[i] - c.Cover[i % width] * flow[i]) / 8;
                spare[i] = excess + Math.Max(0, own[i] - Math.Max(0, flow[i] - (exports?[i] ?? 0))) + idle[i];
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
            var goods = new MarketGoods(Tables(w));
            var goodsTable=Tables(w)["goods"];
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
                            double q=item.Quantity,loss=q*goods.SpoilRates[g];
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
                    for (var entry=lots.First;entry!=null;)
                    {
                        var property=(JProperty)entry;
                        entry=entry.Next;
                        string id=property.Name;
                        int g=goodsTable.IndexOf(id);
                        if (g<0) continue;
                        double q = Scalar.OptionalReal(property.Value) ?? 0, loss = q * goods.SpoilRates[g];
                        if (!(loss > 0)) continue;
                        int i = BuildingMetrics.StateOf(b) * width + g;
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
            for (int i = 0; i < store.Length; i++)
            {
                double loss = store[i] * goods.SpoilRates[i % width];
                if (!(loss > 0)) continue;
                store[i] -= loss;
                stock[i] -= loss;
                Record(i, loss);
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
                double loss = held[j] * goods.SpoilRates[j % width];
                if (!(loss > 0)) continue;
                held[j] -= loss;
                stock[j % cells] -= loss;
                Record(j % cells, loss);
            }
            foreach (var r in TradeRows.Get(w))
            {
                int src = r.Src, g = r.Good;
                double rate = goods.SpoilRates[g], q = r.Waiting;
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

        public static void Settle(NativeWorld w, JArray reasons, JObject scratch)
        {
            var state = w.State;
            var trade = state["trade"];
            if (trade["moneyIn"] is JObject)
                foreach (var direction in new[] { "In", "Out" })
                {
                    var amounts = Values(w, trade["money" + direction]);
                    amounts.CopyTo(Values(w, trade["week" + direction]), 0);
                    Array.Clear(amounts, 0, amounts.Length);
                }
            if (Scalar.Integer(state["week"]) != 0 || state["continent"]["overseas"] is JObject) return;
            var yearly = new double[Width(w)];
            var made = Values(w, state["flows"]["made"]);
            for (int i = 0; i < made.Length; i++) yearly[i % yearly.Length] += 52 * made[i];
            // Reference and current prices start equal but must stay independent.
            var overseas=TraderSettlement.Initialize(yearly,Tables(w),(kind,values)=>w.AddColumn((Array)values.Clone(),kind));
            state["continent"]["overseas"] = overseas;
        }
    }
}
