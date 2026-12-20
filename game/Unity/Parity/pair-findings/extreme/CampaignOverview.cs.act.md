# CampaignOverview.cs (act)

- C# file: `Unity/Assets/Simulation/Native/CampaignOverview.cs`
- JavaScript reference: `ui/screens/country.js`
- Model: claude-opus-5-5 (high effort); 11897 tokens in, 5132 out, about $0.15
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

**Note:** the JavaScript reference supplied (`ui/screens/country.js`, the diplomacy panel builders) does not implement anything in `CampaignOverview.cs`. It has no snapshot, no landscape encoding and no ownership read. So I could not check behaviour against it. I used the existing C# as the behavioural reference instead, and every change below keeps its outputs, evaluation order and exceptions identical.

## 1. Changes

1. **Hot-path restructuring (owned-state loop):** `w.Data["states"]["rows"]` was looked up twice per owned state. It is now resolved once, lazily on the first match, so the code still never touches `w.Data` when the nation owns no states. Estimated 1.3–2× on that loop (unmeasured).
2. **Allocations and hot-path restructuring (building loop):** removed the per-call `Dictionary<string,int>` and the two `Regex.IsMatch` calls. They are replaced by a static classifier using ordinal `StartsWith` and `EndsWith`, which gives exactly the same results as the anchored, case-sensitive pattern without `Multiline`. This avoids the dictionary allocation, the string hashing per building and the regex cache lookup and interpretation. Estimated 1.1–1.4× on `Activity` (unmeasured). The gain is modest because the old dictionary already ran the regex only once per distinct building type.
3. **Allocations:** the `National` and `Channel` local functions captured variables, which allocated closures. They are now static helpers taking explicit arguments. The `state["nations"]` lookup is resolved once instead of four times, and only at the point where the original first touched it. Estimated under 5% (unmeasured).
4. **Hot-path restructuring (heads sum):** the row base index `s * professions` is hoisted out of the inner loop. The summation order is unchanged, so the floating-point result is bit-identical. Estimated under 5% (unmeasured).

Kept unchanged on purpose:
- `Encode`: a span-based zero-copy Base64 needs .NET Standard 2.1 APIs that may not be present in this Unity profile.
- The `float` rounding after each building addition.
- The ownership annotation.

## 2. Risks

None of the changes alter behaviour:
- **Exception order:** where the original would throw (for example on null tokens), it still throws in the same place and order.
- **Null building type:** `type.EndsWith` still throws `NullReferenceException` before any prefix test, exactly as before.

A larger structural gain is possible but needs other files to change, so I left it out. `NativeWorld` could expose state ids as a pre-extracted `string[]`/`JToken[]` column, and the buildings as typed columns (state, kind id, built, levels, made) instead of a `JArray` of `JObject`s. That would remove all JSON access from both loops, plausibly 5–20× on `Activity` (unmeasured). It would require changes to `NativeWorld`, `BuildingMetrics` and `WeeklyAccount`.

## 3. Optimised file

