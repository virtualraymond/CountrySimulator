# NativeAi.cs (act)

- C# file: `Unity/Assets/Simulation/Native/NativeAi.cs`
- JavaScript reference: `core/ai/index.js`
- Model: claude-opus-5-5 (high effort); 9629 tokens in, 13970 out, about $0.32
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## 1. Changes

1. **`Reason`: replaced the LINQ `Select → OrderByDescending → Take(3)` pipeline with a single-pass stable top-3 selection.**
   - Area: allocations and algorithmic complexity.
   - Before: every factor got a throwaway `JObject`, which also cloned its `factor` and `value` tokens. LINQ then buffered and fully sorted all factors, building a key array, map array and comparer.
   - Now: factor and value tokens are collected into reusable thread-static buffers. Keys are computed in a second pass, so exception order is unchanged. Only the 3 winners are inserted, with the same stable descending rule (ties keep source order, `CompareTo` semantics). Output `JObject`s are built only for those 3.
   - Estimated speedup (unmeasured): about 2–5× for the factor work in `Reason`, more with long `because` lists. Roughly 1.3–2× for the whole `Reason` call.
2. **`Reason`: built `rec` with sequential assignments in the same order as the original initializer, and filled `dated` with direct `Add` calls in the same property order.**
   - Area: allocations. This removes the `Properties()` enumerator and cast iterator.
   - The clone semantics are identical: parented values are still cloned exactly as before.
   - Estimated (unmeasured): about 5–10% of `Reason`.
3. **`Reason`: no empty `JArray` is allocated when `details["because"]` is missing.**
   - Area: allocations.
   - Estimated (unmeasured): small, about 1–3% of `Reason`.
4. **`Setup`: `forcedLead` is built with a plain loop instead of `Enumerable.Range(...).Select(...)`.**
   - Area: allocations, as it removes closure and iterator objects.
   - `JArray.Add` follows the same content path, including cloning parented tokens.
   - Estimated (unmeasured): under 1% of `Setup`, which is dominated by `DeepClone` and `Leadership.Run`.
5. **`Setup`: hoisted repeated pure lookups.**
   - Area: hot-path hoisting.
   - `w.State["setup"]` is read once. `result["isAI"]` is read once instead of per nation inside the flags loop.
   - Estimated (unmeasured): small, O(nations) dictionary lookups saved per call.
6. **`Finite`: `Scalar.Real` is now called once instead of twice.**
   - Area: hot-path micro-optimisation.
   - Estimated (unmeasured): about 2× for `Finite` on floats, negligible overall.

## 2. Risks

None of the changes above should alter results, ordering, exceptions or saved output. Two bigger gains were deliberately left out because they need knowledge of other files:

- **Not done – memoising `Dials`/`Setup`.**
  - Why it matters: `Dials(w,n)` runs the whole `Leadership.Run` and a deep clone of `aiTuning` for every nation just to return one nation's dials. That is O(N²) per week if it is called per nation, so a cache could give a speedup of N×.
  - Why it is unsafe here: this is only safe if `Leadership.Run` is pure and `NativeData.Tables` is stable. Callers must also not mutate the returned dials, or the result must be cloned. Finally, the cache would need invalidating when `ai.lead`, `ai.arch`, `ai.difficulty`, `politics.ruling` or setup changes. All of this needs changes in other files.
- **Not done – caching the `nations.rows` `JArray` used by `Issue` and `Reason`.**
  - This would be safe only if `w.Data` is immutable after load, which cannot be verified from this file.

## 3. Optimised file

