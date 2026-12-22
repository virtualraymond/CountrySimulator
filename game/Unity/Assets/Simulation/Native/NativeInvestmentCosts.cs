using System;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeInvestment
    {
        // Reports and monthly planning keep building order and location fixed.
        // Prices and producer counts are scoped to one planning pass and released in its finally block.
        internal sealed class BuildingIndex
        {
            public readonly Recipes Recipes;
            public NativeHouseholds.PlanningSupply Supply;
            public PriceScan Prices;
            internal Dictionary<int,OpeningPrices> OpeningByHost;
            internal Dictionary<int,(string Id,bool Test,bool Restricted,string Denied)[]> OwnerGates;
            internal Recipe[] OpeningRecipes;
            internal int[] ScaleLimits;
            internal Dictionary<int,HostCells> HostRows;
            internal ProjectBill[] Bills;
            internal double[] ProfitScratch;
            internal LenderRules Lending;
            internal Dictionary<Recipe,Dependencies> RecipeKeys;
            public bool Planning,AllOwners;
            internal SiteRows Sites;
            internal int QueueHost=-1;
            internal HostCells QueueCells;
            internal BidRows QueueBuildings;
            readonly List<int>[] byHost;
            readonly List<JToken>[] buildings;
            public BuildingIndex(NativeWorld world)
            {
                Recipes=global::Ledger.Simulation.Recipes.Shared(NativeData.Tables(world.Data));
                var rows=(JArray)world.State["buildings"];
                var nation=world.Column<int>(world.State["states"]["nation"]);
                buildings=new List<JToken>[nation.Length];
                byHost=new List<int>[Scalar.Integer(world.State["dims"]["nNations"])];
                for(int i=0;i<rows.Count;i++)
                {
                    int s=BuildingMetrics.StateOf(rows[i]);
                    (buildings[s]??=new List<JToken>()).Add(rows[i]);
                    int n=nation[s];
                    if((uint)n<(uint)byHost.Length)(byHost[n]??=new List<int>()).Add(i);
                }
            }
            internal IEnumerable<int> ByHost(int n)=>(uint)n<(uint)byHost.Length && byHost[n]!=null
                ? (IEnumerable<int>)byHost[n] : Array.Empty<int>();
            internal IEnumerable<JToken> Buildings(int s)=>(uint)s<(uint)buildings.Length && buildings[s]!=null
                ? (IEnumerable<JToken>)buildings[s] : Array.Empty<JToken>();
        }

        // A report reads the published world in place. Disposal removes its
        // planning index and restores the market paths it found.
        // Rail checks add columns to worlds that lack them, so those worlds
        // still get a private copy. The caller must hold the reader lock and
        // finish with World before disposing.
        internal readonly struct Inspection : IDisposable
        {
            internal readonly NativeWorld World;
            readonly BuildingIndex index;
            readonly MarketPaths paths;

            internal Inspection(NativeWorld source)
            {
                World=NativeConstruction.RailReady(source)?source:source.Fork();
                var state=World.State;
                paths=state.Annotation<MarketPaths>();
                index=state.Annotation<BuildingIndex>()==null?new BuildingIndex(World):null;
                if(index!=null)state.AddAnnotation(index);
            }

            public void Dispose()
            {
                if(index!=null)World.State.RemoveAnnotations<BuildingIndex>();
                // The next week can inherit this annotation from the published
                // world, so leave exactly the instance the report found.
                var state=World.State;
                if(ReferenceEquals(state.Annotation<MarketPaths>(),paths))return;
                ReleaseMarketPaths(World);
                if(paths!=null)state.AddAnnotation(paths);
            }
        }

        internal static IEnumerable<JToken> LocalBuildings(NativeWorld w,int s) =>
            w.State.Annotation<BuildingIndex>()?.Buildings(s) ?? w.State["buildings"];

        static IEnumerable<int> HostIndices(NativeWorld w,int host)
        {
            var rows=(JArray)w.State["buildings"];
            return w.State.Annotation<BuildingIndex>()?.ByHost(host) ??
                Enumerable.Range(0,rows.Count).Where(i=>Nation(w,Scalar.Integer(rows[i]["state"]))==host);
        }

        static IEnumerable<JObject> HostBuildings(NativeWorld w,int host)
        {
            var rows=(JArray)w.State["buildings"];
            return HostIndices(w,host).Select(i=>(JObject)rows[i]);
        }

        static Recipes CostRecipes(NativeWorld w) =>
            w.State.Annotation<BuildingIndex>()?.Recipes ?? global::Ledger.Simulation.Recipes.Shared(NativeData.Tables(w.Data));

        static JObject Bloc(NativeWorld w,int n)
        {
            var d=w.State["diplo"] as JObject;
            int leader=At(w,d?["union"],n,-1);
            return leader<0 ? null : d["blocs"].OfType<JObject>().FirstOrDefault(z=>Scalar.Integer(z["leader"])==leader);
        }
        public static double CPPrice(NativeWorld w,int s)
        {
            var recipes=CostRecipes(w);
            int k=recipes.ServiceIndex("construction");
            return k<0 ? 0 : Col(w,w.State["services"]?["price"])?[s*recipes.ServiceCount+k]??0;
        }
        // Material ids and quantities are table constants. Cache on the table
        // instance so a content reload builds fresh bills in original order.
        static readonly System.Runtime.CompilerServices.ConditionalWeakTable<GameTables,
            System.Runtime.CompilerServices.ConditionalWeakTable<JObject,(int g,double q)[]>> Bills=new();
        static (int g,double q)[] Materials(GameTables t,JObject row)
        {
            var rows=Bills.GetOrCreateValue(t);
            if(rows.TryGetValue(row,out var bill))return bill;
            return rows.GetValue(row,key=>ReadMaterials(t,key).ToArray());
        }

        static IEnumerable<(int g,double q)> ReadMaterials(GameTables t,JObject row)
        {
            if(row["output"]?.Type==JTokenType.String)
            {
                int iron=t["goods"].IndexOf("iron");
                if(iron>=0 && Scalar.OptionalReal(row["buildIron"])>0) yield return (iron,Scalar.Real(row["buildIron"]));
                yield break;
            }
            foreach(var m in row["build"]?["materials"] as JArray ?? new JArray())
            {
                int g=t["goods"].IndexOf(Scalar.Text(m["good"]));
                if(g>=0 && Scalar.OptionalReal(m["qty"])>0) yield return (g,Scalar.Real(m["qty"]));
            }
        }
        static IEnumerable<(int g,double q)> PointQty(NativeWorld w,int s)
        {
            var t=NativeData.Tables(w.Data); var recipes=CostRecipes(w);
            int k=recipes.ServiceIndex("construction");
            double total=0; var qty=new Dictionary<int,double>();
            foreach(JObject b in LocalBuildings(w,s))
            {
                if(BuildingMetrics.StateOf(b)!=s || BuildingMetrics.KindOf(b)!="construction" || !(Scalar.OptionalReal(b["built"])>0)) continue;
                var r=recipes.ForBuilding(b);
                var o=r.Outputs.FirstOrDefault(x=>x.IsService && x.Index==k);
                if(o==null || o.PerCapacity<=0) continue;
                double weight=o.PerCapacity*Scalar.Real(b["built"]); total+=weight;
                foreach(var i in r.Inputs) if(!i.IsService && i.PerCapacity>0)
                {
                    qty.TryGetValue(i.Index,out double prior);
                    qty[i.Index]=prior+weight*i.PerCapacity/o.PerCapacity;
                }
            }
            if(total>0)
            {
                foreach(var item in qty) yield return (item.Key,item.Value/total);
                yield break;
            }
            foreach(var item in NativeServices.DefaultBill(t))yield return item;
        }
        public static double CpCost(NativeWorld w,int s) => CpCost(w,s,null);
        static double CpCost(NativeWorld w,int s,IEnumerable<(int g,double q)> points)
        {
            var t=NativeData.Tables(w.Data);
            if(CostRecipes(w).ServiceIndex("construction")<0)
            {
                int p=t.Has("professions") ? t["professions"].IndexOf("hands") : -1;
                return (p<0 || !t.Has("methods") ? 1 : 13)*Wage(w,s,p);
            }
            var a=w.State["invest"] as JObject;
            double price=Col(w,a?["avgCon"])?[s]??0;
            if(price<=0) price=CPPrice(w,s);
            if(price>0) return price;
            var prices=Col(w,a?["avgPrice"])??Col(w,w.State["markets"]["pe"]);
            var fills=Col(w,a?["fillLast"]);
            double cost=0;
            foreach(var m in points??PointQty(w,s))
            {
                int i=s*t["goods"].Count+m.g;
                cost+=m.q*(prices[i]/Math.Max(.2,fills?[i]??1));
            }
            return cost;
        }
        static double Crew(JObject row) => Scalar.OptionalReal(row["buildLabourWeeks"])??Scalar.OptionalReal(row["build"]?["crewWeeks"])??0;
        internal readonly struct ProjectBill
        {
            internal readonly (int g,double q)[] Goods;
            internal readonly double CrewWeeks;
            internal ProjectBill(GameTables tables,JObject row)
            {
                Goods=Materials(tables,row);
                CrewWeeks=Crew(row);
            }

            internal double Cost(double cpCost,double[] prices,int offset,double size,double discount)
            {
                double cost=CrewWeeks*cpCost;
                foreach(var m in Goods)cost+=m.q*prices[offset+m.g];
                return cost*1.1*size*discount;
            }

            internal double Years(int rate,double fill) =>
                Math.Max(1,Math.Ceiling(CrewWeeks/rate))/52/Math.Max(.2,fill);
        }

        static double CostFactor(string type,JObject principles)
        {
            bool discount=type=="port" ? Scalar.OptionalInteger(principles?["internal_trade"])>=3 :
                (type=="wagonyard" || type=="railway") && Scalar.OptionalInteger(principles?["construction"])>=1;
            return discount?.75:1;
        }

        public static double ProjectCost(NativeWorld w,string type,int s,double size)
        {
            var t=NativeData.Tables(w.Data);
            var bill=new ProjectBill(t,t["buildings"][type]);
            var prices=Col(w,w.State["invest"]?["avgPrice"])??Col(w,w.State["markets"]["pe"]);
            var principles=Bloc(w,Nation(w,s))?["principles"] as JObject;
            return bill.Cost(CpCost(w,s),prices,s*t["goods"].Count,size,CostFactor(type,principles));
        }
        public static int ProjectRate(NativeWorld w,int s)
        {
            int n=Nation(w,s);
            return ProjectRateForNation(w,n);
        }
        static int ProjectRateForNation(NativeWorld w,int nation)=>
            20+(Knows(w,nation,"S-AD8")?5:0)+(Knows(w,nation,"S-HE5")?5:0)+
            (Knows(w,nation,"P-14")?5:0)+(Knows(w,nation,"T-12")?5:0);

        public static double BuildYears(NativeWorld w,int s,JObject row) =>
            BuildYears(w,s,row,PointQty(w,s).ToArray(),ProjectRate(w,s));
        static double BuildYears(NativeWorld w,int s,JObject row,(int g,double q)[] points,int rate)
        {
            var t=NativeData.Tables(w.Data);
            var fills=Col(w,w.State["invest"]["fillLast"]);
            double fill=1;
            int offset=s*t["goods"].Count;
            var bill=new ProjectBill(t,row);
            foreach(var m in bill.Goods)fill=Math.Min(fill,fills[offset+m.g]);
            foreach(var m in points)fill=Math.Min(fill,fills[offset+m.g]);
            return bill.Years(rate,fill);
        }
        internal sealed class SiteCapacity
        {
            public double Points, Capacity, Staffed, Limit;
            public int Open;
        }

        public static JObject SiteLimit(NativeWorld w,int n)
        {
            var snapshot=CapacityFor(w,n);
            return new JObject { ["cp"]=snapshot.Points, ["cap"]=snapshot.Capacity,
                ["staffed"]=snapshot.Staffed, ["limit"]=snapshot.Limit, ["open"]=snapshot.Open };
        }

        // Only owner planning and a queue drain are append-only. Catch up on
        // starts before each reader, leaving live/purpose checks at the caller.
        internal sealed class SiteRows
        {
            readonly Dictionary<int,List<JToken>> hosts=new(), states=new(), owners=new(), orders=new();
            internal readonly RailPipeline Rail=new();
            internal readonly HashSet<int> Busy=new();
            int next;
            static void Add(Dictionary<int,List<JToken>> map,int id,JToken row)
            {
                if(!map.TryGetValue(id,out var bucket))map.Add(id,bucket=new List<JToken>());
                bucket.Add(row);
            }
            internal SiteRows(NativeWorld w)
            {
                if(w.State["fiscal"]?["queue"] is JArray queue)
                    foreach(var q in queue)Add(orders,Nation(w,Scalar.Integer(q["state"])),q);
            }
            internal IEnumerable<JToken> Queue(int host)
            {
                if(orders.TryGetValue(host,out var bucket))
                    foreach(var q in bucket)if(q.Parent!=null)yield return q;
            }
            internal IEnumerable<JToken> Local(int id,bool owner)=>
                (owner?owners:states).TryGetValue(id,out var rows)?(IEnumerable<JToken>)rows:Array.Empty<JToken>();
            internal void Update(NativeWorld w)
            {
                var sites=w.State["sites"] as JArray;
                while(next<(sites?.Count??0))
                {
                    var site=sites[next++];
                    int s=Scalar.Integer(site["state"]);
                    Add(hosts,Nation(w,s),site);
                    Add(states,s,site);
                    if(Scalar.OptionalInteger(site["owner"]) is int owner)Add(owners,owner,site);
                    if(site["retool"] is JObject tool && Live(site)) Busy.Add(Scalar.Integer(tool["b"]));
                    if(Scalar.Text(site["type"])!="railway" || !(Scalar.OptionalInteger(site["leg"]) is int leg)) continue;
                    if(Live(site))Rail.Add(leg,Scalar.Real(site["size"]));
                }
            }
            internal IEnumerable<JToken> Rows(int key) =>
                hosts.TryGetValue(key,out var rows)?(IEnumerable<JToken>)rows:Array.Empty<JToken>();
        }

        static SiteRows CurrentSites(NativeWorld w)
        {
            var index=w.State.Annotation<BuildingIndex>();
            // A command quote can explicitly supply a short-lived read-only site index.
            if(index==null || (!index.Planning && index.Sites==null))return null;
            var rows=index.Sites??=new SiteRows(w);
            rows.Update(w);
            return rows;
        }

        internal static IEnumerable<JToken> LocalSites(NativeWorld w,int id,bool owner=false) =>
            CurrentSites(w)?.Local(id,owner) ?? (IEnumerable<JToken>)(w.State["sites"] as JArray) ?? Array.Empty<JToken>();

        internal static IEnumerable<JToken> SitesFor(NativeWorld w,int key) =>
            CurrentSites(w)?.Rows(key) ?? (IEnumerable<JToken>)(w.State["sites"] as JArray) ?? Array.Empty<JToken>();

        internal static SiteCapacity CapacityFor(NativeWorld w,int n)
        {
            var recipes=CostRecipes(w); int k=recipes.ServiceIndex("construction");
            int open=0;
            foreach(var site in SitesFor(w,n)) if(Live(site) && !(site["retool"] is JObject) && !(Scalar.OptionalInteger(site["leg"])>=0)
                && Scalar.Text(site["type"])!="railway" && Scalar.Text(site["type"])!="construction" &&
                (Scalar.OptionalInteger(site["ownerType"])??3)==3 && Nation(w,Scalar.Integer(site["state"]))==n) open++;
            double cp=0,cap=0,staffed=0;
            if(k>=0) foreach(var b in HostBuildings(w,n))
            {
                if(Scalar.Text(b["type"])!="construction" || Yes(b["closed"]) || Nation(w,Scalar.Integer(b["state"]))!=n) continue;
                var o=recipes.ForBuilding(b).Outputs.FirstOrDefault(x=>x.IsService && x.Index==k);
                if(o==null) continue;
                double full=o.PerCapacity*Open(b), running=full*(BuildingMetrics.Read(b,BuildingMetrics.Field.Run)??1);
                cap+=full; staffed+=running; cp+=running*(BuildingMetrics.Read(b,BuildingMetrics.Field.InputFactor)??1);
            }
            return new SiteCapacity { Points=cp, Capacity=cap, Staffed=staffed,
                Limit=k<0 ? double.PositiveInfinity : 1+.05*cp, Open=open };
        }
        static string QueueSlot(string id)=>id switch {
                "farm" or "opiump" or "orchard" or "cottonp" or "sugarp" or "tobaccop" or "teap" or "coffeep" or
                "silkp" or "vineyard" or "stock" => "slot:arable", _=>id };
        public static double QueuedLevels(NativeWorld w,int s,string type)
        {
            double levels=0;
            if(!(w.State["fiscal"]?["queue"] is JArray queue))return 0;
            foreach(var q in queue)
                if(Scalar.Integer(q["state"])==s && !(Scalar.OptionalInteger(q["leg"])>=0) && QueueSlot(type)==QueueSlot(Scalar.Text(q["type"]))) levels+=Scalar.Real(q["size"]);
            return levels;
        }
    }
}
