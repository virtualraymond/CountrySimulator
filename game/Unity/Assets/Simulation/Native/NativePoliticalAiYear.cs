using System;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativePoliticalAi
    {
        static readonly string[] Groups = { "economic_system", "tariff", "monetary_standard", "banking", "working_hours", "combination", "poor_relief", "land_reform", "immigration", "education", "press", "public_spending", "factory_smoke", "franchise", "patents", "housing", "health_system", "bureaucracy", "church_and_state", "policing", "internal_security" };
        static readonly string[] Parties = { "millmasters", "squires", "devout", "leagues", "grange", "reform_clubs", "petty_bourgeoisie", "armed_forces" };
        static readonly Dictionary<string, string[]> Lean = new Dictionary<string, string[]>
        {
            ["merchant_admiralty"] = new[] { "economic_system.market_economy", "tariff.free_trade_0", "monetary_standard.gold_standard" },
            ["forge_kingdom"] = new[] { "economic_system.market_economy", "economic_system.mixed_economy", "tariff.protectionist_25" },
            ["granary_crown"] = new[] { "economic_system.traditional_order", "economic_system.market_economy", "land_reform.tenant_farmers" },
            ["planters_republic"] = new[] { "economic_system.market_economy", "land_reform.serfdom" },
            ["bullion_state"] = new[] { "monetary_standard.gold_standard", "banking.chartered_banks", "banking.central_bank" },
            ["lyceum_realm"] = new[] { "education.board_schools", "education.compulsory_schooling", "press.free_press" },
            ["frontier_union"] = new[] { "land_reform.homesteading", "immigration.open_door" },
            ["teeming_empire"] = new[] { "economic_system.traditional_order", "poor_relief.parish_relief" },
            ["counting_house_republic"] = new[] { "economic_system.market_economy", "monetary_standard.gold_standard", "banking.central_bank" },
        };

        static int[][] LawRows(NativeWorld w)
        {
            var rows = (JArray)w.Data["laws"]["rows"];
            return Groups.Select(group => Enumerable.Range(0, rows.Count)
                .Where(i => (string)rows[i]["group"] == group).OrderBy(i => (int?)rows[i]["order"] ?? 0).ToArray()).ToArray();
        }

        static int Year(Desk ctx)
        {
            var w = ctx.W;
            int n = ctx.N;
            var s = w.State;
            var packet = new JObject { ["n"] = n, ["cash"] = Read(w, s["nations"], "treasury", n) };
            if (s["politics"] is JObject p && w.Data["laws"]?["rows"]?.Any() == true)
            {
                var rows = LawRows(w);
                if (p["campaign"][n] is JObject c) packet["campaign"] = Concede(ctx, p, rows, c);
                else packet["laws"] = Proposals(ctx, p, rows);
            }
            if (s["diplo"] is JObject diplo) packet["diplo"] = Diplomacy(ctx, diplo);
            var result = YearDesk.Run(packet);
            foreach (var cmd in result["commands"])
                ctx.Queue((string)cmd["kind"], (JObject)cmd["args"], (string)cmd["act"], (JObject)cmd["reason"]);
            return (int)result["units"];
        }

        static JArray Slice(NativeWorld w, JObject p, int n, string key) =>
            new JArray(Enumerable.Range(n * Parties.Length, Parties.Length).Select(i => Read(w, p, key, i)));

        static JObject Proposals(Desk ctx, JObject p, int[][] rows)
        {
            int n = ctx.N;
            var w = ctx.W;
            int week = (int)w.State["week"];
            var options = new JArray();
            var laws = w.Data["laws"]["rows"];
            for (int lg = 0; lg < Groups.Length; lg++)
            {
                int cur = (int)Read(w, p, "law", n * Groups.Length + lg);
                for (int step = 0; step < rows[lg].Length; step++)
                {
                    if (cur == step) continue;
                    int row = rows[lg][step];
                    string id = (string)laws[row]["id"];
                    if (NativePolitics.RetryWeek(w, n, lg, step) > week + 1 ||
                        p["promises"].Any(x => (int)x["nation"] == n && (int)x["lg"] == lg && (int)x["step"] != step && (int)x["by"] > week) ||
                        !string.IsNullOrEmpty(NativePolitics.CampaignOpen(w, n, lg, step)) ||
                        (Read(w, w.State["nations"], "standard", n) == 3 && id.StartsWith("monetary_standard.", StringComparison.Ordinal)
                        && !NativePolitics.ReservesOk(w, n)))
                    {
                        options.Add(JValue.CreateNull());
                        continue;
                    }
                    var o = NativePolitics.Odds(w, n, lg, step);
                    options.Add(new JObject
                    {
                        ["row"] = row,
                        ["id"] = id,
                        ["group"] = Groups[lg],
                        ["current"] = cur >= 0 && cur < rows[lg].Length ? laws[rows[lg][cur]]["id"] : null,
                        ["window"] = NativePolitics.WindowOpen(w, n, lg),
                        ["votes"] = o["st"],
                        ["win"] = o["win"],
                        ["support"] = o["S"],
                        ["weeks"] = double.IsInfinity((double?)o["W"] ?? 0) ? null : o["W"]
                    });
                }
            }
            var d = ctx.Dials;
            return new JObject
            {
                ["options"] = options,
                ["lean"] = Lean.TryGetValue((string)d["arch"] ?? "", out var lean) ? new JArray(lean) : new JArray(),
                ["horizon"] = d["H"],
                ["hf"] = (double?)d["Hf"] ?? 1,
                ["low"] = Read(w, w.State["ai"], "bandLo", n),
                ["output"] = Read(w, p, "weekOutput", n),
                ["mult"] = Read(w, p, "campaignCostMult", n),
                ["ruling"] = Read(w, p, "ruling", n),
                ["clout"] = Slice(w, p, n, "clout"),
                ["mood"] = Slice(w, p, n, "mood"),
                ["demand"] = Slice(w, p, n, "demand")
            };
        }

        static JObject Concede(Desk ctx, JObject p, int[][] rows, JObject c)
        {
            if (c["lg"]?.Type != JTokenType.Integer || (c["conceded"] as JArray)?.Count > 0) return new JObject();
            int n = ctx.N, lg = (int)c["lg"], target = (int)c["target"];
            var w = ctx.W;
            var o = NativePolitics.Odds(w, n, lg, target, c);
            int g = (int)YearDesk.Run(new JObject
            {
                ["opponent"] = true,
                ["win"] = o["win"],
                ["votes"] = o["st"],
                ["patrons"] = c["patron"] as JArray ?? new JArray(),
                ["clout"] = Slice(w, p, n, "clout")
            })["opponent"];
            if (g < 0) return new JObject();
            var copy = (JObject)c.DeepClone();
            copy["conceded"] = new JArray(g);
            var next = NativePolitics.Odds(w, n, lg, target, copy);
            var promises = new JArray();
            for (int l = 0; l < Groups.Length; l++) if (l != lg)
                {
                    int step = (int)Read(w, p, "law", n * Groups.Length + l);
                    if (step < 0 || step >= rows[l].Length) continue;
                    var law = w.Data["laws"]["rows"][rows[l][step]];
                    promises.Add(new JArray(Groups[l], law["id"], (int?)law["stances"]?[Parties[g]] ?? 0));
                }
            return new JObject { ["promises"] = promises, ["group"] = Parties[g], ["before"] = o["win"], ["after"] = next["win"] };
        }

        static JObject Diplomacy(Desk ctx, JObject d)
        {
            int n = ctx.N;
            var w = ctx.W;
            var s = w.State;
            int count = (int)s["dims"]["nNations"], goods = (int)s["dims"]["nGoods"];
            int player = (int?)s["ai"]["difficulty"] == 2 ? (int?)(s["setup"] as JObject)?["player"] ?? -1 : -1;
            var book = (s["trade"] as JObject)?["book"] as JObject;
            var flows = new List<double>();
            var partners = new JArray();
            void Values(int buyer, int seller)
            {
                int start = (buyer * count + seller) * goods;
                for (int g = 0; g < goods; g++) flows.Add(Read(w, book, "year", start + g));
            }
            bool embassies = d["embassy"] is JObject;
            for (int m = 0; m < count; m++)
            {
                int i = n * count + m;
                bool embassy = Read(w, d, "embassy", i) != 0, open = false;
                string proposal = null;
                if (m != n && m != (int?)d["hegemon"])
                {
                    double rel = Read(w, d, "rel", i);
                    string kind = rel >= 40 ? "pact" : rel >= 20 ? "treaty" : null;
                    if (kind != null && string.IsNullOrEmpty(NativeDiplomacy.CheckPropose(w, n, m, kind))) proposal = kind;
                    if (embassies && kind == null && NativeDiplomacy.CheckPropose(w, n, m, "treaty") == "relations"
                        && string.IsNullOrEmpty(NativeDiplomacy.CheckEmbassy(w, n, m))) open = true;
                }
                partners.Add(new JObject
                {
                    ["id"] = w.Data["nations"]["rows"][m]["id"],
                    ["level"] = Read(w, d, "agree", i),
                    ["tariff"] = Read(w, s["nations"], "tariffLevel", m),
                    ["proposal"] = proposal,
                    ["open"] = open,
                    ["embassy"] = embassy,
                    ["goodwill"] = embassy ? NativeDiplomacy.GoodwillOf(w, n, m) : 0
                });
                Values(m, n);
                Values(n, m);
                if (player >= 0) Values(m, player);
            }
            double par = Read(w, s["nations"], "par", n);
            return new JObject
            {
                ["partners"] = partners,
                ["player"] = player,
                ["goods"] = goods,
                ["flows"] = Pack(flows),
                ["appetite"] = ctx.Dials["pacts"],
                ["revenue"] = Read(w, s["nations"], "revenueYear", n),
                ["par"] = par == 0 ? 1 : par,
                ["cost"] = embassies ? (double?)NativeDiplomacy.EmbassyCost(w, n) : null,
                ["recall"] = true,
                ["improve"] = true
            };
        }
    }
}
