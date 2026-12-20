using System;
using System.IO;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static class LabourRecords
    {
        static double[] Read(JObject packet, string key)
        {
            byte[] data = Convert.FromBase64String((string)packet[key]);
            var values = new double[data.Length / 8];
            Buffer.BlockCopy(data, 0, values, 0, data.Length);
            return values;
        }

        static string Encode(double[] values)
        {
            var data = new byte[values.Length * 8];
            Buffer.BlockCopy(values, 0, data, 0, data.Length);
            return Convert.ToBase64String(data);
        }

        static void RecordWeek(string rows, double[] va, double[] wb)
        {
            using var stream = new MemoryStream(Convert.FromBase64String(rows));
            using var input = new BinaryReader(stream);
            while (stream.Position < stream.Length)
            {
                int state = input.ReadInt32(), shares = input.ReadInt32();
                double profit = input.ReadDouble(), wages = input.ReadDouble();
                if (shares < 0) continue;
                double treasury = 0, total = 0;
                for (int i = 0; i < shares; i++)
                {
                    bool publicShare = input.ReadByte() != 0;
                    double levels = input.ReadDouble();
                    total += levels;
                    if (publicShare) treasury += levels;
                }
                double fraction = 1 - (total > 0 ? treasury / total : 0);
                if (!(fraction > 0)) continue;
                va[state] += (profit + wages) * fraction;
                wb[state] += wages * fraction;
            }
        }

        static JObject Factor(string name, JToken value) => new JObject { ["factor"] = name, ["value"] = value };
        static JObject Note(string kind, string type, JToken id, string act, double amount, params JObject[] factors) =>
            new JObject
            {
                ["kind"] = kind, ["actor"] = new JObject { ["type"] = type, ["id"] = id },
                ["act"] = act, ["amount"] = amount, ["because"] = new JArray(factors)
            };

        static void BuildingEvents(JArray events, JArray rows)
        {
            foreach (var row in rows)
            {
                double employed = 0;
                foreach (var staff in row[1]) employed += (double)staff;
                if ((double)row[2] > 1e-9)
                    events.Add(Note("fire", "building", row[0], "excess", (double)row[2], Factor("employed", employed)));
                if ((double)row[3] > 1e-9)
                    events.Add(Note("fire", "building", row[0], "quit", (double)row[3], Factor("employed", employed)));
                if ((double)row[4] > 1e-9)
                    events.Add(Note("poach", "building", row[0], "poach", (double)row[4],
                        Factor("wage", row[5]), Factor("from_wage", row[6])));
            }
        }

        public static JObject Run(JObject packet, GameTables tables)
        {
            var va = Read(packet, "vaMonth");
            var wb = Read(packet, "wbMonth");
            RecordWeek((string)packet["rows"], va, wb);
            var result = new JObject();
            if (packet["months"] != null) MonthEnd(packet, tables, result, va, wb);
            result["vaMonth"] = Encode(va);
            result["wbMonth"] = Encode(wb);
            return result;
        }

        static void MonthEnd(JObject packet, GameTables tables, JObject result, double[] va, double[] wb)
        {
            int months = (int)packet["months"];
            var va12 = Read(packet, "va12");
            var wb12 = Read(packet, "wb12");
            var jobless = Read(packet, "jobless");
            var labour = Read(packet, "labour");
            var unemp = Read(packet, "unemp");
            var previous = packet["svLast"] == null ? null : Read(packet, "svLast");
            var hired = previous == null ? null : Read(packet, "servants");
            var events = new JArray();
            BuildingEvents(events, (JArray)packet["notes"]);
            if (packet["plotIn"] != null)
            {
                var enter = Read(packet, "plotIn");
                var leave = Read(packet, "plotOut");
                var quit = Read(packet, "plotQuit");
                var wage = Read(packet, "plotWage");
                for (int s = 0; s < va.Length; s++)
                {
                    JToken id = tables["states"][s]["id"];
                    if (enter[s] > 1e-9)
                        events.Add(Note("plots", "state", id, "absorb", enter[s], Factor("jobless", jobless[s]),
                            Factor("plot_wage", wage[s]), Factor("quit", quit[s])));
                    if (leave[s] > 1e-9)
                        events.Add(Note("plots", "state", id, "leave", leave[s],
                            Factor("jobless", jobless[s]), Factor("plot_wage", wage[s])));
                }
            }
            var unemployed = new double[unemp.Length];
            var workers = new double[unemp.Length];
            for (int s = 0; s < va.Length; s++)
            {
                va12[s] = months == 0 ? va[s] : va12[s] + (va[s] - va12[s]) / 12;
                wb12[s] = months == 0 ? wb[s] : wb12[s] + (wb[s] - wb12[s]) / 12;
                va[s] = wb[s] = 0;
                int nation = (int)packet["nation"][s];
                if (nation >= 0 && nation < unemp.Length)
                {
                    unemployed[nation] += jobless[s];
                    workers[nation] += labour[s];
                }
                if (previous == null) continue;
                double last = previous[s], now = hired[s];
                if (last > 0 && now <= .9 * last)
                {
                    JToken id = tables["states"][s]["id"];
                    var note = Note("fire", "state", id, "dismiss", last - now, Factor("hired_last_month", last));
                    note.Property("act").AddAfterSelf(new JProperty("target",
                        new JObject { ["type"] = "profession", ["id"] = "servants" }));
                    events.Add(note);
                    if (now <= .75 * last && last - now >= .05)
                        events.Add(new JObject { ["kind"] = "servants-dismissed", ["state"] = id, ["amount"] = last - now });
                }
            }
            var alerts = new JArray();
            for (int n = 0; n < unemp.Length; n++)
            {
                double u = workers[n] > 0 ? unemployed[n] / workers[n] : 0;
                if (u >= .10 && unemp[n] < .10)
                    alerts.Add(new JObject { ["kind"] = "unemployment", ["nation"] = tables["nations"][n]["id"], ["amount"] = u });
                unemp[n] = u;
            }
            result["events"] = events;
            result["alerts"] = alerts;
            result["months"] = months + 1;
            result["va12"] = Encode(va12);
            result["wb12"] = Encode(wb12);
            result["unemp"] = Encode(unemp);
            if (hired != null) result["svLast"] = Encode(hired);
        }
    }
}
