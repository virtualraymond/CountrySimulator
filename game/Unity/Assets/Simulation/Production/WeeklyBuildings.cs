using System;
using System.IO;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static class WeeklyBuildings
    {
        // Reuse the full-world account reset for both templates. Sending one
        // patch per kind of building avoids transferring all account balances.
        static JObject Template(bool plot)
        {
            var account = new JObject();
            var row = new JObject { ["acct"] = account, ["plot"] = plot };
            ProductionPlan.ResetAccounts(new JObject { ["week"] = 0, ["buildings"] = new JArray(row) });
            // Match beginWeek's insertion order even for old, empty accounts.
            if (plot)
            {
                var anchor = account.Property("dividend");
                foreach (var key in new[] { "revDues", "revFood", "revFab", "soldFab", "madeF", "subsist" })
                {
                    var field = account.Property(key);
                    field.Remove();
                    anchor.AddBeforeSelf(field);
                }
            }
            return account;
        }

        static JObject Reason(JToken row, int code, double run)
        {
            double held = (double)row["held"], sales = (double)row["sales"];
            double weeks = held > 0 ? sales > 0 ? held / sales : 1e9 : 0;
            var reason = new JObject {
                ["kind"] = "produce",
                ["actor"] = new JObject { ["type"] = "building", ["id"] = row["id"] },
                ["act"] = (code & 4) != 0 ? "cut" : "raise", ["amount"] = run,
                ["because"] = new JArray(new JObject { ["factor"] = "held_weeks", ["value"] = weeks })
            };
            if (row["good"] != null)
                reason["target"] = new JObject { ["type"] = "good", ["id"] = row["good"] };
            return reason;
        }

        public static JObject Run(JObject packet)
        {
            int week = (int)packet["week"];
            var timers = new JArray();
            foreach (JToken row in packet["timers"])
            {
                double remaining = (double?)row["retool"] ?? 0;
                bool expire = row["ramp"] is JObject ramp &&
                    week >= (double?)ramp["w0"] + (double?)ramp["len"];
                if (remaining > 0 || expire)
                    timers.Add(new JArray(row["index"],remaining > 0 ? (double?)(remaining - 1) : null,expire));
            }

            byte[] updates = Convert.FromBase64String((string)packet["runs"]);
            byte[] flags = Convert.FromBase64String((string)packet["flags"]);
            var notes = (JArray)packet["notes"];
            var reasons = new JArray();
            using var stream = new MemoryStream(updates,false);
            using var input = new BinaryReader(stream);
            // WeeklySettlement.Plan owns bits 0..3. Bits 4 and 5 select the
            // reset template and indicate an existing runFill array to clear.
            foreach (byte flag in flags)
            {
                int offset = (int)stream.Position;
                int code = input.ReadByte(), type = code & 3;
                if (type == 3 || (code & ~15) != 0 || flag > 3) throw new InvalidDataException("Bad weekly building flags");
                double run = type == 0 ? 1 : type == 1 ? 0 : input.ReadDouble();
                updates[offset] = (byte)(code | (flag << 4));
                if ((code & 12) != 0) reasons.Add(Reason(notes[reasons.Count],code,run));
            }
            if (stream.Position != stream.Length || notes.Count != reasons.Count)
                throw new InvalidDataException("Weekly production plan size mismatch");
            return new JObject {
                ["normal"] = Template(false), ["plot"] = Template(true), ["timers"] = timers,
                ["runs"] = Convert.ToBase64String(updates), ["reasons"] = reasons
            };
        }
    }
}