```csharp
using System;
using System.Collections.Generic;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static class CampaignOverview
    {
        public static JObject Read(NativeWorld w, int n, string result, bool earth)
        {
            var state = w.State;
            var states = new JArray();
            var population = new JArray();
            var owner = w.Column<int>(state["states"]["nation"]);
            var pop = w.Column(state["households"]["pop"]);
            JToken rows = null;
            for (int s = 0; s < owner.Length; s++)
            {
                if (owner[s] != n) continue;
                if (rows == null) rows = w.Data["states"]["rows"];
                states.Add(rows[s]["id"]);
                population.Add(pop.GetValue(s));
            }
            var view = new JObject();
            view["nation"] = w.Nation;
            view["week"] = state["week"];
            view["states"] = states;
            view["population"] = population;
            var nations = state["nations"];
            view["treasury"] = new JValue(National(w, nations["treasury"], n));
            view["debt"] = nations["debt"] == null ? 0 : new JValue(National(w, nations["debt"], n));
            view["econ"] = new JValue(National(w, nations["econ"], n));
            view["result"] = result;
            view["alerts"] = new JArray();
            if (state["progress"]?["over"] is JObject over) view["ended"] = over["kind"];
            if (earth)
            {
                var frame = Activity(w);
                // Freeze ownership alongside the settled activity. This local annotation
                // keeps the version 2 wire format identical to the browser snapshot.
                frame.AddAnnotation(owner.Clone());
                view["earth"] = frame;
            }
            return view;
        }

        static object National(NativeWorld w, JToken marker, int n) => w.Column(marker).GetValue(n);

        static string Encode(float[] values)
        {
            var bytes = new byte[values.Length * sizeof(float)];
            Buffer.BlockCopy(values, 0, bytes, 0, bytes.Length);
            return Convert.ToBase64String(bytes);
        }

        // Ordinal equivalents of the anchored, case-sensitive patterns
        // ^(farm|stock|cottonp|sugarp|timbercamp|coffee|tea|vineyard) and
        // ^(construction|government_offices|fishery).
        static int Category(string type)
        {
            if (type == "port") return 2;
            if (type.EndsWith("mine", StringComparison.Ordinal)) return 3;
            if (type.StartsWith("farm", StringComparison.Ordinal) ||
                type.StartsWith("stock", StringComparison.Ordinal) ||
                type.StartsWith("cottonp", StringComparison.Ordinal) ||
                type.StartsWith("sugarp", StringComparison.Ordinal) ||
                type.StartsWith("timbercamp", StringComparison.Ordinal) ||
                type.StartsWith("coffee", StringComparison.Ordinal) ||
                type.StartsWith("tea", StringComparison.Ordinal) ||
                type.StartsWith("vineyard", StringComparison.Ordinal)) return 1;
            if (type.StartsWith("construction", StringComparison.Ordinal) ||
                type.StartsWith("government_offices", StringComparison.Ordinal) ||
                type.StartsWith("fishery", StringComparison.Ordinal)) return 6;
            return 4;
        }

        // The atlas reads seven Float32 values per state, with rounding
        // after each building addition, just like the worker snapshot.
        static JObject Activity(NativeWorld w)
        {
            var state = w.State;
            int size = (int)state["dims"]["nStates"];
            var landscape = new float[checked(size * 7)];
            var heads = w.Column<double>(state["households"]["heads"]);
            int professions = heads.Length / size;
            for (int s = 0; s < size; s++)
            {
                double total = 0;
                int baseIdx = s * professions;
                for (int p = 0; p < professions; p++) total += heads[baseIdx + p];
                landscape[7 * s] = (float)total;
            }
            foreach (JObject b in state["buildings"])
            {
                if (BuildingMetrics.Plot(b) || !(Scalar.OptionalReal(b["built"]) > 0)) continue;
                int i = 7 * BuildingMetrics.StateOf(b);
                string type = BuildingMetrics.KindOf(b);
                int category = Category(type);
                landscape[i + category] = (float)(landscape[i + category] + (Scalar.OptionalReal(b["levels"]) ?? 0));
                if (category == 4) landscape[i + 5] = (float)(landscape[i + 5] + (WeeklyAccount.Optional(b["acct"], WeeklyAccount.Field.Made) ?? 0));
            }
            var legs = state["legs"];
            return new JObject { ["version"] = 2, ["landscape"] = Encode(landscape),
                ["rails"] = Channel(w, legs, "railLevels"), ["ports"] = Channel(w, legs, "portUsed") };
        }

        static string Channel(NativeWorld w, JToken legs, string key)
        {
            var marker = legs?[key];
            if (marker == null || marker.Type == JTokenType.Null) return "";
            var arr = w.Column(marker);
            var values = new float[arr.Length];
            for (int i = 0; i < arr.Length; i++) values[i] = (float)NativeWorld.NumberAt(arr, i);
            return Encode(values);
        }
    }
}
```