using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    // Decide one demand at a time. Shared command hooks may mutate the next
    // target, and each successful implementation skips its refusal draw.
    public static class Impositions
    {
        static JObject Action(string act) => new JObject { ["act"] = act };

        public static JObject Run(JObject packet)
        {
            if (packet["roll"] != null)
            {
                var result = (double)packet["roll"] * 100 < (int)packet["threshold"];
                if (result) return Action((string)packet["choice"]);
                return Refuse((int)packet["remaining"]);
            }

            if (packet["chance"] != null)
            {
                double chance = (double)packet["chance"];
                int implement = 0, refuse = (bool)packet["enacting"] ? -25 : -10;
                var steps = (JArray)packet["steps"];
                if ((bool)packet["eligible"])
                    for (int i = 0; i < steps.Count; i++)
                        if (chance > (double)steps[i]) implement += 10 * (i + 1);
                foreach (int step in packet["ages"].Values<int>())
                    if ((int)packet["age"] > step) refuse += 10;
                if (implement <= 0) return Refuse(refuse);
                return Draw("enact", implement, refuse);
            }

            if ((int)packet["law"] == (int)packet["step"])
                return new JObject { ["act"]="impose_done", ["until"]=(int)packet["week"] + 260 };
            if ((bool)packet["lost"])
                return new JObject { ["act"]="impose_ended", ["cancel"]=packet["enacting"] };
            return Action((string)packet["stage"] == "open" && !(bool)packet["human"] ? "buttons" : "skip");
        }

        static JObject Refuse(int threshold) => threshold > 0 ? Draw("refuse", threshold, 0) : Action("skip");

        static JObject Draw(string choice, int threshold, int remaining) => new JObject {
            ["act"]="draw", ["choice"]=choice, ["threshold"]=threshold, ["remaining"]=remaining
        };
    }
}
