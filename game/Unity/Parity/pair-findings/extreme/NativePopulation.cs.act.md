# NativePopulation.cs (act)

- C# file: `Unity/Assets/Simulation/Native/NativePopulation.cs`
- JavaScript reference: `core/stages/population.js`
- Model: claude-opus-5-5 (high effort); 5649 tokens in, 9757 out, about $0.22
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## Changes

All estimates are unmeasured. They cover only this wrapper. The main weekly work is in `WeeklyPopulation.Accumulate`, which lives in another file and is unchanged, so total stage time will improve much less than these figures.

1. **Weekly path skips building metadata arrays it never uses** (allocations / hot path). `Weekly` now calls a lighter constructor. It no longer deserialises `meta["ids"]` into `string[]` or `meta["pw"]` into `double[]` through reflection-based `ToObject`; `Accumulate` only needs the count `P`. A no-allocation scan confirms that `ToObject` would have succeeded. Anything unusual (not a `JArray`, non-primitive or non-numeric elements, `BigInteger` or `decimal` values) falls back to the original `ToObject` call, so the same exceptions are raised in the same order. The full constructor is kept unchanged because other `partial` files may use `ids` and `pw`. Estimate: about 5–20× cheaper constructor.

2. **Fast path for JSON arrays in `Values`** (data layout / allocations). When every element is a `JValue` holding a `long` or `double`, the array is read directly with `(double)`. This gives exactly the conversion `ToObject<double[]>` performs, without serializer setup. Any other content uses the original `ToObject`. Estimate: about 10–30× for `JArray` inputs.

3. **Byte columns are allocated only when they must be replaced** (allocations). `Ensure("subWeeks", new byte[G])` and `Ensure("famState", new byte[S])` used to allocate the array every week even when the existing column was fine. They now allocate only on the replace branch. The original `Ensure` is kept for other partial files. Estimate: removes two allocations per week.

4. **LINQ and delegates replaced by plain loops** (allocations / LINQ). This covers the `nation` cast, `Lodging`'s `Enumerable.Range().Select().ToArray()`, and the `Array.ConvertAll` lambda. The same `(int)` and `Convert.ToInt32` conversions are kept. A null `nation` source still throws `ArgumentNullException("source")` as LINQ did. Estimate: about 2–4× for these pieces.

5. **`h["wl"] != null` hoisted, and the closure display class removed** (hot path / allocations). The lookup now runs once instead of three times. `Change` is now an instance method reading a field, so the captured-local closure object is no longer allocated. Estimate: minor.

## Risks

None of the changes above alters values, order or exceptions. The list below covers further possible changes that were left out:

- **Read `services.sold` directly when it is a `double[]`.** This would avoid the full S×K copy in `Lodging`. It was left out because it relies on `NativeWorld.Numbers` being an identity for `double[]`, which is defined in another file and not verified here.
- **Cache the metadata-derived values (`P`, `R`, `K`, `lodging`) per `Data` object.** This was left out because the metadata JSON could be changed in place.
- **Pass typed columns to `WeeklyPopulation.Accumulate`.** This would remove the per-week `Numbers` copies, but needs signature changes in other files.

## Optimised file

