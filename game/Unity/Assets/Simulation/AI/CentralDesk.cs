using System;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static class CentralDesk
    {
        static double Clamp(double x, double lo, double hi) => x < lo ? lo : x > hi ? hi : x;

        public static double RateTarget(double rise, double growth, double jobless, double shift, double goldLoss)
        {
            double boom = Clamp((growth - .05) / .10, -1, 1);
            return Clamp(.04 + 1.5 * (rise - .01) + .5 * boom * .01 - .5 * (jobless - .06)
                + shift + .1 * goldLoss, .02, .10);
        }

        static JObject Factor(string factor, double value) =>
            new JObject { ["factor"] = factor, ["value"] = value };

        public static JObject Run(JObject packet)
        {
            var effects = new JArray();
            var result = new JObject { ["units"] = 1, ["effects"] = effects };
            if (!(bool)packet["enabled"]) return result;
            double Input(string key, int i)
            {
                var o = (packet["overrides"] as JObject)?[key];
                return o?.Type == JTokenType.Float || o?.Type == JTokenType.Integer ? (double)o : (double)packet["q"][i];
            }
            double rise = Input("priceRise", 0), growth = Input("lendGrowth", 1), jobless = Input("jobless", 2);
            double loss = (bool)packet["gold"] ? Input("goldLost", 3) : 0;
            double shift = (double)packet["r"];
            double target = RateTarget(rise, growth, jobless, shift, loss);
            double gap = Math.Abs(target - (double)packet["rateTarget"]);
            if (gap >= .0025 - 1e-12 || (((int)packet["manual"] & 1) == 0 && gap > 1e-12))
                effects.Add(new JObject {
                    ["act"] = "rate_target", ["command"] = "setBankRate", ["args"] = new JObject { ["rate"] = target },
                    ["amount"] = target, ["because"] = new JArray(Factor("price_rise", rise), Factor("lend_growth", growth),
                        Factor("jobless", jobless), Factor("gold_lost", loss), Factor("stance", shift))
                });
            int weeks = (int)packet["stuckWeeks"];
            if (weeks >= 52 && (int)packet["stuck"] == 0)
                effects.Add(new JObject { ["act"] = "rate_stuck", ["amount"] = packet["rate"],
                    ["because"] = new JArray(Factor("weeks", weeks)) });

            int month = (int)packet["year"] * 12 + (int)packet["month"] - ((bool)packet["monthEnd"] ? 0 : 1);
            if (month <= (int)packet["limMonth"]) return result;
            // Even a country without T-44 records the month before checking the tool.
            effects.Add(new JObject { ["month"] = month });
            if (!(bool)packet["limit"]) return result;
            bool recent = (int)packet["failures"] > 0 && (int)packet["noFailUntil"] - 104 > (int)packet["week"] - 520;
            bool guardian = (string)packet["stance"] == "guardian" || recent;
            double desired = guardian ? growth > .10 ? 1.5 : 1.25 : 1;
            double f = (double)packet["factor"];
            double next = Clamp(f + Clamp(desired - f, -.03, .03), .75, 1.75);
            if (Math.Abs(next - f) > 1e-9)
                effects.Add(new JObject {
                    ["act"] = "limit", ["command"] = "setLendingLimit", ["args"] = new JObject { ["factor"] = next },
                    ["amount"] = next, ["because"] = new JArray(Factor("target", desired), Factor("lend_growth", growth),
                        Factor("failed_recently", recent ? 1 : 0))
                });
            return result;
        }
    }
}
