# AlertViews.cs (act)

- C# file: `Unity/Assets/Simulation/Native/AlertViews.cs`
- JavaScript reference: `ui/screens/alerts.js`
- Model: claude-opus-5-5 (high effort); 21208 tokens in, 17230 out, about $0.43
- Prompt: first version (performance, allocation-light)
- Result: candidate not applied and not parity-checked.

---

## Changes

1. **`Standing`, pruning old weeks.** The LINQ `Where(...).ToArray()` over `recovery.Keys` is replaced with a loop that fills a reused thread-static `List<int>`. This removes the iterator, closure and array allocations.
2. **`Standing`, famine filter.** `triage.Where(x=>On(x["famine"]))` is replaced with a plain `foreach`/`continue`. This removes the iterator and closure. A null `triage` still throws `ArgumentNullException("source")` at the same point, as `Where` did.
3. **`Standing`, week-4 lookup.** `recovery.TryGetValue(week-4, ...)` is looked up once before the loop instead of once per state. The dictionary is not changed during the loop, and `current` is a different dictionary from the week-4 one.
4. **`Standing`, `fedThen` token.** `x["fedThen"]` is read once and kept. It was read twice, and nothing changes `x` between the two reads.
5. **Tip building.** The capturing local function `Action` becomes a static `Tip` method. Its per-call `List<string>` and `string.Join` are replaced by appending to a reused thread-static `StringBuilder`.
   - Each `b[...]` token is looked up once instead of up to three times.
   - Evaluation order is unchanged, including where any cast exceptions are thrown and computing the label after the pieces.
   - The separators and final `.` give exactly the same text as `Join`.
6. **`also` list.** `new JArray(others.Take(2))` becomes a direct loop that adds the first two items. The items are cloned exactly as before, because they still have a parent. The loop then walks the new array directly, which is the same instance just stored in `x["also"]`.
7. **`Info`, key lookup.** The per-call `new[]{...}.Select(...).FirstOrDefault(Has)` becomes a loop over a static readonly array. It is still lazy and still stops at the first match.
8. **`Info`, levers loop.** `info["levers"].ToArray()` becomes an index loop over the `JArray`; when a button is removed, the index stays put. The order and the `InvalidCastException` on a non-object element are unchanged. Non-array or null `levers` falls back to the original code path, so exceptions stay identical.
9. **`Info`, placeholder fields.**
   - `Descendants().OfType<JProperty>().ToArray()` becomes a fill of a reused thread-static `List<JProperty>`. The buffer is cleared after use so it holds no references.
   - The condition is still checked when each field is processed, as before.
   - `Substring(1)` is replaced by mapping to the constant names `"state"`, `"good"` and `"maker"`.
10. **`Fixed`, long-integer shortcut.** When `digits` is 0–2, the value is not huge (`shift>0`) and the whole part fits in an `int`, the same round-half-up is done with `long` arithmetic instead of `BigInteger`.
    - The mantissa times 100 is below 2^60, so there is no overflow. For `shift>=61` the result is exactly 0.
    - Formatting goes through `int.ToString` with the same formats. That is what `BigInteger` does internally for values in `int` range.
11. **`Fixed`, `BigInteger` path.** `BigInteger.Pow(10,digits)` is computed once instead of twice. `/` and `%` are combined into one `DivRem`.
12. **Small tidy-ups.** `Money` uses an ordinal first-character check instead of `StartsWith("−",Ordinal)`, which is the same result. `Heads` computes `Math.Abs(v)` once.

## Risks

- **Change 10 (`Fixed` shortcut):** output is identical provided the runtime's `BigInteger` formats values in `int` range the same way as `Int32`. The .NET reference source and CoreFX do this by delegating to `Int32` formatting. Very old Mono-native `BigInteger` builds could in theory differ. No other change can alter results.

