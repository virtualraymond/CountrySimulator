# PopulationViewsStrata.cs (act)

- C# file: `Unity/Assets/Simulation/Native/PopulationViewsStrata.cs`
- JavaScript reference: `ui/screens/population.js`
- Model: claude-opus-5-5 (high effort); 27434 tokens in, 23068 out, about $0.57
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## Changes

Ranked from largest to smallest expected gain. All estimates are **unmeasured**.

1. **Allocations / data layout: product accumulation in `Books`.**
   - Before: every hit (profession × good × kind with cost > 0) built a `"kind:id"` string and did a dictionary lookup. It also did 2–4 `JToken` reads and writes, each a property lookup plus boxing to a new `JValue`.
   - After: a per-good slot index (`gSlot`/`kSlot`) points into a list of plain `double` accumulators. The `JObject`s are built once per product at the end.
   - The key string and dictionary are only touched the first time each good column is seen.
   - Estimated ~1.5–3× on the accumulation part of `Books`.
2. **Hoisting / caching: base-price default.**
   - Before: `(double?)r["basePrice"]??1` ran for every (profession, good, state) with spend — a `JObject` lookup and nullable conversion each time.
   - After: it is computed lazily once per good per `Books` call, at the same first point it was needed before.
   - Estimated ~1.2–1.5× on the goods inner loop.
3. **Hot-path short-circuit: `Strata` head scan.**
   - `Num(L,"wage",i)` is now read only after the `h<=0` check, so empty state × profession cells cost one array read instead of two.
   - Estimated up to ~1.3× on the strata scan when many cells are empty.
4. **LINQ removal: sorting and summing.**
   - `OrderByDescending` + `Sum` on goods becomes `Array.Sort` on an index array, comparing cost with an index tie-break. This gives exactly the stable order of `OrderByDescending`.
   - `spend` is a plain loop in the same order. LINQ's selector `Sum` is that same loop, so the floating-point result is identical.
   - Profession sorting becomes a small stable insertion sort over a `double[]`, with no `(double)x["heads"]` re-parsing.
   - Estimated ~1.1×.
5. **Repeated scans / closures: profession filter.**
   - Profession ids are read from the table once per `Strata` call instead of 3 × `np` times.
   - Membership is a plain loop with `Array.IndexOf`, the same comparer as `Enumerable.Contains` on an array.
   - This removes `Enumerable.Range`, `Where`, the closure and `ToArray` overhead.
   - Small gain, about 1.05×.
6. **Allocations: small per-profession arrays.**
   - The `tx[5]` array is reused (cleared per profession) instead of allocated per profession.
   - The `new[]{false,true}` array per profession becomes a two-pass `for` loop.
   - The strata id arrays are static readonly instead of allocated per call.
   - Small gain, about 1.02–1.05×.

**Not done, because these would need other files changed or would be unsafe:**
- `Num(H,"buyG",…)` almost certainly does a string-keyed lookup on every call. Resolving the key arrays once into `double[]` would be the next large win (estimated 2–5×), but it needs `Num`'s implementation and the type of `H`/`L` from another partial file.
- I kept `JObject.FromObject` for the stratum rows, the product items (`kind`/`id`/`name`) and the books container. That way any global `JsonConvert.DefaultSettings` (for example null handling) behaves exactly as before.

## Risks

- **Change 3 (wage read moved):** this assumes `Num` is a side-effect-free reader that does not throw for the indices it is given. Results are identical, because `wage` was only used when `h>0`.
- **Changes 1 and 2 (per-good caches):**
  - They assume `r["id"]`, `r["name"]` and `r["basePrice"]` of a goods or services row do not change during one `Books` call. Nothing in this method mutates them.
  - Errors from those reads still surface at the same first point of use.
- **Everything else:** none. Output JSON, property order, value types, sort order and floating-point operation order are unchanged.

