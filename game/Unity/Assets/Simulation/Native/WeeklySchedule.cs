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