```csharp
using System;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeAi
    {
        static JToken NationId(NativeWorld w,int n) => w.Data["nations"]["rows"][n]["id"];

        public static bool Issue(NativeWorld w,int n,string kind,JObject args)
        {
            w.Inbox.Add(new JObject { ["kind"]=kind, ["nation"]=NationId(w,n),
                ["args"]=args, ["src"]="ai" });
            return true;
        }

        static JToken Finite(JToken v)
        {
            if(v?.Type != JTokenType.Float) return v;
            double r=Scalar.Real(v);
            return double.IsInfinity(r) || double.IsNaN(r) ? null : v;
        }

        // Reusable per-thread buffers for the factor shortlist (cleared after each use).
        [ThreadStatic] static JToken[] tFactor;
        [ThreadStatic] static JToken[] tValue;

        // Same result as: because.Select(b => {factor, value=Finite(value)}).OrderByDescending(|value| or 0).Take(3)
        // (stable: ties keep source order), with the same access order (all extractions first, then all keys).
        static JArray TopFactors(JObject details)
        {
            var because=details?["because"] as JArray;
            var result=new JArray();
            if(because==null) return result;
            int count=because.Count;
            if(count==0) return result;
            var fs=tFactor; var vs=tValue;
            if(fs==null || fs.Length<count)
            {
                int cap=Math.Max(count,16);
                fs=tFactor=new JToken[cap];
                vs=tValue=new JToken[cap];
            }
            try
            {
                for(int i=0;i<count;i++)
                {
                    var b=because[i];
                    fs[i]=b["factor"];
                    vs[i]=Finite(b["value"]);
                }
                int kept=0, i0=-1, i1=-1, i2=-1;
                double k0=0, k1=0, k2=0;
                for(int i=0;i<count;i++)
                {
                    var v=vs[i];
                    double k=v!=null && (v.Type==JTokenType.Float || v.Type==JTokenType.Integer)
                        ? Math.Abs(Scalar.Real(v)) : 0;
                    if(kept==0 || k0.CompareTo(k)<0)
                    {
                        k2=k1; i2=i1; k1=k0; i1=i0; k0=k; i0=i;
                    }
                    else if(kept==1 || k1.CompareTo(k)<0)
                    {
                        k2=k1; i2=i1; k1=k; i1=i;
                    }
                    else if(kept==2 || k2.CompareTo(k)<0)
                    {
                        k2=k; i2=i;
                    }
                    else continue;
                    if(kept<3) kept++;
                }
                for(int j=0;j<kept;j++)
                {
                    int idx=j==0 ? i0 : j==1 ? i1 : i2;
                    result.Add(new JObject { ["factor"]=fs[idx], ["value"]=vs[idx] });
                }
            }
            finally
            {
                Array.Clear(fs,0,count);
                Array.Clear(vs,0,count);
            }
            return result;
        }

        public static JObject Reason(NativeWorld w,JArray reasons,int n,string desk,string act,JObject details=null)
        {
            var rec=new JObject();
            rec["kind"]="ai";
            rec["actor"]=new JObject { ["type"]="nation", ["id"]=NationId(w,n) };
            rec["desk"]=desk;
            rec["act"]=act;
            rec["target"]=details?["target"];
            rec["amount"]=Finite(details?["amount"]);
            rec["because"]=TopFactors(details);
            rec["passed"]=details?["passed"];
            rec["vis"]=details?["vis"] ?? "public";
            var dated=new JObject { ["week"]=w.State["week"] };
            dated.Add("kind",rec["kind"]);
            dated.Add("actor",rec["actor"]);
            dated.Add("desk",rec["desk"]);
            dated.Add("act",rec["act"]);
            dated.Add("target",rec["target"]);
            dated.Add("amount",rec["amount"]);
            dated.Add("because",rec["because"]);
            dated.Add("passed",rec["passed"]);
            dated.Add("vis",rec["vis"]);
            reasons.Add(dated);
            var recent=(JArray)w.State["ai"]["recent"][n];
            recent.Add(dated);
            while(recent.Count>20) recent.RemoveAt(0);
            return rec;
        }

        static JArray Values(NativeWorld w,JToken field) =>
            field is JArray a ? a : field==null || field.Type==JTokenType.Null ? null :
            NativeWorld.NumericRows(w.Column(field));

        public static JObject Dials(NativeWorld w,int n)
        {
            var result=Setup(w,false);
            return (JObject)result["dials"][Scalar.Integer(result["index"][n])];
        }

        static JObject Setup(NativeWorld w,bool apply=true)
        {
            var a=w.State["ai"];
            var o=a["override"] as JObject;
            var p=(JObject)w.Data["aiTuning"].DeepClone();
            var setup=w.State["setup"];
            p["player"]=setup?["player"];
            p["difficulty"]=setup?["difficulty"];
            p["forcedDifficulty"]=o?["difficulty"];
            p["nations"]=o?["nations"];
            p["arch"]=Values(w,a["arch"]);
            p["lead"]=Values(w,a["lead"]);
            p["ruling"]=Values(w,w.State["politics"]?["ruling"]);
            if(o?["lead"] is JObject map && map["$ta"]==null)
            {
                int count=p["lead"].Count();
                var forced=new JArray();
                for(int n=0;n<count;n++) forced.Add(map[n.ToString()] ?? JValue.CreateNull());
                p["forcedLead"]=forced;
            }
            else p["forcedLead"]=Values(w,o?["lead"]);
            if(!apply)
            {
                p["forcedDifficulty"]=a["difficulty"];
                p["forcedLead"]=p["lead"];
            }
            var result=Leadership.Run(p,NativeData.Tables(w.Data));
            if(!apply) return result;
            var flags=w.Column<byte>(a["isAI"]);
            if(flags.Length>0)
            {
                var isAI=result["isAI"];
                for(int n=0;n<flags.Length;n++) flags[n]=(byte)isAI[n];
            }
            a["difficulty"]=result["difficulty"];
            return result;
        }

        static JObject Override(JToken a,int n)
        {
            var q=a["override"]?["q"];
            return (q is JArray list ? n<list.Count ? list[n] : null : (q as JObject)?[n.ToString()]) as JObject;
        }
    }
}
```