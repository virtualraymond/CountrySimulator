using System;
using System.IO;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    // Pre-history saves in saves/envelope.js. Only replaced columns cross
    // back to the runtime, leaving valid saved allegiances and reports intact.
    public static class TurmoilMigration
    {
        static Array Read(JToken token)
        {
            if (token is JObject encoded && encoded["$ta"] != null) return SaveArrays.Decode(encoded);
            if (token is JArray list)
            {
                var values = new double[list.Count];
                for (int i = 0; i < values.Length; i++) values[i] = (double?)list[i] ?? 0;
                return values;
            }
            return null;
        }

        static double At(Array values, int i)
        {
            if (values == null) throw new InvalidDataException("Missing active tax column");
            return i < values.Length ? Convert.ToDouble(values.GetValue(i)) : double.NaN;
        }

        static byte[] Pressure(JObject packet, int nations)
        {
            var tiers = new byte[nations];
            if (!(packet["fiscal"] is JObject f))
            {
                Array.Fill(tiers, (byte)2);
                return tiers;
            }
            int goods = (int?)packet["nGoods"] ?? 0, slots = (int)packet["slots"];
            var tax = packet["tax"];
            var on = Read(f["on"]);
            var rate = Read(f["rate"]);
            var band = Read(f["band"]);
            var duty = Read(f["duty"]);
            for (int n = 0; n < nations; n++)
            {
                int Index(string key) => n * slots + (int)tax[key];
                bool Active(string key)
                {
                    double value = At(on, Index(key));
                    return value != 0 && !double.IsNaN(value);
                }
                double Rate(string key) => Active(key) ? At(rate, Index(key)) : 0;
                var income = new JArray();
                var duties = new JArray();
                if (Active("INCOME"))
                    for (int i = 0; i < 3; i++) income.Add(At(band, n * 3 + i));
                if (Active("DUTY"))
                    for (int i = 0; i < goods; i++) duties.Add(At(duty, n * goods + i));
                var active = new JObject
                {
                    ["head"] = Rate("HEAD"), ["land"] = Rate("LAND"), ["profit"] = Rate("PROFIT"),
                    ["income"] = income, ["duty"] = duties
                };
                tiers[n] = (byte)GovernmentRefresh.Pressure(active, packet);
            }
            return tiers;
        }

        public static JObject Run(JObject packet)
        {
            var p = (JObject)packet["politics"];
            var changes = new JObject();
            int states = (int)packet["nStates"], nations = (int)packet["nNations"];
            int professions = (int)packet["nProfNow"], groups = checked(states * professions);
            int radicals = (int)packet["radWidth"], loyalists = (int)packet["loyWidth"];
            // Match the maximum decoded matrix size in SaveArrays before allocating.
            const int limit = 256 * 1024 * 1024;
            if (states < 0 || nations < 0 || professions < 1 || (long)states * 106 * 8 > limit ||
                (long)groups * 8 > limit || nations > limit)
                throw new InvalidDataException("Invalid turmoil dimensions");

            void Set(string key, double[] values) => changes[key] = SaveArrays.Encode("Float64Array", values);
            void Widen(string key, int before, int after)
            {
                var old = Read(p[key]);
                if (old == null || old.Length != states * before) return;
                var values = new double[checked(states * after)];
                for (int s = 0; s < states; s++)
                    for (int j = 0; j < before; j++)
                        values[s * after + j] = At(old, s * before + j);
                Set(key, values);
            }
            Widen("gainR", 7, radicals);
            Widen("gainL", 4, loyalists);

            double[] Ensure(string key, int length, bool ones = false)
            {
                if (changes[key] != null) return null; // Already widened above.
                if (p[key] is JObject source && (string)source["$ta"] == "Float64Array" &&
                    SaveArrays.Decode(source) is double[] saved && saved.Length == length)
                    return saved;
                var values = new double[length];
                if (ones) Array.Fill(values, 1d);
                Set(key, values);
                return values;
            }

            Ensure("rad", groups);
            Ensure("loy", groups);
            Ensure("solPrev", groups);
            var heads = Ensure("headsPrev", groups);
            Ensure("fired", groups);
            Ensure("loyal", states);
            Ensure("gainR", checked(states * radicals));
            Ensure("gainL", checked(states * loyalists));
            Ensure("evAcc", states * 4);
            Ensure("unrest", states);
            Ensure("eventsByHead", states * 4);
            Ensure("movementAcc", states * 4);
            Ensure("revAcc", states);
            var month = Ensure("monthHeads", states);
            Ensure("expected", groups);
            Ensure("previousMood", states * 2);
            Ensure("moodHistory", states * 53 * 2);
            Ensure("turmoilTax", states, true);
            Ensure("buildMult", states, true);
            Ensure("pullMult", states, true);
            for (int g = 0; g < groups; g++) month[g / professions] += heads[g];
            Set("monthHeads", month);
            changes["taxPressure"] = SaveArrays.Encode("Uint8Array", Pressure(packet, nations));
            return changes;
        }
    }
}
