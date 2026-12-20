# ExplanationViewsWhyAlerts.cs (act)

- C# file: `Unity/Assets/Simulation/Native/ExplanationViewsWhyAlerts.cs`
- JavaScript reference: `worker/why.js`
- Model: claude-opus-5-5 (high effort); 14733 tokens in, 14363 out, about $0.35
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## Changes

This code runs once per "Why?" click, and most of its cost sits in helpers defined in other files: `WhyReasons`, `Journal.Reasons`, `NativeWorld.RouteView`, `Get`, `WalkPrice`. No order-of-magnitude change is possible inside this file. The gains below are local constant factors. All estimates are unmeasured.

1. **gold-drain: algorithmic complexity and allocations.** The old code did `Where → OrderByDescending → Take(3)`, a full O(R log R) sort plus a key buffer and delegate/closure allocations. The new code filters once into a list, computes each cost key once, and keeps the top 3 in a single pass. The top-3 pass is stable and uses `double.CompareTo`, so ties and NaN order exactly as LINQ's stable descending sort does. Cost is no longer recomputed for the displayed value. All predicates still run before any key, and all keys before any `Add`, so even exception order is unchanged. Estimated ~3–10× for this branch's own work on large route tables (unmeasured).

2. **Alert copy: allocations.** The old code did `DeepClone()` of the whole alert and then `Remove("info")`. The new code builds the copy property by property in the same order and never clones the `info` subtree. Estimated ~1.5–5× for this step, depending on how large `info` is (unmeasured).

3. **WhyBonds: allocations.** The LINQ `Where` closure, the `ToArray` copy and the `Take` enumerator are replaced by one pass.
   - The pass counts matches and buffers only the first `5 - links.Count` of them.
   - `WhyRec` still runs only after every predicate has been evaluated, so evaluation order is identical.
   - Estimated ~2–3× for this function's own overhead (unmeasured).

4. **default (nation-wide good alert): hot-path hoisting.**
   - `w["states"]` is looked up once instead of once per state.
   - `(int)w["dims"]["nGoods"]` and the fallback `Get(markets,"base",g)` are computed once, lazily, at the first state of the nation. That is the same point at which they were first evaluated before.
   - Estimated ~1.3–2× for that loop (unmeasured).

5. **unemployment / works-advice: hot-path hoisting.** `w["states"]` is hoisted out of the per-state loop. Estimated ~1.2–1.5× for that loop (unmeasured).

6. **tax-crisis: allocations.** `OfType<JObject>().Take(n)` is replaced by a counted loop with type tests. Evaluation and stop points are the same. Estimated ~1.2× (unmeasured).

7. **Closures: allocations.** With every lambda and delegate conversion gone, the captured locals of the `Add` local function stay in a stack struct closure instead of a heap display class. This saves one or two allocations per call; the gain is small.

## Risks

- **Change 2 (alert copy):** the per-property copy does not carry the outer JObject/JProperty annotations (JSON line info), which `DeepClone` would have copied. Property names, values, order and serialized output are identical. Nothing in the simulation reads annotations.
- **Change 4 (lazy hoist):** this assumes `Get(markets,"base",g)` is a pure read, which it is everywhere it is used. The value and the point of first evaluation, including any exception, are unchanged.
- **Out of scope:** some differences from the JS reference already existed in the original C# and are deliberately left unchanged:
  - In unemployment, plots-full and gold-drain the C# never sets `stop`, so it relies on the caller's default.
  - These were not part of this optimisation. Fixing them would change behaviour, so it should be a separate deliberate change.

## Optimised file

