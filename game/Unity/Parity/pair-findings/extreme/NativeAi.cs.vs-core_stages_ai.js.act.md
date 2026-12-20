# NativeAi.cs (act)

- C# file: `Unity/Assets/Simulation/Native/NativeAi.cs`
- JavaScript reference: `core/stages/ai.js`
- Model: claude-opus-5-5 (high effort); 2548 tokens in, 8370 out, about $0.18
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## Changes

1. **Reason: top-3 selection instead of LINQ sort** (algorithmic complexity and allocations). The original runs `Select` → `OrderByDescending` → `Take(3)`. That allocates a JObject for every factor (deep-cloning each `factor`/`value` token), then a key buffer, an index map, a full sort and several enumerators. The new version makes one pass over `because` and keeps a stable top-3 by insertion. It only builds JObjects for the three survivors. Keys use the same `double.CompareTo` ordering, and ties keep source order, as LINQ's stable sort does. Each element is still read in the same order (`factor` first, then `value`), so any exception is the same. Expected speedup for `Reason`: about 2–4x when there are many factors, and fewer GC allocations (unmeasured).
2. **Finite: one `Scalar.Real` call instead of two** (hot-path restructuring). The value is computed once and tested for both Infinity and NaN. About 1.5–2x on `Finite`, which runs once per factor plus once for the amount (unmeasured).
3. **Setup: `isAI` copy loop hoists `result["isAI"]`** (hot-path restructuring). This removes a dictionary/property lookup on every nation. About 1.2–1.5x on that loop (unmeasured, small overall).
4. **Setup: `forcedLead` built with a plain loop** (allocations). This replaces `Enumerable.Range`/`Select`/LINQ `Count()`. The count comes straight from `JArray.Count`. Any non-array token still falls back to `Count()`, so behaviour is unchanged. Small gain (unmeasured).
5. **Reason: the trim of `recent` computes the excess once** (micro). It removes the same items in the same order. Negligible gain (unmeasured).

## Risks

- None of the changes above alter results, order, errors or output.
- One assumption in change 1: as in the original, sort keys are computed only for Float/Integer tokens, after the per-element reads. If `Scalar.Real` could throw for a numeric token, which a sane implementation would not, the exception would now surface during the pass rather than after all elements are read.
- **Not done (needs other files):** the biggest potential win is not in this file's hot paths. `Dials(w,n)` reruns the whole `Setup` for every call: a deep clone of `aiTuning` plus `Leadership.Run`. Caching that result per week would need a guarantee that no inputs change mid-week, or invalidation hooks in `NativeWorld`/`Leadership`. That could change results, so it is left out.
- **Not done (needs other files):** moving the `recent`/`reasons` records off JObject would change the serialized format, so it is also left out.

```csharp
using System;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeAi
    {
        public static bool Issue(NativeWorld w,int n,string kind,JObject args)
        {
            w.Inbox.Add(new JObject { ["kind"]=kind, ["nation"]=w.Data["nations"]["rows"][n]["id"],
                ["args"]=args, ["src"]="ai" });
            return true;
        }

        static JToken Finite(JToken v)
        {
            if(v?.Type == JTokenType.Float)
            {
                double r=Scalar.Real(v);
                if(double.IsInfinity(r) || double.IsNaN(r)) return null;
            }
            return v;
        }

        // Stable top-3 by descending |value| (equivalent to OrderByDescending(...).Take(3) over the projected factors).
        static JArray TopFactors(JArray because)
        {
            var result=new JArray();
            if(because==null) return result;
            var keys=new double[3];
            var facs=new JToken[3];
            var vals=new JToken[3];
            int count=0;
            int len=because.Count;
            for(int i=0;i<len;i++)
            {
                var b=because[i];
                var factor=b["factor"];
                var value=Finite(b["value"]);
                double key=value!=null && (value.Type==JTokenType.Float || value.Type==JTokenType.Integer)
                    ? Math.Abs(Scalar.Real(value)) : 0;
                int pos=count;
                while(pos>0 && keys[pos-1].CompareTo(key)<0) pos--;
                if(pos>=3) continue;
                int end=count<3 ? count : 2;
                for(int j=end;j>pos;j--)
                {
                    keys[j]=keys[j-1]; facs[j]=facs[j-1]; vals[j]=vals[j-1];
                }
                keys[pos]=key; facs[pos]=factor; vals[pos]=value;
                if(count<3) count++;
            }
            for(int i=0;i<count;i++)
                result.Add(new JObject { ["factor"]=facs[i], ["value"]=vals[i] });
            return result;
        }

        public static JObject Reason(NativeWorld w,JArray reasons,int n,string desk,string act,JObject details=null)
        {
            var because=details?["because"] as JArray;
            var rec=new JObject { ["kind"]="ai", ["actor"]=new JObject { ["type"]="nation",
                ["id"]=w.Data["nations"]["rows"][n]["id"] }, ["desk"]=desk, ["act"]=act,
                ["target"]=details?["target"], ["amount"]=Finite(details?["amount"]), ["because"]=TopFactors(because),
                ["passed"]=details?["passed"], ["vis"]=details?["vis"] ?? "public" };
            var dated=new JObject { ["week"]=w.State["week"] };
            foreach(var field in rec.Properties()) dated.Add(field.Name,field.Value);
            reasons.Add(dated);
            var recent=(JArray)w.State["ai"]["recent"][n];
            recent.Add(dated);
            int excess=recent.Count-20;
            for(int i=0;i<excess;i++) recent.RemoveAt(0);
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
            p["player"]=w.State["setup"]?["player"];
            p["difficulty"]=w.State["setup"]?["difficulty"];
            p["forcedDifficulty"]=o?["difficulty"];
            p["nations"]=o?["nations"];
            p["arch"]=Values(w,a["arch"]);
            p["lead"]=Values(w,a["lead"]);
            p["ruling"]=Values(w,w.State["politics"]?["ruling"]);
            if(o?["lead"] is JObject map && map["$ta"]==null)
            {
                var leadTok=p["lead"];
                int cnt=leadTok is JArray la ? la.Count : leadTok.Count();
                var forced=new JArray();
                for(int n=0;n<cnt;n++) forced.Add(map[n.ToString()] ?? JValue.CreateNull());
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
            var isAI=result["isAI"];
            for(int n=0;n<flags.Length;n++) flags[n]=(byte)isAI[n];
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