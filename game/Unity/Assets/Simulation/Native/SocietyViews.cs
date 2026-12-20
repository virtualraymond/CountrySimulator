using System;
using System.Linq;
using System.Collections.Generic;
using Newtonsoft.Json.Linq;
using static Ledger.Simulation.CampaignFields;

namespace Ledger.Simulation
{
    public sealed partial class SocietyViews
    {
        static readonly string[] Parties = { "Conservative", "Liberal", "Agrarian", "Free Trade", "Religious", "Military",
            "Socialist", "Radical", "Communist", "Fascist", "Anarchist", "Revolutionary" };
        static readonly string[] Pressure = { "Very low", "Low", "Medium", "High", "Very high" };
        static readonly int[] Tax = { 10, 5, 0, -10, -20 };

        public void Record(NativeWorld w, int n, JObject scratch, JArray reasons) { }

        public void Read(NativeWorld w, int n, string panel, JObject view)
        {
            bool outliner = string.IsNullOrEmpty(panel);
            string route = outliner ? "oligs" : panel;
            if (route.StartsWith("ui/", StringComparison.Ordinal))
            {
                int end = route.IndexOf('|');
                route = end < 0 ? route.Substring(3) : route.Substring(3, end - 3);
            }
            if (route != "oligs" && route != "interests" && route != "radicals") return;
            if (route == "radicals")
            {
                var allegiance = new JObject();
                Radicals(w, n, allegiance);
                view["society"] = allegiance;
                return;
            }
            var p = w.State["politics"] as JObject;
            var groups = new JArray();
            if (outliner)
            {
                view["outliner"] ??= new JObject();
                view["outliner"]["groups"] = groups;
            }
            int cabinet = (int)CampaignFields.Read(w, p?["cabinet"], n);
            if (cabinet == 0)
            {
                if (!outliner) view["society"] = JValue.CreateNull();
                return;
            }
            var t = NativeData.Tables(w.Data);
            for (int g = 0; g < 8; g++)
            {
                string id = NativePolitics.GroupKeys[g];
                int k = n * 8 + g;
                var row = t["interest_groups"][id];
                double approval = PVal(w, "approval", k), mood = PVal(w, "mood", k);
                var wants = new JArray();
                if (route == "interests" && t.Has("laws"))
                {
                    for (int lg = 0; lg < NativePolitics.LawKeys.Length; lg++)
                    {
                        int step = (int)PVal(w, "law", n * NativePolitics.LawKeys.Length + lg);
                        int current = NativePolitics.LawRow(w, lg, step), best = current;
                        if (current < 0) continue;
                        foreach (int candidate in NativePolitics.Ordered(w, lg))
                            if (NativePolitics.Stance(w, n, g, candidate) > NativePolitics.Stance(w, n, g, best)) best = candidate;
                        if (best != current) wants.Add(t["laws"][best]["name"]);
                    }
                }
                var group = new JObject {
                    ["id"] = id, ["name"] = row["name"], ["wants"] = wants,
                    ["clout"] = PVal(w, "clout", k), ["approval"] = approval,
                    ["mood"] = approval >= 10 ? "Loyal" : mood <= -2 ? "Angry" : mood == -1 ? "Unhappy" : mood >= 1 ? "Happy" : "Neutral",
                    ["role"] = PVal(w, "ruling", n) == g ? "Ruling" : (cabinet & (1 << g)) != 0 ? "Government" :
                        NativePolitics.RelevantGroup(w, n, g) ? "Opposition" : "Marginal",
                    ["votes"] = PVal(w, "votes", k), ["people"] = 0, ["rad"] = 0, ["loy"] = 0
                };
                if (row["backers"] != null) group["backers"] = row["backers"];
                int party = (int)PVal(w, "party", k, -1);
                if (party >= 0 && party < Parties.Length) group["party"] = Parties[party];
                groups.Add(group);
            }
            if (outliner) return;
            var data = new JObject { ["groups"] = groups, ["election"] = PVal(w, "election", n), ["freeUntil"] = PVal(w, "freeReform", n) };
            if (route == "interests") Cabinets(w, n, cabinet, data);
            view["society"] = data;
        }

        static void Cabinets(NativeWorld w, int n, int cabinet, JObject data)
        {
            JObject Describe(int mask)
            {
                var detail = LegitimacyBreakdown(w, n, mask);
                return new JObject {
                    ["mask"] = mask, ["score"] = detail["score"], ["level"] = detail["level"]["name"], ["parts"] = detail["parts"],
                    ["conflicts"] = new JArray(detail["conflicts"].Select(c => c["law"])),
                    ["names"] = string.Join(" + ", data["groups"].Where((x, g) => (mask & (1 << g)) != 0).Select(x => (string)x["name"]))
                };
            }
            data["current"] = Describe(cabinet);
            int blocked = (int)PVal(w, "insurrection", n);
            var options = new List<JObject>();
            for (int mask = 1; mask < 256; mask++)
            {
                if (mask == cabinet || (mask & ~cabinet & blocked) != 0) continue;
                bool ok = true;
                double removed = 0;
                for (int g = 0; g < 8 && ok; g++)
                {
                    if ((mask & (1 << g)) != 0)
                    {
                        int bloc = BlocMask(w, n, g);
                        ok = NativePolitics.RelevantGroup(w, n, g) && (mask & bloc) == bloc;
                    }
                    else if ((cabinet & (1 << g)) != 0) removed += PVal(w, "supporters", n * 8 + g);
                }
                if (!ok) continue;
                var option = Describe(mask);
                option["cost"] = (int)w.State["week"] < (int)data["freeUntil"] ? 0 : removed * .25;
                options.Add(option);
            }
            data["options"] = new JArray(options.OrderByDescending(x => (int)x["score"])
                .ThenBy(x => (double)x["cost"]).ThenBy(x => (int)x["mask"]));
        }

