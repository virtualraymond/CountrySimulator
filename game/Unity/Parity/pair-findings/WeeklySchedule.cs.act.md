# WeeklySchedule.cs (act)

- C# file: `Unity/Assets/Simulation/Native/WeeklySchedule.cs`
- JavaScript reference: `core/tick.js`
- Model: claude-opus-5-5 (high effort); 6248 tokens in, 5448 out, about $0.13
- Result: Candidate not applied. Unity/Parity/weekly.mjs (Standard and Network, 13 weeks) passed on the candidate. Inbox change-event order and token Parent identity are not covered.

---

1. **Changes**
- **Late-command split:** the commands after `count` are now copied once, in order. They are then removed from the tail of the inbox. Before, the code called `RemoveAt(count)` over and over, which shifts every remaining element each time and so costs O(n²). The inbox ends up with the same contents.
- **Late-command buffer:** the buffer is now a plain `List<JToken>`, and it is only allocated when `OpeningCount` is set. Before, a `JArray` was created every week. Adding to a `JArray` also gives each token a parent, so re-adding those tokens to a `JArray` inbox cloned them each time. The restored commands now keep their original identity.
- **Flow zeroing:** the loop now walks the flows object with `First`/`Next` instead of `Properties()`. This drops the cast-enumerator allocation; the visit order is unchanged.
- **Production delegate:** the `NativeProduction.Run` delegate is cached in a `static readonly` field. The older C# compiler Unity uses builds a new delegate from a method group on every call.

2. **Risks**
- **Late-command split:** collection-change events on the inbox, if anything listens to them, now fire in a different order (removed from the tail instead of at index `count`). The final inbox contents are identical.
- **Late-command buffer:**
  - If the inbox is a `JArray`, the late commands are now the original token objects rather than clones; their values are equal.
  - If the inbox is a `List<JToken>`, their `Parent` is now `null` rather than the old temporary array.
  - This only matters if some code checks token identity or `Parent`.
- **Flow zeroing:** this only differs if `w.Column` adds or removes properties of the flows object. In that case the original threw a collection-modified exception and the new loop would not.
- **Production delegate:** none.
- **Not changed (existing difference from the JS):** an out-of-range opening count still throws, as before, where the JS `splice` would not. I left it alone because it is error behaviour that other code may rely on.

3.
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
        static readonly Stage Production = NativeProduction.Run;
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
            List<JToken> late = null;
            if (w.OpeningCount is int count)
            {
                var inbox = w.Inbox;
                int total = inbox.Count;
                if (count < 0 || count > total) throw new InvalidOperationException("Invalid opening count");
                if (total > count)
                {
                    late = new List<JToken>(total - count);
                    for (int i = count; i < total; i++) late.Add(inbox[i]);
                    for (int i = total - 1; i >= count; i--) inbox.RemoveAt(i);
                }
                w.OpeningCount = null;
            }
            orders(w, reasons, scratch);
            for (var token = ((JObject)state["flows"]).First; token != null; token = token.Next)
            {
                if (!(((JProperty)token).Value is JObject marker) || marker["$ta"] == null) continue;
                var column = w.Column(marker);
                Array.Clear(column, 0, column.Length);
            }
            var ledger = NativeLedger.Begin(w);
            void Invoke(string id, Stage stage)
            {
                boundary?.Invoke(id);
                stage(w, reasons, scratch);
            }

            Invoke("production", Production);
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
            if (late != null)
            {
                var inbox = w.Inbox;
                for (int i = 0; i < late.Count; i++) inbox.Add(late[i]);
            }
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