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
            public readonly NativeWorld W;
            public readonly GameTables T;
            public readonly ProductionPlan Plan;
            public readonly ProductionInputs Inputs;
            public readonly int G, K, Grain, Sector, Cart;
            public readonly int[] Nations;
            public readonly JArray Reasons;
            readonly JArray buildings;
            readonly double[] goodsExpected,servicesExpected,goodsBase,servicesBase,goodsPrice,servicesPrice;
            public readonly bool[] Store;
            public readonly double[] Scale;
            public Week(NativeWorld w, JArray reasons, JObject scratch)
            {
                W = w;
                buildings=(JArray)w.State["buildings"];
                Scale=new double[buildings.Count];
                // Bind each column once. The price setters mutate its elements during clearing.
                double[] Bind(string group,string field) => w.State[group]?[field] is JObject marker ? w.Column<double>(marker) : null;
                goodsExpected=Bind("markets","pe");
                servicesExpected=Bind("services","pe");
                goodsBase=Bind("markets","base");
                servicesBase=Bind("services","base");
                goodsPrice=Bind("markets","price");
                servicesPrice=Bind("services","price");
                T = NativeData.Tables(w.Data);
                Reasons = reasons;
                Plan = scratch.Annotation<ProductionPlan>() ?? throw new InvalidOperationException("Missing production plan");
                var recipes = new Recipes(T);
                Inputs = new ProductionInputs(w.State,T,recipes,Reason,plan:Plan,native:w);
                Nations = w.Column<int>(w.State["states"]["nation"]);
                G = T["goods"].Count;
                K = recipes.ServiceCount;
                Store=new bool[G];
                for(int i=0;i<G;i++)Store[i]=Scalar.Text(T["goods"][i]["spoil"])!="Never stored";
                Grain = T["goods"].IndexOf(Scalar.Text(T.Find("needs","staple_food")?["goods"]?.First?["good"]) ?? "grain");
                if (Grain < 0) Grain = T["goods"].IndexOf("grain");
                Sector = recipes.ServiceIndex("construction");
                Cart = recipes.ServiceIndex("haulage");
            }
            public JObject Building(int b) => (JObject)buildings[b];
            public double ScaleOf(int b,JObject bd) => Scale[b]!=0 ? Scale[b] : (Scale[b]=Inputs.EconomyOfScale(bd));
            public void Reason(JObject obj) { obj["week"] = W.State["week"]; Reasons.Add(obj); }
            public void Alert(JObject obj) { obj["week"] = W.State["week"]; ((JArray)W.State["alerts"]).Add(obj); }
            public double Price(int s, Recipe.Flow flow, string key = "pe")
            {
                var column = flow.IsService
                    ? key=="pe" ? servicesExpected : key=="base" ? servicesBase : servicesPrice
                    : key=="pe" ? goodsExpected : key=="base" ? goodsBase : goodsPrice;
                return column?[s * (flow.IsService ? K : G) + flow.Index] ?? 0;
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
            if (!(bd[key] is JArray)) bd[key] = new JArray();
            var fill = (JArray)bd[key];
            while (fill.Count <= i) fill.Add(JValue.CreateNull());
            NativeWorld.Put(fill,i,value);
        }

        public static void PostBuys(NativeWorld w,JArray reasons,JObject scratch,OrderBook book) =>
            PostBuys(w,reasons,scratch,book,book.State,book.Item,book.IsService);

        public static void PostBuys(NativeWorld w,JArray reasons,JObject scratch,OrderBook book,int s,int idx,bool service)
        {
            PostBuys(Active(w,reasons,scratch),book,s,idx,service);
        }

        internal static void PostBuys(Week p,OrderBook book,int s,int idx,bool service)
        {
            var w = p.W;
            var list = service ? p.Plan.ServiceBuyers[s*p.K+idx] : p.Plan.GoodBuyers[s*p.G+idx];
            if (list == null) return;
            foreach (var order in list)
            {
                int b = order.Building, tag = order.Slot;
                var bd = p.Building(b);
                var recipe = p.Plan.Methods[b];
                if (tag != -2 && p.Inputs.Stopped(b)) { Fill(bd,tag,tag >= 0 ? 1 : 0); continue; }
                double running = Scalar.Real(bd["capacity"]) * Scalar.Real(bd["run"]) * p.ScaleOf(b,bd);
                double qty = tag == -2 ? p.Plan.Carting[b] : order.Quantity * running;
                bool sector = tag >= 0 && BuildingMetrics.KindOf(bd) == "construction" && p.Sector >= 0;
                if (sector) qty *= p.Inputs.ConstructionUse(s);
                double current = qty;
                if (tag >= 0 && !service && qty > 0 && p.Store[idx])
                    qty = Math.Max(0,qty + (4 * qty - p.Inputs.Stocks.InOf(bd,idx)) / 4);
                if (!(qty > 0)) { Fill(bd,tag,1); continue; }
                double revenue = 0, cost = 0;
                foreach (var f in recipe.Outputs) revenue += f.PerCapacity * p.Price(s,f);
                foreach (var f in recipe.Inputs) cost += f.PerCapacity * p.Price(s,f);
                double bid = tag >= 0 ? (revenue - (cost - order.Quantity * p.Price(s,recipe.Inputs[tag]))) / order.Quantity
                                      : (revenue - cost) * running / qty;
                if ((sector && !service) || Scalar.OptionalFlag(p.T.Find("buildings",BuildingMetrics.KindOf(bd))?["public"]) == true)
                {
                    var f = new Recipe.Flow { Index = idx, IsService = service };
                    double basis = p.Price(s,f,"base");
                    bid = 1.75 * (basis != 0 ? basis : p.Price(s,f,"price"));
                }
                if (!(bid > 0)) bid = 0;
                if (tag <= -3 || (tag >= 0 && service)) Fill(bd,tag,0);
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
            if (tag <= -3 || (tag >= 0 && p.Plan.Methods[b].Inputs[tag].IsService))
                Fill(bd,tag,ordered > 0 ? Math.Min(1,got / ordered) : 1);
            WeeklyAccount.Add(bd["acct"],WeeklyAccount.Field.Inputs,cost);
        }

        static double At(NativeWorld w,JToken field,int i)
            => field is JArray a ? Scalar.OptionalReal(a.ElementAtOrDefault(i)) ?? 0 : field is JObject ? w.Column<double>(field)[i] : 0;

        public static void NoteSale(NativeWorld w,JArray reasons,JObject scratch,int b,int idx,bool service,double got,double revenue)
        {
            var p = Active(w,reasons,scratch);
            var bd = p.Building(b);
            int s = BuildingMetrics.StateOf(bd);
            var a = bd["acct"];
            WeeklyAccount.Add(a,WeeklyAccount.Field.Sold,got);
            WeeklyAccount.Add(a,WeeklyAccount.Field.Revenue,revenue);
            if (service) return;
            if (BuildingMetrics.Plot(bd))
            {
                if (idx == p.Grain)
                {
                    double dues = At(w,scratch["hh"]?["dues"],s);
                    WeeklyAccount.Add(a,WeeklyAccount.Field.RevDues,revenue * dues);
                    WeeklyAccount.Add(a,WeeklyAccount.Field.RevFood,revenue * (1 - dues));
                }
                else { WeeklyAccount.Add(a,WeeklyAccount.Field.RevFab,revenue); WeeklyAccount.Add(a,WeeklyAccount.Field.SoldFab,got); }
                return;
            }
            if (p.Plan.Methods[b].MainGood?.Index == idx) WeeklyAccount.Add(a,WeeklyAccount.Field.MainSold,got);
            var bulk = p.T["goods"][idx]["bulk"];
            if (p.Cart >= 0 && (bulk?.Type == JTokenType.Float || bulk?.Type == JTokenType.Integer) && Scalar.Real(bulk) > 0)
                p.Plan.Carting[b] += .01 * Scalar.Real(bulk) * got * (p.Plan.Rail[s] ? .5 : 1);
        }

        public static void NoteSold(NativeWorld w,int b,string id,double got)
        {
            var avg = Object(w.State["buildings"][b],"soldAvg");
            double previous = NativeWorld.Shelf.Read(avg,id) ?? got;
            NativeWorld.Shelf.Write(avg,id,previous + (got - previous) / 13);
        }
    }
}
