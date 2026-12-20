# NativePoliticsHistory.cs (act)

- C# file: `Unity/Assets/Simulation/Native/NativePoliticsHistory.cs`
- JavaScript reference: `worker/history.js`
- Model: claude-opus-5-5 (high effort); 10523 tokens in, 7942 out, about $0.20
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

**Note on the reference:** the JavaScript supplied (`worker/history.js`) is the UI-side snapshot history: weekly rings, reasons and alerts. It does not implement the politics grain, wage, profit or works rings, the yearly prepend or the law windows that this C# file handles. Because nothing in the JS can be checked against this file, I treated the existing C# behaviour as the reference. Every change below keeps the same values, the same order of writes, and the same exceptions under the same conditions.

## Changes

1. **Building loop in monthly `RecordHistory`: cache the building-type class lookup.** Area: hot path / data layout. Each building did a string-keyed `JObject` lookup plus `Scalar.OptionalInteger` on `typeCls`. This is now one lookup per distinct type, held in a `Dictionary<string,bool>`. A `null` type still goes through the original lookup so the same exception is thrown. Estimated 1.3–2× on the building loop (unmeasured).
2. **Building loop: index a `JArray` directly.** Area: allocations. When `state["buildings"]` is a `JArray`, a `for` loop replaces the boxed `IEnumerable<JToken>` enumerator. Any other shape falls back to `foreach` with identical semantics. Estimated 1.05–1.15× on the loop (unmeasured).
3. **`Windows`: look up the `End` / `orgMods` / `memory` targets once.** Area: hoisting. `w.Column<sbyte>(p["endedPhase"])`, `w.Column<int>(p["phaseEnd"])` and the `(JArray)p[...]` casts ran on every callback. They are now resolved lazily on the first call, in the same order. The code already relies on `Column` returning the live array. Estimated 2–5× per callback, small overall (unmeasured).
4. **Remove LINQ from `LeagueJobs` and the `groups` array.** Area: allocations. Explicit loops replace the Select/Where/ToArray chains and their iterator and closure objects. The `professions.index` token is fetched once instead of three times. Estimated 3–10× for those helpers, small overall (unmeasured).
5. **Annual `Prepend`: manual three-slot shift instead of an overlapping `Array.Copy`.** Area: hot path. The results are identical, and per-row call overhead is avoided. Estimated 1.5–3× on the prepend loop, small overall (unmeasured).
6. **Unroll `foreach (var key in new[] { "grainN", "rwN" })` and hoist `index.Value`.** Area: allocations / hoisting. Negligible gain (unmeasured).

Not done: caching the `LawKeys` indices in a static field. This would assume `LawKeys` never changes, and the gain is tiny.

## Risks

none. Each change preserves evaluation order, the values written and the exception behaviour. The type-class cache assumes that `typeCls` is not modified during the building loop, which nothing in that loop does.