```csharp
using System;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed partial class ExplanationViews
    {
        // typed buffer for whatever element type the source yields (inferred exactly as LINQ's Where inferred it)
        static List<T> WhyBuffer<T>(IEnumerable<T> source,int capacity)=>new List<T>(capacity);

        void WhyBonds(JObject trail,int n,string id,int weeks)
        {
            var links=WhyLinks(trail);
            var src=WhyReasons("bond",weeks);
            int take=5-links.Count;
            var head=WhyBuffer(src,take>0?take:0);
            bool any=false;
            // every predicate runs before any WhyRec, as with the former ToArray
            foreach(var r in src)
            {
                if(!(WhyNation(r,n,id) && (double?)r["amount"]!=0))continue;
                any=true;
                if(head.Count<take)head.Add(r);
            }
            for(int i=0;i<head.Count;i++)
            {
                var r=head[i];
                links.Add(WhyRec(r,"scroll","Bonds: "+((string)r["act"]??"").Replace('_',' ')));
            }
            trail["stop"]=any?"decision":"event";
        }
        static readonly string[] WhyLines={"admin","education","health","police","subsidies","infra","state_works","relief","works",
            "interest","repay","food_guarantee","export_subsidy","politics","buyout","bank_rescue","licences","embassies"};
        static readonly string[] WhyLabels={"Administration","Universities and trade schools","Health","Police","Subsidies","Infrastructure",
            "Government Construction","Relief payments","Works programme","Interest on bonds","Debt repayment","Food guarantees","Subventions",
            "Politics: campaigns, patronage, press, settlements","Nationalisation: compensation to private owners","Bank rescues","Patent licences","Embassies"};
        void WhyAlert(JObject a,JObject trail)
        {
            var links=WhyLinks(trail);
            string kind=(string)a["kind"];
            int week=(int)a["week"], n=WhyIndex("nations",a["nation"]),s=WhyIndex("states",a["state"]);
            var first=WhyLink(week,"warning","Alert: "+kind,null,"word","alert:"+a["index"]);
            // copy without "info": same properties in the same order, without cloning the info subtree
            var copy=new JObject();
            foreach(var p in a.Properties())
                if(p.Name!="info")copy.Add(p.Name,p.Value.DeepClone());
            first["alert"]=copy;links.Add(first);
            string nation=(string)Row("nations",n)?["id"],state=(string)Row("states",s)?["id"];
            var h=w["households"];
            int ns=(int)w["dims"]["nStates"];
            void Add(string icon,string title,JToken value,string unit,string key,int? stamp=null) =>
                links.Add(WhyLink(stamp??WhyWeek,icon,title,value,unit,"explain:"+key));
            switch(kind)
            {
                case "panic":case "bank-failure":case "strain":
                    if(n>=0 && w["banks"] is JObject){WhyConf(n,trail);return;}
                    break;
                case "tax-crisis":
                {
                    var issues=Journal?.Reasons(new[]{"bond"},WhyWeek-52,200,null,null,new[]{"issue"})??new JArray();
                    int take=5-links.Count;
                    if(take>0)
                    {
                        foreach(var tok in issues)
                        {
                            if(!(tok is JObject r))continue;
                            links.Add(WhyRec(r,"scroll","Bond issued ("+r["actor"]?["id"]+")"));
                            if(--take==0)break;
                        }
                    }
                    trail["stop"]=issues.Count>0?"decision":"start";return;
                }
                case "regime-danger":case "revolution-brewing":case "revolution":case "general-strike":
                    if(WhyUnrest(n,trail))return;break;
                case "strike":case "bread-riot":case "secession-vote":
                    if(s>=0 && WhyUnrest(n,trail,s))return;break;
                case "unemployment":case "works-advice":
                {
                    if(n<0 || h?["jobless"]==null)break;
                    Add("worker","unemployed in "+nation,At(w["labour"]?["unemp"],n)??a["amount"]??a["avg3"],"pct","jobless:"+nation);
                    var statesTok=w["states"];
                    int most=-1;double max=0;
                    for(int i=0;i<ns;i++)
                    {
                        double k=Get(h,"jobless",i);
                        if(Get(statesTok,"nation",i)==n && k>max){max=k;most=i;}
                    }
                    if(most>=0)
                    {
                        string place=(string)Row("states",most)["id"];
                        Add("worker","unemployed in "+place,max,"heads","jobless:"+place);
                    }
                    return;
                }
                case "famine":
                    if(WhyFed(s,a["fed"],trail))return;break;
                case "treasury-overdrawn":case "forced-budget":
                {
                    var flows=w["flows"];
                    if(n<0 || flows?["taxWeek"]==null || flows["spendWeek"]==null)break;
                    int big=-1;double tax=0,spend=0,largest=0;
                    for(int k=0;k<6;k++)tax+=Get(flows,"taxWeek",6*n+k);
                    int nLines=WhyLines.Length;
                    for(int i=0;i<nLines;i++)
                    {
                        double value=Get(flows,"spendWeek",n*nLines+i);
                        spend+=value;if(value>largest){largest=value;big=i;}
                    }
                    Add("treasury","This week's budget balance",tax-spend,"money","balance:"+nation);
                    if(big>=0)Add("coin","Largest spending: "+WhyLabels[big],-largest,"money","spend:"+nation+":"+WhyLines[big]);
                    WhyBonds(trail,n,nation,13);return;
                }
                case "cholera":
                    if(s<0)break;
                    Add("warning","disease pressure in "+state,a["pressure"],"qty","disease:"+state,week);
                    if((double?)a["slum_share"]!=null)Add("building","city people in slums in "+state,a["slum_share"],"pct","rent:"+state,week);
                    if(a["source"]?.Type==JTokenType.Integer && (int)a["source"]==3 && a["from"]?.Type==JTokenType.Integer &&
                       Row("states",(int)a["from"]) is JObject origin)
                        Add("migration","spread from "+origin["id"],null,"word","disease:"+origin["id"],week);
                    break;
                case "plots-full":case "servants-dismissed":
                    if(s<0)break;
                    if(kind=="plots-full")
                        Add("plot","On subsistence farming in "+state+": full",At(h?["onPlotS"],s),"heads","plots:"+state);
                    else
                    {
                        int p=WhyIndex("professions","servants");
                        var wage=p<0?null:At(w["labour"]?["wage"],s*((JArray)t["professions"]["rows"]).Count+p);
                        Add("coin","servants' going wage in "+state,wage,wage!=null?"money":"word","wage:"+state+":servants");
                        trail["stop"]="event";
                    }
                    Add("worker","unemployed in "+state,At(h?["jobless"],s),"heads","jobless:"+state);return;
                case "debt-nearing":
                {
                    if(n<0)break;
                    double output=Get(w["nations"],"outputYear",n);
                    Add("scroll","Debt against yearly output now",output>0?new JValue(Get(w["nations"],"debt",n)/output):null,"pct","debt:"+nation);
                    WhyBonds(trail,n,nation,52);return;
                }
                case "gold-drain":
                {
                    if(NativeWorld.RouteView(w["trade"]?["routes"]) is JArray routes)
                    {
                        var statesTok=w["states"];
                        // pass 1: filter (all predicates first, as the buffered sort did)
                        var cand=new List<JObject>();
                        foreach(var tok in routes)
                        {
                            if(!(tok is JObject r))continue;
                            if((double?)r["flow"]>0 && (int?)r["dst"]>=0 && Get(statesTok,"nation",(int)r["dst"])==n)cand.Add(r);
                        }
                        int cnt=cand.Count;
                        if(cnt>0)
                        {
                            // pass 2: keys (each computed once, in order)
                            var keys=new double[cnt];
                            for(int i=0;i<cnt;i++)
                            {
                                var r=cand[i];
                                keys[i]=(double)r["flow"]*((double?)r["landed"]??0);
                            }
                            // pass 3: stable descending top 3 (ties keep source order; NaN lowest, as Comparer<double>.Default)
                            int t0=-1,t1=-1,t2=-1,top=0;
                            for(int i=0;i<cnt;i++)
                            {
                                double key=keys[i];
                                if(top==0){t0=i;top=1;continue;}
                                if(key.CompareTo(keys[t0])>0){t2=t1;t1=t0;t0=i;if(top<3)top++;continue;}
                                if(top==1){t1=i;top=2;continue;}
                                if(key.CompareTo(keys[t1])>0){t2=t1;t1=i;if(top<3)top++;continue;}
                                if(top==2){t2=i;top=3;continue;}
                                if(key.CompareTo(keys[t2])>0)t2=i;
                            }
                            for(int j=0;j<top;j++)
                            {
                                int idx=j==0?t0:j==1?t1:t2;
                                var r=cand[idx];
                                string good=(string)Row("goods",(int)r["good"])["id"];
                                Add("trade","Imports of "+good,keys[idx],"money","price:"+Row("states",(int)r["dst"])["id"]+":"+good);
                            }
                        }
                    }
                    return;
                }
                default:
                {
                    int g=WhyIndex("goods",a["good"]);
                    if(s>=0 && g>=0){WalkPrice(s,g,trail);return;}
                    if((string)a["state"]==null && n>=0 && g>=0 && w["markets"] is JObject markets)
                    {
                        var statesTok=w["states"];
                        int worst=-1;double worstValue=double.NegativeInfinity;
                        bool ready=false;int nGoods=0;double baseG=0;
                        for(int i=0;i<ns;i++)
                        {
                            if(Get(statesTok,"nation",i)!=n)continue;
                            if(!ready){nGoods=(int)w["dims"]["nGoods"];baseG=Get(markets,"base",g);ready=true;}
                            int index=i*nGoods+g;
                            double price=Get(markets,"base",index,baseG);
                            double v=Get(markets,"price",index)/(price>0?price:1);
                            if(v>worstValue){worstValue=v;worst=i;}
                        }
                        if(worst>=0){WalkPrice(worst,g,trail);return;}
                    }
                    break;
                }
            }
            trail["stop"]="event";
        }
    }
}
```