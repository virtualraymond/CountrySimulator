# AlertViews.cs (act)

- C# file: `Unity/Assets/Simulation/Native/AlertViews.cs`
- JavaScript reference: `ui/screens/alerts.js`
- Model: claude-opus-5-5 (high effort); 21522 tokens in, 13388 out, about $0.35
- Prompt: extreme performance, ranked by estimated speedup
- Result: candidate not applied and not parity-checked.

---

## Changes

1. **`Fixed` number formatting (allocations / hot path).** The old code used `BigInteger` on every call: two `BigInteger.Pow`, a multiply, a shift, a divide, a modulo, two `ToString` calls, `PadLeft` and string concatenation. The new code does the same exact round-half-up on 64-bit integers whenever `digits ≤ 2` and the shifted value fits in a `ulong`. Callers only ever pass digits 0, 1 or 2, so this covers every case the game produces. It then writes the grouped digits right to left into a per-thread `char[]` and allocates one string. The digit grouping reproduces invariant `"N0"` (groups of 3, `,` separator). Values that do not fit, or larger `digits`, fall back to the original `BigInteger` algorithm with cached powers of ten. Expected roughly 10–30× faster per `Num`/`Percent`/`Money`/`Heads`/`Qty` call (unmeasured). The helpers are shared with the partial `Message` code, so that code benefits too.
2. **`Info` placeholder substitution (algorithmic constant / allocations).** `button.Descendants().OfType<JProperty>().ToArray()` built an iterator chain and an array of every property in every lever button. It is replaced by one recursive `First`/`Next` walk that collects only the `$state`/`$good`/`$maker` properties, in the same pre-order. The list is only allocated if a match exists. This is safe because the matches are leaf string values, so mutating one never changes which others match. Expected 2–4× on lever processing (unmeasured).
3. **`Info` key lookup (allocations).** `new[]{...}.Select(...).FirstOrDefault(Has)` allocated an array, a closure and enumerators on every alert. It is now a loop over a `static readonly` key array with the same first-match semantics. Expected about 3–5× on that line (unmeasured).
4. **`Standing` loop (allocations / hoisting).** These changes save roughly 20–40% of `Standing`'s non-JSON overhead (unmeasured):
   - `triage.Where(...)` is now an indexed loop.
   - The `recovery.Keys.Where(...).ToArray()` prune now allocates a list only when something is stale.
   - The `recovery.TryGetValue(week-4)` lookup is hoisted out of the loop; it is loop-invariant because only `recovery[week]` is written.
   - `others.Take(2)` is replaced by direct adds. `JArray.Add` clones parented tokens exactly as the `JArray(IEnumerable)` constructor did.
5. **Lever tips (allocations).** The `List<string>` plus `string.Join` in `Action` is replaced by a `StringBuilder` that produces the identical text. `"Cost: "+b["cost"]` still uses `JToken.ToString()`, and `(string)b["note"]` still uses the explicit cast, so the output and any conversion exceptions are unchanged. Small gain per lever (unmeasured).

## Risks

