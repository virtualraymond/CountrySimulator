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
            internal double[] Shelf,Own,Idle,Gap,Spare,Withheld;
            internal byte[] Makers;
            internal double[] Kept,Merchants;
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
            var politics = state["politics"] as JObject;
            var offers = politics?["offerMult"] is JObject multiplier ? w.Column<double>(multiplier) : null;
            var classes = politics?["typeCls"] as JObject;
            // Usually no class holds back, so skip the lookup for every building.
            if (offers != null && !Array.Exists(offers, x => x < 1)) offers = null;
            double[] withheld = null;
            foreach (JObject b in state["buildings"])
            {
                int s = BuildingMetrics.StateOf(b);
                // One pass also counts the part that politics keeps back.
                void Accumulate(JToken lots, double[] totals, double[] kept = null, double part = 0)
                {
                    if (!(lots is JObject items)) return;
                    if(items.Annotation<NativeWorld.Shelf>() is NativeWorld.Shelf row)
                    {
                        for(int k=0;k<row.Count;k++)
                        {
                            var item=row.Items[k];
                            int g=t["goods"].IndexOf(item.Good);
                            if(g<0)continue;
                            totals[s*width+g]+=item.Quantity;
                            if(kept!=null)kept[s*width+g]+=part*item.Quantity;
                        }
                        return;
                    }
                    foreach (var lot in items.Properties())
                    {
                        int g = t["goods"].IndexOf(lot.Name);
                        if (g < 0) continue;
                        double amount = Scalar.Real(lot.Value);
                        totals[s * width + g] += amount;
                        if (kept != null) kept[s * width + g] += part * amount;
                    }
                }
                double keep=0;
                if(offers!=null && !BuildingMetrics.Plot(b))
                {
                    int cls=Scalar.OptionalInteger(classes?[BuildingMetrics.KindOf(b)])??3;
                    keep=1-Math.Max(0,offers[s*4+cls]);
                }
                if(keep>0)Accumulate(b["held"],shelf,withheld??=work.Take(ref work.Withheld,cells),keep);
                else Accumulate(b["held"],shelf);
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
            var markets = state["markets"];
            var flow = Values(w, markets["flowAvg"]);
            var exports = Values(w, markets["exportAvg"]);
            var gap = work.Take(ref work.Gap,cells,false);
            var spare = work.Take(ref work.Spare,cells,false);
            // Route search uses the same shortfall and release as the orders.
            var bases = Values(w, markets["base"]);
            var price = Values(w, markets["pe"]);
            var curves = FlowPlanning.Prices(t);
            // Local stock decides the shortfall. Merchant stock joins the shelf
            // afterwards, because every seller can supply an export.
            // One ordinary three-week delivery counts towards the target.
            for (int i = 0; i < cells; i++)
            {
                gap[i] = 0;
                if (!(flow[i] > 0)) continue;
                double need = flow[i] - own[i] - TradeModel.Ready(own[i], idle[i]);
                gap[i] = Math.Max(0, need + (c.Cover[i % width] * flow[i] + 3 * Math.Max(0, need) - shelf[i]) / TradeModel.Weeks);
            }
            var held = w.TradeValues(state["trade"]["held"]);
            var merchants = work.Take(ref work.Merchants, cells);
            foreach (int j in held.Positions())
            {
                double q = held[j];
                if (!(q > 0)) continue;
                shelf[j % cells] += q; merchants[j % cells] += q;
            }
            for (int i = 0; i < cells; i++)
            {
                spare[i] = 0;
                double total = shelf[i] + own[i] - (withheld?[i] ?? 0), local = Math.Max(0, flow[i] - (exports?[i] ?? 0));
                // Most goods are neither made, stocked nor sold in most states.
                if (total <= local) continue;
                double reserve = c.Cover[i % width] * flow[i];
                double ratio = bases[i] > 0 && reserve > 0 ? curves[i % width].ReserveRatio(price[i] / bases[i]) : 0;
                spare[i] = Math.Max(0, total - reserve * ratio - local);
            }
            work.Kept = withheld;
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
            var workspace=includeIdle && w.RouteBuffers!=null ? w.RouteBuffers.Inventory??=new InventoryScratch() : new InventoryScratch();
            var (makers, shelf, own, gap, spare, idle) = ComputeInventory(w,workspace);
            var result = new JObject { ["makers"] = w.AddColumn(makers), ["shelf"] = w.AddColumn(shelf),
                ["own"] = w.AddColumn(own), ["gap"] = w.AddColumn(gap), ["spare"] = w.AddColumn(spare) };
            if (includeIdle) result["idle"] = w.AddColumn(idle);
            if (includeIdle) result["merchants"] = w.AddColumn(workspace.Merchants);
            if (includeIdle && workspace.Kept != null) result["withheld"] = w.AddColumn(workspace.Kept);
            return result;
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