        public static int BlocMask(NativeWorld w, int n, int g) => NativePolitics.Coalition(w, n, g);

        static double Gain(int points) => points < 50 ? (points - 50) * .0006 : points >= 75 ? (points - 74) * .0005 : 0;

        static JObject Level(int i) => new JObject {
            ["threshold"] = new[] {0,25,50,75,90}[i],
            ["name"] = new[] {"Illegitimate","Unacceptable","Contested","Legitimate","Righteous"}[i],
            ["opposition"] = new[] {-3,-2,-1,0,0}[i], ["speed"] = new[] {0,-.25,0,0,.25}[i],
            ["radicals"] = new[] {.5,.25,0,0,0}[i], ["loyalists"] = new[] {0,0,0,.25,.33}[i]
        };

        public static JObject LegitimacyBreakdown(NativeWorld w, int n, int mask)
        {
            int fr = (int)PVal(w, "law", n * 21 + 13), kind = (int)PVal(w, "governance", n);
            var members = new List<(int group, int whip)>();
            var entities = new JArray();
            double power = 0, votes = 0;
            int seen = 0;
            double Clout(int g) => PVal(w, "clout", n * 8 + g);
            int Strongest(int bloc)
            {
                int best = -1;
                for (int g = 0; g < 8; g++)
                    if ((bloc & (1 << g)) != 0 && (best < 0 || Clout(g) > Clout(best))) best = g;
                return best;
            }
            for (int g = 0; g < 8; g++)
            {
                if ((mask & (1 << g)) == 0) continue;
                int bloc = BlocMask(w, n, g);
                power += Clout(g);
                votes += PVal(w, "votes", n * 8 + g);
                members.Add((g, Strongest(bloc)));
                if ((seen & (1 << g)) == 0) { entities.Add(bloc); seen |= bloc; }
            }
            int allowed = 1 + (fr != 0 ? 1 : 0) + (kind == 3 ? 1 : 0);
            int head = kind == 3 ? Strongest(mask) : (int)PVal(w, "headGroup", n, -1);
            int bonus = (fr == 0 ? 30 : 0) + (kind == 1 ? 20 : kind == 2 ? 10 : 0);
            double powerMod = new[] { .5, .2, 0 }[fr], governmentMod = kind == 1 ? .1 : kind == 2 ? .2 : 0;
            double mult = 1 + powerMod + governmentMod, incoherence = 0;
            var conflicts = new JArray();
            if (members.Count > 1 && w.State["politics"]["ideology"]?[n] is JArray positions)
            {
                double Value(JToken row, (int group, int whip) m) =>
                    ((double)row["values"][m.group] + (double)row["values"][m.whip]) / 2;
                foreach (var rows in NativePolitics.PositionView(w,positions))
                {
                    double worst = 0;
                    JToken law = null;
                    foreach (var row in rows)
                    {
                        double clash = (members.Max(m => Value(row, m)) - members.Min(m => Value(row, m))) * (double)row["weight"];
                        if (clash > worst) { law = row; worst = clash; }
                    }
                    if (law == null) continue;
                    double points = worst * 2.5 * mult;
                    incoherence -= points;
                    conflicts.Add(new JObject {
                        ["law"] = law["name"], ["group"] = law["group"], ["points"] = points, ["weight"] = law["weight"],
                        ["mult"] = mult, ["positions"] = new JArray(members.Select(m => new JArray(m.group, Value(law, m))))
                    });
                }
            }
            int weight = new[] {120,75,25}[fr], tier = (int)PVal(w, "taxPressure", n, 2);
            double loss = fr == 0 ? 0 : (1 - PVal(w, "confidence", n, 1)) * Math.Max(0, (fr == 1 ? .8 : 1) - PVal(w, "reliefNow", n));
            var parts = new JObject {
                ["clout"] = power * weight, ["votes"] = votes * (new[] {0,65,110}[fr] + (kind == 2 ? 10 : kind == 3 ? 20 : 0)),
                ["size"] = Math.Min(0, 20 * (allowed - entities.Count)), ["head"] = head >= 0 && (mask & (1 << head)) != 0 ? bonus : 0,
                ["taxes"] = Tax[tier], ["confidence"] = loss == 0 ? 0 : -50 * loss, ["imposition"] = PVal(w, "impositionBonus", n),
                ["incoherence"] = incoherence
            };
            double total = parts.Properties().Aggregate(0d, (a, pair) => a + (double)pair.Value);
            int score = Math.Clamp((int)Math.Floor(total + .5), 0, 100);
            int level = score >= 90 ? 4 : score / 25;
            var result = new JObject {
                ["parts"] = parts, ["total"] = total, ["score"] = score, ["cloutWeight"] = weight, ["level"] = Level(level),
                ["gain"] = Gain(score), ["modifiers"] = new JObject { ["power"] = powerMod, ["government"] = governmentMod },
                ["conflicts"] = conflicts, ["entities"] = entities, ["allowed"] = allowed, ["power"] = power, ["votes"] = votes,
                ["head"] = head, ["bonus"] = bonus
            };
            if (level < 4) result["next"] = Level(level + 1);
            return result;
        }
    }
}
