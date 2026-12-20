# WeeklySchedule.cs (no-act)

- C# file: `Unity/Assets/Simulation/Native/WeeklySchedule.cs`
- JavaScript reference: `core/tick.js`
- Model: claude-opus-5-5 (high effort); 6562 tokens in, 4356 out, about $0.11
- Prompt: extreme performance, ranked by estimated speedup
- Result: candidate not applied and not parity-checked.

---

## Changes

No safe improvement with a meaningful gain was found, so the file is returned unchanged. The reasons:

- **This file only coordinates.** It runs once per simulated week. Its own work is a few `JObject` lookups, at most six `AdvanceInterim` calls, one pass over the properties of `state["flows"]`, and moving a handful of late commands. The real cost is inside the stage delegates and `NativeProduction`, `NativeLedger`, `NativeRelay` and `NativeInvestment`. All of those are in other files.

- **The late-command removal is O(k²) (algorithmic area).** `RemoveAt(count)` inside a loop is quadratic in k, the number of late commands. k is the number of player commands issued late in one replayed week, which is typically 0 to a few. Making it linear (remove from the end, then add in forward order) would save microseconds per week (estimated, unmeasured: under 0.01% of a tick). It cannot be done safely in this file:
  - The element type of `Inbox` is not visible here.
  - If `Inbox` is a `JArray`, the current order matters. Detaching each command before `late.Add` avoids Newtonsoft's clone-on-reparent. Re-adding from `late` back into `Inbox` does clone.
  - Changing that order, or replacing `late` with a `List`, could change command object identity. Code that holds references to the commands could notice.

- **The flows-zeroing loop (data-layout area).** It looks up `marker["$ta"]` for each flows property each week. Caching the typed-array columns in `NativeWorld` would save on the order of a microsecond per week (estimated, unmeasured). That needs changes to `NativeWorld`, which is listed under Risks rather than done here.

- **Other candidates rejected:**
  - Re-reading `dayOfWeek` on every loop pass is required, because `AdvanceInterim` changes it.
  - The `Invoke` local function's captures already live in the iterator's state machine, so removing the closure would save nothing measurable.

## Risks

None, because no changes were made. Larger changes that would need other files:

- **`NativeWorld`:** keep a precomputed `float[]/double[][]` list of flow columns, rebuilt when the shape of `flows` changes. The zeroing loop would then become a plain `Array.Clear` pass with no JSON enumeration. This only matters if `flows` has many entries.
- **`NativeWorld.Inbox`:** if it were a `List<JObject>` (or another typed list) with defined ownership semantics, the late-command split could use a single `GetRange`/`RemoveRange` call. This changes the clone and identity behaviour described above, so callers would need checking.
- **Where the real gains are:** the stage delegates (`NativeProduction.Run`, clearing and freight days, the ledger begin/end). Those are where order-of-magnitude improvements would come from, and they are outside this file.

```csharp
using System;
using System.Collections.Generic;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    // All phases share one transaction fork and one scratch object. Only
    // Transactions publishes this world, after the iterator has closed.
    internal sealed class WeeklySchedule
    {
        internal delegate void Stage(NativeWorld world, JArray reasons, JObject scratch);
        internal delegate IEnumerable<string> Days(NativeWorld world, JArray reasons, JObject scratch);
        readonly Stage orders, labour, households, finance, population, trade, research, politics, ai;
        readonly Days freight, clearing, investment;
        readonly Action<NativeWorld,int> mood;

        internal WeeklySchedule(Action<NativeWorld,int> mood, Stage orders, Stage labour, Days freight,
            Days clearing, Stage households, Stage finance, Days investment, Stage population,
            Stage trade, Stage research, Stage politics, Stage ai)
        {
            this.mood = mood;
            this.orders = orders;
            this.labour = labour;
            this.freight = freight;
            this.clearing = clearing;
            this.households = households;
            this.finance = finance;
            this.investment = investment;
            this.population = population;
            this.trade = trade;
            this.research = research;
            this.politics = politics;
            this.ai = ai;
        }

        internal IEnumerable<string> Run(NativeWorld w, JArray reasons, JObject scratch, Action<string> boundary)
        {
            var state = w.State;
            int week = (int)state["week"];
            var date = new GameDate(week, (int?)state["startYear"] ?? 1836);
            if (state["politics"]?["historyStart"]?.Value<int?>() == null) mood(w, week);
            while (((int?)state["dayOfWeek"] ?? 0) < 6) Transactions.AdvanceInterim(w);
            scratch.AddAnnotation(NativeData.Tables(w.Data));
            NativeRelay.Freeze(w, scratch);

            // Direct replay may include late player commands. The interactive
            // transaction also accepts new commands while the iterator is paused.
            var late = new JArray();
            if (w.OpeningCount is int count)
            {
                if (count < 0 || count > w.Inbox.Count) throw new InvalidOperationException("Invalid opening count");
                while (w.Inbox.Count > count)
                {
                    var cmd = w.Inbox[count];
                    w.Inbox.RemoveAt(count);
                    late.Add(cmd);
                }
                w.OpeningCount = null;
            }
            orders(w, reasons, scratch);
            foreach (var item in ((JObject)state["flows"]).Properties())
            {
                if (!(item.Value is JObject marker) || marker["$ta"] == null) continue;
                var column = w.Column(marker);
                Array.Clear(column, 0, column.Length);
            }
            var ledger = NativeLedger.Begin(w);
            void Invoke(string id, Stage stage)
            {
                boundary?.Invoke(id);
                stage(w, reasons, scratch);
            }

            Invoke("production", NativeProduction.Run);
            Invoke("labour", labour);
            boundary?.Invoke("freight");
            foreach (var label in freight(w, reasons, scratch)) yield return label;
            yield return "freight";
            boundary?.Invoke("clearing");
            foreach (var label in clearing(w, reasons, scratch)) yield return label;
            if (!date.MonthEnd)
            {
                NativeInvestment.Prepare(w, reasons, scratch);
                yield return "clearing";
            }
            Invoke("households", households);
            Invoke("finance", finance);
            boundary?.Invoke("investment");
            foreach (var label in investment(w, reasons, scratch)) yield return label;
            if (date.MonthEnd)
            {
                Invoke("population", population);
                yield return "population";
                Invoke("politics", trade);
                research(w, reasons, scratch);
                politics(w, reasons, scratch);
            }
            Invoke("ai", ai);
            foreach (var command in late) w.Inbox.Add(command);
            ledger.End(w);
            state.Remove("dayOfWeek");
            state.Remove("institutionDays");
            state["week"] = checked(week + 1);
            if (state["politics"]?["cabinet"] is JObject) NativePolitics.RefreshGovernment(w, false);
            mood(w, week + 1);
        }
    }
}
```