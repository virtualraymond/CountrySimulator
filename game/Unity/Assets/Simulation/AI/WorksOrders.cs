using System;
using System.Collections.Generic;
using System.IO;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static class WorksOrders
    {
        static bool Short(int band) => band == -1 || band == -2;
        static double ProjectSize(double scale, double rate, double need) =>
            rate > need ? scale * .02 * Math.Min(5, (rate - need) / .05) : 0;

        public static JObject Run(JObject packet)
        {
            var data = Convert.FromBase64String((string)packet["data"]);
            var input = new double[data.Length / 8];
            Buffer.BlockCopy(data, 0, input, 0, data.Length);
            return (string)packet["mode"] switch
            {
                "build" => Build(packet, input),
                "nudge" => Nudge(packet, input),
                _ => throw new InvalidDataException("Unknown works order")
            };
        }

        static JObject Build(JObject packet, double[] a)
        {
            double ratio = a[0], bar = a[1], scale = a[2], rate = a[3], hurdle = a[4];
            double maximum = a[5], room = a[6], staff = a[7], free = a[8], legSize = a[9];
            if (!(ratio >= bar)) return new JObject();
            if (Short((int)packet["band"])) return new JObject { ["why"] = "budget_band" };
            if ((bool)packet["queued"]) return new JObject { ["why"] = "waiting_queue" };
            if (!((int)packet["sites"] < 1 + .05 * (double)packet["cp"]))
                return new JObject { ["why"] = "government_capacity" };

            double size;
            if ((bool)packet["rail"])
            {
                double capacity = Math.Max(.5, ProjectSize(scale, ratio * hurdle, hurdle));
                size = Math.Max(.1, Math.Min(capacity, maximum) / legSize);
            }
            else
            {
                bool whole = (bool)packet["whole"];
                if (!(rate > hurdle)) size = 0;
                else if (whole) size = room >= 1 ? 1 : 0;
                else
                {
                    double project = ProjectSize(scale, rate, hurdle);
                    size = (bool)packet["capped"] ? Math.Min(project, maximum) : Math.Min(Math.Max(.5, project), room);
                }
                if ((bool)packet["staffed"] && staff > 0) size = Math.Min(size, Math.Max(0, free) / staff);
                if (size < (whole ? 1 : .5)) return new JObject { ["why"] = "minimum_size" };
            }
            return new JObject { ["size"] = size };
        }

        static JObject Factor(string name, double value) => new JObject { ["factor"] = name, ["value"] = value };

        static JObject Nudge(JObject packet, double[] input)
        {
            int band = (int)packet["band"], boundary = 4 * (int)packet["count"];
            var types = (JArray)packet["types"];
            var proposals = new JArray();
            if (!Short(band))
            {
                int best = -1;
                double gap = 0, signal = 0;
                for (int i = 0; i < boundary; i += 4)
                {
                    int type = (int)input[i];
                    double distance = input[i + 1] - input[i + 2];
                    var t = types[type];
                    if (!(distance > 0 && distance <= .03 && input[i + 3] > 0 && (double)t[1] > 1)) continue;
                    if ((bool)t[2] || (bool)t[3] || (best >= 0 && distance >= gap)) continue;
                    best = type;
                    gap = distance;
                    signal = input[i + 3];
                }
                // Cost is tested only on the closest project. An expensive
                // winner falls through to licence fees, never another subsidy.
                if (best >= 0)
                {
                    double revenue = 0;
                    for (int i = boundary; i < input.Length; i += 2)
                        if ((int)input[i] == best) revenue += Math.Max(0, input[i + 1]);
                    double cost = .05 * revenue;
                    if (cost <= .05 * (double)packet["spend"])
                        proposals.Add(new JObject {
                            ["args"] = new JObject { ["kind"] = "subsidy", ["type"] = (string)types[best][0], ["on"] = true },
                            ["amount"] = .05,
                            ["because"] = new JArray(Factor("below_hurdle", gap), Factor("shortage", signal), Factor("cost_week", cost))
                        });
                }
            }
            if (band != 2)
            {
                var eligible = new SortedDictionary<string, double>(StringComparer.Ordinal);
                foreach (var site in packet["licences"])
                {
                    var type = types[(int)site[0]];
                    double weeks = (double)site[1];
                    if (weeks >= 26 && !(bool)type[2]) eligible[(string)type[0]] = weeks;
                }
                foreach (var entry in eligible)
                    proposals.Add(new JObject {
                        ["args"] = new JObject { ["kind"] = "licence", ["type"] = entry.Key, ["rate"] = .05, ["weeks"] = 52 },
                        ["amount"] = -.05,
                        ["because"] = new JArray(Factor("floor_weeks", entry.Value))
                    });
            }
            return new JObject { ["proposals"] = proposals };
        }
    }
}
