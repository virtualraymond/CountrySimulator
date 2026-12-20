using System;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    // Inspect the published columns without invoking growth or normalising a live save.
    public static class LawDetails
    {
        const double Speed = .0028 * 7;

        static double Read(NativeWorld w, JToken t, int i, double fallback = 0)
        {
            if (t is JArray a) return i < a.Count ? (double?)a[i] ?? fallback : fallback;
            if (!(t is JObject)) return fallback;
            var col = w.Column(t);
            return i < col.Length ? Convert.ToDouble(col.GetValue(i)) : fallback;
        }

        static double Treasury(JToken b)
        {
            if ((bool?)b["closed"] == true || (bool?)b["plot"] == true) return 0;
            if (b["shares"] is JArray shares && shares.Count > 1)
                return shares.Where(x => (int)x["type"] == 4 && (x["heldBy"] == null || x["heldBy"].Type == JTokenType.Null))
                    .Sum(x => (double)x["lv"]);
            if ((int?)b["ownerType"] != 4) return 0;
            return (double?)b["levels"] > 0 ? (double)b["levels"] :
                Math.Max(1, Math.Ceiling(Math.Max((double?)b["built"] ?? 0, (double?)b["capacity"] ?? 0) - 1e-6));
        }

        static JObject HealthEffects(int step, double level) => JObject.FromObject(new {
            mort = new[] { 0, -.03, 0, -.05 }[step] * level,
            mortWealth = step == 2 ? -.002 * level : 0, food = step == 1 ? .02 * level : 0,
            solAll = step == 3 ? .5 * level : 0, solUpper = step == 2 ? .5 * level : 0,
            clout = step == 1 || step == 2 ? new { group = step == 1 ? 2 : 6, value = .1 * level } : null,
            pollution = new[] { 0, -.1, -.1, -.15 }[step] * level
        });

        public static JObject Services(NativeWorld w, int n)
        {
            var x = w.State;
            var t = NativeData.Tables(w.Data);
            double N(JToken a) => Read(w, a, n);
            int Law(string id) => (int)N(x["nations"][id]);
            int count = (int)x["dims"]["nStates"];
            var heads = w.Column<double>(x["households"]["heads"]);
            int jobs = heads.Length / count;
            var owned = Enumerable.Range(0, count).Where(s => Read(w, x["states"]["nation"], s) == n).ToArray();
            double people = 0, states = 0, access = 0;
            foreach (int s in owned)
            {
                double population = 0;
                for (int p = 0; p < jobs; p++) population += heads[s * jobs + p];
                double start = (double?)t["states"][s]["pop"] ?? 0;
                double k = Read(w, x["bureau"]?["k"], s, start > 0 && population > 0 ? start / population : 1);
                double persons = population * 1000 * k;
                people += persons;
                states += 10 + persons * (1d / 25000);
                access += Read(w, x["progress"]?["svc"]?["schoolRate"], s);
            }

            int education = (int)N(x["nations"]["education"] ?? x["progress"]?["eduLaw"]);
            int health = Law("healthSystem"), welfare = Law("poorRelief");
            int work = (int)Read(w, x["politics"]?["law"], n * 21 + 4);
            int police = Law("policing"), home = Law("internalSecurity");
            bool elected = Law("bureaucracy") == 3;
            double baseCost = Math.Max(10, people * (1d / 100000)) * (elected ? .85 : 1);
            double boost = NativeBlocs.Fx(w, n, "instSpeed"), discount = NativeBlocs.Fx(w, n, "schoolsCost");
            var schoolLines = new JArray();
            var healthLines = new JArray();
            var principle = new JArray();
            if (education == 1 || education == 2) schoolLines.Add(JObject.FromObject(new {
                factor = education == 1 ? "religious_schools" : "private_schools", value = education == 1 ? -.2 : -.4 }));
            if (discount != 0)
            {
                schoolLines.Add(JObject.FromObject(new { factor = "advanced_research", value = discount }));
                int leader = (int)N(x["diplo"]["union"]);
                int tier = (int)x["diplo"]["blocs"].First(b => (int)b["leader"] == leader)["principles"]["advanced_research"];
                principle.Add(JObject.FromObject(new { group = "advanced_research", name = "Advanced research", level = tier, value = discount }));
            }
            if (health == 1 || health == 2) healthLines.Add(JObject.FromObject(new {
                factor = health == 1 ? "charitable_health_system" : "private_health_insurance", value = health == 1 ? -.2 : -.4 }));
            double Cost(string id) => baseCost * Math.Max(0, 1 + (id == "schools" ? schoolLines.Sum(l => (double)l["value"]) :
                id == "health" ? healthLines.Sum(l => (double)l["value"]) : 0));

            double offices = N(x["progress"]?["svc"]?["adminCap"]), produced = 100 + offices, used = states;
            var usedLines = new JArray(JObject.FromObject(new { factor = "states", value = states, count = owned.Length }));
            foreach (var id in new[] { "schools", "workplace", "social_security", "health", "police", "home_affairs" })
            {
                var service = id == "social_security" ? x["socsec"] : id == "police" || id == "home_affairs" ? x["security"]?[id] : x[id];
                double level = N(service?["level"]), per = Cost(id);
                if (level <= 0) continue;
                usedLines.Add(JObject.FromObject(new { factor = id, value = level * per, level, per }));
                used += level * per;
            }
            double levels = x["buildings"].Where(b => Read(w, x["states"]["nation"], (int)b["state"]) == n).Sum(Treasury);
            usedLines.Add(JObject.FromObject(new { factor = "treasury_buildings", value = levels, levels }));
            used += levels;
            double d = produced > 0 ? Math.Max(0, Math.Min(1, (used - produced) / produced)) : 1;
            double surplus = produced > 0 ? Math.Max(0, Math.Min(1, 2 * (produced - used) / produced)) : 0;
            var bureau = JObject.FromObject(new { elected, produced, used, balance = produced - used, d, s = surplus,
                producedLines = new[] { new { factor = "base", value = 100d }, new { factor = "government_offices", value = offices } },
                usedLines, perLevel = Cost("schools"), effects = new { taxWaste = d, constructionMult = .1 * surplus },
                costLines = schoolLines, principle });

            bool Knows(string key)
            {
                if (!t.Has("techs") || !(x["nations"]["tech"] is JObject tech)) return true;
                int i = t["techs"].IndexOf(key);
                return i >= 0 && Read(w, tech, n * t["techs"].Count + i) == 1;
            }
            double SecuritySize(string id) => N(x["security"]?[id]?["size"]);
            double pSize = police == 0 ? 0 : Math.Max(1, SecuritySize("police"));
            double hSize = home == 0 ? 0 : Math.Max(1, SecuritySize("home_affairs"));
            var effects = new {
                turmoil = pSize * (police == 1 ? .15 : .10), revolution = hSize * .1,
                activism = hSize * (home == 1 ? .03 : home == 2 ? .05 : 0),
                radicals = .05 * ((police >= 2 ? pSize : 0) + (home == 3 ? hSize : 0)),
                loyalists = home == 3 ? .05 * hSize : 0, landowners = police == 1 ? .05 * pSize : 0,
                armed = police == 3 ? .1 * pSize : 0, mortality = police == 3 ? .004 * pSize : 0,
                petty = home == 1 ? .05 * hSize : 0, officers = home == 1 ? -.25 : home == 2 ? .25 : 0,
                harvest = home == 1 ? .05 * hSize : 0
            };
            JObject Security(string id, int law, params (string key, int add)[] techs)
            {
                int cap = id == "police" && law >= 2 ? 2 : 0;
                var research = new JArray();
                foreach (var (key, add) in techs)
                    if (Knows(key)) cap += add;
                    else research.Add(((string)t.Find("techs", key)?["name"] ?? key) + " +" + add);
                int min = law == 0 ? 0 : 1, max = law == 0 ? 0 : Math.Min(5, Math.Max(1, cap));
                double level = Math.Min(max, Math.Max(min, N(x["security"]?[id]?["level"]))), size = SecuritySize(id);
                return JObject.FromObject(new { min, max, law, level, size, effective = max > 0 ? Math.Max(1, size) : 0,
                    research, weeks = Math.Ceiling(Math.Abs(level - size) / Speed), effects, cost = Cost(id) });
            }

            JObject Institution(string id, int step, string field, params (string key, int add, string factor)[] caps)
            {
                var capLines = new JArray();
                if (step > 0) foreach (var (key, add, factor) in caps)
                    if (Knows(key)) capLines.Add(JObject.FromObject(new { factor, id = key, value = add }));
                int min = step > 0 ? 1 : 0, max = min == 0 ? 0 : caps.Length == 0 ? 5 :
                    Math.Max(1, Math.Min(5, capLines.Sum(a => (int)a["value"])));
                double initial = (double?)t.Find("startNations", (string)t["nations"][n]["id"])?[field] ?? (id == "socsec" ? 2 : min);
                double level = Math.Min(max, Math.Max(min, Read(w, x[id]?["level"], n, initial)));
                double size = max == 0 ? 0 : Read(w, x[id]?["size"], n, level);
                double eff = size <= 0 ? 0 : Math.Max(1, Math.Min(5, size));
                double costLevel = Cost(id);
                bool boosted = id == "schools" || id == "workplace";
                var result = JObject.FromObject(new { step, level, size, min, max, costLevel, costNow = costLevel * level,
                    costNext = level < max ? costLevel * (level + 1) : (double?)null, people, speed = Speed * (boosted ? 1 + boost : 1) });
                if (boosted) { result["speedBase"] = Speed; result["speedBoost"] = boost; }
                else result["capLines"] = capLines;
                if (id == "schools")
                {
                    result["rate"] = new[] { 0, .1, 0, .125, .125 }[step];
                    result["wealthRate"] = step == 2 ? .005 : 0;
                    result["access"] = owned.Length > 0 ? access / owned.Length : 0;
                    result["costLines"] = schoolLines;
                }
                else if (id == "health")
                {
                    result["effects"] = HealthEffects(step, eff);
                    result["next"] = level < max ? HealthEffects(step, level + 1) : null;
                    result["costLines"] = healthLines;
                }
                else if (id == "workplace")
                {
                    if (step > 0) eff = Math.Max(1, eff);
                    result["effLevel"] = eff;
                    result["conditions"] = Math.Max(0, 1 - .2 * eff);
                    result["conditionsCut"] = -.2;
                    result["minWageRate"] = step == 2 ? .1 : 0;
                    result["minWage"] = step == 2 ? .1 * eff : 0;
                }
                else
                {
                    double relief = step > 0 ? (.2 + (step == 3 ? .1 : 0)) * eff : 0;
                    double wagePer = new[] { 0, 0, .1, .15 }[step];
                    var lines = new JArray();
                    if (step > 0) lines.Add(JObject.FromObject(new { factor = "social_security", value = .2 * eff, per = .2, level = eff }));
                    if (step == 3) lines.Add(JObject.FromObject(new { factor = "old_age_pension", value = .1 * eff, per = .1, level = eff }));
                    result["eff"] = eff; result["relief"] = relief; result["reliefLines"] = lines;
                    result["wagePer"] = wagePer; result["wageTarget"] = wagePer * eff;
                    result["food"] = step == 0 ? 0 : eff * (step == 3 ? .03 : .02);
                    result["jobless"] = Math.Max(0, 1 - relief / 2);
                }
                return result;
            }

            return new JObject {
                ["bureaucracy"] = bureau,
                ["police"] = Security("police", police, ("S-SEC1", 2), ("S-SEC2", 1)),
                ["home_affairs"] = Security("home_affairs", home, ("S-AD7", 1), ("S-AD8", 1), ("S-SEC3", 1), ("S-ST6", 1), ("S-SEC4", 1)),
                ["schools"] = Institution("schools", education, "schools"),
                ["health"] = Institution("health", health, "healthSystem", ("S-HE2", 1, "medical_degrees"), ("S-HE4", 1, "quinine"),
                    ("S-HE6", 1, "pharmaceuticals"), ("S-HE8", 1, "malaria_prevention"), ("S-HE9", 1, "antibiotics")),
                ["workplace"] = Institution("workplace", work, "workplace"),
                ["socialSecurity"] = Institution("socsec", welfare, "socialSecurity", ("S-PT3", 2, "democracy"),
                    ("S-PT4", 1, "egalitarianism"), ("S-ID7", 1, "social_insurance"), ("S-PT11", 1, "feminism"))
            };
        }

        static JObject Wants(NativeWorld w, JObject row)
        {
            var choices = new List<JObject>();
            for (int lg = 0; lg < NativePolitics.LawKeys.Length; lg++)
            {
                string group = NativePolitics.LawKeys[lg];
                if (!(row["stances"]?[group] is JObject stances)) continue;
                int[] rows = NativePolitics.Ordered(w, lg);
                for (int step = 0; step < rows.Length; step++)
                {
                    var law = w.Data["laws"]["rows"][rows[step]];
                    string key = ((string)law["id"]).Substring(group.Length + 1);
                    int stance = (int?)stances[key] ?? 0;
                    if (stance != 0) choices.Add(JObject.FromObject(new { lg, step, name = (string)law["name"], stance }));
                }
            }
            var sorted = choices.OrderByDescending(c => (int)c["stance"]);
            return new JObject { ["approve"] = new JArray(sorted.Where(c => (int)c["stance"] > 0).Take(3)),
                ["disapprove"] = new JArray(sorted.Where(c => (int)c["stance"] < 0).Reverse().Take(3)) };
        }

        public static JObject Movements(NativeWorld w, int n)
        {
            if (!(w.State["politics"] is JObject politics) || !(w.Data["movements"]?["rows"] is JArray rows) || rows.Count == 0) return null;
            string nation = (string)w.Data["nations"]["rows"][n]["id"];
            var list = (politics["mov"]?["list"] as JArray ?? new JArray()).OfType<JObject>().Where(m => (int)m["nation"] == n)
                .OrderByDescending(m => (double)m["support"]).ThenBy(m => (int)m["id"]).ToArray();
            double capacity = NativeMovements.Capacity(w, n), usage = 200 * list.Count(m => m["action"] is JObject);
            double free = capacity - usage, factor = NativeMovements.Press(w, n);
            int step = (int)Read(w, politics["law"], n * 21 + 10);
            var revolution = politics["mov"]?["rev"]?[n] as JObject;
            var movements = new JArray();
            var groups = w.Data["interest_groups"]?["rows"] as JArray;
            JArray Names(JToken members) => new JArray((members as JArray ?? new JArray()).Values<int>()
                .Select(i => groups != null && i < groups.Count ? (string)groups[i]["name"] ?? i.ToString() : i.ToString()));
            foreach (var m in list)
            {
                var row = (JObject)rows[(int)m["type"]];
                string typeId = (string)m["typeId"];
                bool busy = m["action"] is JObject;
                string why = busy ? "Already being bolstered or suppressed" :
                    factor == 0 ? "Protected Speech: governments may neither bolster nor suppress" :
                    free < 200 ? $"Needs 200 Authority free; {Math.Max(0, Math.Floor(free + .5))} is" : null;
                var action = new { ok = why == null, why };
                double activism = (double)m["activism"];
                string status = activism > .75 ? "revolutionary" : activism > .5 ? "obstinate" : activism >= .25 ? "agitating" : "quiet";
                var item = new JObject { ["id"] = m["id"], ["typeId"] = typeId, ["name"] = row["name"], ["status"] = status,
                    ["action"] = (m["action"] as JObject)?["kind"], ["support"] = m["support"],
                    ["supportPrev"] = (double?)m["prevSupport"] ?? (double)m["support"], ["popular"] = m["popular"],
                    ["strength"] = m["strength"], ["activism"] = activism, ["activismPrev"] = (double?)m["prevActivism"] ?? activism,
                    ["target"] = (double?)m["target"] ?? 0, ["targetPrev"] = (double?)m["prevTarget"] ?? (double?)m["target"] ?? 0,
                    ["supports"] = Names(m["supports"]), ["influences"] = Names(m["influences"]), ["wants"] = Wants(w, row),
                    ["actions"] = JObject.FromObject(new { bolster = action, suppress = action, cancel = new { ok = busy } }),
                    ["revolution"] = (int?)revolution?["id"] == (int)m["id"] ?
                        new JObject { ["progress"] = revolution["progress"], ["activism"] = activism } : null,
                    ["explain"] = JObject.FromObject(new { support = $"movsupport:{nation}:{typeId}", activism = $"movactivism:{nation}:{typeId}" }) };
                movements.Add(item);
            }
            return JObject.FromObject(new { nation, authority = new { capacity, usage, free, cost = 200, explain = $"authority:{nation}" },
                press = new { step, factor, available = factor > 0 }, marks = new[] { .25, .5, .75 }, movements,
                civilWar = new { start = .75, checkpointWeeks = 8 } });
        }
    }
}
