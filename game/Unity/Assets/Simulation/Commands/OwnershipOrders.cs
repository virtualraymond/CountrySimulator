using System;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static class OwnershipOrders
    {
        sealed class Owner
        {
            public int Id;
            public double Levels, Gross, Pay;
            public double? Relation;
        }

        static JObject Balance(double lv, double cash, double book) =>
            new JObject { ["lv"] = lv, ["cash"] = cash, ["book"] = book };

        static JObject Factor(string name, double value) => new JObject { ["factor"] = name, ["value"] = value };

        public static JObject Run(JObject p, GameTables tables)
        {
            string kind = (string)p["kind"];
            JObject Reject(string code) => new JObject {
                ["alert"] = new JObject { ["kind"] = "command-rejected", ["command"] = kind, ["code"] = code }
            };
            if (!(bool)p["fiscal"]) return Reject("no_fiscal");
            int n = p["nation"]?.Type == JTokenType.String ? tables["nations"].IndexOf((string)p["nation"]) : -1;
            if (n < 0) return Reject("unknown_nation");
            if (!(bool)p["found"]) return Reject("unknown_building");
            if ((bool)p["plot"] || (int?)p["host"] != n) return Reject("not_own_building");

            var normalize = new JObject { ["normalize"] = true };
            if (kind == "buy_held")
            {
                if (p["held"] == null) return normalize;
                if (!(bool)p["held"] || (bool)p["closed"]) return Reject("not_for_sale");
                if (!(bool)p["open"]) return Reject("locked");
                if (!(bool)p["allowed"]) return Reject("law");
                double price = (double)p["price"];
                if (!(price > 0)) return Reject("not_for_sale");
                if (!((double)p["treasury"] >= price)) return Reject("no_funds");
                return new JObject { ["price"] = price };
            }
            if (kind != "nationalize") throw new ArgumentException("Unsupported ownership order: " + kind);
            int econ = (int)p["econ"];
            var rules = p["rules"];
            bool paid = (bool)p["paid"];
            if (econ < 0 || econ >= ((JArray)rules["ALLOWED"]).Count || (int)rules["ALLOWED"][econ] == 0) return Reject("law");
            if (!paid && (int)rules["UNPAID"][econ] == 0) return Reject("unpaid_law");
            var row = tables.Find("buildings", (string)p["type"]);
            if ((bool)p["closed"] || (bool)p["merged"] || (bool)p["fixed"] || ((bool?)row?["public"] ?? false))
                return Reject("nothing");
            if (!(p["shares"] is JArray shares)) return normalize;

            var filter = p["owner"];
            bool Selected(JToken share) => filter == null || filter.Type == JTokenType.Null ||
                ((filter.Type == JTokenType.Integer || filter.Type == JTokenType.Float) && (double)filter == (int)share["id"]);
            // Stable ordering keeps the browser's tie break for split holdings.
            var candidates = Enumerable.Range(0,shares.Count)
                .Where(i => (bool)shares[i]["private"] && !(bool)shares[i]["held"] && (double)shares[i]["lv"] > 0 && Selected(shares[i]))
                .OrderBy(i => ((JArray)shares[i]["loans"]).Count > 0)
                .ThenByDescending(i => (double)shares[i]["lv"]).ThenBy(i => (int)shares[i]["id"]).ToList();
            if (candidates.Count == 0) return Reject("nothing");
            double left = Math.Floor((double?)p["levels"] ?? double.PositiveInfinity);
            if (!(left >= 1)) return Reject("range");

            int target = -1;
            for (int i = 0; i < shares.Count; i++)
                if ((bool)shares[i]["treasury"] && !(bool)shares[i]["held"] && (int)shares[i]["id"] == n)
                { target = i; break; }
            double lv = target < 0 ? 0 : (double)shares[target]["lv"];
            double cash = target < 0 ? 0 : (double)shares[target]["cash"];
            double book = target < 0 ? 0 : (double)shares[target]["book"];
            var owners = new List<Owner>();
            var edits = new JArray();
            foreach (int index in candidates)
            {
                if (left <= 0) break;
                var s = shares[index];
                int id = (int)s["id"];
                var owner = owners.Find(x => x.Id == id);
                if (owner == null)
                {
                    owner = new Owner { Id = id, Relation = (double?)s["relation"] };
                    owners.Add(owner);
                }
                double levels = (double)s["lv"], k = Math.Min(left, levels);
                double mult = (1 + (double)rules["COST_MULT"][econ]) * (1 + (double)s["cut"]);
                double price = paid ? (double)p["base"] * mult : 0;
                double debt = 0;
                if (k == levels)
                    foreach (JToken loan in s["loans"]) debt += (double)loan[0] + (double)loan[1];
                owner.Levels += k;
                owner.Gross += k * price;
                owner.Pay += Math.Max(0, k * price - debt);
                left -= k;

                double fraction = k / levels;
                double c = (double)s["cash"] * fraction, bk = (double)s["book"] * fraction;
                edits.Add(new JObject {
                    ["index"] = index, ["remove"] = k == levels,
                    ["balance"] = Balance(levels-k,(double)s["cash"]-c,(double)s["book"]-bk)
                });
                lv += k; cash += c; book += bk;
            }
            double total = 0;
            foreach (var owner in owners) total += owner.Pay;
            if (total > 0 && !((double)p["treasury"] >= total)) return Reject("no_funds");
            double domestic = owners.Find(x => x.Id == n)?.Levels ?? 0;
            double penalty = paid ? 1 : (double)rules["UNPAID_MULT"];
            double radicalMult = penalty * (1 + (double)rules["RAD_MULT"][econ]);
            var payouts = new JArray();
            foreach (var o in owners)
            {
                double rad = (double)rules["RAD_PER_LEVEL"] * Math.Min(o.Levels, (double)rules["RAD_MAX_LEVELS"]) * radicalMult;
                var entry = new JObject {
                    ["m"] = o.Id, ["pay"] = o.Pay, ["pool"] = o.Pay * (double)rules["RETURN"][econ], ["rad"] = rad,
                    ["reason"] = new JObject {
                        ["kind"] = "invest", ["actor"] = new JObject { ["type"] = "nation", ["id"] = p["nation"] },
                        ["act"] = paid ? "nationalized" : "nationalized_unpaid",
                        ["target"] = new JObject { ["type"] = "building", ["id"] = p["type"] },
                        ["where"] = new JObject { ["state"] = p["state"] }, ["amount"] = o.Pay,
                        ["because"] = new JArray(Factor("levels",o.Levels), Factor("owners",o.Id),
                            Factor("debt_taken",o.Gross-o.Pay), Factor("radicals",rad), Factor("econ",econ))
                    }
                };
                if (o.Id != n && o.Relation.HasValue)
                    entry["relation"] = Math.Max(-100, Math.Min(100, o.Relation.Value + (double)rules["REL_PER_LEVEL"] * o.Levels * penalty));
                payouts.Add(entry);
            }
            return new JObject {
                ["target"] = target, ["balance"] = Balance(lv,cash,book), ["edits"] = edits,
                ["domestic"] = domestic, ["bought"] = Math.Min(domestic,(double)p["founding"]), ["owners"] = payouts
            };
        }
    }
}
