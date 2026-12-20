# NativePoliticalAiScores.cs (act)

- C# file: `Unity/Assets/Simulation/Native/NativePoliticalAiScores.cs`
- JavaScript reference: `core/ai/score.js`
- Model: claude-opus-5-5 (high effort); 7132 tokens in, 5710 out, about $0.14
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## Changes

1. **Hot-path restructuring / allocations (event lookup).** `OfType<JObject>().FirstOrDefault(lambda)` becomes a plain loop. This removes the closure, the iterator and the delegate. `Scalar.Text(card["event"])` is now worked out once instead of once per row, and lazily, so it is still skipped when no row is a `JObject`. Estimated 2–4× on the lookup itself (unmeasured).

2. **Allocations / hot-path (mod de-duplication).** `mods.FirstOrDefault(lambda)` becomes a loop. This removes a closure and delegate per `enact` effect. `Scalar.Text(mod["name"])` is now computed once per effect instead of once per existing mod. It is still skipped when `mods` is empty, as before. Estimated 2–5× on that step (unmeasured).

3. **Hoisting invariants (per-option parsing).** These values do not change across options, so they are now read once:
   - `c["phase"]` and `c["setbacks"]`, parsed with `OptionalInteger`;
   - `Scalar.Integer(c["target"])`;
   - `u["roles"] as JObject`.

   Each is parsed lazily at the exact point it was first evaluated before, so throw timing is unchanged. `c` itself is never mutated: only `copy` is changed. Estimated 5–15% of the per-option cost outside `Odds`/`DeepClone` (unmeasured).

4. **Allocations (options enumeration).** `ev["options"].OfType<JObject>()` becomes direct child enumeration with a type test. A null `options` still throws `ArgumentNullException`, as `OfType` did; the same applies to a null `rows`. Small gain, roughly 1.1× on loop overhead (unmeasured).

5. **Allocations (option ids).** The single-letter ids "A".."Z" come from a static table instead of a `char.ToString()` per option. The old computation is kept as a fallback beyond 26 options. Minor gain (unmeasured).

**Not changed.**
- The per-option `DeepClone` of the campaign stays. `Odds` may read any field of the copy, and Newtonsoft clones tokens that already have a parent anyway, so a shallower copy would not be safe.
- `Odds`, `Outlook`, `WhoGroups` and `OptionOpen` live in other files. They likely dominate the runtime and cannot be optimised here.

## Risks

- **None for the changes made.** Evaluation order, the first-match rule, which exceptions are thrown and when, the floating-point arithmetic and the output JSON are all unchanged.
- **Left out, needs other files:** a cached `id -> event` index over `w.Data["enact_events"]["rows"]` would turn the lookup into a single hash lookup. That is only correct if `w.Data` is never mutated after load, which I can't confirm from this file.
- **Left out, needs other files:** removing the `DeepClone` would require `Odds` to accept a mods override instead of a whole campaign object.

```csharp
using System;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativePolitics
    {
        private static readonly string[] OptionLetters = BuildOptionLetters();

        private static string[] BuildOptionLetters()
        {
            var a = new string[26];
            for (int i = 0; i < 26; i++) a[i] = ((char)('A' + i)).ToString();
            return a;
        }

        private static string OptionLetter(int index)
        {
            return (uint)index < (uint)OptionLetters.Length ? OptionLetters[index] : ((char)('A' + index)).ToString();
        }

        // Evaluate each alternative against an isolated copy of the current campaign.
        public static JArray ScoreOptions(NativeWorld w, JObject card)
        {
            var scores = new JArray();
            int n = Scalar.Integer(card["nation"]);
            var p = w.State["politics"];
            if (!(p["campaign"][n] is JObject c) || !(card["unit"] is JObject u) ||
                !JToken.DeepEquals(c["lg"], u["lg"]) || !JToken.DeepEquals(c["target"], u["target"]) ||
                !JToken.DeepEquals(c["start"], u["start"])) return scores;

            // Event lookup: first JObject row whose id text matches the card's event text.
            var rows = w.Data["enact_events"]["rows"];
            if (rows == null) throw new ArgumentNullException("source");
            JObject ev = null;
            string evId = null;
            bool evIdReady = false;
            foreach (var row in rows)
            {
                if (!(row is JObject x)) continue;
                string rowId = Scalar.Text(x["id"]);
                if (!evIdReady) { evId = Scalar.Text(card["event"]); evIdReady = true; }
                if (rowId == evId) { ev = x; break; }
            }
            if (ev == null) return scores;

            int ruler = NativeWorld.IntegerAt(w.Column(p["ruling"]), n);
            var options = ev["options"];
            if (options == null) throw new ArgumentNullException("source");

            JObject roles = u["roles"] as JObject;
            bool baseReady = false, targetReady = false;
            int basePhase = 0, baseSetbacks = 0, target = 0;
            JToken lg = null;

            foreach (var optionToken in options)
            {
                if (!(optionToken is JObject option)) continue;
                var copy = (JObject)c.DeepClone();
                if (!(copy["mods"] is JArray)) copy["mods"] = new JArray();
                var mods = (JArray)copy["mods"];
                if (!baseReady)
                {
                    basePhase = Scalar.OptionalInteger(c["phase"]) ?? 0;
                    baseSetbacks = Scalar.OptionalInteger(c["setbacks"]) ?? 0;
                    baseReady = true;
                }
                int phase = basePhase, setbacks = baseSetbacks;
                bool loss = false;
                foreach (var effect in option["effects"])
                {
                    if (effect["enact"] is JObject enact)
                    {
                        var mod = new JObject { ["name"] = enact["name"], ["success"] = Scalar.OptionalReal(enact["success"]) ?? 0, ["speed"] = Scalar.OptionalReal(enact["speed"]) ?? 0 };
                        JToken old = null;
                        int count = mods.Count;
                        if (count > 0)
                        {
                            string modName = null;
                            bool modNameReady = false;
                            for (int i = 0; i < count; i++)
                            {
                                var x = mods[i];
                                string xName = Scalar.Text(x["name"]);
                                if (!modNameReady) { modName = Scalar.Text(mod["name"]); modNameReady = true; }
                                if (xName == modName) { old = x; break; }
                            }
                        }
                        if (old == null) mods.Add(mod); else old.Replace(mod);
                    }
                    else if (effect["phase"] != null) phase += Scalar.Integer(effect["phase"]);
                    else if (effect["setback"] != null) setbacks += Scalar.Integer(effect["setback"]);
                    else if (ruler >= 0 && effect["approval"] is JObject approval && Scalar.Real(approval["value"]) < 0 &&
                        WhoGroups(w, n, c, roles, approval["who"]).Contains(ruler)) loss = true;
                }
                lg = c["lg"];
                if (!targetReady) { target = Scalar.Integer(c["target"]); targetReady = true; }
                var odds = Odds(w, n, lg, target, copy);
                double win = phase >= 3 ? 1 : setbacks >= 3 ? 0 : Outlook(Scalar.Real(odds["pass"]), Scalar.Real(odds["adv"]),
                    Scalar.Real(odds["stall"]), Math.Max(0, phase), Math.Max(0, setbacks)).win;
                scores.Add(new JObject
                {
                    ["id"] = OptionLetter(scores.Count),
                    ["win"] = win,
                    ["loss"] = loss,
                    ["open"] = OptionOpen(w, ev, option, card)
                });
            }
            return scores;
        }
    }
}
```