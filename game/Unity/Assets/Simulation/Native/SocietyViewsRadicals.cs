using System;
using System.Linq;
using Newtonsoft.Json.Linq;
using static Ledger.Simulation.CampaignFields;

namespace Ledger.Simulation
{
    public sealed partial class SocietyViews
    {
        static readonly string[] RadicalSources = "sol_fall below_expected hunger fired events cooled diluted legitimacy movements moves revolution".Split(' ');
        static readonly string[] LoyalSources = "sol_rise events turned diluted legitimacy movements moves".Split(' ');

        static void Radicals(NativeWorld w, int n, JObject data)
        {
            var t = NativeData.Tables(w.Data);
            var state = w.State;
            var p = state["politics"];
            int width = t.Has("professions") ? t["professions"].Count : 0;
            int count = t["states"].Count * width;
            data["ready"] = false;
            if (width == 0 || !(p is JObject) || !(p["rad"] is JObject) || !(p["loy"] is JObject)
                || !(state["households"]?["heads"] is JObject headsColumn)
                || w.Column(p["rad"]).Length != count || w.Column(headsColumn).Length != count) return;
            data["ready"] = true;
            var groups = new JArray(NativePolitics.GroupKeys.Select(id => new JObject {
                ["id"] = id, ["name"] = t.Find("interest_groups", id)?["name"] ?? id, ["people"] = 0, ["rad"] = 0, ["loy"] = 0
            }));
            var jobs = new JArray(t.Rows("professions").Select(row => new JObject {
                ["id"] = row["id"], ["name"] = row["name"], ["people"] = 0, ["rad"] = 0, ["loy"] = 0, ["actual"] = 0, ["expected"] = 0
            }));
            var states = new JArray();
            var total = new JObject { ["people"] = 0, ["rad"] = 0, ["loy"] = 0 };
            var causes = new JObject();
            foreach (string key in RadicalSources.Concat(LoyalSources).Distinct())
                causes[key] = new JObject { ["rad"] = 0, ["loy"] = 0 };
            var history = new JArray();
            int now = (int)state["week"];
            bool tracking = p["historyStart"]?.Type == JTokenType.Integer;
            if (tracking && p["moodHistory"] is JObject)
                for (int week = Math.Max((int)p["historyStart"], now - 52); week <= now; week++)
                    history.Add(new JObject { ["week"] = week, ["rad"] = 0, ["loy"] = 0 });
            var households = state["households"];
            bool expected = households["wl"] is JObject && tracking && (int)p["months"] > 0 && p["expected"] is JObject;
            bool members = PVal(w, "cabinet", n) != 0 && p["memberShares"] is JObject;
            var owner = w.Column<int>(state["states"]["nation"]);
            var heads = w.Column<double>(households["heads"]);
            static void Add(JToken row, string field, double value) => row[field] = (double)row[field] + value;
            static void Count(JToken row, double count, double rad, double loy)
            {
                Add(row, "people", count);
                Add(row, "rad", count * rad);
                Add(row, "loy", count * loy);
            }
            for (int s = 0; s < owner.Length; s++)
            {
                if (owner[s] != n) continue;
                var province = new JObject {
                    ["name"] = t["states"][s]["name"], ["id"] = t["states"][s]["id"], ["people"] = 0, ["rad"] = 0, ["loy"] = 0
                };
                foreach (var entry in history)
                {
                    int i = 2 * (53 * s + (int)entry["week"] % 53);
                    Add(entry, "rad", PVal(w, "moodHistory", i));
                    Add(entry, "loy", PVal(w, "moodHistory", i + 1));
                }
                for (int j = 0; j < jobs.Count; j++)
                {
                    int k = s * jobs.Count + j;
                    double h = heads[k], rad = PVal(w, "rad", k), loy = PVal(w, "loy", k);
                    Count(province, h, rad, loy);
                    Count(jobs[j], h, rad, loy);
                    if (expected)
                    {
                        double level = CampaignFields.Read(w, households["wl"], k) +
                            CampaignFields.Read(w, (state["health"] as JObject)?["solAdd"], k);
                        Add(jobs[j], "actual", h * Math.Clamp(level, 0, 99));
                        Add(jobs[j], "expected", h * PVal(w, "expected", k));
                    }
                    if (members)
                        for (int g = 0; g < 8; g++) Count(groups[g], h * PVal(w, "memberShares", k * 8 + g), rad, loy);
                }
                foreach (string key in new[] { "people", "rad", "loy" }) Add(total, key, (double)province[key]);
                double people = (double)province["people"];
                double share = people > 0 ? (double)province["rad"] / people : 0;
                double turmoil = PVal(w, "unrest", s, 100 * share);
                double relief = PVal(w, "policeRelief", s);
                int step = turmoil >= 75 ? 3 : turmoil >= 50 ? 2 : turmoil >= 25 ? 1 : 0;
                province["s"] = s;
                province["share"] = share;
                province["lshare"] = people > 0 ? (double)province["loy"] / people : 0;
                if (p["policeRelief"] is JObject) province["relief"] = relief;
                province["turmoil"] = turmoil;
                province["step"] = step;
                var effects = new JArray();
                string tip = $"Turmoil {Math.Floor(turmoil + .5)}%: the share of this state's people who are radicals.";
                if (step == 0) tip += " Under 25% it has no effect.";
                else
                {
                    void Effect(string icon, string label, string sign, params double[] factors)
                    {
                        int value = (int)Math.Floor(100 * (1 - factors[step - 1]) * (1 - relief) + .5);
                        effects.Add(new JObject { ["icon"] = icon, ["label"] = label, ["value"] = sign + value + "%" });
                    }
                    Effect("tax", "Tax waste", "+", .75,.5,.25);
                    Effect("crane", "Construction speed", "−", .67,.5,.25);
                    Effect("migration", "Pull on migrants", "−", .85,.75,.5);
                    string word = step == 1 ? "In turmoil" : step == 2 ? "In high turmoil" : "In extreme turmoil";
                    tip += " " + word + " (steps at 25% / 50% / 75%): " +
                        string.Join(", ", effects.Select(x => ((string)x["label"]).ToLowerInvariant() + " " + (string)x["value"])) + ".";
                    if (relief != 0) tip += $" Police reduce penalties by {Math.Floor(relief * 100 + .5)}%.";
                    tip += " Strikes can break out.";
                }
                province["effects"] = effects;
                province["tip"] = tip;
                states.Add(province);
                void Sources(string[] keys, string field, string side)
                {
                    if (!(p[field] is JObject) || w.Column(p[field]).Length != owner.Length * keys.Length) return;
                    for (int i = 0; i < keys.Length; i++)
                    {
                        var row = causes[keys[i]];
                        double basis = tracking ? PVal(w, "monthHeads", s, people) : people;
                        Add(row, side, PVal(w, field, s * keys.Length + i) * basis / 100);
                    }
                }
                Sources(RadicalSources, "gainR", "rad");
                Sources(LoyalSources, "gainL", "loy");
            }
            if (!members && p["lean"] is JObject)
                for (int g = 0; g < 8; g++)
                    for (int j = 0; j < jobs.Count; j++)
                    {
                        double factor = PVal(w, "lean", (n * jobs.Count + j) * 8 + g) / 100;
                        foreach (string key in new[] { "people", "rad", "loy" }) Add(groups[g], key, (double)jobs[j][key] * factor);
                    }
            data["states"] = states;
            data["professions"] = new JArray(jobs.Where(job => (double)job["people"] > 0));
            foreach (var group in groups)
            {
                double people = (double)group["people"];
                if (people <= 0) continue;
                group["share"] = (double)group["rad"] / people;
                group["lshare"] = (double)group["loy"] / people;
            }
            data["groups"] = new JArray(groups.Where(group => (double)group["people"] > 0));
            data["total"] = total;
            data["causes"] = causes;
            data["history"] = history;
            if (p["legitimacy"] is JObject) data["points"] = PVal(w, "legitimacy", n);
            data["gain"] = data["points"] == null ? 0 : Gain((int)data["points"]);
            if (p["taxPressure"] is JObject)
            {
                int tier = (int)PVal(w, "taxPressure", n);
                data["pressure"] = Pressure[tier];
                data["delta"] = Tax[tier];
            }
            data["hasExpected"] = expected;
            data["threshold"] = 25;
            data["nation"] = t["nations"][n]["id"];
        }
    }
}
