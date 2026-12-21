using System;
using System.Linq;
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
                var buffers=w.ClearingBuffers;
                if(buffers==null)producers=new Producer[buildings.Count];
                else
                {
                    if(buffers.Producers?.Length!=buildings.Count)buffers.Producers=new Producer[buildings.Count];
                    producers=buffers.Producers;
                }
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
                var stocks=NativeClearing.PostingStocks(w,scratch,out Store,out GoodIds,out Bulk);
                Inputs = new ProductionInputs(w.State,T,recipes,Reason,stocks:stocks,plan:Plan,native:w);
                Nations = w.Column<int>(w.State["states"]["nation"]);
                G = T["goods"].Count;
                K = recipes.ServiceCount;
                Grain = T["goods"].IndexOf(Scalar.Text(T.Find("needs","staple_food")?["goods"]?.First?["good"]) ?? "grain");
                if (Grain < 0) Grain = T["goods"].IndexOf("grain");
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
            if (!(bd[name] is JObject)) bd[name] = new JObject();
            return (JObject)bd[name];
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

        internal static void PostBuys(Week p,OrderBook book,int s,int idx,bool service,bool preview=false)
        {
            var w = p.W;
            var list = service ? p.Plan.ServiceBuyers[s*p.K+idx] : p.Plan.GoodBuyers[s*p.G+idx];
            if (list == null) return;
            foreach (var order in list)
            {
                int b = order.Building, tag = order.Slot;
                var bd = p.Building(b);
                var recipe = p.Plan.Methods[b];
                ref readonly var producer=ref p.GetProducer(b,bd);
                if (tag != -2 && producer.Stopped) { if(!preview) Fill(bd,tag,tag >= 0 ? 1 : 0); continue; }
                double running = producer.Capacity * producer.Run * producer.Scale;
                double qty = tag == -2 ? (preview ? (Scalar.OptionalReal(bd["lastCarting"])??0) : p.Plan.Carting[b]) : order.Quantity * running;
                // A rejected carting order earns no protection next week.
                // Clear even when no seller exists and settlement is skipped.
                if (!preview && tag==-2) bd.Remove("lastCarting");
                bool sector = tag >= 0 && producer.Sector;
                if (sector) qty *= p.Inputs.ConstructionUse(s);
                double current = qty;
                if (tag >= 0 && !service && qty > 0 && p.Store[idx])
                    qty = Math.Max(0,qty + (4 * qty - p.Inputs.Stocks.InOf(bd,idx)) / 4);
                if (!(qty > 0)) { if(!preview) Fill(bd,tag,1); continue; }
                double bid;
                if ((sector && !service) || producer.Public)
                {
                    double basis=p.Price(s,idx,service,"base");
                    bid=1.75*(basis!=0?basis:p.Price(s,idx,service,"price"));
                }
                else
                {
                    double revenue = 0, cost = 0;
                    foreach (var f in recipe.Outputs) revenue += f.PerCapacity * p.Price(s,f);
                    foreach (var f in recipe.Inputs) cost += f.PerCapacity * p.Price(s,f);
                    bid = tag >= 0 ? (revenue - (cost - order.Quantity * p.Price(s,recipe.Inputs[tag]))) / order.Quantity
                                          : (revenue - cost) * running / qty;
                }
                if (!(bid > 0)) bid = 0;
                if (!preview && (tag <= -3 || (tag >= 0 && service))) Fill(bd,tag,0);
                if (sector && !service)
                {
                    if (!(w.State["scratchSectorBid"] is JObject))
                    {
                        int count = p.T["nations"].Count * p.G;
                        w.State["scratchSectorBid"] = new JObject {
                            ["bid"] = w.AddColumn(new double[count]),
                            ["week"] = w.AddColumn(Enumerable.Repeat(-1,count).ToArray())
                        };
                    }
                    var bids = w.State["scratchSectorBid"];
                    var prices = w.Column<double>(bids["bid"]);
                    var weeks = w.Column<int>(bids["week"]);
                    int k = p.Nations[s] * p.G + idx, week = Scalar.Integer(w.State["week"]);
                    if (weeks[k] != week || prices[k] < bid) prices[k] = bid;
                    weeks[k] = week;
                }
                book.AddBuy(Holder.Building,b,qty,bid,BuyerClass.Building,-1,recipe.TypeIndex,tag,current);
            }
        }

        public static void NoteBuy(NativeWorld w,JArray reasons,JObject scratch,int b,int tag,double ordered,double got,double cost)
        {
            var p = Active(w,reasons,scratch);
            var bd = p.Building(b);
            if (tag==-2 && got>0) NativeWorld.Put(bd,"lastCarting",got);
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
