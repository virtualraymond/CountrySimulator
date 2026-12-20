using System;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static class BlocOrders
    {
        static string Id(JToken v) => v?.Type == JTokenType.String ? (string)v : null;

        public static JObject Run(JObject p, GameTables tables)
        {
            string kind = (string)p["kind"];
            int week = (int)p["week"];
            JObject Reject(string code) => new JObject { ["alert"] = new JObject {
                ["kind"] = "command-rejected", ["command"] = kind, ["code"] = code } };
            var result = new JObject { ["kind"] = kind };
            if (p["observe"] != null)
            {
                result["n"] = p["n"];
                if (p["t"] != null) result["t"] = p["t"];
                if ((string)p["observe"] == "leverage")
                {
                    double top = (double)p["resistance"];
                    foreach (double rival in p["rivals"].Values<double>()) top = Math.Max(top, rival);
                    double advantage = (double)p["influence"] - top;
                    if (kind == "leaveBloc" ? advantage > 30 : advantage < 200) return Reject("leverage");
                    if (kind == "inviteToBloc" && p["declined"].Values<int>().Any(w => week - w < 104))
                        return Reject("declined");
                }
                else
                {
                    if (kind == "imposeAnswer")
                    {
                        if ((int)p["retry"] > week) return Reject("locked");
                        result["choice"] = "enact";
                    }
                    if (!(bool)p["open"]) return Reject("gate");
                }
                return result;
            }

            var nations = tables["nations"];
            int Nation(JToken id) => Id(id) == null ? -1 : nations.IndexOf((string)id);
            bool Unorganized(int i) => (bool?)nations[i]["playable"] == false || (string)nations[i]["id"] == "unclaimed";
            int n = Nation(p["nation"]);
            if (n < 0) return Reject("unknown_nation");
            if (!(bool)p["politics"]) return Reject("politics");
            result["n"] = n;
            var args = p["args"] as JObject;
            JToken Membership(int i) => p["blocs"].FirstOrDefault(b => b["members"].Values<int>().Contains(i));
            JToken Led(int i) => p["blocs"].FirstOrDefault(b => (int)b["leader"] == i);
            JObject Leverage(int leader, int member)
            {
                result["observe"] = "leverage";
                result["leader"] = leader;
                result["member"] = member;
                return result;
            }

            if (kind == "formBloc")
            {
                if (Unorganized(n)) return Reject("decentralized");
                if (Membership(n) != null) return Reject("in_bloc");
                if ((int)p["rank"] < 6) return Reject("minor");
                if (week - (int)p["last"] < 104) return Reject("cooldown");
                return result;
            }
            if (kind == "leaveBloc")
            {
                var bloc = Membership(n);
                if (bloc == null) return Reject("not_member");
                int leader = (int)bloc["leader"];
                if (leader == n) return result;
                if (week - ((int?)p["joined"] ?? -1000000000) < 26) return Reject("cooldown");
                return Leverage(leader, n);
            }
            if (kind == "imposeAnswer")
            {
                var demand = p["demand"];
                if ((string)demand?["stage"] != "open") return Reject("none");
                string choice = Id(args?["choice"]);
                if (choice == "refuse") { result["choice"] = choice; return result; }
                if (choice != "enact") return Reject("bad_args");
                var campaign = p["campaign"];
                if (campaign != null && JToken.DeepEquals(campaign["lg"], demand["lg"]) &&
                    JToken.DeepEquals(campaign["target"], demand["step"])) return Reject("enacting");
                result["observe"] = "answer";
                return result;
            }
            if (kind == "adoptPrinciple" || kind == "changePrinciple")
            {
                bool adopt = kind == "adoptPrinciple";
                string group = Id(args?["group"]);
                JToken replacement = adopt ? null : args?["into"];
                string into = Id(replacement);
                if (group == null || (replacement != null && replacement.Type != JTokenType.Null && into == null))
                    return Reject("bad_args");
                if (Led(n) == null) return Reject("not_leader");
                bool Known(string key) => p["groups"].Values<string>().Contains(key);
                if (!Known(group) || (into != null && !Known(into))) return Reject("unknown");
                var levels = (JObject)p["levels"];
                int held = (int?)levels[group] ?? 0;
                double mandates = (double?)p["mandates"] ?? 0;
                bool closed = (int?)p["immigration"] == 0;
                result["group"] = group;
                if (adopt)
                {
                    if (group == "market_unification") return Reject("identity");
                    if (held >= 3) return Reject("maxed");
                    if (held == 0 && levels.Properties().Count(x => (int)x.Value > 0) >= 4) return Reject("too_many");
                    bool free = held == 0 && ((int?)p["free"] ?? 0) > 0;
                    if (held == 0 && !free && week - ((int?)p["last"] ?? -1000000000) < 13) return Reject("cooldown");
                    if (group == "freedom_of_movement" && closed) return Reject("closed_borders");
                    if (!free && !(mandates > 0)) return Reject("mandates");
                }
                else
                {
                    if (held == 0) return Reject("not_held");
                    if (into != null && (int?)levels[into] > 0) return Reject("held");
                    if (week - ((int?)(p["picked"] as JObject)?[group] ?? -1000000000) < 13) return Reject("cooldown");
                    if (into == "market_unification") return Reject("identity");
                    if (into == "freedom_of_movement" && closed) return Reject("closed_borders");
                    if (mandates < 1) return Reject("mandates");
                    result["into"] = into;
                }
                return result;
            }

            int t = Nation(args?[kind == "askToJoin" ? "leader" : "target"]);
            if (t < 0) return Reject("bad_args");
            if (n == t) return Reject("self");
            result["t"] = t;
            if (kind == "imposeLaw")
            {
                if ((int?)Membership(t)?["leader"] != n || (int?)p["union"] != n) return Reject("not_leader");
                if (!((double)p["right"] > 0)) return Reject("principle");
                if ((int)p["step"] == (int)p["other"]) return Reject("same_law");
                if ((bool)p["pending"]) return Reject("pending");
                if ((int)p["until"] > week) return Reject("cooldown");
                result["observe"] = "law";
                result["step"] = p["step"];
                return result;
            }
            bool invite = kind == "inviteToBloc";
            int l = invite ? n : t, m = invite ? t : n;
            if (Unorganized(l) || Unorganized(m)) return Reject("decentralized");
            var led = Led(l);
            if (led == null) return Reject("not_leader");
            if (led["members"].Values<int>().Contains(m)) return Reject("member");
            double own = (double)p["own"], other = (double)p["other"];
            if (!(invite ? own > other : other > own)) return Reject("gdp");
            return Leverage(l, m);
        }
    }
}
