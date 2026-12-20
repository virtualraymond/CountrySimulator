using System;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static class ResearchOrders
    {
        const int Width = 4;

        static bool Enabled(JToken value) => value?.Type switch
        {
            null or JTokenType.Null => false,
            JTokenType.Boolean => (bool)value,
            JTokenType.Integer or JTokenType.Float => (double)value != 0,
            JTokenType.String => ((string)value).Length > 0,
            _ => true
        };

        public static JObject Run(JObject packet, GameTables tables)
        {
            string kind = (string)packet["kind"];
            var args = packet["args"] as JObject;
            JObject Reject(string code) => new JObject {
                ["alert"] = new JObject { ["kind"] = "command-rejected", ["command"] = kind, ["code"] = code }
            };
            int Nation(JToken id) => id?.Type == JTokenType.String ? tables["nations"].IndexOf((string)id) : -1;
            int Tech(JToken id)
            {
                if (id?.Type != JTokenType.String || !tables.Has("techs")) return -1;
                var rows = tables["techs"];
                int t = rows.IndexOf((string)id);
                if (t < 0) return -1;
                return (string)rows[t]["tier"] switch {
                    "I" or "II" or "III" or "IV" or "V" or "VI" => t,
                    _ => -1
                };
            }

            int n = Nation(packet["nation"]);
            if (n < 0) return Reject("unknown_nation");
            if (!(bool)packet["research"]) return Reject(kind == "researchQueue" ? "queue" : "research");
            var result = new JObject { ["n"] = n };
            switch (kind)
            {
                case "researchQueue":
                    if (!(args?["ids"] is JArray ids) || ids.Count > Width) return Reject("queue");
                    var known = (packet["known"]?.Type is null or JTokenType.Null ? null : (byte[])packet["known"]) ?? Array.Empty<byte>();
                    var queue = new int[Width];
                    for (int i = 0; i < Width; i++)
                    {
                        if (i >= ids.Count) { queue[i] = -1; continue; }
                        int t = Tech(ids[i]);
                        if (t < 0 || (t < known.Length && known[t] == 1)) return Reject("tech");
                        // Duplicate entries are allowed. Only commit the queue once all IDs pass.
                        queue[i] = t;
                    }
                    result["queue"] = new JArray(queue);
                    break;
                case "setResearchAuto":
                    result["auto"] = Enabled(args?["on"]) ? 1 : 0;
                    break;
                case "setAutoMethods":
                    bool on = Enabled(args?["on"]);
                    if (on || (bool)packet["hasAutoPM"]) result["autoPM"] = on ? 1 : 0;
                    break;
                case "buyLicence":
                    int tech = Tech(args?["tech"]);
                    if (tech < 0) return Reject("tech");
                    int seller = Nation(args?["seller"]);
                    if (seller < 0 || seller == n) return Reject("seller");
                    var mode = args?["mode"];
                    if (mode == null || mode.Type == JTokenType.Null) mode = "sum";
                    if (mode.Type != JTokenType.String || ((string)mode != "sum" && (string)mode != "royalty"))
                        return Reject("mode");
                    double seq = (double)packet["seq"];
                    result["order"] = new JObject {
                        ["nation"] = n, ["tech"] = tech, ["seller"] = seller, ["mode"] = mode, ["seq"] = seq
                    };
                    result["next"] = seq + 1;
                    break;
                default: throw new ArgumentException("Unsupported research order");
            }
            return result;
        }
    }
}
