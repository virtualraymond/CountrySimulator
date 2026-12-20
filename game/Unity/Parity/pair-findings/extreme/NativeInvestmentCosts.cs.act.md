# NativeInvestmentCosts.cs (act)

- C# file: `Unity/Assets/Simulation/Native/NativeInvestmentCosts.cs`
- JavaScript reference: `core/finance/investment.js`
- Model: claude-opus-5-5 (high effort); 71927 tokens in, 18775 out, about $0.66
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## Changes

Ranked from largest to smallest expected gain. All speedups are estimates and have not been measured.

1. **`PointQty` rewritten as an eager core, `ConstructionPoints`** (allocations and data layout). It used a per-call `Dictionary<int,double>`, a `FirstOrDefault` closure per construction building, an iterator state machine and an interface enumerator over the building list. It now walks the state's `List<JToken>` directly. Inputs accumulate in small key and value arrays in first-seen order, which is the same order the dictionary yielded. The result is an array. `CpCost` and `BuildYears` call the core directly. Estimated 1.5–3× for this routine (unmeasured).
2. **`CapacityFor` iterates host building indices directly** (hot path and allocations). It reads the `BuildingIndex` host list, or does a plain index scan with the same host test first. This removes the `Select`, `Where` and `Range` chain, its closures and boxed enumerators, and the per-building `FirstOrDefault` closure. The site loop reads `Scalar.Text(site["type"])` once instead of twice, at the same point in the short-circuit order. Estimated 1.3–2× (unmeasured).
3. **`CpCost` fast paths** (hoisting and allocations). It loops over the point array with `for` instead of a lazy iterator. `t["goods"].Count` is read once, on the first material, so it is still never read when there are no materials. An array passed in `points` is detected and iterated directly. Estimated 1.1–1.4× when the materials path runs (unmeasured).
4. **`QueuedLevels` hoists `QueueSlot(type)`** (hoisting). It is a pure switch on an invariant string, so it is now computed once instead of per queue item. Estimated 1.1–1.5× on long queues (unmeasured).
5. **`Bloc` uses a manual loop instead of `OfType().FirstOrDefault(closure)`** (allocations). The same `ArgumentNullException("source")` is thrown when `blocs` is missing. Small gain, about 1.1× (unmeasured).
6. **`HostIndices` fallback uses an iterator instead of LINQ** (allocations). The row count is still captured when `HostIndices` is called, as `Enumerable.Range` did. Small gain (unmeasured).

## Risks

- **None that change behaviour.**
  - Accumulation, summation and iteration order are identical, and so are exception order and types.
  - `PointQty` itself stays lazy, with the same deferred evaluation, for any other partial-class callers.
- **Larger gains that need other files to change:**
  - **Cache construction points per state during a planning pass.** `PointQty` is O(buildings) per call when no `BuildingIndex` is attached. Caching would need building mutation hooks to invalidate the cache, so it is left out.
  - **Make `Col(...)` return cached typed arrays.** It is defined in another part of the partial class, so it is not touched here.

## Optimised file