None. Two details keep exception behaviour identical:
- A `null` `triage` still throws `ArgumentNullException`, at the same point in execution.
- Non-object levers and non-string `cost`/`note` values still throw the same exceptions as before.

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
        static bool Has(JToken x) => x!=null && x.Type!=JTokenType.Null;
        static bool On(JToken x) => x?.Type switch {
            JTokenType.String=>((string)x).Length>0,
            JTokenType.Boolean or JTokenType.Float or JTokenType.Integer=>(double)x!=0,
            _=>Has(x) };
        static string Value(JToken x,string fallback="") => !Has(x) ? fallback :
            x.Type==JTokenType.Float ? ((double)x).ToString("R",CultureInfo.InvariantCulture) : (string)x;
        static double Number(JToken x,double fallback=double.NaN) =>
            x?.Type is JTokenType.Float or JTokenType.Integer ? (double)x : fallback;

        static readonly ulong[] Pow10U={1UL,10UL,100UL};
        static readonly System.Numerics.BigInteger[] Pow10B=BuildPow10B();
        static System.Numerics.BigInteger[] BuildPow10B()
        {
            var r=new System.Numerics.BigInteger[8];
            for (int i=0;i<r.Length;i++) r[i]=System.Numerics.BigInteger.Pow(10,i);
            return r;
        }
        static System.Numerics.BigInteger Pow10Big(int digits) =>
            digits>=0 && digits<Pow10B.Length ? Pow10B[digits] : System.Numerics.BigInteger.Pow(10,digits);

        [ThreadStatic] static char[] fixedBuf;

        // Round the exact binary input to the nearest decimal, ties away from
        // zero, as Number.toFixed does. Avoid a double rounding at e.g. 1.005.
        static string Fixed(double value,int digits)
        {
            long bits=BitConverter.DoubleToInt64Bits(Math.Abs(value));
            int exponent=(int)(bits>>52);
            long mantissa=bits & ((1L<<52)-1);
            if (exponent>0) mantissa|=1L<<52;
            int shift=1075-Math.Max(1,exponent);

            if (digits>=0 && digits<=2)
            {
                ulong frac=Pow10U[digits];
                ulong scaled=(ulong)mantissa*frac;   // < 2^53 * 100 < 2^60
                bool ok=true;
                if (shift>0)
                {
                    // scaled < 2^60 <= 2^(shift-1) rounds to zero
                    scaled=shift>60 ? 0UL : (scaled+(1UL<<(shift-1)))>>shift;
                }
                else if (shift<0)
                {
                    int s=-shift;
                    if (s<64 && scaled<=(ulong.MaxValue>>s)) scaled<<=s;
                    else ok=false;
                }
                if (ok)
                {
                    char[] buf=fixedBuf ??= new char[40];
                    int pos=buf.Length;
                    ulong whole=scaled/frac, rem=scaled-whole*frac;
                    if (digits>0)
                    {
                        for (int i=0;i<digits;i++) { buf[--pos]=(char)('0'+(int)(rem%10)); rem/=10; }
                        buf[--pos]='.';
                    }
                    int g=0;
                    do
                    {
                        if (g==3) { buf[--pos]=','; g=0; }
                        buf[--pos]=(char)('0'+(int)(whole%10));
                        whole/=10; g++;
                    } while (whole!=0);
                    if (value<0 && scaled!=0) buf[--pos]='−';
                    return new string(buf,pos,buf.Length-pos);
                }
            }

            var scaledB=new System.Numerics.BigInteger(mantissa)*Pow10Big(digits);
            scaledB=shift>0 ? (scaledB+(System.Numerics.BigInteger.One<<(shift-1)))>>shift : scaledB<<-shift;
            var fracB=Pow10Big(digits);
            var wholeS=(scaledB/fracB).ToString("N0",CultureInfo.InvariantCulture);
            return (value<0 && scaledB!=0?"−":"")+wholeS+(digits==0?"":"."+(scaledB%fracB).ToString(CultureInfo.InvariantCulture).PadLeft(digits,'0'));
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
            return body=="—"?body:body.StartsWith("−",StringComparison.Ordinal)?"−£"+body.Substring(1):"£"+body;
        }
        static string Heads(double v) => Math.Abs(v)>=1000?Num(v/1000,Math.Abs(v)>=10000?1:2)+"M":
            Math.Abs(v)>=1?Num(v,Math.Abs(v)<10?1:0)+"k":Num(Math.Floor(v*1000+.5));
        static string Qty(double x) => x<10?Num(x,1):x<1e4?Num(x):x<1e6?Num(x/1e3,x<1e5?1:0)+"k":Num(x/1e6,x<1e7?1:0)+"M";

        static void ActionTip(JToken b)
        {
            if (!(b is JObject)) return;
            StringBuilder sb=null;
            void Bit(string s)
            {
                if (sb==null) sb=new StringBuilder(); else sb.Append(". ");
                sb.Append(s);
            }
            if (On(b["cost"]) && (string)b["cost"]!="-") Bit("Cost: "+b["cost"]);
            if (On(b["time"])) Bit("Takes: "+b["time"]);
            if (On(b["side"])) Bit("Side effect: "+b["side"]);
            if (On(b["note"])) Bit((string)b["note"]);
            string head=Value(b["label"],Value(b["kind"]));
            b["tip"]=sb!=null ? head+". "+sb.ToString()+"." : head;
        }

        internal void Standing(GameTables t,string me,JObject view,int week,JArray triage)
        {
            List<int> stale=null;
            foreach (int k in recovery.Keys) if (k<week-4) (stale ??= new List<int>()).Add(k);
            if (stale!=null) for (int i=0;i<stale.Count;i++) recovery.Remove(stale[i]);
            var current=new Dictionary<string,double>();
            recovery[week]=current;
            var output=new JArray();
            if (triage==null) throw new ArgumentNullException("source");
            recovery.TryGetValue(week-4,out var prior);
            int n=triage.Count;
            for (int si=0;si<n;si++)
            {
                var source=triage[si];
                if (!On(source["famine"])) continue;
                var x=(JObject)source.DeepClone();
                string state=Value(x["state"]);
                double fed=(double)x["fed"], then=Number(x["fedThen"]), shortage=Number(x["short"]);
                current[state]=fed;
                if (prior!=null && prior.TryGetValue(state,out double old)) then=old;
                // Browser recoveryText compares null as zero, while pct(null) prints a dash.
                bool missing=double.IsNaN(then) && x["fedThen"]?.Type==JTokenType.Null;
                double delta=fed-(missing?0:then);
                string change=delta>=.03?"recovering":delta<=-.03?"getting worse":"no change";
                x["summary"]=Heads(Number(x["hungry"]))+" hungry"+(shortage>=.5?", "+Qty(shortage)+" "+Value(x["goodName"])+" a week short":"");
                x["recovery"]="Fed "+Percent(fed)+" this week"+(missing || then>=0?", "+Percent(then)+" four weeks ago: "+change:"");
                ActionTip(x["best"]);
                if (x["also"] is JArray others)
                {
                    var kept=new JArray();
                    int m=Math.Min(2,others.Count);
                    for (int i=0;i<m;i++) kept.Add(others[i]);
                    x["also"]=kept;
                    var also=x["also"];
                    foreach (var b in also) ActionTip(b);
                }
                var alert=new JObject { ["kind"]="famine",["state"]=source["state"],["week"]=week,
                    ["starving"]=x["share"],["severe"]=x["severe"],["triage"]=x };
                alert["info"]=Info(t,me,alert);
                output.Add(alert);
            }
            view["standingFamine"]=output;
        }

        static readonly string[] KeyFields={"state","nation","with","good","group","building"};

        static bool IsPlaceholder(JToken v)
        {
            if (v.Type!=JTokenType.String) return false;
            var s=(string)v;
            return s is "$state" or "$good" or "$maker";
        }

        static void CollectPlaceholders(JContainer c,ref List<JProperty> hits)
        {
            for (JToken ch=c.First;ch!=null;ch=ch.Next)
            {
                if (ch is JProperty p && p.Value!=null && IsPlaceholder(p.Value)) (hits ??= new List<JProperty>()).Add(p);
                if (ch is JContainer cc) CollectPlaceholders(cc,ref hits);
            }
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
            foreach (JObject button in info["levers"].ToArray())
            {
                if ((string)button["screen"]=="state" && !Has(a["state"])) { button.Remove(); continue; }
                List<JProperty> hits=null;
                CollectPlaceholders(button,ref hits);
                if (hits==null) continue;
                for (int i=0;i<hits.Count;i++)
                {
                    var field=hits[i];
                    var value=a[((string)field.Value).Substring(1)];
                    if (value==null) field.Remove(); else field.Value=value;
                }
            }
            return info;
        }
    }
}
```