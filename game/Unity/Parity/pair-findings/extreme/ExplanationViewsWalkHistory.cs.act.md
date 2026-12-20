# ExplanationViewsWalkHistory.cs (act)

- C# file: `Unity/Assets/Simulation/Native/ExplanationViewsWalkHistory.cs`
- JavaScript reference: `worker/why-walks.js`
- Model: claude-opus-5-5 (high effort); 18297 tokens in, 10805 out, about $0.29
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## 1. Changes

1. **Finding the producing building that was cut or short** (algorithmic complexity + data layout). The original checks every building in state `s` that makes `g` against every `produce` record, which is O(B·R) JSON lookups. The rewrite builds a `HashSet<string>` of actor ids whose act is `cut` or `short` once, so the search becomes O(B + R). The set is built lazily, only when the first candidate building appears. It holds `null` ids, so a missing id still matches a missing id, as `null == null` did before. Each building's `(string)x["id"]` is read once instead of once per record. The set lookup still runs after the state check and the recipe check, as in the original. Estimated 5–50× on this branch, depending on record and building counts (unmeasured).
2. **Removing closures and LINQ from `WalkNear`** (allocations). The original lambdas capture `s`, `g`, `sid`, `gid`, `records` and `recipes`. That makes the compiler allocate a closure object at entry on every call, including the common "near normal price" exit, and creates delegates on the later paths. The `FirstOrDefault`, `Any`, `ToList` and `First` calls are now plain indexed loops over the `JArray` with the same predicates in the same order. The `ToList` copy of the produce records is gone. Estimated 1.2–2× on short paths and fewer GC allocations everywhere (unmeasured).
3. **Fetching the `shippedIn` series only when it is used** (hot-path restructuring). It is now fetched only on the supply-fell or supply-rose path. The "near" and "demand" exits, which are the most common, skip one history query and one array build. Estimated 25–33% less time on those exits (unmeasured).
4. **`WalkSeries` as a direct loop** (allocations). It now fills a pre-sized `double[]` with an indexed loop. This replaces `Select`/`ToArray` (iterator, delegate, buffer growth) and no longer allocates a fresh `JArray` for a missing series. The per-element conversion `(double?)x ?? 0` is unchanged. Estimated 2–3× for this helper; it is called 2–3 times per walk (unmeasured).
5. **Indexing arrays directly** (micro). `d.Last()`, `First()`, `LastOrDefault()` and `FirstOrDefault()` become direct array indexing, with an explicit 0 for an empty imports array. The price reference string is now built only on the two paths that use it. Small gain (unmeasured).

All arithmetic, the order of operations, link and also-list contents, the `trail["stop"]` writes and the call order of the helpers (`WalkCell`, `WalkState`, `WalkGood`, `Series` for demand then supply, `Journal.Reasons`, `ForBuilding`, `WalkAdd`, `WalkPrice`) are unchanged.

## 2. Risks

- **Deferring the `shippedIn` fetch:** if `Series` had side effects or threw for `shippedIn`, those effects would now happen only on the supply paths. Results are identical for a read-only history query, which the reference says it is ("Read-only on the world").
- **Building the actor-id set once:** `(string)r["act"]` and `(string)r["actor"]?["id"]` are now read for every produce record. The original stopped reading at the first match per building. This can only differ for malformed records, such as `act` or `id` being a JSON object, where an exception could now surface. Results for well-formed journal records are identical.
- Otherwise none.

## 3. Optimised file

