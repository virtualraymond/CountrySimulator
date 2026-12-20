# ProgressViewsEnact.cs (act)

- C# file: `Unity/Assets/Simulation/Native/ProgressViewsEnact.cs`
- JavaScript reference: `ui/screens/enactcard.js`
- Model: claude-opus-5-5 (high effort); 6986 tokens in, 9265 out, about $0.21
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## Changes

The JavaScript reference (`enactcard.js`) builds the enactment card model and its HTML. It does not define `WeeklyCost`, `Resolve`, `EnactLabels` or `Effect`. So every change below keeps the current C# behaviour exactly; nothing was re-aligned to the JS. All speedup figures are estimates and unmeasured.

1. **`WeeklyCost` fallback loop: invariant lookups hoisted (hot-path restructuring).**
   - Before: every inner iteration did four string-keyed `JObject` lookups (`state["flows"]["made"]` and `state["markets"]["price"]`) before each `At`.
   - After: the two tokens are fetched once, lazily, at the same point the first lookup used to happen, so any exception still surfaces at the same moment.
   - The order of additions is unchanged.
   - Estimate: about 2–4× on that loop (unmeasured).

2. **`WeeklyCost` cached for the length of one `EnactLabels` call (caching).**
   - Before: each `pay` effect re-ran the full states × goods scan.
   - After: it is computed once per `EnactLabels` invocation, on first use, and cleared in a `finally` block.
   - Calls to `Effect` from elsewhere are not cached.
   - Nothing in the labelling path writes to `state`, so the value is identical.
   - Estimate: k× for k pay effects per card (unmeasured).

3. **Regexes kept as `static readonly` instances (avoid repeated parsing).**
   - Before: the three static `Regex.Replace`/`Regex.IsMatch` calls went through the shared regex cache, which holds 15 entries. If other code evicts them, the patterns are re-parsed on every call.
   - After: same patterns and same options (`None` and `IgnoreCase`), built once.
   - Estimate: about 1.5–10× on `Resolve`, depending on cache pressure (unmeasured).

4. **`Who()` no longer allocates an array (allocations).**
   - Before: `Values<string>().ToArray()` built a new `string[]` on every call.
   - After: the same enumeration is walked fully, so any conversion exception still occurs, and the first ordinal match is recorded. This matches `Array.IndexOf`'s default comparer.
   - Estimate: about 1.3–2× for `Who` (unmeasured).

5. **Per-effect key arrays unrolled (allocations).**
   - Before: `new[]{"success","speed"}` and `new[]{"phase","setback","turmoil"}` were allocated per effect.
   - After: the checks are unrolled in the same order.
   - Repeated `effect[key]` reads were hoisted into locals. These are read-only lookups that return the same token.
   - The `Tone` local function became a static helper.
   - Estimate: about 1.1–1.3× on `EnactLabels` (unmeasured).

## Risks

- **Change 2** adds three private fields to the partial class. They are not attributed, so Newtonsoft will not serialize them. If any other partial file uses the same names (`__wcCache`, `__wcCached`, `__wcDepth`), it will not compile; this was chosen to be unlikely.
- **Change 2** assumes `At()` has no side effects and that `state` is not changed during `EnactLabels`. Nothing in this file does either.
- All other changes: none.

