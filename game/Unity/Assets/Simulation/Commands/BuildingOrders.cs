using System;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static class BuildingOrders
    {
        static string Id(JToken token) => token?.Type == JTokenType.String ? (string)token : null;

        static string Canonical(JObject parts, JArray groups, GameTables tables)
        {
            string id = (string)parts["technique"];
            foreach (var group in groups)
            {
                var step = tables.Find("methodsteps", Id(parts[(string)group]));
                if ((int?)step?["step"] > 0) id += "+" + (string)step["id"];
            }
            return id;
        }

        // A single step or technique replaces its own slot. Alias IDs and
        // explicit mixes replace the entire selection, including default slots.
        internal static string Replace(JObject packet, GameTables tables, out bool same)
        {
            same = false;
            string method = Id(packet["method"]);
            if (method == null || !(packet["current"] is JObject current)) return null;
            var groups = (JArray)packet["groups"];
            var step = tables.Find("methodsteps", method);
            string group = (string)step?["group"];
            JObject parts;
            if (method.Contains("+") || group == "alias")
            {
                parts = packet["parts"] as JObject;
                if (parts == null || (string)parts["type"] != (string)current["type"]) return null;
            }
            else
            {
                parts = (JObject)current.DeepClone();
                if (step != null && group != "retired")
                {
                    if ((string)step["building"] != (string)current["type"]) return null;
                    parts[group] = method;
                }
                else if (tables.Find("methods", method) != null) parts["technique"] = method;
                else return null;
            }
            string target = Canonical(parts, groups, tables);
            same = Canonical(current, groups, tables) == target;
            return target;
        }

        public static JObject Run(JObject packet, GameTables tables)
        {
            string kind = (string)packet["kind"];
            JObject Reject(string code) => new JObject {
                ["alert"] = new JObject { ["kind"] = "command-rejected", ["command"] = kind, ["code"] = code }
            };
            if (kind == "set_method" && packet["target"] != null)
            {
                string locked = Id(packet["lock"]);
                if (locked != null) return Reject(locked == "gate" ? "gate_locked" : locked == "river" ? "no_river" : "method_locked");
                if ((bool)packet["busy"]) return Reject("retooling");
                return new JObject { ["action"] = "switch", ["method"] = packet["target"] };
            }

            string nation = Id(packet["nation"]);
            int n = nation == null ? -1 : tables["nations"].IndexOf(nation);
            if (n < 0) return Reject("unknown_nation");
            if ((int)packet["b"] < 0) return Reject("unknown_building");
            if ((int?)packet["host"] != n || (bool)packet["plot"]) return Reject("not_own_building");
            if (kind == "set_method")
            {
                if ((bool)packet["bankHeld"]) return Reject("bank_holds");
                string target = Replace(packet, tables, out bool same);
                if (target == null) return Reject("unknown_method");
                if (same) return Reject("same_method");
                return new JObject { ["check"] = target };
            }

            if ((bool)packet["closed"]) return Reject("closed");
            if (kind == "downsize" && (bool)packet["bankHeld"]) return Reject("bank_holds");
            string type = Id(packet["type"]);
            if (type == "trade_centre" || type == "school") return Reject("fixed");
            string op = Id(packet["op"]);
            if (kind == "set_idle" && op != "idle" && op != "open") return Reject("bad_op");
            bool stateOwned = (bool?)tables.Find("buildings", type)?["public"] == true || (int?)packet["ownerType"] == 4;
            if (!stateOwned && (int?)packet["econ"] != 3) return Reject("private_owners_choose");
            if (kind == "downsize")
            {
                if (!((double?)packet["levels"] >= 2)) return Reject("last_level");
                return new JObject { ["action"] = "downsize" };
            }
            double capacity = Math.Max(0, (double?)packet["capacity"] ?? 0);
            double idle = (bool)packet["mothballed"] ? capacity :
                Math.Min(capacity, Math.Max(0, (double?)packet["moth"] ?? 0));
            if (op == "idle" && !(capacity - idle > 0)) return Reject("nothing_open");
            if (op == "open" && !(idle > 0)) return Reject("nothing_idle");
            return new JObject { ["action"] = op };
        }
    }
}