```csharp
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
            internal sbyte[] ForeignEligibility;
            internal Dictionary<Recipe,Dependencies> RecipeKeys;
            public bool Planning,AllOwners;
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
            // Direct list access for hot loops (null: none).
            internal List<int> HostList(int n)=>(uint)n<(uint)byHost.Length ? byHost[n] : null;
            internal List<JToken> StateList(int s)=>(uint)s<(uint)buildings.Length ? buildings[s] : null;
        }

        internal static NativeWorld ReportFork(NativeWorld source)
        {
            var preview=source.Fork();
            preview.State.AddAnnotation(new BuildingIndex(preview));
            return preview;
        }

        internal static IEnumerable<JToken> LocalBuildings(NativeWorld w,int s) =>
            w.State.Annotation<BuildingIndex>()?.Buildings(s) ?? w.State["buildings"];

        static IEnumerable<int> HostIndices(NativeWorld w,int host)
        {
            var rows=(JArray)w.State["buildings"];
            return w.State.Annotation<BuildingIndex>()?.ByHost(host) ??
                HostScan(w,rows,rows.Count,host);
        }

        static IEnumerable<int> HostScan(NativeWorld w,JArray rows,int count,int host)
        {
            for(int i=0;i<count;i++)
                if(Nation(w,Scalar.Integer(rows[i]["state"]))==host) yield return i;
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
            if(leader<0) return null;
            var blocs=d["blocs"];
            if(blocs==null) throw new ArgumentNullException("source");
            foreach(var z in (IEnumerable<JToken>)blocs)
                if(z is JObject o && Scalar.Integer(o["leader"])==leader) return o;
            return null;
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

        // Lazy form kept for other callers: same deferred evaluation as before.
        static IEnumerable<(int g,double q)> PointQty(NativeWorld w,int s)
        {
            var t=NativeData.Tables(w.Data);
            var pts=ConstructionPoints(w,s);
            if(pts!=null)
            {
                for(int i=0;i<pts.Length;i++) yield return pts[i];
                yield break;
            }
            foreach(var item in NativeServices.DefaultBill(t))yield return item;
        }

        static (int g,double q)[] PointArray(NativeWorld w,int s)
        {
            var t=NativeData.Tables(w.Data);
            return ConstructionPoints(w,s) ?? NativeServices.DefaultBill(t).ToArray();
        }

        // Goods per construction point of state s weighted by its construction buildings, in first-seen
        // input order (as the former dictionary yielded); null when no construction building weighs in.
        static (int g,double q)[] ConstructionPoints(NativeWorld w,int s)
        {
            var recipes=CostRecipes(w);
            int k=recipes.ServiceIndex("construction");
            double total=0; int count=0;
            int[] keys=null; double[] vals=null;
            var index=w.State.Annotation<BuildingIndex>();
            if(index!=null)
            {
                var list=index.StateList(s);
                if(list!=null)
                    for(int j=0;j<list.Count;j++)
                        AddPoints((JObject)list[j],s,recipes,k,ref total,ref count,ref keys,ref vals);
            }
            else
            {
                foreach(var tok in (IEnumerable<JToken>)w.State["buildings"])
                    AddPoints((JObject)tok,s,recipes,k,ref total,ref count,ref keys,ref vals);
            }
            if(!(total>0)) return null;
            var result=new (int g,double q)[count];
            for(int j=0;j<count;j++) result[j]=(keys[j],vals[j]/total);
            return result;
        }

        static void AddPoints(JObject b,int s,Recipes recipes,int k,ref double total,ref int count,ref int[] keys,ref double[] vals)
        {
            if(BuildingMetrics.StateOf(b)!=s || BuildingMetrics.KindOf(b)!="construction" || !(Scalar.OptionalReal(b["built"])>0)) return;
            var r=recipes.ForBuilding(b);
            bool found=false; double per=0;
            foreach(var x in r.Outputs) if(x.IsService && x.Index==k) { found=true; per=x.PerCapacity; break; }
            if(!found || per<=0) return;
            double weight=per*Scalar.Real(b["built"]); total+=weight;
            foreach(var i in r.Inputs) if(!i.IsService && i.PerCapacity>0)
            {
                int idx=i.Index, j=0;
                while(j<count && keys[j]!=idx) j++;
                if(j==count)
                {
                    if(keys==null){ keys=new int[8]; vals=new double[8]; }
                    else if(count==keys.Length){ Array.Resize(ref keys,count*2); Array.Resize(ref vals,count*2); }
                    keys[count]=idx; vals[count]=0; count++;
                }
                vals[j]=vals[j]+weight*i.PerCapacity/per;
            }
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
            int nG=-1;
            (int g,double q)[] arr=points==null ? ConstructionPoints(w,s) : points as (int g,double q)[];
            if(arr!=null)
            {
                for(int j=0;j<arr.Length;j++)
                {
                    var m=arr[j];
                    if(nG<0) nG=t["goods"].Count;
                    int i=s*nG+m.g;
                    cost+=m.q*(prices[i]/Math.Max(.2,fills?[i]??1));
                }
                return cost;
            }
            foreach(var m in points??NativeServices.DefaultBill(t))
            {
                if(nG<0) nG=t["goods"].Count;
                int i=s*nG+m.g;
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
                var goods=Goods;
                for(int j=0;j<goods.Length;j++)cost+=goods[j].q*prices[offset+goods[j].g];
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
            BuildYears(w,s,row,PointArray(w,s),ProjectRate(w,s));
        static double BuildYears(NativeWorld w,int s,JObject row,(int g,double q)[] points,int rate)
        {
            var t=NativeData.Tables(w.Data);
            var fills=Col(w,w.State["invest"]["fillLast"]);
            double fill=1;
            int offset=s*t["goods"].Count;
            var bill=new ProjectBill(t,row);
            var goods=bill.Goods;
            for(int j=0;j<goods.Length;j++)fill=Math.Min(fill,fills[offset+goods[j].g]);
            for(int j=0;j<points.Length;j++)fill=Math.Min(fill,fills[offset+points[j].g]);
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

        internal static SiteCapacity CapacityFor(NativeWorld w,int n)
        {
            var recipes=CostRecipes(w); int k=recipes.ServiceIndex("construction");
            int open=0;
            foreach(var site in w.State["sites"])
            {
                if(!Live(site) || site["retool"] is JObject || Scalar.OptionalInteger(site["leg"])>=0) continue;
                string type=Scalar.Text(site["type"]);
                if(type=="railway" || type=="construction") continue;
                if((Scalar.OptionalInteger(site["ownerType"])??3)!=3 || Nation(w,Scalar.Integer(site["state"]))!=n) continue;
                open++;
            }
            double cp=0,cap=0,staffed=0;
            if(k>=0)
            {
                var rows=(JArray)w.State["buildings"];
                var index=w.State.Annotation<BuildingIndex>();
                if(index!=null)
                {
                    var list=index.HostList(n);
                    if(list!=null)
                        for(int j=0;j<list.Count;j++)
                            AddCapacity(w,(JObject)rows[list[j]],n,recipes,k,ref cp,ref cap,ref staffed);
                }
                else
                {
                    int count=rows.Count;
                    for(int i=0;i<count;i++)
                    {
                        if(Nation(w,Scalar.Integer(rows[i]["state"]))!=n) continue;
                        AddCapacity(w,(JObject)rows[i],n,recipes,k,ref cp,ref cap,ref staffed);
                    }
                }
            }
            return new SiteCapacity { Points=cp, Capacity=cap, Staffed=staffed,
                Limit=k<0 ? double.PositiveInfinity : 1+.05*cp, Open=open };
        }

        static void AddCapacity(NativeWorld w,JObject b,int n,Recipes recipes,int k,ref double cp,ref double cap,ref double staffed)
        {
            if(Scalar.Text(b["type"])!="construction" || Yes(b["closed"]) || Nation(w,Scalar.Integer(b["state"]))!=n) return;
            bool found=false; double per=0;
            foreach(var x in recipes.ForBuilding(b).Outputs) if(x.IsService && x.Index==k) { found=true; per=x.PerCapacity; break; }
            if(!found) return;
            double full=per*Open(b), running=full*(BuildingMetrics.Read(b,BuildingMetrics.Field.Run)??1);
            cap+=full; staffed+=running; cp+=running*(BuildingMetrics.Read(b,BuildingMetrics.Field.InputFactor)??1);
        }

        static string QueueSlot(string id)=>id switch {
                "farm" or "opiump" or "orchard" or "cottonp" or "sugarp" or "tobaccop" or "teap" or "coffeep" or
                "silkp" or "vineyard" or "stock" => "slot:arable", _=>id };
        public static double QueuedLevels(NativeWorld w,int s,string type)
        {
            double levels=0;
            if(!(w.State["fiscal"]?["queue"] is JArray queue))return 0;
            string slot=QueueSlot(type);
            foreach(var q in queue)
                if(Scalar.Integer(q["state"])==s && !(Scalar.OptionalInteger(q["leg"])>=0) && slot==QueueSlot(Scalar.Text(q["type"]))) levels+=Scalar.Real(q["size"]);
            return levels;
        }
    }
}
```