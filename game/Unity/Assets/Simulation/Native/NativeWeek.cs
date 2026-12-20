using System;
using System.Collections.Generic;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    // The calculation records values only. Preserve interleaving with other
    // reports by remembering the number of ordinary entries already emitted.
    internal struct ReportEvent
    {
        internal string Kind, Actor, Act, Target, Item, From, To;
        internal int? Law;
        internal double Amount, A, B, C, D, E;

        static JToken Number(double x) => double.IsNaN(x) || double.IsInfinity(x) ? JValue.CreateNull() : new JValue(x);
        static JObject Factor(string name,double x) => new JObject { ["factor"]=name, ["value"]=Number(x) };

        JObject Report(int? week)
        {
            var result=new JObject();
            if (week.HasValue) result["week"]=week.Value;
            result["kind"]=Kind;
            result["actor"]=new JObject { ["type"]=(Kind=="ration" || Kind=="price") ? "state" : Kind=="trade" ? "trader" : "group", ["id"]=Actor };
            result["act"]=Act;
            if (Target!=null) result["target"]=new JObject { ["type"]=Target, ["id"]=Item };
            if (Kind=="trade") result["where"]=new JObject { ["from"]=From, ["to"]=To };
            result["amount"]=Number(Amount);
            var factors=new JArray();
            if (Kind=="ration")
            {
                var law=new JObject { ["factor"]="law" };
                if (Law.HasValue) law["value"]=Law.Value;
                factors.Add(law);
                factors.Add(Factor("fill_min",A));
                factors.Add(Factor("fill_max",B));
            }
            else if (Kind=="price")
            {
                var buy=Factor("buy",A);
                var sell=Factor("sell",B);
                factors.Add(C>0 ? buy : sell);
                factors.Add(C>0 ? sell : buy);
            }
            else if (Kind=="trade")
            {
                factors.Add(Factor("src_price",A));
                factors.Add(Factor("freight",B));
                factors.Add(Factor("tariff",C));
                factors.Add(Factor("fx",D));
                factors.Add(Factor("margin",E));
            }
            else
            {
                factors.Add(Factor("income",A));
                factors.Add(Factor("basket_cost",B));
            }
            result["because"]=factors;
            return result;
        }

        // Only the private campaign journal may defer the detail tree. Observers
        // and standalone callers always receive complete records.
        sealed class Detail
        {
            internal ReportEvent Value;
        }

        JObject Header(int week)
        {
            var row=new JObject { ["week"]=week, ["kind"]=Kind };
            row.AddAnnotation(new Detail { Value=this });
            return row;
        }

        internal static JObject Resolve(JObject row)
        {
            var detail=row?.Annotation<Detail>();
            if (detail==null) return row;
            var result=detail.Value.Report((int)row["week"]);
            if (row["i"]!=null) result["i"]=(int)row["i"];
            return result;
        }

        internal static string TradeKey(JObject row)
        {
            if ((string)row["kind"]!="trade") return null;
            var detail=row.Annotation<Detail>();
            if (detail!=null)
            {
                var e=detail.Value;
                return e.Item+"|"+e.From+"|"+e.To;
            }
            if (!(row["where"] is JObject where) || !(row["target"] is JObject target)) return null;
            return target["id"]+"|"+where["from"]+"|"+where["to"];
        }

        // Retained records must still be addressable by their original weekly index.
        internal sealed class Positions : List<int> { }

        internal sealed class Buffer : List<(int At,ReportEvent Event)>
        {
            internal void Flush(JArray output,int week,bool journalOnly=false)
            {
                if (Count==0 && !journalOnly) return;
                int first=Count==0 ? output.Count : this[0].At;
                var tail=new JToken[output.Count-first];
                for (int i=tail.Length-1;i>=0;i--)
                {
                    tail[i]=output[first+i];
                    output.RemoveAt(first+i);
                }
                var positions=journalOnly ? new Positions() : null;
                int cursor=0,index=first,ration=0,needs=0;
                int cutoff=first+tail.Length+Count-4000;
                if (journalOnly)
                {
                    output.AddAnnotation(positions);
                    for (int i=0;i<first;i++) positions.Add(i);
                    foreach (var entry in this)
                    {
                        if (entry.Event.Kind=="ration") ration++;
                        if (entry.Event.Kind=="needs") needs++;
                    }
                }
                void Ordinary()
                {
                    positions?.Add(index);
                    index++;
                    output.Add(tail[cursor++]);
                }
                foreach (var entry in this)
                {
                    while (first+cursor<entry.At) Ordinary();
                    // Neither event participates in notices, trade history or bank reports.
                    // Keep the union of the last 4000 events and last 1000 of each kind.
                    if (journalOnly && index<cutoff &&
                        ((entry.Event.Kind=="ration" && ration-- > 1000) ||
                         (entry.Event.Kind=="needs" && needs-- > 1000)))
                    {
                        index++;
                        continue;
                    }
                    positions?.Add(index);
                    index++;
                    output.Add(journalOnly ? entry.Event.Header(week) : entry.Event.Report(week));
                }
                while (cursor<tail.Length) Ordinary();
                Clear();
            }
        }

        internal void Emit(JArray output,int? week=null)
        {
            var buffer=output.Annotation<Buffer>();
            if (buffer==null) output.Add(Report(week));
            else buffer.Add((output.Count,this));
        }
    }

    public static class NativeWeek
    {
        static readonly WeeklySchedule Schedule = new WeeklySchedule(
            NativeMovements.Mood, NativeOrders.Run, NativeLabour.Settle, NativeFreight.Days,
            NativeClearing.Days, NativeHouseholds.Run, NativeFinance.Run, NativeInvestment.Days,
            NativePopulation.Run, NativeTrade.Month, NativeResearch.Run, NativePolitics.Run, NativeAi.Run);

        static NativeWeek() => NativeEvents.DispatchCommand = NativeOrders.Dispatch;

        public static IEnumerable<string> Run(NativeWorld w, JArray reasons,
            Action<string> boundary = null, JObject scratch = null,bool journalOnly=false)
        {
            using var routeScope = TradeRows.Open(w);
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
            var reports=new ReportEvent.Buffer();
            reasons.AddAnnotation(reports);
            try
            {
                int pauses = 0;
                foreach (string label in Schedule.Run(w, reasons, scratch ?? new JObject(), Start))
                {
                    Stamp();
                    if (!journalOnly) reports.Flush(reasons,week);
                    seen=reasons.Count;
                    pauses++;
                    yield return label;
                }
                Stamp();
                reports.Flush(reasons,week,journalOnly);
                if (pauses != 6) throw new InvalidOperationException("Expected six settlement breaks");
            }
            finally { reasons.RemoveAnnotations<ReportEvent.Buffer>(); }
        }
    }
}