```csharp
using System;
using System.Linq;
using System.Collections.Generic;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed partial class PopulationViews
    {
        static readonly string[] StrataLowerProfs={"cottagers","servants","hands","operatives"};
        static readonly string[] StrataMiddleProfs={"farmers","mechanics","bookkeepers","bureaucrats","clergymen","officers","merchants","professionals"};
        static readonly string[] StrataUpperProfs={"proprietors","gentry"};

        sealed class StrataBookItem
        {
            public readonly string Kind,Id,Name;
            public double Cost,Pw,Pc;
            public StrataBookItem(string kind,string id,string name){Kind=kind;Id=id;Name=name;}
        }

        JArray Strata()
        {
            var rows=new JArray();
            // profession ids, read once (was once per stratum per profession)
            var pids=new string[np];
            for(int p=0;p<np;p++) pids[p]=(string)tables["professions"][p]["id"];
            void Add(string id,string name,string icon,string[] ids)
            {
                var buf=new int[np];
                int cnt=0;
                for(int p=0;p<np;p++) if(Array.IndexOf(ids,pids[p])>=0) buf[cnt++]=p;
                var ps=new int[cnt];
                Array.Copy(buf,ps,cnt);
                double people=0,wages=0,earners=0,levels=0,food=0;
                var profs=new JObject[cnt];
                var profHeads=new double[cnt];
                int nprof=0;
                foreach(int p in ps)
                {
                    double heads=0,wn=0,wd=0,ln=0,fn=0;
                    foreach(int s in own)
                    {
                        int i=s*np+p;
                        double h=Num(H,"heads",i);
                        if(h<=0) continue;
                        double wage=Num(L,"wage",i);
                        heads+=h;ln+=h*Living(i);fn+=h*Num(H,"foodFill",i);
                        if(wage>0) {wn+=h*wage;wd+=h;}
                    }
                    people+=heads;wages+=wn;earners+=wd;levels+=ln;food+=fn;
                    if(heads<=0) continue;
                    var prof=Profession(p);
                    prof["heads"]=heads;
                    if(wd>0) prof["wage"]=wn/wd;
                    profs[nprof]=prof;profHeads[nprof]=heads;nprof++;
                }
                var books=Books(ps,id=="upper");
                // stable descending sort by heads (same order as OrderByDescending)
                for(int a=1;a<nprof;a++)
                {
                    var o=profs[a];double key=profHeads[a];int b=a-1;
                    while(b>=0 && profHeads[b].CompareTo(key)<0){profHeads[b+1]=profHeads[b];profs[b+1]=profs[b];b--;}
                    profHeads[b+1]=key;profs[b+1]=o;
                }
                var sorted=new JObject[nprof];
                Array.Copy(profs,sorted,nprof);
                var row=JObject.FromObject(new {id,name,icon,people,books,profs=sorted});
                if(earners>0) row["wage"]=wages/earners;
                if(people>0) {row["living"]=levels/people;row["fed"]=food/people;}
                row["standard"]=Standard((double?)row["living"]);
                rows.Add(row);
            }
            Add("lower","Lower","worker",StrataLowerProfs);
            Add("middle","Middle","book",StrataMiddleProfs);
            Add("upper","Upper","crown",StrataUpperProfs);
            return rows;
        }

        JObject Books(int[] ps,bool upper)
        {
            if(H["incomeLast"]==null || np==0) return null;
            var dues=new double[ns];
            if(upper) foreach(var b in world.State["buildings"])
                if((bool?)b["plot"]==true && WeeklyAccount.Optional(b["acct"],WeeklyAccount.Field.RevDues)>0) dues[(int)b["state"]]+=WeeklyAccount.Read(b["acct"],WeeklyAccount.Field.RevDues);
            int ge=tables.Has("methods")?tables["professions"].IndexOf("gentry"):-1;
            var services=tables.Has("services")?tables.Rows("services").ToArray():
                tables.Rows("goods").Where((_,i)=>MarketOrder.ServiceSlot(tables,i)).ToArray();
            int nk=services.Length;
            var tax=new double[5];
            var tx=new double[5];
            var products=new Dictionary<string,int>();
            var items=new List<StrataBookItem>();
            // per column: index into items (-1 = not resolved yet)
            var gSlot=new int[ng];
            var kSlot=new int[nk];
            for(int j=0;j<ng;j++) gSlot[j]=-1;
            for(int j=0;j<nk;j++) kSlot[j]=-1;
            // per good: lazily cached default base price
            var gBase=new double[ng];
            var gBaseSet=new bool[ng];
            double income=0;
            foreach(int p in ps)
            {
                double inc=0;
                Array.Clear(tx,0,5);
                foreach(int s in own)
                {
                    int i=s*np+p;
                    inc+=Num(H,"incomeLast",i);
                    if(p==ge) inc+=dues[s];
                    for(int k=0;k<5;k++) tx[k]+=Num(H,"taxG",i*5+k);
                }
                income+=inc;
                for(int k=0;k<5;k++) tax[k]+=tx[k];
                for(int pass=0;pass<2;pass++)
                {
                    bool service=pass==1;
                    int width=service?nk:ng;
                    var m=world.State[service?"services":"markets"];
                    string buyKey=service?"buyK":"buyG";
                    int[] slot=service?kSlot:gSlot;
                    for(int j=0;j<width;j++)
                    {
                        var r=service?services[j]:tables["goods"][j];
                        double cost=0,px=0;
                        foreach(int s in own)
                        {
                            double c=Num(H,buyKey,(s*np+p)*width+j);
                            if(c<=0) continue;
                            double def;
                            if(service) def=0;
                            else
                            {
                                if(!gBaseSet[j]) {gBase[j]=(double?)r["basePrice"]??1;gBaseSet[j]=true;}
                                def=gBase[j];
                            }
                            int mi=s*width+j;
                            double b=Num(m,"base",mi,def);
                            cost+=c;
                            if(b>0) px+=c*Num(m,"pe",mi)/b;
                        }
                        if(cost<=0) continue;
                        int at=slot[j];
                        if(at<0)
                        {
                            string kind=service?"service":"good",id=(string)r["id"],key=kind+":"+id;
                            if(!products.TryGetValue(key,out at))
                            {
                                string nm=service&&!tables.Has("services")?id:(string)r["name"]??id;
                                at=items.Count;
                                items.Add(new StrataBookItem(kind,id,nm));
                                products.Add(key,at);
                            }
                            slot[j]=at;
                        }
                        var item=items[at];
                        item.Cost+=cost;
                        if(px>0) {item.Pw+=cost*(px/cost);item.Pc+=cost;}
                    }
                }
            }
            if(upper) tax[4]+=Num(H,"ownTax",me);
            int n=items.Count;
            var order=new int[n];
            var costs=new double[n];
            for(int q=0;q<n;q++) {order[q]=q;costs[q]=items[q].Cost;}
            // descending by cost, ties by insertion order: identical to stable OrderByDescending
            if(n>1) Array.Sort(order,(a,b)=>{int c=costs[a].CompareTo(costs[b]);return c!=0?-c:a-b;});
            var goods=new JObject[n];
            double spend=0;
            for(int q=0;q<n;q++)
            {
                var it=items[order[q]];
                var x=JObject.FromObject(new {kind=it.Kind,id=it.Id,name=it.Name});
                x["cost"]=it.Cost;
                x["px"]=it.Pc>0?it.Pw/it.Pc:(double?)null;
                goods[q]=x;
            }
            for(int q=0;q<n;q++) spend+=costs[order[q]];
            return JObject.FromObject(new {income,spend,tax=new {head=tax[0],land=tax[1],duty=tax[2],income=tax[4]},goods});
        }
    }
}
```