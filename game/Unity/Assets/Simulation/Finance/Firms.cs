using System;
using System.Collections.Generic;
using System.IO;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static class Firms
    {
        const int Skip = -1, Downsize = -2, Scrap = -3;

        public static JObject Run(JObject packet, GameTables tables)
        {
            switch ((string)packet["mode"])
            {
                case "loss": return Counters(packet, tables, false);
                case "size": return Counters(packet, tables, true);
                case "shares": return Shares((JArray)packet["rows"], (int)packet["week"] - (int)packet["weekOfMonth"]);
                case "sites": return Sites((JArray)packet["rows"]);
                default: throw new InvalidDataException("Unknown firm operation");
            }
        }

        static JObject Counters(JObject packet, GameTables tables, bool size)
        {
            using var stream = new MemoryStream(Convert.FromBase64String((string)packet["data"]));
            using var input = new BinaryReader(stream);
            using var output = new MemoryStream();
            using var writer = new BinaryWriter(output);
            while (stream.Position < stream.Length)
            {
                int type = input.ReadInt32(), flags = input.ReadByte();
                double a = input.ReadDouble(), b = input.ReadDouble(), c = input.ReadDouble();
                int previous = input.ReadInt32();
                JObject row = type < 0 ? null : tables["buildings"][type];
                bool budget = row?["public"]?.Type == JTokenType.Boolean && (bool)row["public"];
                bool plot = (flags & 1) != 0, closed = (flags & 2) != 0;
                bool mothballed = (flags & 4) != 0, treasury = (flags & 8) != 0;
                if (!size)
                {
                    // A loss is counted even at zero run. It never closes the firm.
                    double capacity = a, revenue = b, cost = c;
                    writer.Write(plot ? Skip : !budget && !closed && !mothballed && capacity > 0 && revenue < cost ? previous + 1 : 0);
                    continue;
                }
                double levels = a, run = b, staff = c;
                if (closed || plot || treasury || budget || (flags & 16) != 0 ||
                    !(levels > 0) || row?["output"]?.Type == JTokenType.String)
                {
                    writer.Write(Skip);
                    continue;
                }
                double empty = levels * (1 - run * staff);
                int count = empty >= 1 - 1e-9 && empty >= .1 * levels - 1e-9 ? previous + 1 : 0;
                writer.Write(count < 6 ? count : levels >= 2 ? Downsize : Scrap);
            }
            return new JObject { ["data"] = Convert.ToBase64String(output.ToArray()) };
        }

        static double Owed(double principal, double arrears) => Math.Max(0, principal) + Math.Max(0, arrears);

        static JObject Shares(JArray rows, int start)
        {
            var changes = new JArray();
            foreach (var row in rows)
            {
                bool missed = (int)row[1] >= start;
                double debt = 0;
                foreach (var loan in row[3])
                {
                    double arrears = (double)loan[1];
                    if (arrears > 0 || (int)loan[2] >= start) missed = true;
                    debt += Owed((double)loan[0], arrears);
                }
                int count = missed ? (int)row[0] + 1 : 0;
                var change = new JArray(count);
                change.Add(missed ? new JValue(debt - Math.Min(0, (double?)row[2] ?? 0)) : JValue.CreateNull());
                change.Add(count >= 3);
                changes.Add(change);
            }
            return new JObject { ["changes"] = changes };
        }

        // Site arrears are recorded on the loan itself. Foreclosure belongs to
        // construction progress and does not fire from a missed-month count.
        static JObject Sites(JArray rows)
        {
            var changes = new JArray();
            var counts = new Dictionary<int, int>();
            foreach (var row in rows)
            {
                int id = (int)row[0];
                double arrears = (double)row[3];
                if (!counts.TryGetValue(id, out int prior)) prior = (int)row[1];
                int count = counts[id] = arrears > 0 ? prior + 1 : 0;
                var change = new JArray(count);
                change.Add(arrears > 0 ? new JValue(Owed((double)row[2], arrears)) : JValue.CreateNull());
                changes.Add(change);
            }
            return new JObject { ["changes"] = changes };
        }
    }
}
