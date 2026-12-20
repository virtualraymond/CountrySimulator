# ExplanationViewsWhyCauses.cs (act)

- C# file: `Unity/Assets/Simulation/Native/ExplanationViewsWhyCauses.cs`
- JavaScript reference: `worker/why.js`
- Model: claude-opus-5-5 (high effort); 14752 tokens in, 15630 out, about $0.37
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## Changes

1. **WhyUnrest, per-state scan (hot-path restructuring / hoisting).** The loop runs over nStates × (nP + 3·nP) `Get` calls. Each call used to re-resolve `w["households"]`, `p["fix"]`, `w["pop"]` and `w["states"]`, and the loop condition re-resolved `w["dims"]["nStates"]` on every pass. These are now read once before the loop, which removes about half of the JObject key lookups in the dominant loop. Estimated **~1.5–2× on that loop** (unmeasured).
2. **WhyUnrest, cause ranking (allocations / LINQ removal).** The old code built an 8-tuple array each call, then ran `Select`, `Where`, `OrderByDescending`, `ToArray` and `Sum` with closures. This is replaced by:
   - static cause tables;
   - `stackalloc` buffers;
   - a stable insertion sort that uses `double.CompareTo`, the same ordering as LINQ's default comparer.

   Estimated **~5–10× for that block** (unmeasured), with zero heap allocations.
3. **WhyConf, `because` ranking (allocations / repeated work).** `Magnitude` used to be evaluated three times per element (sort key, `Sum`, filter). It is now computed once per element in the same element order. The LINQ sort and `Skip` are replaced by a stable insertion sort over small arrays. When `sum` is not positive, the loop is skipped entirely. Estimated **~3–5× for that block** (unmeasured).
4. **WhyConf, bankruptcy pick (algorithmic: sort → single pass).** `OrderByDescending(...).FirstOrDefault()` is replaced by a linear scan that keeps the first maximum under `double.CompareTo`. The selected record is the same, including ties and NaN amounts. This is O(n) with no buffering. Estimated **~2–4× for that block** (unmeasured).
5. **WhyConf, "top" bank record (allocations).** The `FirstOrDefault` lambda and its closure are replaced by a `foreach` with `break`. Enumeration and short-circuiting are the same. Small gain (unmeasured).
6. **WhyConf, confidence parts (allocations).** The 3-tuple array, `Where`, `OrderBy`, `ToArray` and `Sum` are replaced by three locals and an index insertion sort. Label and ref strings are now built only for the parts that are actually emitted. The `Get` call order is unchanged. Small gain (unmeasured).
7. **WhyFed, lazy fallback (short-circuit).** The households heads/foodFill loop now runs only when `fed` has no value, the same laziness as JS `fed ?? people.fedState(...)`. The `nP` read still happens first, as before. This saves nP×2 `Get` calls on the famine-alert path. Estimated **~2× for WhyFed when `fed` is given** (unmeasured).

## Risks

- **WhyFed (change 7):** when `fed` is non-null, the household loop no longer runs. If `Get` could throw on malformed data, that exception no longer surfaces. If both `(double?)fed` and the loop would throw, the exception you see may differ. This only affects error paths and matches the JS reference.
- **WhyConf bankruptcy pick (change 4):** the filter and the `amount` key are now evaluated interleaved. Modern LINQ's `OrderBy().FirstOrDefault()` already does the same. The only possible difference is which exception surfaces first when malformed records would throw in both places. Results for valid data are identical.
- **Not done, needs other files:** reading typed `heads`/`pop`/`unrest` arrays directly instead of calling `Get` per element would give a further large gain. It needs knowledge of, or changes to, `Get`/`At` in other partial files, so it was left out.
- **Not done, `WhyReasons`:** caching the per-call `new[]{kind}` allocation was left out because the `Journal.Reasons` contract (whether it retains or mutates the array) is unknown.

