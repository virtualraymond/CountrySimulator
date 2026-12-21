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

        public static int ProjectRate(NativeWorld w, int s)
        {
            int rate = 20;
            var techs = w.Data["techs"];
            var known = w.State["nations"]?["tech"];
            if (techs == null || known == null) return rate;
            int n = w.Column<int>(w.State["states"]["nation"])[s];
            foreach (var id in new[]{"S-AD8","S-HE5","P-14","T-12"})
                if (techs["index"][id] is JToken idx && Read(w,known,n*((JArray)techs["rows"]).Count+Scalar.Integer(idx)) == 1) rate += 5;
            return rate;
        }

        public static double SiteSpeed(NativeWorld w, int s)
        {
            int n = w.Column<int>(w.State["states"]["nation"])[s];
            var d = w.State["diplo"];
            int leader = (int)Read(w,d?["union"],n,-1);
            var bloc = leader >= 0 ? d?["blocs"]?.FirstOrDefault(x => Scalar.Integer(x["leader"]) == leader) : null;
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

        public static void NoteSiteService(NativeWorld w, JArray reasons, JObject scratch, int id, double got)
        {
            var site = w.State["sites"][id];
            NativeWorld.Put(site,"cpWk",(Scalar.OptionalReal(site["cpWk"]) ?? 0)+got);
        }

        static void PostSites(NativeWorld w, JArray reasons, JObject scratch, OrderBook book,
            IEnumerable<(JObject site,int i)> sites,double price)
        {
            if (!(price >= 0) || sites==null || !sites.Any()) return;
            var reserve = new Dictionary<int,double>();
            var ordered = sites
                .OrderByDescending(x => Scalar.OptionalReal(x.site["front"]) ?? 0).ThenByDescending(x => Flag(x.site["priority"]));
            NativeFinance.DrawLookup lookup=default;
            foreach (var (site,i) in ordered)
            {
                int rate = ProjectRate(w,Scalar.Integer(site["state"]));
                site["rate"] = rate;
                site["weeks"] = Math.Max(1,Math.Ceiling(Scalar.Real(site["crewWeeks"])/rate));
                double want = SitePlan(w,site);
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
                        reserve.TryGetValue(n,out double used);
                        qty = Math.Min(want,(cash+Math.Max(0,Read(w,w.State["nations"]["treasury"],n)-used))/price);
                        reserve[n] = used+Math.Max(0,qty*price-cash);
                    }
                }
                else if (price > 0) qty = Math.Min(want,Math.Max(0,cash+Scalar.Real(site["credit"]))/price);
                NativeWorld.Put(site,"cpPost",qty);
                if (qty <= 1e-9) continue;
                if (!government && qty*price > cash) NativeFinance.Draw(w,reasons,scratch,i,qty*price-cash,ref lookup);
                if (!government && price > 0) qty = Math.Min(qty,Math.Max(0,Scalar.Real(site["cash"]))/price);
                if (qty > 1e-9) book.AddBuy(Holder.Site,i,qty,price*(Flag(site["priority"]) ? 1.2 : 1),BuyerClass.Site);
            }
        }

        // PostSites has already sorted the queue by front, priority and original index.
        static void Queue(OrderBook book, JArray sites, double? share)
        {
            double got = 0, want = 0, publicWant = 0, privateWant = 0;
            var all = new List<int>();
            var government = new List<int>();
            var owners = new List<int>();
            for (int i = 0; i < book.BuyCount; i++)
            {
                var order = book.Buyers[i];
                if (order.Type != Holder.Site) continue;
                all.Add(i);
                got += order.Got;
                want += order.Quantity;
                if (PublicSite((JObject)sites[order.Id])) { government.Add(i); publicWant += order.Quantity; }
                else { owners.Add(i); privateWant += order.Quantity; }
            }
            if (all.Count < 2 || !(got < want-1e-9)) return;
            void Fill(List<int> indices, double units)
            {
                foreach (int i in indices)
                {
                    double q = Math.Min(book.Buyers[i].Quantity,units);
                    book.SetSiteFill(i,q);
                    units -= q;
                }
            }
            if (!share.HasValue) { Fill(all,got); return; }
            double g = Math.Min(publicWant,Math.Max(0,Math.Min(1,share.Value))*got);
            double p = Math.Min(privateWant,got-g);
            Fill(government,Math.Min(publicWant,got-p));
            Fill(owners,p);
        }

        public static int ServiceOf(NativeWorld w) => Array.IndexOf(Names(NativeData.Tables(w.Data)),"construction");

        public static double CpPrice(NativeWorld w, int s)
        {
            var names = Names(NativeData.Tables(w.Data));
            int k = Array.IndexOf(names,"construction");
            return k < 0 ? 0 : Read(w,w.State["services"]?["price"],s*names.Length+k);
        }

        sealed class BillCache
        {
            internal int Week = -1, Count;
            internal ILookup<int,JObject> Sectors;
            internal Recipes Recipes;
            internal int Construction;
            internal readonly Dictionary<int,(int g,double qty)[]> Rows = new Dictionary<int,(int,double)[]>();
        }

        static readonly System.Runtime.CompilerServices.ConditionalWeakTable<NativeWorld,BillCache> Bills =
            new System.Runtime.CompilerServices.ConditionalWeakTable<NativeWorld,BillCache>();

        public static (int g,double qty)[] PointQty(NativeWorld w, int s)
        {
            var cache = Bills.GetValue(w,_ => new BillCache());
            var buildings = (JArray)w.State["buildings"];
            var t = NativeData.Tables(w.Data);
            int week = Scalar.Integer(w.State["week"]);
            if (cache.Week != week || cache.Count != buildings.Count)
            {
                cache.Rows.Clear();
                cache.Week = week;
                cache.Count = buildings.Count;
                cache.Sectors = buildings.Cast<JObject>().Where(b => BuildingMetrics.KindOf(b) == "construction")
                    .ToLookup(b => BuildingMetrics.StateOf(b));
                cache.Recipes ??= global::Ledger.Simulation.Recipes.Shared(t);
                cache.Construction=ServiceOf(w);
            }
            if (!cache.Rows.TryGetValue(s,out var row))
                cache.Rows[s] = row = Bill(t,cache.Recipes,cache.Sectors[s],cache.Construction);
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
                var o = Array.Find(r.Outputs,x => x.IsService && x.Index == k);
                if (o == null || o.PerCapacity <= 0) continue;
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
            var buffers=NativeClearing.Buffers(w,scratch);
            buffers.BeginConstruction(states.Length);
            var offer=buffers.ConstructionOffers;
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
            int goods = t["goods"].Count;
            double sum = 0, weighted = 0, total = 0;
            var bill = new JObject();
            var qty=buffers.ConstructionInputs;
            double price;
            try
            {
                for(int j=0;j<states.Length;j++) qty[j]=PointQty(w,states[j]);
                for (int j = 0; j < states.Length; j++)
                {
                    double cost = 0;
                    foreach (var item in qty[j]) cost += item.qty*prices[states[j]*goods+item.g];
                    sum += cost;
                    total += offer[j];
                    weighted += offer[j]*cost;
                }
                price = n < 0 ? sum : total > 0 ? weighted/total : sum/states.Length;
                if (n < 0)
                {
                    w.Column<double>(sv["base"])[first] = price;
                    w.Column<double>(sv["lastPrice"])[first] = w.Column<double>(sv["price"])[first];
                    w.Column<double>(sv["price"])[first] = price;
                }
                PostSites(w,reasons,scratch,book,sites,price);
                if (n >= 0)
                {
                    for (int j = 0; j < states.Length; j++)
                    {
                        double f = total > 0 ? offer[j]/total : 1.0/states.Length;
                        foreach (var item in qty[j])
                        {
                            string id = Scalar.Text(t["goods"][item.g]["id"]);
                            NativeWorld.Put(bill,id,(Scalar.OptionalReal(bill[id]) ?? 0)+f*item.qty*prices[states[j]*goods+item.g]);
                        }
                    }
                    if (scratch["cpBill"] == null) scratch["cpBill"] = new JObject();
                    scratch["cpBill"][n.ToString()] = new JObject { ["wage"]=0, ["goods"]=bill };
                    w.Column<double>(sv["base"])[first] = price;
                }
            }
            finally
            {
                Array.Clear(qty,0,states.Length);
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
