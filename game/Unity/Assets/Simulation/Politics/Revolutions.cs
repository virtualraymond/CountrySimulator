using System;
using System.Collections.Generic;
using System.IO;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static class Revolutions
    {
        static double Clamp(double x, double lo, double hi) => x < lo ? lo : x > hi ? hi : x;
        static int Round(double value)
        {
            double lower = Math.Floor(value);
            return (int)(value - lower >= .5 ? lower + 1 : lower);
        }

        static JObject Organise(JObject packet)
        {
            int week = (int)packet["week"];
            var nations = (JArray)packet["nations"];
            var activism = new Dictionary<int, double>();
            var top = new int?[nations.Count];
            foreach (var movement in packet["movements"])
            {
                int n = (int)movement[0], id = (int)movement[1];
                double level = (double)movement[2];
                activism[id] = level;
                if (n < 0 || n >= top.Length || level < .75) continue;
                int? best = top[n];
                if (!best.HasValue || level > activism[best.Value] || (level == activism[best.Value] && id < best.Value))
                    top[n] = id;
            }
            var rows = new JArray();
            for (int n = 0; n < nations.Count; n++)
            {
                var row = nations[n];
                int? id = (int?)row[0];
                bool stop = id.HasValue && (!activism.TryGetValue(id.Value, out double prior) || prior < .5);
                bool start = !id.HasValue || stop;
                if (start) id = top[n];
                if (!id.HasValue)
                {
                    if (stop) rows.Add(new JObject { ["n"] = n, ["stop"] = true });
                    continue;
                }
                double level = activism[id.Value], progress = start ? 0 : (double)row[2];
                int last = start ? week : (int)row[1];
                double increase = .25 * (1 - (double)row[4]);
                while (week - last >= 8)
                {
                    last += 8;
                    progress = Clamp(progress + Clamp(level - progress, -.10, increase), 0, 1);
                }
                rows.Add(new JObject { ["n"] = n, ["stop"] = stop, ["start"] = start, ["id"] = id.Value,
                    ["last"] = last, ["progress"] = progress, ["percent"] = Round(progress * 100),
                    ["trigger"] = progress >= 1 && level >= 1 && week >= (int)row[3] });
            }
            return new JObject { ["rows"] = rows };
        }

        static int[] Rebels(JObject packet, int groups)
        {
            if (packet["influences"] is JArray influences && influences.Count > 0) return influences.ToObject<int[]>();
            if (packet["supports"] is JArray supports && supports.Count > 0) return supports.ToObject<int[]>();
            var support = packet["igSupport"];
            int top = 0;
            for (int g = 1; g < groups; g++) if ((double)support[g] > (double)support[top]) top = g;
            return new[] { top };
        }

        static JObject Rise(JObject packet)
        {
            int professions = (int)packet["P"], groups = (int)packet["NG"];
            var rebels = Rebels(packet, groups);
            var states = packet["states"].ToObject<int[]>();
            var links = new Dictionary<int, HashSet<int>>();
            foreach (int state in states) links[state] = new HashSet<int>();
            foreach (var edge in packet["edges"])
            {
                int a = (int)edge[0], b = (int)edge[1];
                links[a].Add(b);
                links[b].Add(a);
            }
            using var input = new BinaryReader(new MemoryStream(Convert.FromBase64String((string)packet["data"]), false));
            var lean = new double[groups];
            var share = new double[professions];
            for (int p = 0; p < professions; p++)
            {
                for (int g = 0; g < groups; g++) lean[g] = input.ReadDouble();
                foreach (int rebel in rebels) share[p] += lean[rebel] / 100;
                share[p] = Clamp(share[p], 0, 1);
            }
            var local = new Dictionary<int, double>();
            var radical = new double[professions];
            using var bytes = new MemoryStream();
            using var output = new BinaryWriter(bytes);
            foreach (int state in states)
            {
                double weight = 0, total = 0;
                for (int g = 0; g < groups; g++)
                {
                    double value = input.ReadDouble();
                    total += value;
                    if (Array.IndexOf(rebels, g) >= 0) weight += value;
                }
                local[state] = total > 0 ? weight / total : 0;
                double acc = input.ReadDouble();
                for (int p = 0; p < professions; p++)
                {
                    double old = input.ReadDouble(), removed = old * share[p];
                    acc += removed * input.ReadDouble();
                    radical[p] = old - removed;
                }
                output.Write(acc);
                foreach (double value in radical) output.Write(value);
            }
            if (input.BaseStream.Position != input.BaseStream.Length) throw new InvalidDataException("Uprising packet size mismatch");
            int count = states.Length == 0 ? 0 : Math.Max(1, Math.Min((int)Math.Floor(.75 * states.Length),
                Round(1.5 * (double)packet["support"] * states.Length)));
            var chosen = new HashSet<int>();
            var ordered = new JArray();
            while (ordered.Count < count)
            {
                int best = -1;
                double high = -1;
                foreach (int state in states)
                {
                    if (chosen.Contains(state)) continue;
                    int neighbours = 0;
                    foreach (int adjacent in links[state]) if (chosen.Contains(adjacent)) neighbours++;
                    double score = local[state] * (1 + neighbours);
                    if (score > high + 1e-12) { best = state; high = score; }
                }
                chosen.Add(best);
                ordered.Add(best);
            }
            return new JObject { ["states"] = ordered, ["rebels"] = new JArray(rebels), ["cooldown"] = 156,
                ["data"] = Convert.ToBase64String(bytes.ToArray()) };
        }

        public static JObject Run(JObject packet) => packet["states"] != null ? Rise(packet) : Organise(packet);
    }
}
