using System;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static class CrisisDesk
    {
        static JObject Panic(JObject p)
        {
            double capital = (double)p["capital"], deposits = (double)p["deposits"];
            double treasury = (double)p["treasury"], owners = (double)p["owners"];
            double stressed = capital < 0 ? capital : -Math.Max(0, (double)p["loss"]);
            double d = Math.Max(0, deposits);
            double need = stressed < 0 ? (.016 * d - stressed) / (1 + .016) : 0;
            double recap = Math.Min(need, Math.Min(Math.Max(0, owners), d));
            double hole = need - recap;
            double cut = Math.Min(hole, .30 * Math.Min(d - recap, Math.Max(0, deposits - recap)));
            double fail = 1.05 * cut;
            double? bailout = (int)p["banking"] >= 2 ? hole * (1 + (treasury < hole ? .2 : 0)) : (double?)null;
            double? lend = (bool)p["lolr"] && capital > 0 ? .9 * fail : (double?)null;
            string preferred = (string)p["crisis"];
            if (preferred == "lend_then_suspend") preferred = "lend";

            string card = null;
            double low = double.PositiveInfinity;
            double? preference = null;
            void Consider(string id, double? cost)
            {
                if (!cost.HasValue) return;
                if (id == preferred) preference = cost;
                if (cost.Value < low) { card = id; low = cost.Value; }
            }
            Consider("lend", lend);
            Consider("bailout", bailout);
            Consider("fail", fail);
            if (preference <= 1.10 * low) { card = preferred; low = preference.Value; }
            return new JObject { ["card"] = card, ["amount"] = low, ["preferred"] = preferred,
                ["hole"] = hole, ["fail"] = fail, ["bailout"] = bailout, ["lend"] = lend };
        }

        static string Enact(JArray options)
        {
            var open = options.Where(x => (bool)x["open"]).ToArray();
            bool avoidLoss = open.Any(x => !(bool)x["loss"]);
            JToken best = null;
            foreach (var option in open)
            {
                if (avoidLoss && (bool)option["loss"]) continue;
                if (best == null || (double)option["win"] > (double)best["win"] + 1e-12) best = option;
            }
            return (string)best?["id"];
        }

        static string Choice(JObject p)
        {
            if (p["options"] is JArray options) return Enact(options);
            if ((string)p["event"] == "P5_DEFAULT")
            {
                int week = (int)p["week"];
                int count = p["defaults"].Count(x => ((string)x["kind"] == "partial" || (string)x["kind"] == "full")
                    && (int)x["week"] > week - 520 && (int)x["week"] <= week);
                string arch = (string)p["arch"];
                return count >= 2 || arch == "counting_house_republic" || arch == "bullion_state" ? "C" : "B";
            }
            double output = (double)p["output"], revenue = (double)p["revenue"];
            double debt = (double)p["debt"], interest = (double)p["interest"], ceiling = (double)p["ceiling"];
            if ((string)p["event"] == "M07")
            {
                if ((bool)p["rateTool"]) return "A";
                double face = .10 * (double)p["deposits"];
                double rate = ((double)p["bankRate"] + (double)p["premium"]) * (double)p["mult"];
                return output > 0 && revenue > 0 && (debt + face) / output <= .7
                    && (interest + face * rate) / revenue <= ceiling ? "B" : "C";
            }
            bool over = (output > 0 && debt / output > .8) || (revenue > 0 && interest / revenue > ceiling);
            if (!over || (int)p["band"] != -2) return "reschedule";
            return p["defaults"].Any(x => (string)x["kind"] == "partial" &&
                (int)p["week"] - (int)x["week"] < 520) ? "full" : "partial";
        }

        public static JObject Run(JObject packet)
        {
            if (packet["event"] != null) return new JObject { ["choice"] = Choice(packet) };
            var result = new JObject { ["units"] = 0 };
            if (packet["panic"] is JObject bank)
            {
                result["panic"] = Panic(bank);
                result["units"] = 3;
            }
            if (packet["gold"] is JObject gold)
            {
                int month = (int)gold["year"] * 12 + (int)gold["month"] - ((bool)gold["end"] ? 0 : 1);
                double previous = (double)gold["ring"][((month - 3) % 4 + 4) % 4];
                double total = (double)gold["bank"] + (double)gold["central"];
                double lost = previous > 0 ? Math.Max(0, 1 - total / previous) : 0;
                if (lost > .30) result["suspend"] = lost;
            }
            return result;
        }
    }
}
