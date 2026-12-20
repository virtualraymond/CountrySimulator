# ExplanationViewsPoliticsMovements.cs (act)

- C# file: `Unity/Assets/Simulation/Native/ExplanationViewsPoliticsMovements.cs`
- JavaScript reference: `worker/explain/movements.js`
- Model: claude-opus-5-5 (high effort); 8200 tokens in, 12567 out, about $0.28
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## 1. Changes

Ranked by expected gain. All estimates are unmeasured.

1. **Hot-path restructuring / allocations, `PolUnrest` people-sum loop.**
   - The original did a `pin["nP"]` lookup for every matching state, plus a `pin["heads"]` lookup and a boxed `JToken[object]` index for every element.
   - Both lookups are now fetched once, lazily, at the same first-use points, so any exception happens where it did before.
   - Elements are read through the `JArray` int indexer (no boxing), with a fallback to the generic indexer if `heads` is not a `JArray`.
   - Estimate: about 3–5x on that loop, which dominates `PolUnrest` for nations with many states.
2. **Algorithmic / allocations, `PolMovement` movement filtering.**
   - The lazy LINQ chain (`Where` → `Where` → `OrderBy` → `ThenBy`, and `Where` → `FirstOrDefault`) is replaced with one manual pass over the `JArray`. This removes closures, iterators, the sorter, buffers and key maps.
   - Ordering is kept exactly by computing all `since` keys, then all `id` keys (the same order LINQ's sorter evaluates them), then running a stable insertion sort.
   - The non-authority path still stops at the first match, so no extra elements are touched.
   - Estimate: about 2–4x for the movement lookup and sorting part.
3. **Hot-path, ordinal prefix tests in the activism target lines.**
   - `string.StartsWith(string)` is culture-sensitive and slow. `StringComparison.Ordinal` is used instead, which is also what JS `startsWith` does.
   - Estimate: about 5–20x on those calls, roughly 1.2–1.5x for the activism entry overall.
4. **Allocations, law-to-authority tables.**
   - The three `new[]{...}` arrays built on every authority call are now `static readonly` arrays.
   - Indexing is identical, including the same `IndexOutOfRangeException`.
   - Estimate: small, under 5%.
5. **Allocations, empty fallbacks.**
   - The `new JArray()` fallbacks for a missing list or missing target lines are no longer allocated; a null check is used instead.
   - Estimate: small, under 5%.
6. **Hoisting in `PolUnrest`.**
   - `PolGet("unrest",s)` was called twice per state and is now read once.
   - `PolS` and `w["states"]` are read once, and only if `PolS > 0`.
   - Estimate: about 1.1–1.3x on the state loop.

## 2. Risks

- **Ordinal `StartsWith`:** results differ from the old C# only for factor strings containing culture-ignorable characters. In those cases the new code matches the JS reference and the old C# did not.
- **Reading `PolGet("unrest",s)` once:** this assumes `PolGet` has no side effects. It is a plain getter in this codebase.
- **Hoisting `PolS` and `w["states"]`:** this assumes neither changes during the loop. Nothing in the loop writes to them.
- **Type of `pin["heads"]`:** the code assumes it is a `JToken`, which the existing `(double)` and `(int)` casts imply. If `Gather` returned some other type, the file would fail to compile rather than behave differently.

## 3. Optimised file

```csharp
using System;
using System.Globalization;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed partial class ExplanationViews
    {
        static readonly int[] PolAuthDistribution={200,100,0};
        static readonly int[] PolAuthFreeSpeech={200,100,50,0};
        static readonly int[] PolAuthChurch={200,100,0,200};

        JObject PolMovement(string id,string kind,int n,string type)
        {
            var list=Pol["mov"]?["list"] as JArray;
            var lines=new JArray();
            if(kind=="authority")
            {
                var gov=(string)Row("nations",n)["governance"]??"monarchy";
                int Step(int lg)=>(int)PolGet("law",n*21+lg);
                double cap=NativeMovements.Capacity(world,n);
                lines.Add(Line("base","Base authority","crown",100));
                string label=gov switch {"monarchy"=>"Monarchy","presidential_republic"=>"Presidential Republic",
                    "parliamentary_republic"=>"Parliamentary Republic","none"=>"No government",_=>gov};
                lines.Add(Line(gov,label,"crown",gov=="monarchy"?200:gov=="presidential_republic"?100:0));
                lines.Add(Line("distribution_of_power","Distribution of Power law","crown",PolAuthDistribution[Step(13)]));
                lines.Add(Line("free_speech","Free Speech law","crown",PolAuthFreeSpeech[Step(10)]));
                lines.Add(Line("church_and_state","church_and_state","crown",PolAuthChurch[Step(18)]));
                if(Step(0)==3)lines.Add(Line("economic_system","Command Economy (+25%)","scales",cap/5));
                lines=Ledger(cap,lines,PolResidual("other","Rounding"));
                double free=cap;

                // Single pass: nation filter then action filter (same evaluation order as the LINQ chain).
                int total=list?.Count??0;
                JToken[] acts=null;int k=0;
                for(int q=0;q<total;q++)
                {
                    var m=list[q];
                    if((int)m["nation"]==n&&m["action"] is JObject)
                    {
                        if(acts==null)acts=new JToken[total-q];
                        acts[k++]=m;
                    }
                }
                if(k>0)
                {
                    // Keys computed like LINQ's sorter: all primary keys, then all secondary keys.
                    var since=new int[k];var ids=new int[k];var order=new int[k];
                    for(int a=0;a<k;a++)since[a]=(int)acts[a]["action"]["since"];
                    for(int a=0;a<k;a++)ids[a]=(int)acts[a]["id"];
                    // Stable insertion sort by (since, id).
                    for(int a=0;a<k;a++)
                    {
                        int b=a;
                        while(b>0)
                        {
                            int p=order[b-1];
                            if(since[p]>since[a]||(since[p]==since[a]&&ids[p]>ids[a])){order[b]=p;b--;}
                            else break;
                        }
                        order[b]=a;
                    }
                    for(int a=0;a<k;a++)
                    {
                        var action=acts[order[a]];
                        string op=(string)action["action"]["kind"],ty=(string)action["typeId"];
                        lines.Add(PolInfo("use_"+op+":"+ty,(op=="bolster"?"Bolstering":"Suppressing")+" the "+PolLookup("movements",ty),"lock",200));
                        free-=200;
                    }
                }
                lines.Add(PolInfo("free","Free to spend","check",free));
                return PolEntry(id,"Authority","crown","qty",cap,true,lines,
                    "Each bolster or suppress holds 200 Authority while it lasts. A law that cuts capacity below what is held ends the newest actions.");
            }
            JToken movement=null;
            if(list!=null)
            {
                for(int q=0;q<list.Count;q++)
                {
                    var m=list[q];
                    if((int)m["nation"]==n&&(string)m["typeId"]==type){movement=m;break;}
                }
            }
            bool support=kind=="movsupport";
            if(movement==null)return PolEntry(id,support?"Support":"Activism",support?"people":"unrest","pct",null,false,lines,"No such movement.");
            string name=PolName("movements",(int)movement["type"]),path=PolNation(n)+":"+type;
            if(support)
            {
                double popular=(double)movement["popular"],strength=(double)movement["strength"],share=(double)movement["support"];
                lines.Add(Line("popular","Popular support: "+PolPct(popular)+" of the people x 0.5","people",.5*popular));
                lines.Add(Line("strength","Political strength: "+PolPct(strength)+" of the nation's weight x 0.5","ig",.5*strength));
                return PolEntry(id,"Support: "+name,"people","pct",share,true,Ledger(share,lines,PolResidual("other","Rounding")),
                    "Victoria 3 splits support into popular, military and wealth thirds; there is no army here, so popular and political strength share it. A movement forms at 2.5% and is kept above 1%.","movactivism:"+path);
            }
            if(movement["targetLines"] is JArray targetLines)
            {
                for(int r=0;r<targetLines.Count;r++)
                {
                    var row=targetLines[r];
                    string f=(string)row["factor"],text=f switch {"radical_supporters"=>"Radicals among its supporters",
                        "loyalist_supporters"=>"Loyalists among its supporters","home_affairs"=>"Home Affairs","turmoil"=>"National turmoil x 0.5",_=>f};
                    if(f.StartsWith("law:",StringComparison.Ordinal))text="Law in force: "+PolLookup("laws",f.Substring(4))+" (stance x -0.05)";
                    else if(f.StartsWith("enacting:",StringComparison.Ordinal))text="Being enacted: "+PolLookup("laws",f.Substring(9))+" (change in stance x -0.25)";
                    else if(f.StartsWith("enacted:",StringComparison.Ordinal))text="Enacted in the last year: "+PolLookup("laws",f.Substring(8))+" (change in stance x -0.25)";
                    string icon=f.StartsWith("law",StringComparison.Ordinal)||f.StartsWith("enact",StringComparison.Ordinal)?"scales":f.Contains("radical")?"unrest":f.Contains("loyal")?"people":"info";
                    lines.Add(Line("t"+lines.Count,text,icon,(double)row["value"]));
                }
            }
            double target=(double?)movement["target"]??0;
            lines=Ledger(target,lines,PolResidual("clamp","Rounding","lock","Held between 0% and 100%"));
            lines.Add(PolInfo("now","Activism now (moves 1% a week towards the target)","timer",movement["activism"],"pct"));
            return PolEntry(id,"Activism target: "+name,"unrest","pct",target,true,lines,
                "From 25% it weighs on law enactments; above 50% it radicalises its supporters every month; above 75% it can organise a revolution.","movsupport:"+path);
        }

        JObject PolUnrest(string id,string key)
        {
            var lines=new JArray();
            if(t["nations"]["index"][key] is JToken number)
            {
                int n=(int)number;var pin=NativePolitics.Gather(world);
                double total=0,weighted=0;
                int ps=PolS;
                if(ps>0)
                {
                    var statesTok=w["states"];
                    int count=0;bool haveCount=false;
                    JToken headsTok=null;JArray headsArr=null;bool haveHeads=false;
                    for(int s=0;s<ps;s++)if(Get(statesTok,"nation",s)==n)
                    {
                        double heads=0;
                        if(!haveCount){count=(int)pin["nP"];haveCount=true;}
                        if(count>0)
                        {
                            if(!haveHeads){headsTok=pin["heads"];headsArr=headsTok as JArray;haveHeads=true;}
                            int baseIdx=s*count;
                            if(headsArr!=null)for(int j=0;j<count;j++)heads+=(double)headsArr[baseIdx+j];
                            else for(int j=0;j<count;j++)heads+=(double)headsTok[baseIdx+j];
                        }
                        double unrest=PolGet("unrest",s);
                        total+=heads;weighted+=heads*unrest;
                        string state=PolId("states",s);
                        if(lines.Count<12)lines.Add(PolInfo("s_"+state,PolName("states",s),"state",unrest,"qty","unrest:"+state));
                    }
                }
                return PolEntry(id,"Radicals in "+PolName("nations",n),"unrest","qty",total>0?weighted/total:0,false,lines,
                    "Radicals as a share of your people: each state's radical share weighted by its people. A state is in turmoil from 25%.");
            }
            int i=Idx("states",key);string sid=PolId("states",i);
            double v=PolGet("unrest",i),loyal=PolGet("loyal",i),tax=PolGet("turmoilTax",i,1);
            void Gain(int j,string code,string text,string icon)
            {
                double x=PolGet("gainR",11*i+j);if(x!=0)lines.Add(Line(code,text,icon,x));
            }
            Gain(0,"sol_fall","Living standard fell","coin");Gain(1,"below_expected","Living standard below what people expect","basket");
            Gain(2,"hunger","Hunger (too few fed)","grain");Gain(3,"fired","People who lost their jobs","worker");
            Gain(4,"events","Events (petitions, bank failures, patronage, …)","scroll");Gain(7,"legitimacy","Low legitimacy","crown");
            Gain(8,"movements","Political movements","ig");Gain(9,"moves","Living standard fell after moving","worker");
            Gain(10,"revolution","Revolution","unrest");Gain(5,"cooled","Radicals calmed (living standard rose, good news)","coin");
            Gain(6,"diluted","Migration and deaths","worker");
            lines=Ledger(v,lines,PolResidual("carried","Radicals carried from earlier months","timer"));
            int before=lines.Count;
            lines.Add(PolInfo("loyal","Loyalists in the state","ig",loyal));
            lines.Add(PolInfo("neutral","Neither radical nor loyal","ig",Math.Max(0,100-v-loyal)));
            void Loyal(int j,string code,string text,string icon="crown")=>lines.Add(PolInfo("loy_"+code,text,icon,PolGet("gainL",7*i+j)));
            Loyal(0,"gain","Loyalists won this month: living standard rose","coin");
            Loyal(4,"legitimacy","Government legitimacy (loyalists)");Loyal(5,"movements","Political movements (loyalists)");
            Loyal(6,"moves","Better living after moving (loyalists)");Loyal(3,"diluted","Migration and deaths (loyalists)");
            Loyal(1,"event","Loyalists won this month: events","scroll");Loyal(2,"turned","Loyalists turned neutral this month (radical push)","unrest");
            lines.Add(PolInfo("fx_tax","Tax take (waste "+JsRound(100*(1-tax))+"%)","tax",tax,"pct"));
            lines.Add(PolInfo("fx_build","Construction speed","shovel-rail",PolGet("buildMult",i,1),"pct"));
            lines.Add(PolInfo("fx_pull","Pull on migrants","migration",PolGet("pullMult",i,1),"pct"));
            string level=v>=75?"from 75: severe; the state may break away":v>=50?"from 50: worse; revolution brews":v>=25?"from 25: taxes, building and migration suffer":"calm";
            var result=PolEntry(id,"Turmoil in "+PolName("states",i),"unrest","qty",v,true,lines,
                "Turmoil is the share of radicals ("+level+"). Strikes at 25 (15 with unhappy Trade Unions).","jobless:"+sid,"fed:"+sid);
            result["extraInfo"]=lines.Count-before;result["spark"]=new JObject{["field"]="unrest",["axis"]="S",["index"]=i};return result;
        }
    }
}
```