```csharp
using System;
using System.Collections.Generic;
using System.IO;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativePolitics
    {
        static readonly string[] LeagueJobIds = { "hands", "operatives", "mechanics" };
        static readonly string[] WindowGroupKeys = { "banking", "monetary_standard", "poor_relief", "land_reform" };

        static int[] LeagueJobs(NativeWorld w)
        {
            var index = w.Data["professions"]?["index"];
            var buffer = new int[LeagueJobIds.Length];
            int found = 0;
            for (int k = 0; k < LeagueJobIds.Length; k++)
            {
                int i = Scalar.OptionalInteger(index?[LeagueJobIds[k]]) ?? -1;
                if (i >= 0) buffer[found++] = i;
            }
            if (found == buffer.Length) return buffer;
            var result = new int[found];
            Array.Copy(buffer, result, found);
            return result;
        }

        // The annual sample precedes December's monthly insertion. The leader
        // and policy tests consume the updated year history immediately.
        public static void Yearly(NativeWorld w, JArray reasons, JObject scratch) =>
            RecordHistory(w, scratch, true);

        public static void History(NativeWorld w, JArray reasons, JObject scratch) =>
            RecordHistory(w, scratch, false);

        static void Prepend(NativeWorld w, JToken p, string key, double[] sample)
        {
            var values = w.Column<double>(p[key]);
            if (values.Length != sample.Length * 4) throw new InvalidDataException("Political history length mismatch");
            for (int i = 0, r = 0; i < values.Length; i += 4, r++)
            {
                values[i + 3] = values[i + 2];
                values[i + 2] = values[i + 1];
                values[i + 1] = values[i];
                values[i] = sample[r];
            }
        }

        static void RecordHistory(NativeWorld w, JObject scratch, bool annual)
        {
            var state = w.State;
            var p = state["politics"];
            var pin = scratch["politicsPin"];
            var owner = w.Column<int>(state["states"]["nation"]);
            int countries = Scalar.Integer(state["dims"]["nNations"]), pos = Scalar.Integer(p["grainPos"]);
            var grain = w.Column<double>(p["grainRing"]);
            int jobs = Scalar.Integer(pin["nP"]);
            var heads = NativeMovements.Numbers(w, pin["heads"]);
            var realWages = NativeMovements.Numbers(w, pin["rw"]);
            if (annual)
            {
                var year = PoliticalHistory.Year(owner, countries, jobs, heads, realWages, grain, pos);
                Prepend(w, p, "grainYear", year.Grain);
                Prepend(w, p, "rwYear", year.Earnings);
                p["grainN"] = Math.Min(4, Scalar.Integer(p["grainN"]) + 1);
                p["rwN"] = Math.Min(4, Scalar.Integer(p["rwN"]) + 1);
            }
            else
            {
                int months = Scalar.Integer(p["months"]), goods = Scalar.Integer(state["dims"]["nGoods"]);
                int? index = Scalar.OptionalInteger(w.Data["goods"]["index"]["grain"]);
                var prices = w.Column<double>(state["markets"]["price"]);
                var wages = w.Column<double>(p["rwHist"]);
                PoliticalHistory.Month(owner.Length, jobs, LeagueJobs(w), heads, realWages, wages, 4, months % 4);
                if (index.HasValue)
                {
                    int g = index.Value;
                    for (int s = 0; s < owner.Length; s++) grain[s * 60 + pos] = prices[s * goods + g];
                }
                p["grainPos"] = (pos + 1) % 60;
                int weeks = new GameDate(Scalar.Integer(state["week"])).Month % 3 == 2 ? 5 : 4;
                var profit = w.Column<double>(p["profRing"]);
                var works = w.Column<double>(p["worksRing"]);
                int ps = months % 24, ws = months % 12;
                for (int n = 0; n < countries; n++) profit[n * 24 + ps] = works[n * 12 + ws] = 0;
                var classes = p["typeCls"];
                Dictionary<string, bool> classCache = null;

                bool IsWorks(string type)
                {
                    if (type == null) return Scalar.OptionalInteger(classes[type]) == 2;
                    if (classCache == null) classCache = new Dictionary<string, bool>();
                    if (!classCache.TryGetValue(type, out bool isWorks))
                    {
                        isWorks = Scalar.OptionalInteger(classes[type]) == 2;
                        classCache[type] = isWorks;
                    }
                    return isWorks;
                }

                void Building(JToken b)
                {
                    int n = owner[Scalar.Integer(b["state"])];
                    if (n < 0 || !(b["acct"] is JObject acct)) return;
                    double net = PoliticalHistory.Profit(WeeklyAccount.Read(acct, WeeklyAccount.Field.Revenue),
                        WeeklyAccount.Read(acct, WeeklyAccount.Field.Inputs), WeeklyAccount.Read(acct, WeeklyAccount.Field.Wages), weeks);
                    profit[n * 24 + ps] += net;
                    if (IsWorks(Scalar.Text(b["type"]))) works[n * 12 + ws] += net;
                }

                var buildings = state["buildings"];
                if (buildings is JArray list)
                {
                    for (int k = 0; k < list.Count; k++) Building(list[k]);
                }
                else
                {
                    foreach (var b in buildings) Building(b);
                }
                p["months"] = months + 1;
            }
        }

        public static void Windows(NativeWorld w, JArray reasons, JObject scratch)
        {
            var state = w.State;
            var p = state["politics"];
            int count = Scalar.Integer(state["dims"]["nNations"]), week = Scalar.Integer(state["week"]);
            var groups = new int[WindowGroupKeys.Length];
            for (int g = 0; g < groups.Length; g++) groups[g] = Array.IndexOf(LawKeys, WindowGroupKeys[g]);
            int combination = Array.IndexOf(LawKeys, "combination");
            var window = w.Column<int>(p["window"]);
            var law = w.Column<byte>(p["law"]);
            var prevPanic = w.Column<byte>(p["prevPanic"]);
            var prevPhase = w.Column<sbyte>(p["prevPhase"]);
            var prevCard = w.Column<sbyte>(p["prevCard"]);
            T[] Optional<T>(JToken value) => value is JObject marker ? w.Column<T>(marker) : null;
            var banks = state["banks"] as JObject;
            var panic = Optional<byte>(banks?["panic"]);
            var phase = Optional<sbyte>(banks?["phase"]);
            var card = Optional<sbyte>((state["central"] as JObject)?["card"]);
            var crisis = ((state["continent"] as JObject)?["crisis"] as JObject)?["lastWeek"];
            var owner = w.Column<int>(state["states"]["nation"]);
            var famine = scratch["politicsPin"]["famine"];
            var affected = new bool[count];
            for (int s = 0; s < owner.Length; s++)
            {
                int o = owner[s];
                if (o >= 0 && o < count && Scalar.Flag(famine[s])) affected[o] = true;
            }
            bool changed = crisis != null && !JToken.DeepEquals(crisis, p["prevCrisisWeek"]);
            if (changed) p["prevCrisisWeek"] = crisis;
            int width = LawKeys.Length;
            PoliticalWindows.Row Read(int n) => new PoliticalWindows.Row(prevPanic[n], prevPhase[n],
                unchecked((byte)prevCard[n]), panic?[n] ?? 0, phase?[n] ?? 0, unchecked((byte)(card?[n] ?? 0)), law[n * width + combination]);
            sbyte[] endedPhase = null;
            int[] phaseEnd = null;
            void End(int n, int past)
            {
                if (endedPhase == null) endedPhase = w.Column<sbyte>(p["endedPhase"]);
                endedPhase[n] = (sbyte)past;
                if (phaseEnd == null) phaseEnd = w.Column<int>(p["phaseEnd"]);
                phaseEnd[n] = week;
            }
            JArray orgMods = null, memory = null;
            PoliticalWindows.Apply(count, week, week + 52, changed, panic != null, phase != null, card != null,
                LeagueJobs(w), affected, Read, (n, i) => window[n * width + groups[i]],
                (n, i, to) => window[n * width + groups[i]] = to, End,
                mod => { if (orgMods == null) orgMods = (JArray)p["orgMods"]; orgMods.Add(mod); },
                entry => { if (memory == null) memory = (JArray)p["memory"]; memory.Add(entry); });
            panic?.CopyTo(prevPanic, 0);
            phase?.CopyTo(prevPhase, 0);
            card?.CopyTo(prevCard, 0);
        }
    }
}
```