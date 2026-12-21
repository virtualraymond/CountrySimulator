# PopulationViewsWorkforce.cs (act)

- C# file: `Unity/Assets/Simulation/Native/PopulationViewsWorkforce.cs`
- JavaScript reference: `ui/screens/workforce.js`
- Model: claude-opus-5-5 (high effort); 27767 tokens in, 31136 out, about $0.73
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## Changes

Ranked by expected gain. All figures are estimates and unmeasured.

1. **Allocations / data layout: removed `JObject.FromObject` on anonymous types.** It is used for per-state items, rows, states, `near` and employer entries. Each call builds a default `JsonSerializer`, reflects over the anonymous type and deep-copies nested tokens; the replacement builds the `JObject` directly. Property order and value types are kept identical. `int` fields go through `new JValue((object)int)`, which is what `FromObject` stores. Expected **~10–30×** on object construction, **~3–6×** on `Workforce()` overall.
2. **Hot-path restructuring / allocations: `Employers()` rewritten without per-building LINQ.** The old code ran `Select`, `GroupBy` and closures per building and kept `JObject` accumulators updated by string-key read/cast/write. It is now one pass over the staff list into reused `int[]`/`double[]` buffers, with first-appearance grouping (the same order as `GroupBy`) and plain-class accumulators. `b["capacity"]` is read lazily once per building, and only when the old code would have read it. The JSON is built once at the end with the final value types (`employed`/`full` as double, `sites` as long). The `OrderByDescending.ThenByDescending` is replaced by a stable insertion sort using the same comparer semantics. Expected **~3–8×** over all world buildings.
3. **Algorithmic / data layout: per-profession national sums accumulated in locals.** These are heads, jobless, onPlot and open, which were previously re-read from the `JArray` by string key four times (five for onPlot). Summation order is identical. Expected **~5×** for that part.
4. **Allocations: `Change` and `headChange` are single-pass loops.** The old path ran `Where`, `ToArray`, `Last` and `Select` over a nested `own.Sum` per sample. The new loop keeps first valid, last valid and count, which gives the same `last/first-1`. The `own` summation order is the same. Expected **~3–5×** on trend computation.
5. **Algorithmic / allocations: `Shortages` BFS and selection.**
   - The BFS uses reused `bool[]`/`int[]` queues instead of `HashSet` and `Queue<tuple>`.
   - `OrderByDescending(...).First()` is replaced by a linear max scan that keeps the first maximum under the same `CompareTo`/NaN semantics.
   - The gap sort is a stable insertion sort.
   - The adjacency array is built without LINQ.
   
   Expected **~2–4×** for this method.
6. **Hoisting in `Detail`.**
   - `world.State["markets"]` and the good's `basePrice` default are now read once per good instead of once per state.
   - `purchases["want"]` is fetched lazily once.
   - `need["goods"] as JArray ?? new JArray()` no longer allocates.
   - The three `OrderByDescending` sorts are replaced by stable insertion sorts.
   
   Expected **~1.5–2×** for `Detail`.
7. **Hoisting in `Workforce`.** The `tables["states"]`/`tables["professions"]` lookups and the `H["wl"]`/`Pop?["lit"]` checks are hoisted, and per-state `cpi` is precomputed once instead of once per profession. The `years` filter is a plain loop. Expected **~1.1–1.3×**.

## Risks

- **Change 1:** the tree now holds the same `byState`/`detail`/`employers` instances instead of deep copies. Content and serialized JSON are identical, and nothing mutates them afterwards.
- **Changes 1/3:** the code assumes `Jobless`, `Living`, `Num`, `Open` and `StateName` are pure. Their values are stored with `var` so their own types are preserved. `Jobless` is called once instead of twice when building `near`.
- **Change 2:** assumes `Staff[].PerCapacity` is a non-nullable numeric type, `Profession` converts to `int`, and `Employment.OrZero` returns `double`. If `OrZero` returned `float`, the original `Enumerable.Sum<float>` rounding would differ, and the file would need to be left as is for that line.
- **Change 6:** `tables["goods"]` is fetched once per `Detail` call rather than per use. This assumes the indexer has no side effects.

