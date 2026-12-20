using System;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static class InstitutionOrders
    {
        static bool IsNumber(JToken value) =>
            value?.Type == JTokenType.Integer || value?.Type == JTokenType.Float;

        public static JObject Run(JObject packet, GameTables tables)
        {
            var result = new JObject();
            string kind = (string)packet["kind"];
            JObject Reject(string code)
            {
                result["alert"] = new JObject { ["kind"] = "command-rejected", ["command"] = kind, ["code"] = code };
                return result;
            }
            var nations = tables["nations"];
            int target = packet["nation"]?.Type == JTokenType.String ? nations.IndexOf((string)packet["nation"]) : -1;
            if (target < 0) return Reject("unknown_nation");

            var laws = packet["laws"].ToObject<int[]>();
            byte[] tech = packet["tech"] != null && tables.Has("techs")
                ? (packet["tech"]?.Type is null or JTokenType.Null ? null : (byte[])packet["tech"]) : null;
            var add = packet["add"]?.ToObject<int[]>();
            int Cap(int n)
            {
                int law = laws[n];
                bool security = kind == "set_police" || kind == "set_home_affairs";
                if (law == 0 || (!security && law < 0)) return 0;
                if (add == null) return 5;
                int cap = kind == "set_police" && law >= 2 ? 2 : 0;
                for (int i = 0; i < add.Length; i++)
                    if (tech == null || tech[n * add.Length + i] == 1) cap += add[i];
                return Math.Max(1, Math.Min(5, cap));
            }

            int max = Cap(target);
            double requested = IsNumber(packet["level"]) ? (double)packet["level"] : double.NaN;
            bool valid = requested == Math.Truncate(requested) && requested >= (max > 0 ? 1 : 0) && requested <= max;
            var changes = new JArray();
            if (kind == "set_police" || kind == "set_home_affairs")
            {
                // Security validates before creating the service and only syncs its owner.
                if (!valid) return Reject("range");
                changes.Add(new JArray(target, requested, max == 0));
                result["changes"] = changes;
                return result;
            }

            // The other four state readers initialize or synchronize every nation
            // even on rejected levels. Existing sizes persist while the law is active.
            string field = kind switch {
                "set_schools" => "schools", "set_workplace_safety" => "workplace",
                "set_health" => "healthSystem", "set_social_security" => "socialSecurity",
                _ => throw new ArgumentException("Unsupported institution order")
            };
            var previous = packet["levels"] as JArray;
            var levels = new JArray();
            for (int n = 0; n < nations.Count; n++)
            {
                int hi = n == target ? max : Cap(n), lo = hi == 0 ? 0 : 1;
                if (previous == null)
                {
                    var given = tables.Find("startNations", (string)nations[n]["id"])?[field];
                    double start = IsNumber(given) ? (double)given : field == "socialSecurity" ? 2 : lo;
                    levels.Add(Math.Max(lo, Math.Min(hi, start)));
                }
                else
                {
                    double prior = (double?)previous[n] ?? 0;
                    double next = valid && n == target ? requested : Math.Max(lo, Math.Min(hi, prior));
                    if (hi == 0 || next != prior) changes.Add(new JArray(n, next, hi == 0));
                }
            }
            if (previous == null)
            {
                var sizes = levels.DeepClone();
                if (valid) levels[target] = requested;
                result["init"] = new JObject { ["level"] = levels, ["size"] = sizes };
            }
            else result["changes"] = changes;
            return valid ? result : Reject("range");
        }
    }
}
