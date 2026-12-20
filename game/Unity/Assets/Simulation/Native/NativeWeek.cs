using System;
using System.Collections.Generic;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static class NativeWeek
    {
        static readonly WeeklySchedule Schedule = new WeeklySchedule(
            NativeMovements.Mood, NativeOrders.Run, NativeLabour.Run, NativeFreight.Days,
            NativeClearing.Days, NativeHouseholds.Run, NativeFinance.Run, NativeInvestment.Days,
            NativePopulation.Run, NativeTrade.Month, NativeResearch.Run, NativePolitics.Run, NativeAi.Run);

        static NativeWeek() => NativeEvents.DispatchCommand = NativeOrders.Dispatch;

        public static IEnumerable<string> Run(NativeWorld w, JArray reasons,
            Action<string> boundary = null, JObject scratch = null)
        {
            int week = (int)w.State["week"], seen = reasons.Count;
            var alerts = (JArray)w.State["alerts"];
            int previous = alerts.Count;
            void Stamp()
            {
                while (seen < reasons.Count) StampRow((JObject)reasons[seen++]);
                while (previous < alerts.Count) StampRow((JObject)alerts[previous++]);
            }
            void StampRow(JObject row)
            {
                if (row["week"] == null) row.AddFirst(new JProperty("week", week));
                // Event data crosses a JSON boundary in the browser. Unlimited
                // values are reported as null, never the string "Infinity".
                Normalize(row);
            }
            static void Normalize(JContainer container)
            {
                for (var token=container.First;token!=null;token=token.Next)
                {
                    if (token is JContainer nested) Normalize(nested);
                    else if (token is JValue v && v.Type==JTokenType.Float)
                    {
                        double number=(double)v;
                        if(double.IsNaN(number) || double.IsInfinity(number)) v.Value=null;
                    }
                }
            }
            void Start(string phase)
            {
                Stamp();
                boundary?.Invoke(phase);
            }
            int pauses = 0;
            foreach (string label in Schedule.Run(w, reasons, scratch ?? new JObject(), Start))
            {
                Stamp();
                pauses++;
                yield return label;
            }
            Stamp();
            if (pauses != 6) throw new InvalidOperationException("Expected six settlement breaks");
        }
    }
}