```csharp
using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Text.RegularExpressions;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed partial class ProgressViews
    {
        static readonly Regex __TokenRx=new Regex(@"\{(\w+)(?::([^|}]*)\|([^}]*))?\}('s)?");
        static readonly Regex __ArticleRx=new Regex(@"\b(the|a|an)( \w+){0,2} $",RegexOptions.IgnoreCase);
        static readonly Regex __SentenceStartRx=new Regex("(^|[.!?:]\\s*|[\"“]\\s*)$");

        // WeeklyCost cache, valid only while an EnactLabels call is running.
        double __wcCache;
        bool __wcCached;
        int __wcDepth;

        double WeeklyCost()
        {
            double output=At(state["nations"]["outputYear"],n);
            if (output>0) output/=52;
            else
            {
                output=0;
                var owners=world.Column<int>(state["states"]["nation"]);
                int goods=(int)state["dims"]["nGoods"];
                JToken made=null, price=null;
                bool haveMade=false, havePrice=false;
                for (int s=0;s<owners.Length;s++) if (owners[s]==n)
                {
                    int baseIdx=s*goods;
                    for (int g=0;g<goods;g++)
                    {
                        int i=baseIdx+g;
                        if (!haveMade) { made=state["flows"]["made"]; haveMade=true; }
                        double m=At(made,i);
                        if (!havePrice) { price=state["markets"]["price"]; havePrice=true; }
                        output+=m*At(price,i);
                    }
                }
            }
            return .006*output*At(state["politics"]["campaignCostMult"],n);
        }
        double __WeeklyCostCached()
        {
            if (__wcDepth>0)
            {
                if (__wcCached) return __wcCache;
                double v=WeeklyCost();
                __wcCache=v; __wcCached=true;
                return v;
            }
            return WeeklyCost();
        }
        string Group(int i) => (string)data["interest_groups"]?["rows"]?[i]?["name"] ?? (string)data["politicsConstants"]["G"][i];
        string Resolve(JObject card,string text)
        {
            var unit=card["unit"];
            return __TokenRx.Replace(text,m=>
            {
                string k=m.Groups[1].Value, suffix=m.Groups[4].Value;
                if (k=="A" || k=="B")
                {
                    int? g=(int?)unit["roles"]?[k];
                    if (!g.HasValue) return "";
                    if (m.Groups[2].Success) return m.Groups[3].Value+suffix;
                    string name=Group(g.Value), before=text.Substring(0,m.Index);
                    if (name.StartsWith("The ",StringComparison.Ordinal))
                    {
                        if (__ArticleRx.IsMatch(before)) name=name.Substring(4);
                        else if (!__SentenceStartRx.IsMatch(before)) name="the"+name.Substring(3);
                    }
                    return name+(suffix!="" && name.EndsWith("s",StringComparison.Ordinal)?"'":suffix);
                }
                if (k=="law" || k=="current")
                {
                    int lg=(int)unit["lg"];
                    int target=k=="law"?(int)unit["target"]:(int)At(state["politics"]["law"],n*(int)data["politicsConstants"]["NLG"]+lg);
                    var info=data["lawInfo"];
                    int row=(int)info["rowOf"][lg][target];
                    return ((string)info["rows"][row]["name"]??(string)info["ids"][row])+suffix;
                }
                return ((string)data["nations"]["rows"][n]["name"]??nation)+suffix;
            });
        }
        static string __Tone(double x)=>x>0?"pos":"neg";
        List<JObject> EnactLabels(JObject enact,JObject card)
        {
            __wcDepth++;
            try
            {
                var result=new List<JObject>();
                foreach (var option in enact["options"])
                {
                    var lines=new List<string>();
                    var tones=new List<string>();
                    foreach (var effect in option["effects"])
                    {
                        int before=lines.Count;
                        Effect(lines,card,effect);
                        if (effect["enact"] is JObject mod)
                        {
                            if (((double?)mod["success"]??0)!=0) tones.Add(__Tone((double)mod["success"]));
                            if (((double?)mod["speed"]??0)!=0) tones.Add(__Tone((double)mod["speed"]));
                        }
                        else if (lines.Count>before)
                        {
                            string tone="neutral";
                            var phase=effect["phase"];
                            if (Exists(phase)) tone=__Tone((double)phase);
                            var setback=effect["setback"];
                            if (Exists(setback)) tone=__Tone(-(double)setback);
                            var approval=effect["approval"];
                            if (Exists(approval)) tone=__Tone((double)approval["value"]);
                            var turmoil=effect["turmoil"];
                            if (Exists(turmoil)) tone=(double)turmoil>0?"neg":"pos";
                            tones.Add(tone);
                        }
                    }
                    result.Add(new JObject { ["id"]=((char)('A'+result.Count)).ToString(),["label"]=Resolve(card,(string)option["text"]),
                        ["chips"]=new JArray(lines),["chipTones"]=new JArray(tones) });
                }
                return result;
            }
            finally
            {
                if (--__wcDepth==0) __wcCached=false;
            }
        }
        void Effect(List<string> lines,JObject card,JToken effect)
        {
            string Who(string who)
            {
                if (who=="A" || who=="B") return Group((int)card["unit"]["roles"][who]);
                int i=-1, j=0;
                foreach (var s in data["politicsConstants"]["G"].Values<string>())
                {
                    if (i<0 && s==who) i=j;
                    j++;
                }
                return i>=0?Group(i):who=="all"?"Every group":who=="supporters"?"Supporting groups":"Opposing groups";
            }
            string Num(double x)=>x.ToString(CultureInfo.InvariantCulture);
            string Sign(double x)=>x<0?"−":"+";
            string Pct(double x)=>Num(Math.Floor(Math.Abs(x)*1000+.5)/10)+"%";
            string Span(double weeks)=>weeks>=104?Num(Math.Floor(weeks/52*10+.5)/10)+" years":weeks>=52?"1 year":Num(weeks)+" weeks";
            void Delta(string key)
            {
                var t=effect[key];
                if (!Exists(t)) return;
                double x=(double)t;
                string delta=Sign(x)+Num(Math.Abs(x));
                lines.Add(key=="turmoil"?"Turmoil "+delta:delta+" "+key);
            }
            if (effect["enact"] is JObject mod)
            {
                double success=(double?)mod["success"]??0, speed=(double?)mod["speed"]??0;
                if (success!=0) lines.Add("Success "+Sign(success)+Pct(success));
                if (speed!=0) lines.Add("Checkpoints "+Pct(speed)+(speed>0?" faster":" slower"));
            }
            else if (effect["approval"] is JObject a)
            {
                double x=(double)a["value"];
                lines.Add(Who((string)a["who"])+" approval "+Sign(x)+Num(Math.Abs(x))+" for "+Span((double)a["weeks"]));
            }
            else if (effect["org"] is JObject org)
            {
                double x=(double)org["mult"];
                lines.Add(Who((string)org["who"])+" organisation "+Sign(x)+Pct(x)+" for "+Span((double)org["weeks"]));
            }
            else if (effect["pay"] is JObject pay)
            {
                double k=(double)pay["k"];
                lines.Add("Treasury pays "+Who((string)pay["who"])+" "+Num(k)+" weeks of enactment cost (£"+Num(Math.Floor(k*__WeeklyCostCached()+.5))+")");
            }
            else
            {
                Delta("phase");
                Delta("setback");
                Delta("turmoil");
            }
        }
    }
}
```