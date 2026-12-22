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
                global::LedgerProfiling.Stage.Mark("prepareInvestment");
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
            global::LedgerProfiling.Stage.Mark("ledger");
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