```csharp
using System;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    // Each invocation reads the live columns. Other stages can replace them between calls.
    public sealed partial class NativePopulation
    {
        internal sealed class MonthBuffers
        {
            internal PopulationInputs.Result Inputs;
            internal Vital.State[] States;
            internal Vital.Group[] Groups;
            internal double[] Ages;
        }
        readonly NativeWorld w;
        readonly GameTables t;
        readonly JObject world, p, h;
        readonly JArray reasons;
        readonly int S, P, G, lodging, K, R;
        readonly int[] nation;
        readonly string[] ids;
        readonly double[] pw;
        byte[] famineCol;

        NativePopulation(NativeWorld worldState, JArray log) : this(worldState, log, true) { }

        // full == false: weekly path. ids/pw are validated exactly as ToObject would (same exceptions) but not stored.
        NativePopulation(NativeWorld worldState, JArray log, bool full)
        {
            w = worldState;
            t = NativeData.Tables(w.Data);
            world = w.State;
            p = (JObject)world["pop"];
            h = (JObject)world["households"];
            reasons = log;
            S = t["states"].Count;
            var meta = w.Data["populationMeta"];
            if (full)
            {
                ids = meta["ids"].ToObject<string[]>();
                P = ids.Length;
            }
            else P = StringCount(meta["ids"]);
            G = S * P;
            R = Scalar.Integer(meta["nR"]);
            if (full) pw = meta["pw"].ToObject<double[]>();
            else CheckNumbers(meta["pw"]);
            K = Scalar.Integer(meta["nK"]);
            lodging = Scalar.Integer(meta["lodging"]);
            var nv = Values(world["states"]["nation"]);
            if (nv == null) throw new ArgumentNullException("source");
            var na = new int[nv.Length];
            for (int i = 0; i < na.Length; i++) na[i] = (int)nv[i];
            nation = na;
        }

        // Length of token.ToObject<string[]>() without allocating; falls back to ToObject for anything unusual.
        static int StringCount(JToken token)
        {
            if (token is JArray a)
            {
                bool simple = true;
                for (int i = 0; i < a.Count; i++)
                {
                    var c = a[i];
                    var ty = c.Type;
                    if (!(c is JValue) || !(ty == JTokenType.String || ty == JTokenType.Null || ty == JTokenType.Integer ||
                        ty == JTokenType.Float || ty == JTokenType.Boolean)) { simple = false; break; }
                }
                if (simple) return a.Count;
            }
            return token.ToObject<string[]>().Length;
        }

        // Validates as token.ToObject<double[]>() would; only falls back (and allocates) for unusual content.
        static void CheckNumbers(JToken token)
        {
            if (token is JArray a && AllPlainNumbers(a)) return;
            token.ToObject<double[]>();
        }

        static bool AllPlainNumbers(JArray a)
        {
            for (int i = 0; i < a.Count; i++)
            {
                if (!(a[i] is JValue v)) return false;
                var o = v.Value;
                if (!(o is long) && !(o is double)) return false;
            }
            return true;
        }

        static double[] PlainNumbers(JArray a)
        {
            var r = new double[a.Count];
            for (int i = 0; i < r.Length; i++)
            {
                var o = ((JValue)a[i]).Value;
                r[i] = o is double d ? d : (double)(long)o;
            }
            return r;
        }

        static bool IsOn(JToken v) => v != null && v.Type != JTokenType.Null && Scalar.Flag(v);
        double[] Values(JToken a)
        {
            if (a == null || a.Type == JTokenType.Null) return null;
            if (a is JArray list) return AllPlainNumbers(list) ? PlainNumbers(list) : list.ToObject<double[]>();
            var raw = w.Column(a);
            return NativeWorld.Numbers(raw);
        }
        double[] Lodging(string key)
        {
            if (lodging < 0) return null;
            var source = Values(world["services"][key]);
            var r = new double[S];
            for (int i = 0; i < r.Length; i++) r[i] = source[i*K+lodging];
            return r;
        }
        string Id(int s) => Scalar.Text(t["states"][s]["id"]);
        JObject Actor(int s) => new JObject { ["type"]="state", ["id"]=Id(s) };
        static JObject Factor(string name, JToken value) => new JObject { ["factor"]=name, ["value"]=value };
        void Alert(JObject item)
        {
            item.AddFirst(new JProperty("week",world["week"]));
            ((JArray)world["alerts"]).Add(item);
        }
        void Reason(JObject item)
        {
            item.AddFirst(new JProperty("week",world["week"]));
            reasons.Add(item);
        }
        void Ensure(string key, Array a)
        {
            if (p[key] == null || w.Column(p[key]).Length != a.Length) p[key] = w.AddColumn(a);
        }
        void EnsureBytes(string key, int length)
        {
            if (p[key] == null || w.Column(p[key]).Length != length) p[key] = w.AddColumn(new byte[length]);
        }

        public static void Weekly(NativeWorld w, JArray reasons, JObject scratch)
        {
            if (IsOn(w.State["pop"]?["on"])) new NativePopulation(w,reasons,false).Accumulate();
        }

        void Accumulate()
        {
            var legs = world["legs"];
            bool hasWl = h["wl"] != null;
            if (hasWl)
            {
                EnsureBytes("subWeeks",G);
                if (p["distress"] == null || w.Column(p["distress"]).Length != S*R)
                {
                    p["distress"] = w.AddColumn(new double[S*R]);
                    p["distressCash"] = w.AddColumn(new double[S*R]);
                }
            }
            EnsureBytes("famState",S);
            var famine=w.Column<byte>(p["famState"]);
            famineCol=famine;
            var relief=Values(world["nations"]?["poorRelief"]);
            int[] steps;
            if (relief==null) steps=Array.Empty<int>();
            else
            {
                steps=new int[relief.Length];
                for (int i=0;i<steps.Length;i++) steps[i]=Convert.ToInt32(relief[i]);
            }
            WeeklyPopulation.Accumulate(t,Values(p["n"]),Values(h["heads"]),Values(h["foodFill"]),
                w.Column<double>(p["fedSum"]),Values(h["fE"]),Values(h["wl"]),Values(world["health"]?["solAdd"]),
                Values(world["socsec"]?["size"]),Values(world["health"]?["food"]),steps,nation,famine,
                (p["pin"] as JObject)?["fed"] as JObject,w.Column<double>(p["lodgAcc"]),w.Column<double>(p["trafficAcc"]),
                w.Column<double>(p["portAcc"]),Lodging("sold"),Values(legs?["used"]),Values(legs?["portUsed"]),
                hasWl?w.Column<byte>(p["subWeeks"]):null,Change);
            p["weeksAcc"]=Scalar.Integer(p["weeksAcc"])+1;
        }

        void Change(int s,byte on,double starving,double severe)
        {
            famineCol[s]=on;
            Reason(new JObject { ["kind"]="pop", ["actor"]=Actor(s), ["act"]=on!=0?"famine":"fed", ["target"]=Actor(s),
                ["amount"]=starving, ["because"]=new JArray(Factor("starving",starving),Factor("severe",severe)) });
            if (on!=0) Alert(new JObject { ["kind"]="famine", ["state"]=Id(s), ["starving"]=starving, ["severe"]=severe, ["fed"]=1-starving });
        }
    }
}
```