## Optimised file

```csharp
using System;
using System.Linq;
using System.Collections.Generic;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed partial class PopulationViews
    {
        static readonly Dictionary<string,string> Qualifications = new Dictionary<string,string>
        {
            ["hands"]="No qualification required.",
            ["farmers"]="Wealth up to 30 counts. Peasants and Laborers qualify 2× faster.",
            ["operatives"]="Literacy above 10%. Laborers qualify 2× faster.",
            ["bookkeepers"]="Literacy increases qualifications. Laborers qualify 2× faster.",
            ["mechanics"]="Literacy above 20%. Wealth helps. Machinists qualify 5× faster and Clerks 4×.",
            ["professionals"]="Literacy above 20%. Wealth helps. Clerks and Aristocrats qualify 5× faster.",
            ["bureaucrats"]="Literacy above 20%. Clerks and Clergymen qualify 5× faster.",
            ["clergymen"]="Literacy above 20%. Academics and Aristocrats qualify 5× faster. Total Separation halves growth.",
            ["officers"]="Literacy above 20%. Aristocrats qualify 5× faster.",
            ["merchants"]="Wealth above 5. Clerks qualify 5× faster and Farmers 4×.",
            ["proprietors"]="Wealth above 10 and a Financial District vacancy. Literacy helps. Shopkeepers and Engineers qualify 5× faster.",
            ["gentry"]="Wealth of at least 15 and a Manor House vacancy. Farmers and Clergymen qualify 5× faster, Officers 3× and Bureaucrats 2×.",
        };

        sealed class WorkforceEmployerAcc
        {
            public string Type;
            public double Employed;
            public double Full;
            public int Sites;
        }

        // Same boxed-int JValue that JObject.FromObject produces for an int member.
        static JValue WfInt(int v) => new JValue((object)v);

        static double? Change(IEnumerable<double> source)
        {
            double first=0,last=0;int count=0;
            foreach(var x in source)
            {
                if(x>0 && !double.IsInfinity(x)) {if(count==0) first=x;last=x;count++;}
            }
            return count>=2 ? last/first-1 : (double?)null;
        }

        // Stable descending sort by a numeric property (same ordering as OrderByDescending with Comparer<double>.Default).
        static void WfSortDesc(List<JObject> items,string key)
        {
            int n=items.Count;
            if(n<2) return;
            var k=new double[n];
            for(int i=0;i<n;i++) k[i]=(double)items[i][key];
            for(int i=1;i<n;i++)
            {
                var it=items[i];double kv=k[i];int j=i-1;
                while(j>=0 && k[j].CompareTo(kv)<0) {items[j+1]=items[j];k[j+1]=k[j];j--;}
                items[j+1]=it;k[j+1]=kv;
            }
        }

        double Open(int g) => Num(L,"vacant",g,Num(L,"openProd",g)*(1-Num(L,"fillProd",g,1)));

        JObject Workforce()
        {
            var statesT=tables["states"];
            var states=new JArray();
            foreach(int s in own)
                states.Add(new JObject{["s"]=WfInt(s),["id"]=(string)statesT[s]["id"],["name"]=StateName(s)});
            var cap=statesT.IndexOf((string)tables["nations"][me]["capital"] ?? "");
            var rows=new JArray();
            var result=new JObject{["states"]=states,["initial"]=Math.Max(0,Array.IndexOf(own,cap)),["rows"]=rows};
            if(np==0 || own.Length==0) return result;
            double wages=0,earners=0,hireable=0;
            var employers=Employers();
            var profsT=tables["professions"];
            bool hasWl=H["wl"]!=null;
            bool hasLit=Pop?["lit"]!=null;
            int no=own.Length;
            var cpis=new double[no];
            for(int k=0;k<no;k++) cpis[k]=Num(H,"cpi",own[k]);
            for(int p=0;p<np;p++)
            {
                var prof=profsT[p];
                string id=(string)prof["id"],education=(string)prof["education"];
                bool owner=education?.StartsWith("by ownership",StringComparison.Ordinal)==true;
                var byState=new JArray();
                double sumHeads=0,sumJobless=0,sumOnPlot=0,sumOpen=0;
                for(int k=0;k<no;k++)
                {
                    int s=own[k];
                    int i=s*np+p;
                    double heads=Num(H,"heads",i),wage=Num(L,"wage",i),cpi=cpis[k];
                    if(!owner && heads>0 && wage>0) {wages+=heads*wage;earners+=heads;}
                    double wf=0,wl=0;int wc=0;
                    foreach(var x in samples)
                    {
                        double v=(double)x.wages[i];
                        if(v>0 && !double.IsInfinity(v)) {if(wc==0) wf=v;wl=v;wc++;}
                    }
                    double? wageChange=wc>=2 ? wl/wf-1 : (double?)null;
                    double open=Open(i);
                    var jobless=Jobless(i);
                    double onPlot=Num(H,"onPlot",i);
                    double real=cpi>0?wage/cpi:0;
                    var living=hasWl?Living(i):Num(H,"level",i);
                    double fed=Num(H,"foodFill",i);
                    var item=new JObject{["s"]=WfInt(s),["heads"]=heads,["wageChange"]=wageChange,["open"]=open,["jobless"]=jobless,
                        ["onPlot"]=onPlot,["wage"]=wage,["real"]=real,["living"]=living,["fed"]=fed};
                    if(hasLit) item["literacy"]=Num(Pop,"lit",i);
                    byState.Add(item);
                    sumHeads+=heads;sumJobless+=jobless;sumOnPlot+=onPlot;sumOpen+=open;
                }
                hireable+=sumOnPlot;
                double hf=0,hl=0;int hc=0;
                foreach(var x in samples)
                {
                    double t=0;
                    for(int k=0;k<no;k++) t+=(double)x.heads[own[k]*np+p];
                    if(t>0 && !double.IsInfinity(t)) {if(hc==0) hf=t;hl=t;hc++;}
                }
                double? headChange=hc>=2 ? hl/hf-1 : (double?)null;
                var row=new JObject{["id"]=id,["p"]=WfInt(p),["headChange"]=headChange,["name"]=(string)prof["name"]??id,["owner"]=owner,
                    ["byState"]=byState,["heads"]=sumHeads,["jobless"]=sumJobless,["onPlot"]=sumOnPlot,["open"]=sumOpen,
                    ["detail"]=Detail(p,id,employers[p])};
                if(education!=null) row["education"]=education;
                if(Qualifications.TryGetValue(id,out var note)) row["qualification"]=note;
                rows.Add(row);
            }
            result["levels"]=hasWl;
            result["farmShare"]=FarmShares()[me];
            var landYears=new JArray();
            foreach(var x in years)
                if(x.Value[me].HasValue) landYears.Add(new JObject{["year"]=x.Key,["v"]=x.Value[me]});
            result["landYears"]=landYears;
            result["weeks"]=samples.Count;
            result["wage"]=earners>0 ? wages/earners : (double?)null;
            result["pool"]=Pool();
            Shortages(rows,hireable,result);
            return result;
        }

        void Shortages(JArray rows,double hireable,JObject result)
        {
            var statesT=tables["states"];
            var adj=new List<int>[ns];
            for(int i=0;i<ns;i++) adj[i]=new List<int>();
            foreach(var leg in tables.Rows("legs"))
            {
                int a=statesT.IndexOf((string)leg["from"]), b=statesT.IndexOf((string)leg["to"]);
                if(a>=0 && b>=0) {adj[a].Add(b);adj[b].Add(a);}
            }
            var gaps=new List<JObject>();
            bool[] seen=null;int[] queue=null,queueHops=null;
            foreach(var r in rows)
            {
                double gap=(double)r["open"]-(double)r["jobless"];
                if(gap<1 || (string)r["id"] is "gentry" or "proprietors") continue;
                int p=(int)r["p"];
                if(own.Length==0) throw new InvalidOperationException("Sequence contains no elements");
                int at=own[0];
                double best=Open(at*np+p);
                for(int k=1;k<own.Length;k++)
                {
                    int s=own[k];
                    double v=Open(s*np+p);
                    if(v.CompareTo(best)>0) {at=s;best=v;}
                }
                if(seen==null) {seen=new bool[ns];queue=new int[ns+1];queueHops=new int[ns+1];}
                else Array.Clear(seen,0,ns);
                seen[at]=true;
                int head=0,tail=0;
                queue[tail]=at;queueHops[tail]=0;tail++;
                JObject near=null;
                while(head<tail)
                {
                    int s=queue[head];int hops=queueHops[head];head++;
                    if(s!=at)
                    {
                        var j=Jobless(s*np+p);
                        if(j>=1)
                        {
                            near=new JObject{["s"]=WfInt(s),["name"]=StateName(s),["hops"]=WfInt(hops),["jobless"]=j};
                            break;
                        }
                    }
                    var list=adj[s];
                    for(int t=0;t<list.Count;t++)
                    {
                        int to=list[t];
                        if(!seen[to]) {seen[to]=true;queue[tail]=to;queueHops[tail]=hops+1;tail++;}
                    }
                }
                gaps.Add(new JObject{["p"]=p,["id"]=r["id"],["name"]=r["name"],["education"]=(string)r["education"]??"",
                    ["open"]=r["open"],["jobless"]=r["jobless"],["gap"]=gap,["at"]=at,["atName"]=StateName(at),["near"]=near});
            }
            WfSortDesc(gaps,"gap");
            var shortage=new JArray(); var covered=new JArray();
            foreach(var x in gaps)
            {
                if((string)x["id"]=="hands" && hireable>0)
                {
                    double take=Math.Min(hireable,(double)x["gap"]);hireable-=take;
                    if((double)x["gap"]-take<1) {covered.Add(x);continue;}
                    x["jobless"]=(double)x["jobless"]+take;x["gap"]=(double)x["gap"]-take;x["peasants"]=take;
                }
                if(shortage.Count<3) shortage.Add(x);
            }
            result["short"]=shortage;result["covered"]=covered;
        }

        JArray[] Employers()
        {
            var lists=new List<WorkforceEmployerAcc>[np];
            var index=new Dictionary<string,WorkforceEmployerAcc>[np];
            int[] jobProf=new int[16];
            double[] jobPer=new double[16];
            foreach(var b in world.State["buildings"].OfType<JObject>())
            {
                if((bool?)b["plot"]==true || owners[(int)b["state"]]!=me || !(b["emp"] is JArray emp)) continue;
                var staff=recipes.ForBuilding(b).Staff;
                string type=(string)b["type"];
                int n=0;
                foreach(var job in staff)
                {
                    if(n==jobProf.Length)
                    {
                        Array.Resize(ref jobProf,n*2);
                        Array.Resize(ref jobPer,n*2);
                    }
                    jobProf[n]=job.Profession;
                    jobPer[n]=job.PerCapacity;
                    n++;
                }
                bool haveCap=false;double capacity=0;
                for(int k=0;k<n;k++)
                {
                    int p=jobProf[k];
                    bool dup=false;
                    for(int j=0;j<k;j++) if(jobProf[j]==p) {dup=true;break;}
                    if(dup || p<0) continue;
                    double full=0;
                    for(int m=k;m<n;m++)
                    {
                        if(jobProf[m]!=p) continue;
                        if(!haveCap) {capacity=Math.Max(0,(double)b["capacity"]);haveCap=true;}
                        full+=jobPer[m]*capacity;
                    }
                    if(!(full>0)) continue;
                    var dict=index[p];
                    if(dict==null) {dict=index[p]=new Dictionary<string,WorkforceEmployerAcc>();lists[p]=new List<WorkforceEmployerAcc>();}
                    if(!dict.TryGetValue(type,out var acc))
                    {
                        acc=new WorkforceEmployerAcc{Type=type};
                        dict[type]=acc;
                        lists[p].Add(acc);
                    }
                    double employed=0;
                    for(int m=k;m<n;m++) if(jobProf[m]==p) employed+=Employment.OrZero(emp,m);
                    acc.Employed=acc.Employed+employed;
                    acc.Full=acc.Full+full;
                    acc.Sites=acc.Sites+1;
                }
            }
            var result=new JArray[np];
            for(int p=0;p<np;p++)
            {
                var arr=new JArray();
                var list=lists[p];
                if(list!=null)
                {
                    for(int i=1;i<list.Count;i++)
                    {
                        var cur=list[i];int j=i-1;
                        while(j>=0)
                        {
                            var prev=list[j];
                            int c=prev.Employed.CompareTo(cur.Employed);
                            if(c==0) c=prev.Full.CompareTo(cur.Full);
                            if(c>=0) break;
                            list[j+1]=prev;j--;
                        }
                        list[j+1]=cur;
                    }
                    foreach(var acc in list)
                        arr.Add(new JObject{["type"]=acc.Type,["employed"]=acc.Employed,["full"]=acc.Full,["sites"]=acc.Sites});
                }
                result[p]=arr;
            }
            return result;
        }

        JObject Detail(int p,string prof,JArray employers)
        {
            double value=0;
            var rows=new List<JObject>();
            var needs=new JArray();
            if(purchases!=null)
            {
                int offset=(me*np+p)*ng;
                var qty=purchases["qty"];
                var val=purchases["val"];
                var goodsT=tables["goods"];
                for(int g=0;g<ng;g++)
                {
                    value+=val[offset+g];
                    if(qty[offset+g]>0) rows.Add(new JObject{["good"]=goodsT[g]["id"],["qty"]=qty[offset+g],["value"]=val[offset+g]});
                }
                foreach(var r in rows) r["share"]=value>0?(double)r["value"]/value:0;
                var wantArr=qty;bool haveWant=false;
                foreach(var need in tables.Rows("needs"))
                {
                    var goods=new List<JObject>();
                    var prices=new JArray();
                    double got=0,want=0;
                    if(need["goods"] is JArray needGoods)
                    {
                        foreach(var x in needGoods)
                        {
                            int g=goodsT.IndexOf((string)x["good"]);
                            if(g<0) continue;
                            got+=qty[offset+g];
                            if(!haveWant) {wantArr=purchases["want"];haveWant=true;}
                            want+=wantArr[offset+g];
                            if(qty[offset+g]>0) goods.Add(new JObject{["good"]=x["good"],["qty"]=qty[offset+g]});
                            double sum=0;int count=0;
                            if(own.Length>0)
                            {
                                var m=world.State["markets"];
                                double basePrice=(double?)goodsT[g]["basePrice"]??1;
                                foreach(int s in own)
                                {
                                    double b=Num(m,"base",s*ng+g,basePrice);
                                    if(b>0) {sum+=Num(m,"price",s*ng+g)/b;count++;}
                                }
                            }
                            if(count>0) prices.Add(new JObject{["good"]=x["good"],["ratio"]=sum/count,["share"]=qty[offset+g]});
                        }
                    }
                    if(want<=0) continue;
                    foreach(var x in goods) x["share"]=got>0?(double)x["qty"]/got:0;
                    foreach(var x in prices) x["share"]=got>0?(double)x["share"]/got:0;
                    WfSortDesc(goods,"qty");
                    var item=new JObject{["need"]=need["id"],["fill"]=Math.Min(1,got/want),["goods"]=new JArray(goods),["prices"]=prices};
                    if(need["name"]!=null) item["name"]=need["name"];
                    needs.Add(item);
                }
            }
            WfSortDesc(rows,"value");
            return new JObject{["week"]=purchases==null?(int?)null:week,["prof"]=prof,["nation"]=me,["value"]=value,
                ["rows"]=new JArray(rows),["employers"]=employers,["needs"]=needs};
        }
    }
}
```