```csharp
using System;
using System.Collections.Generic;
using System.Linq;
using System.Globalization;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed partial class ExplanationViews
    {
        double[] WalkSeries(string field,int i)
        {
            if(!(Series(field,i,5)?["values"]?[0] is JArray a)) return Array.Empty<double>();
            int n=a.Count;
            if(n==0) return Array.Empty<double>();
            var r=new double[n];
            for(int k=0;k<n;k++) r[k]=(double?)a[k]??0;
            return r;
        }
        static double WalkRelative(double[] a) => a.Length>=2 && a[0]>0?a[a.Length-1]/a[0]-1:0;
        static double WalkLog(double[] a) => a.Length>=2 && a[0]>0 && a[a.Length-1]>0?Math.Log(a[a.Length-1]/a[0]):0;

        void WalkChanges(int i,JObject trail)
        {
            double dd=WalkRelative(WalkSeries("demand",i)),ds=WalkRelative(WalkSeries("supply",i));
            if(Math.Abs(dd)>=.05) WhyAlso(trail).Add(WhyLink(WhyWeek,"demand",
                $"Buyers want {WalkPct(Math.Abs(dd))} {(dd>0?"more":"less")} than 4 weeks ago",dd,"pct",null));
            if(Math.Abs(ds)>=.05) WhyAlso(trail).Add(WhyLink(WhyWeek,"supply",
                $"Supply {WalkPct(Math.Abs(ds))} {(ds>0?"higher":"lower")} than 4 weeks ago",ds,"pct",null));
        }

        JArray WalkRecords(string kind) => Journal?.Reasons(new[]{kind},WhyWeek-4,200)??new JArray();

        void WalkNear(int s,int g,JObject trail)
        {
            int i=WalkCell(s,g);
            string sid=WalkState(s),gid=WalkGood(g);
            var d=WalkSeries("demand",i);
            var supply=WalkSeries("supply",i);
            double dd=WalkLog(d),ds=WalkLog(supply),total=Math.Abs(dd)+Math.Abs(ds);
            trail["stop"]="start";
            if(d.Length<2 || supply.Length<2 || (Math.Abs(WalkRelative(d))<.05 && Math.Abs(WalkRelative(supply))<.05) || !(total>0))
            {
                StepLink(trail,"scales","Near its normal price; little change in 4 weeks",null,"word","explain:price:"+sid+":"+gid);
                trail["stop"]="start";
                return;
            }
            bool demand=Math.Abs(dd)>=Math.Abs(ds);
            string dLabel=dd>0?"Buyers want more":"Buyers want less",sLabel=ds>0?"Supply rose":"Supply fell";
            double second=demand?ds:dd;
            if(Math.Abs(second)/total>=.2 && Math.Abs(second)>=.05)
                WhyAlso(trail).Add(WhyLink(WhyWeek,demand?"supply":"demand",demand?sLabel:dLabel,second,"pct",null));
            if(demand)
            {
                StepLink(trail,"demand",dLabel,d[d.Length-1]-d[0],"qty","explain:price:"+sid+":"+gid);
                trail["stop"]="start";
                return;
            }
            var imports=WalkSeries("shippedIn",i);
            int nImp=imports.Length;
            double impLast=nImp>0?imports[nImp-1]:0,impFirst=nImp>0?imports[0]:0;
            double supLast=supply[supply.Length-1],supFirst=supply[0];
            double made=(supLast-impLast)-(supFirst-impFirst);
            double shipped=impLast-impFirst;
            if(ds>0)
            {
                bool trade=shipped>0 && shipped>=made;
                StepLink(trail,trade?"trade":"gear-run",trade?"More shipped in":"More made here",trade?shipped:made,"qty",null);
                trail["stop"]="start";
                return;
            }
            if(shipped<0 && (Math.Abs(shipped)>=Math.Abs(made) || made>=0))
            {
                JArray trades=WalkRecords("trade");
                JObject rec=null;
                for(int k=0,n=trades.Count;k<n;k++)
                {
                    if(!(trades[k] is JObject r)) continue;
                    if((string)r["act"] is "stop" or "cut" or "blocked" && (string)r["target"]?["id"]==gid && (string)r["where"]?["to"]==sid)
                    { rec=r; break; }
                }
                if(rec!=null)
                {
                    bool blocked=(string)rec["act"]=="blocked";
                    WalkAdd(trail,WhyRec(rec,blocked?"barred-gate":"trade","Imports "+rec["act"]));
                    trail["stop"]=blocked?"decision":"event";
                }
                else
                {
                    StepLink(trail,"trade","Less shipped in",shipped,"qty",null);
                    trail["stop"]="start";
                }
                return;
            }
            JArray records=WalkRecords("produce");
            var recipes=Recipes.Shared(NativeData.Tables(t));
            HashSet<string> cutIds=null;
            JObject b=null;
            foreach(var x in w["buildings"].OfType<JObject>())
            {
                if((int)x["state"]!=s) continue;
                bool makes=false;
                foreach(var o in recipes.ForBuilding(x).Outputs)
                    if(!o.IsService && o.Index==g){ makes=true; break; }
                if(!makes) continue;
                if(cutIds==null)
                {
                    cutIds=new HashSet<string>(StringComparer.Ordinal);
                    for(int k=0,n=records.Count;k<n;k++)
                    {
                        if(!(records[k] is JObject r)) continue;
                        string aid=(string)r["actor"]?["id"];
                        if((string)r["act"] is "cut" or "short") cutIds.Add(aid);
                    }
                }
                if(cutIds.Count>0 && cutIds.Contains((string)x["id"])){ b=x; break; }
            }
            if(b==null)
            {
                StepLink(trail,"gear-short","Less made here",made<0?made:supLast-supFirst,"qty",null);
                trail["stop"]="start";
                return;
            }
            string bid=(string)b["id"];
            JObject cause=null;
            for(int k=0,n=records.Count;k<n;k++)
            {
                if(records[k] is JObject r && (string)r["actor"]?["id"]==bid){ cause=r; break; }
            }
            if(cause==null) throw new InvalidOperationException("Sequence contains no matching element");
            if(!WalkAdd(trail,WhyRec(cause,"gear-short",WalkName(b)+": "+cause["act"]))) return;
            int input=(string)cause["act"]=="short" && (string)cause["target"]?["type"]=="good"?
                WhyIndex("goods",cause["target"]["id"]):-1;
            if(input>=0 && input!=g) WalkPrice(s,input,trail);
            else trail["stop"]="event";
        }
    }
}
```