```csharp
using System;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed partial class ExplanationViews
    {
        // gainR term index, icon, label for the unrest causes (order = original evaluation order)
        static readonly int[] WhyCauseIdx={0,1,2,3,4,7,8,9};
        static readonly string[] WhyCauseIcon={"coin","basket","grain","worker","scroll","crown","ig","worker"};
        static readonly string[] WhyCauseLabel={"Living standard fell","Living standard below what people expect",
            "Hunger","People who lost their jobs","Events","Low legitimacy","Political movements","Living standard fell after moving"};
        static readonly string[] WhyConfIcon={"coin","broken-bank","ig"};

        bool WhyFed(int s,JToken fed,JObject trail)
        {
            if(s<0 || !(w["markets"] is JObject))return false;
            string id=(string)Row("states",s)["id"];
            var h=w["households"];
            int np=(int)t["labourParams"]["nP"];
            double? given=(double?)fed;
            double value;
            if(given.HasValue)value=given.Value;
            else
            {
                double heads=0,food=0;
                int end=(s+1)*np;
                for(int i=s*np;i<end;i++)
                {
                    double x=Get(h,"heads",i);
                    if(x>0){heads+=x;food+=x*Get(h,"foodFill",i);}
                }
                value=heads>0?food/heads:1;
            }
            WhyLinks(trail).Add(WhyLink(WhyWeek,"basket","fed share in "+id,value,"pct","explain:fed:"+id));
            int g=DearestStaple(s);
            if(g<0)return false;
            WalkPrice(s,g,trail);return true;
        }

        bool WhyUnrest(int n,JObject trail,int best=-1)
        {
            var p=w["politics"] as JObject;
            if((n<0 && best<0) || p?["unrest"]==null)return false;
            var links=WhyLinks(trail);
            if(best<0)
            {
                string nation=(string)Row("nations",n)["id"];
                int np=(int)t["labourParams"]["nP"],ages=((int?)w["pop"]?["nP"]??np)*3;
                double total=0,sum=0,largest=-1;
                int nStates=(int)w["dims"]["nStates"];
                if(nStates>0)
                {
                    var states=w["states"];
                    var fix=p["fix"];
                    var hh=w["households"];
                    var popTok=w["pop"];
                    for(int s=0;s<nStates;s++)
                    {
                        if(Get(states,"nation",s)!=n)continue;
                        double h=0,pop=0,u=Get(p,"unrest",s);
                        int end=(s+1)*np;
                        for(int i=s*np;i<end;i++)
                        {
                            double fixedHeads=Get(fix,"heads",i,double.NaN);
                            h+=double.IsNaN(fixedHeads)?Get(hh,"heads",i):fixedHeads;
                        }
                        int endA=(s+1)*ages;
                        for(int i=s*ages;i<endA;i++)pop+=Get(popTok,"n",i);
                        sum+=u*h;total+=h;
                        if(u*pop>largest){largest=u*pop;best=s;}
                    }
                }
                links.Add(WhyLink(WhyWeek,"unrest","turmoil in "+nation,total>0?sum/total:0,"qty","explain:unrest:"+nation));
            }
            trail["stop"]="start";
            if(best<0)return true;
            string state=(string)Row("states",best)["id"],reference="explain:unrest:"+state;
            links.Add(WhyLink(WhyWeek,"unrest","turmoil in "+state,Get(p,"unrest",best),"qty",reference));

            // gather positive causes, stable sort descending (same ordering as OrderByDescending)
            Span<double> sz=stackalloc double[8];
            Span<int> ord=stackalloc int[8];
            int cnt=0,baseIdx=best*11;
            for(int k=0;k<8;k++)
            {
                double size=Get(p,"gainR",baseIdx+WhyCauseIdx[k]);
                if(!(size>0))continue;
                int j=cnt++;
                while(j>0 && size.CompareTo(sz[j-1])>0){sz[j]=sz[j-1];ord[j]=ord[j-1];j--;}
                sz[j]=size;ord[j]=k;
            }
            if(cnt==0)return true;
            double amount=0;
            for(int i=0;i<cnt;i++)amount+=sz[i];
            for(int i=0;i<cnt;i++)
            {
                if(i==0 || sz[i]/amount>=.2)
                {
                    int k=ord[i];
                    (i==0?links:WhyAlso(trail)).Add(WhyLink(WhyWeek,WhyCauseIcon[k],WhyCauseLabel[k],sz[i],"qty",reference));
                }
            }
            switch(WhyCauseIdx[ord[0]])
            {
                case 2:
                    int g=DearestStaple(best);
                    if(g>=0 && links.Count<5)WalkPrice(best,g,trail);
                    break;
                case 3:
                    if(links.Count>=5)break;
                    links.Add(WhyLink(WhyWeek,"worker","unemployed in "+state,At(w["households"]?["jobless"],best),"heads","explain:jobless:"+state));
                    trail["acts"]=new JArray(WorksLever(best));break;
                case 0:case 1:trail["acts"]=new JArray(LawsLever(best,"Open Laws (what people earn)"));break;
            }
            return true;
        }

        IEnumerable<JObject> WhyReasons(string kind,int weeks) =>
            (Journal?.Reasons(new[]{kind},WhyWeek-weeks,200)??new JArray()).OfType<JObject>();
        static bool WhyNation(JObject rec,int n,string id)
        {
            var key=(rec["actor"] as JObject)?["id"];
            return key?.Type==JTokenType.Integer?(int)key==n:(string)key==id;
        }
        void WhyConf(int n,JObject trail)
        {
            var banks=w["banks"];var links=WhyLinks(trail);
            string id=(string)Row("nations",n)["id"];
            links.Add(WhyLink(WhyWeek,"gauge","Confidence in "+id,At(banks["conf"],n),"qty","explain:conf:"+id));
            JObject top=null;
            foreach(var r in WhyReasons("bank",13))
            {
                if(WhyNation(r,n,id) && (string)r["act"] is "panic" or "phase" or "contagion" or "fail"){top=r;break;}
            }
            if(top!=null)
            {
                string act=(string)top["act"];
                links.Add(WhyRec(top,act=="contagion"?"broken-bank":"bank","Banks: "+act));
                var because=top["because"] as JArray;
                int m=because?.Count??0;
                if(m>0)
                {
                    var items=new JToken[m];var mags=new double[m];
                    for(int i=0;i<m;i++)
                    {
                        var b=because[i];
                        double mg=Math.Abs((double?)b["value"]??0);
                        int j=i;
                        while(j>0 && mg.CompareTo(mags[j-1])>0){mags[j]=mags[j-1];items[j]=items[j-1];j--;}
                        mags[j]=mg;items[j]=b;
                    }
                    double sum=0;
                    for(int i=0;i<m;i++)sum+=mags[i];
                    if(sum>0)
                    {
                        for(int i=1;i<m;i++)
                        {
                            if(mags[i]/sum>=.2)
                            {
                                var b=items[i];
                                WhyAlso(trail).Add(WhyLink((int)top["week"],"info",(string)b["factor"],b["value"],"qty",null));
                            }
                        }
                    }
                }
            }
            JObject bad=null;double badAmount=0;
            foreach(var r in WhyReasons("default",52))
            {
                if(!(WhyNation(r,n,id) && (string)r["act"]=="bankrupt"))continue;
                double a=(double?)r["amount"]??0;
                if(bad==null || a.CompareTo(badAmount)>0){bad=r;badAmount=a;}
            }
            if(bad==null && top==null && banks["profitRing"]!=null)
            {
                double old=0,recent=0;
                int ringBase=36*n;
                for(int i=0;i<36;i++)
                {
                    double value=Get(banks,"profitRing",ringBase+i);
                    if(i<33)old+=value;else recent+=value;
                }
                double expected=old/33*3;
                double loans=Get(banks,"loans",n)+Get(banks,"foreign",n)+Get(banks,"bondsHeld",n)+Get(banks,"foreignBonds",n);
                double capital=Math.Max(Get(banks,"capital",n),.08*loans);
                double v0=100*((recent-expected)/Math.Max(Math.Abs(expected),1));
                double v1=-300*Get(banks,"loss12",n)/Math.Max(capital,1);
                double v2=Get(w["politics"],"confAdd",n);
                Span<double> vals=stackalloc double[3];
                Span<int> ids=stackalloc int[3];
                int cnt=0;
                for(int k=0;k<3;k++)
                {
                    double v=k==0?v0:k==1?v1:v2;
                    if(!(v<0) || double.IsInfinity(v))continue;
                    int j=cnt++;
                    while(j>0 && v.CompareTo(vals[j-1])<0){vals[j]=vals[j-1];ids[j]=ids[j-1];j--;}
                    vals[j]=v;ids[j]=k;
                }
                double sum=0;
                for(int i=0;i<cnt;i++)sum+=-vals[i];
                for(int i=0;i<cnt;i++)
                {
                    double v=vals[i];
                    if(i==0 || -v/sum>=.2)
                    {
                        int k=ids[i];
                        string label=k==0?"Bank profits against their trend in "+id
                            :k==1?"Bad loans of the last 12 months in "+id
                            :"Politics (approvals, turmoil) in "+id;
                        string reference=k==2?"explain:conf:"+id:"explain:health:"+id;
                        (i==0?links:WhyAlso(trail)).Add(WhyLink(WhyWeek,WhyConfIcon[k],label,v,"qty",reference));
                    }
                }
            }
            trail["stop"]=top==null?"start":"event";
            if(bad==null)return;
            string target=(string)(bad["target"] as JObject)?["id"];
            links.Add(WhyRec(bad,"broken-bank","Bankruptcy: "+(target??"?")));
            if(links.Count>=5){trail["stop"]="depth";return;}
            if(WhyBuilding(target) is JObject bld)WalkBuilding(bld,trail);else trail["stop"]="event";
        }
    }
}
```