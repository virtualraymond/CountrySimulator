using System;
using System.Collections.Generic;
using System.IO;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static class CivicDesk
    {
        public static JObject Run(JObject packet)
        {
            var bytes = (byte[])packet["data"];
            var input = new double[bytes.Length / 8];
            Buffer.BlockCopy(bytes, 0, input, 0, bytes.Length);
            return Run(packet,input);
        }

        internal static JObject Run(JObject packet,double[] input)
        {
            return (string)packet["desk"] switch
            {
                "movements" => Movements(packet, input),
                "nationalize" => Nationalize(packet, input),
                _ => throw new InvalidDataException("Unknown civic desk")
            };
        }

        // The first positive favourite wins ties. Ruler stances shift by three
        // for this comparison only, allowing even a negative favourite.
        static (double conflict, double agree) Relation(double[] values, int[] steps, int offset)
        {
            double conflict = 0, agree = 0;
            int first = 0;
            foreach (int count in steps)
            {
                int movement = -1, ruler = -1;
                double best = 0, top = 0;
                for (int i = first; i < first + count; i++)
                {
                    double score = values[offset + i], government = values[i] + 3;
                    if (score > best + 1e-12) { best = score; movement = i; }
                    if (government > top + 1e-12) { top = government; ruler = i; }
                }
                first += count;
                if (movement < 0) continue;
                if (ruler < 0) ruler = movement;
                double loss = Math.Max(0, values[ruler] - values[movement]);
                conflict += loss * Math.Max(0, values[offset + movement] - values[offset + ruler]);
                agree += Math.Max(0, values[movement]) * Math.Max(0, values[offset + movement]);
            }
            return (conflict, agree);
        }

        static JObject Movements(JObject packet, double[] values)
        {
            var moves = (JArray)packet["moves"];
            int[] steps = packet["steps"].ToObject<int[]>();
            int width = 0;
            foreach (int count in steps) width += count;
            if (values.Length != (moves.Count + 1) * width) throw new InvalidDataException("Movement stance size mismatch");
            bool permitted = (int)packet["g"] >= 0 && (double)packet["free"] >= 200;
            int cancel = -1, suppress = -1, bolster = -1;
            double activism = 0, conflict = 0, agreement = 0;
            for (int i = 0; i < moves.Count; i++)
            {
                var m = moves[i];
                int id = (int)m[0];
                double active = (double)m[1];
                if (cancel < 0 && (bool)m[2] && active < .25) cancel = i;
                if (!permitted || (bool)m[3]) continue;
                var score = Relation(values, steps, (i + 1) * width);
                if (active >= .5 && score.conflict > 0 && (bool)m[4])
                {
                    if (suppress < 0 || active > activism || (active == activism &&
                        (score.conflict > conflict || (score.conflict == conflict && id < (int)moves[suppress][0]))))
                    {
                        suppress = i;
                        activism = active;
                        conflict = score.conflict;
                    }
                }
                if (active < .5 && score.agree > 0 && (bool)m[5] &&
                    (bolster < 0 || score.agree > agreement || (score.agree == agreement && id < (int)moves[bolster][0])))
                {
                    bolster = i;
                    agreement = score.agree;
                }
            }
            var actions = new JArray();
            if (cancel >= 0) actions.Add(new JArray(cancel, "cancel_suppress", 0));
            if (suppress >= 0) actions.Add(new JArray(suppress, "suppress", conflict));
            if (bolster >= 0) actions.Add(new JArray(bolster, "bolster", agreement));
            return new JObject { ["actions"] = actions };
        }

        internal static double RadicalShare(double[] groups)
        {
            double people = 0, radicals = 0;
            for (int i = 0; i < groups.Length; i += 2)
            {
                radicals += groups[i] * groups[i + 1];
                people += groups[i];
            }
            return people > 0 ? radicals / people : 0;
        }

        static JObject Nationalize(JObject packet, double[] groups)
        {
            double share = RadicalShare(groups);
            var plan = new JArray();
            var result = new JObject { ["plan"] = plan };
            if (share >= .3) return result;
            bool paid = share >= .1;
            double room = paid ? (double)packet["treasury"] * .5 : double.PositiveInfinity;
            double cut = (double)packet["cut"];
            var pay = new Dictionary<int, double>();
            var order = new List<int>();
            foreach (var building in packet["buildings"])
            {
                double left = 5, levels = 0, total = 0;
                pay.Clear();
                order.Clear();
                foreach (var part in building[2])
                {
                    if (!(left > 0)) break;
                    int owner = (int)part[0];
                    double available = (double)part[1], take = Math.Min(left, available);
                    double price = paid ? (double)building[1] * (.5 * (1 + ((bool)part[2] ? cut : 0))) : 0;
                    double debt = 0;
                    // The last level of a share transfers its outstanding loans.
                    if (take == available)
                        foreach (var loan in part[3]) debt += (double)loan[0] + (double)loan[1];
                    if (!pay.TryGetValue(owner, out double prior)) order.Add(owner);
                    pay[owner] = prior + Math.Max(0, take * price - debt);
                    left -= take;
                    levels += take;
                }
                // Add once per owner in first-seen order, matching the quote.
                foreach (int owner in order) total += pay[owner];
                if (total > room) continue;
                room -= total;
                plan.Add(new JArray((int)building[0], levels, paid));
            }
            return result;
        }
    }
}