```csharp
using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Text;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed partial class AlertViews
    {
        readonly Dictionary<int,Dictionary<string,double>> recovery=new Dictionary<int,Dictionary<string,double>>();

        [ThreadStatic] static List<int> staleWeeksBuffer;
        [ThreadStatic] static StringBuilder tipBuffer;
        [ThreadStatic] static List<JProperty> fieldBuffer;
        static readonly string[] KeyFields={"state","nation","with","good","group","building"};
        static readonly int[] SmallPow10={1,10,100};

        static bool Has(JToken x) => x!=null && x.Type!=JTokenType.Null;
        static bool On(JToken x) => x?.Type switch {
            JTokenType.String=>((string)x).Length>0,
            JTokenType.Boolean or JTokenType.Float or JTokenType.Integer=>(double)x!=0,
            _=>Has(x) };
        static string Value(JToken x,string fallback="") => !Has(x) ? fallback :
            x.Type==JTokenType.Float ? ((double)x).ToString("R",CultureInfo.InvariantCulture) : (string)x;
        static double Number(JToken x,double fallback=double.NaN) =>
            x?.Type is JTokenType.Float or JTokenType.Integer ? (double)x : fallback;

        // Round the exact binary input to the nearest decimal, ties away from
        // zero, as Number.toFixed does. Avoid a double rounding at e.g. 1.005.
        static string Fixed(double value,int digits)
        {
            long bits=BitConverter.DoubleToInt64Bits(Math.Abs(value));
            int exponent=(int)(bits>>52);
            long mantissa=bits & ((1L<<52)-1);
            if (exponent>0) mantissa|=1L<<52;
            int shift=1075-Math.Max(1,exponent);
            if ((uint)digits<=2u && shift>0)
            {
                // mantissa < 2^53, times at most 100 < 2^60: no overflow for shift <= 60;
                // for shift >= 61 the rounded result is exactly 0.
                long fracL=SmallPow10[digits];
                long scaledL=shift>=61 ? 0 : (mantissa*fracL+(1L<<(shift-1)))>>shift;
                long wholeL=scaledL/fracL;
                if (wholeL<=int.MaxValue)
                {
                    string sign=value<0 && scaledL!=0?"−":"";
                    string w=((int)wholeL).ToString("N0",CultureInfo.InvariantCulture);
                    if (digits==0) return sign+w;
                    return sign+w+"."+((int)(scaledL%fracL)).ToString(CultureInfo.InvariantCulture).PadLeft(digits,'0');
                }
            }
            var frac=System.Numerics.BigInteger.Pow(10,digits);
            var scaled=new System.Numerics.BigInteger(mantissa)*frac;
            scaled=shift>0 ? (scaled+(System.Numerics.BigInteger.One<<(shift-1)))>>shift : scaled<<-shift;
            var quotient=System.Numerics.BigInteger.DivRem(scaled,frac,out var remainder);
            var whole=quotient.ToString("N0",CultureInfo.InvariantCulture);
            return (value<0 && scaled!=0?"−":"")+whole+(digits==0?"":"."+remainder.ToString(CultureInfo.InvariantCulture).PadLeft(digits,'0'));
        }
        static string Num(double v,int digits=0) => double.IsNaN(v) || double.IsInfinity(v) ? "—" : Fixed(v,digits);
        static string Percent(double x)
        {
            var body=Num(x*100,Math.Abs(x*100)<10?1:0);
            return body=="—" ? body : (body=="0.0"?"0":body)+"%";
        }
        static string Money(double v)
        {
            var a=Math.Abs(v);
            string body=a>=1e6 ? Num(v/1e6,a<1e7?1:0)+"M" : a>=1000 ? Num(v/1000,a<10000?1:0)+"k" : Num(v,a<10?2:0);
            return body=="—"?body:(body.Length>0 && body[0]=='−')?"−£"+body.Substring(1):"£"+body;
        }
        static string Heads(double v)
        {
            double a=Math.Abs(v);
            return a>=1000?Num(v/1000,a>=10000?1:2)+"M":
                a>=1?Num(v,a<10?1:0)+"k":Num(Math.Floor(v*1000+.5));
        }
        static string Qty(double x) => x<10?Num(x,1):x<1e4?Num(x):x<1e6?Num(x/1e3,x<1e5?1:0)+"k":Num(x/1e6,x<1e7?1:0)+"M";

        static void Tip(JToken b,StringBuilder sb)
        {
            if (!(b is JObject)) return;
            sb.Clear();
            bool any=false;
            var cost=b["cost"];
            if (On(cost) && (string)cost!="-") { sb.Append(". ").Append("Cost: ").Append(cost.ToString()); any=true; }
            var time=b["time"];
            if (On(time)) { sb.Append(". ").Append("Takes: ").Append(time.ToString()); any=true; }
            var side=b["side"];
            if (On(side)) { sb.Append(". ").Append("Side effect: ").Append(side.ToString()); any=true; }
            var note=b["note"];
            if (On(note)) { sb.Append(". ").Append((string)note); any=true; }
            string label=Value(b["label"],Value(b["kind"]));
            if (any) sb.Append('.');
            b["tip"]=any ? label+sb.ToString() : label;
            sb.Clear();
        }

        internal void Standing(GameTables t,string me,JObject view,int week,JArray triage)
        {
            var stale=staleWeeksBuffer ??= new List<int>();
            stale.Clear();
            foreach (int k in recovery.Keys) if (k<week-4) stale.Add(k);
            for (int i=0;i<stale.Count;i++) recovery.Remove(stale[i]);
            stale.Clear();
            var current=new Dictionary<string,double>();
            recovery[week]=current;
            var output=new JArray();
            if (triage==null) throw new ArgumentNullException("source");
            bool hasPrior=recovery.TryGetValue(week-4,out var prior);
            var sb=tipBuffer ??= new StringBuilder();
            foreach (var source in triage)
            {
                if (!On(source["famine"])) continue;
                var x=(JObject)source.DeepClone();
                string state=Value(x["state"]);
                var fedThenToken=x["fedThen"];
                double fed=(double)x["fed"], then=Number(fedThenToken), shortage=Number(x["short"]);
                current[state]=fed;
                if (hasPrior && prior.TryGetValue(state,out double old)) then=old;
                // Browser recoveryText compares null as zero, while pct(null) prints a dash.
                bool missing=double.IsNaN(then) && fedThenToken?.Type==JTokenType.Null;
                double delta=fed-(missing?0:then);
                string change=delta>=.03?"recovering":delta<=-.03?"getting worse":"no change";
                x["summary"]=Heads(Number(x["hungry"]))+" hungry"+(shortage>=.5?", "+Qty(shortage)+" "+Value(x["goodName"])+" a week short":"");
                x["recovery"]="Fed "+Percent(fed)+" this week"+(missing || then>=0?", "+Percent(then)+" four weeks ago: "+change:"");
                Tip(x["best"],sb);
                if (x["also"] is JArray others)
                {
                    var kept=new JArray();
                    int n=Math.Min(2,others.Count);
                    for (int i=0;i<n;i++) kept.Add(others[i]);
                    x["also"]=kept;
                    for (int i=0;i<kept.Count;i++) Tip(kept[i],sb);
                }
                var alert=new JObject { ["kind"]="famine",["state"]=source["state"],["week"]=week,
                    ["starving"]=x["share"],["severe"]=x["severe"],["triage"]=x };
                alert["info"]=Info(t,me,alert);
                output.Add(alert);
            }
            view["standingFamine"]=output;
        }

        static void Substitute(JObject button,JObject a)
        {
            var fields=fieldBuffer ??= new List<JProperty>();
            fields.Clear();
            foreach (var token in button.Descendants())
                if (token is JProperty p) fields.Add(p);
            for (int i=0;i<fields.Count;i++)
            {
                var field=fields[i];
                if (field.Value.Type!=JTokenType.String) continue;
                string s=(string)field.Value;
                string name=s=="$state" ? "state" : s=="$good" ? "good" : s=="$maker" ? "maker" : null;
                if (name==null) continue;
                var value=a[name];
                if (value==null) field.Remove(); else field.Value=value;
            }
            fields.Clear();
        }

        internal static JObject Info(GameTables t,string me,JObject a)
        {
            string kind=Value(a["kind"],"alert");
            JToken keyToken=null;
            for (int i=0;i<KeyFields.Length;i++)
            {
                var v=a[KeyFields[i]];
                if (Has(v)) { keyToken=v; break; }
            }
            string key=Value(keyToken);
            if (!(Metadata[kind] is JObject row))
                return new JObject { ["sev"]="blue",["icon"]="info",["text"]=kind.Replace('_',' ').Replace('-',' '),
                    ["levers"]=new JArray(),["bar"]=true,["known"]=false,["key"]=key };
            var info=(JObject)row.DeepClone();
            info["known"]=true;
            info["key"]=key;
            info["text"]=Message(t,me,a,kind);
            if (On(a["maker"]) && info["withMaker"]!=null) info["levers"]=info["withMaker"];
            info.Remove("withMaker");
            var levers=info["levers"];
            if (levers is JArray arr)
            {
                for (int i=0;i<arr.Count;)
                {
                    var button=(JObject)arr[i];
                    if ((string)button["screen"]=="state" && !Has(a["state"])) { button.Remove(); continue; }
                    Substitute(button,a);
                    i++;
                }
            }
            else
            {
                foreach (JObject button in levers.ToArray())
                {
                    if ((string)button["screen"]=="state" && !Has(a["state"])) { button.Remove(); continue; }
                    Substitute(button,a);
                }
            }
            return info;
        }
    }
}
```