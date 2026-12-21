using System;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    // Opening fiscal orders. Only accepted changes are applied to the live world.
    public static class WorksPolicies
    {
        static bool InRange(JToken value, double max)
        {
            if (value?.Type != JTokenType.Float && value?.Type != JTokenType.Integer) return false;
            double x = (double)value;
            return x >= 0 && x <= max;
        }

        public static JObject Run(JObject packet, GameTables tables)
        {
            var result = new JObject();
            string kind = (string)packet["kind"];
            JObject Reject(string code) => new JObject {
                ["alert"] = new JObject { ["kind"] = "command-rejected", ["command"] = kind, ["code"] = code }
            };
            int on = (bool)packet["on"] ? 1 : 0;
            // The debug switch is global and is available without a fiscal model.
            if (kind == "set_private_ban")
            {
                if ((bool)packet["invest"]) result["banPrivate"] = on;
                return result;
            }
            if (!(bool)packet["fiscal"]) return Reject("no_fiscal");
            var id = packet["nation"];
            int n = id?.Type == JTokenType.String ? tables["nations"].IndexOf((string)id) : -1;
            if (n < 0) return Reject("unknown_nation");
            result["n"] = n;
            switch (kind)
            {
                case "set_works_pause":
                    result["worksPaused"] = (bool)packet["paused"] ? 1 : 0;
                    break;
                case "set_works_autopause":
                    result["worksAutoPause"] = on;
                    int previous = (int)packet["previous"];
                    if (previous == 1) break;
                    bool stop = on == 1 && (double)packet["treasury"] <= 0;
                    result["worksPaused"] = stop ? 2 : 0;
                    if (stop && previous != 2)
                        result["reason"] = new JObject {
                            ["kind"] = "budget",
                            ["actor"] = new JObject { ["type"] = "nation", ["id"] = tables["nations"][n]["id"] },
                            ["act"] = "works_autopause", ["amount"] = packet["treasury"]
                        };
                    break;
                case "set_works":
                    var level = packet["level"];
                    if (level != null)
                    {
                        var caps = (JArray)packet["caps"];
                        int step = (int)packet["spending"];
                        if (!InRange(level, (double)caps[step >= 0 && step < caps.Count ? step : 0])) return Reject("cap");
                        result["level"] = level;
                    }
                    if (on == 1 && (bool)packet["forced"]) return Reject("forced");
                    result["works"] = on;
                    break;
                case "set_auto_budget":
                case "set_auto_build":
                    if (!(bool)packet["ai"]) return Reject("no_ai");
                    string field = kind == "set_auto_budget" ? "autoBudget" : "autoBuild";
                    if (on == 1 || (bool)packet[field]) result[field] =
                        field=="autoBuild" && on==1 && (bool?)packet["args"]?["transportOnly"]==true ? 2 : on;
                    break;
                case "set_repay":
                    var keep = packet["keep"];
                    if (!InRange(packet["pace"], (double)packet["paceMax"]) ||
                        (keep != null && !InRange(keep, double.MaxValue))) return Reject("range");
                    result["pace"] = packet["pace"];
                    result["keep"] = keep ?? packet["bufferWeeks"];
                    break;
                default:
                    throw new ArgumentException("Unsupported works policy: " + kind);
            }
            return result;
        }
    }
}
