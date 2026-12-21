# ExplanationViewsWhyLinks.cs (act)

- C# file: `Unity/Assets/Simulation/Native/ExplanationViewsWhyLinks.cs`
- JavaScript reference: `worker/why.js`
- Model: claude-opus-5-5 (high effort); 12124 tokens in, 8040 out, about $0.21
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## Changes

This file is small. The big structural gain would be replacing JToken lookups with typed arrays, but that needs other files to change (see Risks). The safe local gains are below, largest first. All estimates are unmeasured.

1. **`WhyLink`, allocations and hot path.** Properties are now added with `JObject.Add(new JProperty(...))` instead of the collection-initializer indexer. The indexer setter first searches for an existing property and only then calls this same `Add(new JProperty(name, value))`. Skipping that search removes six lookups per link. Values still go through the same implicit `JToken` conversions, so tokens, types, property order and clone-on-reparent are identical. Estimated ~15–30% faster per link.
2. **`WhyRec`, repeated work.** `rec["week"]` was looked up 3 times and `rec["i"]` twice. Each is now looked up once and cached. The casts and the interpolation still run in the original order on the same `JToken` objects, so the same exceptions and the same culture formatting apply. Estimated ~20–30% faster per call.
3. **`WhyName`, allocations.** The string id was implicitly converted to a new `JValue`, checked for `JTokenType.String`, then cast back to a string. A private `WhyIndexStr` now does that string branch directly with the identical expression `(int?)t[table]?["index"]?[key] ?? -1`. This removes one heap allocation and the type tests per call, including identical behaviour for a null id. Estimated ~10–25% faster.
4. **`WhyState`, repeated work.** `Row("states", s)` was called a second time whenever the row had no `name`. It is now called once and cached. This is up to 2× faster on that path and makes no difference otherwise.
5. **`WhyIndex`, micro.** The null check and the `Type` read are done once instead of twice. The same branches are kept. Estimated <5%.
6. **Unused `System.Linq` using removed.** No runtime effect; usings are per-file.

## Risks

- **Change 4:** this assumes `Row(...)` has no side effects and returns the same result for the same arguments, as a table lookup should. If `Row` had side effects, the second call on a missing `name` no longer happens.
- **Changes 1–3 and 5:** none. They use the same Newtonsoft calls and conversions, in the same order.
- **Out of scope:** the larger gain would come from resolving `w["week"]`, `t[table]["index"]` and `Row` into typed arrays or dictionaries cached once per tick. That needs changes in the other `ExplanationViews` partials, and in whoever mutates `w`/`t`, to invalidate the cache. It was not done here.

```csharp
using System;
using System.Collections.Generic;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed partial class ExplanationViews
    {
        int WhyWeek => (int)w["week"];

        int WhyIndex(string table,JToken key)
        {
            if (key == null) return -1;
            var type = key.Type;
            if (type == JTokenType.Integer) return (int)key;
            if (type == JTokenType.String) return WhyIndexStr(table, (string)key);
            return -1;
        }

        // String branch of WhyIndex without wrapping the id in a temporary JValue (same lookup expression).
        int WhyIndexStr(string table,string key) => (int?)t[table]?["index"]?[key] ?? -1;

        string WhyState(int s)
        {
            var row = Row("states", s);
            return (string)row?["name"] ?? (string)row?["id"];
        }

        string WhyName(string table,string id) => (string)Row(table,WhyIndexStr(table,id))?["name"]??id;

        static JObject WhyLink(int week,string icon,string label,JToken value,string unit,string reference)
        {
            var o = new JObject();
            o.Add(new JProperty("week", (JToken)week));
            o.Add(new JProperty("icon", (JToken)icon));
            o.Add(new JProperty("label", (JToken)label));
            o.Add(new JProperty("value", value));
            o.Add(new JProperty("unit", (JToken)unit));
            o.Add(new JProperty("ref", (JToken)reference));
            return o;
        }

        static JObject WhyRec(JObject rec,string icon,string label)
        {
            JToken weekTok = rec["week"];
            int week = (int)weekTok;
            JToken amount = rec["amount"];
            JToken iTok = rec["i"];
            string reference = (int?)iTok == null ? null : $"reason:{weekTok}:{iTok}";
            return WhyLink(week, icon, label, amount, "qty", reference);
        }

        static JArray WhyLinks(JObject trail) => (JArray)trail["links"];
        static JArray WhyAlso(JObject trail) => (JArray)trail["also"];
    }
}
```