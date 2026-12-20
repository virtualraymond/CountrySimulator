# LawDetails.cs (act)

- C# file: `Unity/Assets/Simulation/Native/LawDetails.cs`
- JavaScript reference: `ui/screens/laws.js`
- Model: claude-opus-5-5 (high effort); 37125 tokens in, 43241 out, about $1.01
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## Changes

Ranked from largest to smallest expected gain. All speedups are unmeasured estimates.

1. **Hoist column decoding** (hot-path restructuring / algorithmic complexity). The original `Read` called `w.Column(t)` for every single element:
   - the per-state `states.nation` scan,
   - the per-owned-state `bureau.k` and `svc.schoolRate` reads,
   - the per-building nation check,
   - every `Knows` tech lookup, against a nations × techs column.

   A lazy `Reader` now resolves each column once, at the same point in evaluation order, and then indexes it. If `Column` decodes or copies, this turns O(states²) and O(buildings × states) work into O(states + buildings). Estimate: 5–50× on `Services` when the column is decoded; about 1.5–2× if `Column` is already cached.

2. **Replace reflection serialisation** (allocations / data layout). Every `JObject.FromObject(anon)` call ran the full serializer through reflection and a `JTokenWriter`. It is replaced by direct `JObject`/`JValue` construction that produces the same structure, property order and value types (boxed `int`, `double`, `bool`, string, and null as `JValue.CreateNull`). This only happens when `JsonConvert.DefaultSettings == null`; otherwise it falls back to the original `FromObject`, so results are identical in both cases. Estimate: 3–10× on object building, which is roughly 20–40 objects per `Services` call and about 6 plus all candidate choices per movement.

3. **Rework `Wants`** (algorithmic / allocations):
   - It is memoised per movement type within one `Movements` call. Repeats get an identical deep clone through Newtonsoft's normal re-parenting.
   - `NativePolitics.Ordered` is cached per law group, and the `laws.rows` lookup is hoisted.
   - Choices are kept as structs in a stable insertion sort, replacing two LINQ `OrderByDescending` sorts.
   - JObjects are built only for the at most 6 choices that are emitted. The `name` cast still happens for every choice, so errors are unchanged.

   Estimate: 3–8× for `Movements` with several movements.

4. **Rewrite the buildings and treasury sums** (allocations). The buildings sum is now a plain loop with a lazily hoisted nation reader, replacing a closure, `Where` and `Sum`. `Treasury` share sums are a loop instead of `Where`/`Sum`. The addition order is the same, so the floating-point results are identical. Estimate: 1.5–3× on that section.

5. **Precompute `Cost` sums** (caching). The school and health cost-line sums are computed once instead of re-summing the JArray and re-parsing JValues on every `Cost` call (about 10 calls). Estimate: small, roughly 1.2×.

6. **Static lookup tables** (allocations). The per-call literal arrays (health mortality and pollution, school rate, wage per step, service ids) are now static readonly arrays. Out-of-range steps still throw `IndexOutOfRangeException`. Estimate: minor.

## Risks

- **Direct JObject construction (change 2):** it only runs when `JsonConvert.DefaultSettings` is null; any global settings use the original `FromObject`. JArrays such as `schoolLines`, `usedLines`, `principle` and `movements` are inserted directly instead of being serializer copies. Content is identical, and Newtonsoft clones on re-parenting, so only object identity differs.
- **Hoisted column reads (change 1):** this assumes `w.Column(t)` / `NativeWorld.NumberAt` give the same values for repeated calls within one inspection call. Nothing in this file mutates the world between those calls. The order in which errors are raised is preserved by lazy resolution.
- **`Wants` caching (change 3):** this assumes `NativePolitics.Ordered(w, lg)` is deterministic within one call. A second movement of the same type receives a deep clone of the first result.

## Optimised file

```csharp
using System;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    // Inspect the published columns without invoking growth or normalising a live save.
    public static class LawDetails
    {
        const double Speed = .0028 * 7;

        static readonly double[] HealthMort = { 0, -.03, 0, -.05 };
        static readonly double[] HealthPollution = { 0, -.1, -.1, -.15 };
        static readonly double[] SchoolRate = { 0, .1, 0, .125, .125 };
        static readonly double[] WagePerStep = { 0, 0, .1, .15 };
        static readonly string[] ServiceIds = { "schools", "workplace", "social_security", "health", "police", "home_affairs" };

        static double Read(NativeWorld w, JToken t, int i, double fallback = 0)
        {
            if (t is JArray a) return i < a.Count ? (double?)a[i] ?? fallback : fallback;
            if (!(t is JObject)) return fallback;
            var col = w.Column(t);
            return i < col.Length ? NativeWorld.NumberAt(col, i) : fallback;
        }

        // Same semantics as Read, but the column of a JObject token is resolved once (lazily, on first use).
        sealed class Reader
        {
            readonly NativeWorld w;
            readonly JToken t;
            readonly JArray array;
            readonly bool isObject;
            Func<int, double, double> column;

            public Reader(NativeWorld w, JToken t)
            {
                this.w = w; this.t = t;
                array = t as JArray;
                isObject = array == null && t is JObject;
            }

            public double Get(int i, double fallback = 0)
            {
                if (array != null) return i < array.Count ? (double?)array[i] ?? fallback : fallback;
                if (!isObject) return fallback;
                if (column == null) column = Build(w, t);
                return column(i, fallback);
            }

            static Func<int, double, double> Build(NativeWorld w, JToken t)
            {
                var col = w.Column(t);
                return (i, fallback) => i < col.Length ? NativeWorld.NumberAt(col, i) : fallback;
            }
        }

        // JObject.FromObject with the default serializer produces exactly the tree the builder makes;
        // when global settings are present fall back to the serializer so results never differ.
        static JObject Obj<T>(T value, Func<T, JObject> build) =>
            JsonConvert.DefaultSettings == null ? build(value) : JObject.FromObject(value);

        static JValue I(int v) => new JValue((object)v);
        static JValue D(double v) => new JValue(v);
        static JValue B(bool v) => new JValue(v);
        static JValue S(string v) => v == null ? JValue.CreateNull() : new JValue(v);
        static JValue DN(double? v) => v.HasValue ? new JValue(v.Value) : JValue.CreateNull();

        static JObject Line(string factor, double value) =>
            Obj(new { factor, value }, a => new JObject { ["factor"] = S(a.factor), ["value"] = D(a.value) });

        static double Treasury(JToken b)
        {
            if ((bool?)b["closed"] == true || (bool?)b["plot"] == true) return 0;
            if (b["shares"] is JArray shares && shares.Count > 1)
            {
                double sum = 0;
                foreach (var x in shares)
                    if ((int)x["type"] == 4 && (x["heldBy"] == null || x["heldBy"].Type == JTokenType.Null))
                        sum += (double)x["lv"];
                return sum;
            }
            if ((int?)b["ownerType"] != 4) return 0;
            return (double?)b["levels"] > 0 ? (double)b["levels"] :
                Math.Max(1, Math.Ceiling(Math.Max((double?)b["built"] ?? 0, (double?)b["capacity"] ?? 0) - 1e-6));
        }

        static JObject HealthEffects(int step, double level) => Obj(new {
            mort = HealthMort[step] * level,
            mortWealth = step == 2 ? -.002 * level : 0, food = step == 1 ? .02 * level : 0,
            solAll = step == 3 ? .5 * level : 0, solUpper = step == 2 ? .5 * level : 0,
            clout = step == 1 || step == 2 ? new { group = step == 1 ? 2 : 6, value = .1 * level } : null,
            pollution = HealthPollution[step] * level
        }, a => new JObject {
            ["mort"] = D(a.mort), ["mortWealth"] = D(a.mortWealth), ["food"] = D(a.food),
            ["solAll"] = D(a.solAll), ["solUpper"] = D(a.solUpper),
            ["clout"] = a.clout == null ? (JToken)JValue.CreateNull() : new JObject { ["group"] = I(a.clout.group), ["value"] = D(a.clout.value) },
            ["pollution"] = D(a.pollution)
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
            if (count < 0) throw new ArgumentOutOfRangeException("count");
            Reader nationCol = null;
            var ownedList = new List<int>();
            for (int s = 0; s < count; s++)
            {
                if (nationCol == null) nationCol = new Reader(w, x["states"]["nation"]);
                if (nationCol.Get(s) == n) ownedList.Add(s);
            }
            int[] owned = ownedList.ToArray();
            double people = 0, states = 0, access = 0;
            Reader kCol = null, rateCol = null;
            for (int o = 0; o < owned.Length; o++)
            {
                int s = owned[o];
                double population = 0;
                int row = s * jobs;
                for (int p = 0; p < jobs; p++) population += heads[row + p];
                double start = (double?)t["states"][s]["pop"] ?? 0;
                if (kCol == null) kCol = new Reader(w, x["bureau"]?["k"]);
                double k = kCol.Get(s, start > 0 && population > 0 ? start / population : 1);
                double persons = population * 1000 * k;
                people += persons;
                states += 10 + persons * (1d / 25000);
                if (rateCol == null) rateCol = new Reader(w, x["progress"]?["svc"]?["schoolRate"]);
                access += rateCol.Get(s);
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
            if (education == 1 || education == 2) schoolLines.Add(Line(
                education == 1 ? "religious_schools" : "private_schools", education == 1 ? -.2 : -.4));
            if (discount != 0)
            {
                schoolLines.Add(Line("advanced_research", discount));
                int leader = (int)N(x["diplo"]["union"]);
                int tier = (int)x["diplo"]["blocs"].First(b => (int)b["leader"] == leader)["principles"]["advanced_research"];
                principle.Add(Obj(new { group = "advanced_research", name = "Advanced research", level = tier, value = discount },
                    a => new JObject { ["group"] = S(a.group), ["name"] = S(a.name), ["level"] = I(a.level), ["value"] = D(a.value) }));
            }
            if (health == 1 || health == 2) healthLines.Add(Line(
                health == 1 ? "charitable_health_system" : "private_health_insurance", health == 1 ? -.2 : -.4));
            double schoolSum = 0;
            foreach (var l in schoolLines) schoolSum += (double)l["value"];
            double healthSum = 0;
            foreach (var l in healthLines) healthSum += (double)l["value"];
            double Cost(string id) => baseCost * Math.Max(0, 1 + (id == "schools" ? schoolSum :
                id == "health" ? healthSum : 0));

            double offices = N(x["progress"]?["svc"]?["adminCap"]), produced = 100 + offices, used = states;
            var usedLines = new JArray(Obj(new { factor = "states", value = states, count = owned.Length },
                a => new JObject { ["factor"] = S(a.factor), ["value"] = D(a.value), ["count"] = I(a.count) }));
            foreach (var id in ServiceIds)
            {
                var service = id == "social_security" ? x["socsec"] : id == "police" || id == "home_affairs" ? x["security"]?[id] : x[id];
                double level = N(service?["level"]), per = Cost(id);
                if (level <= 0) continue;
                usedLines.Add(Obj(new { factor = id, value = level * per, level, per },
                    a => new JObject { ["factor"] = S(a.factor), ["value"] = D(a.value), ["level"] = D(a.level), ["per"] = D(a.per) }));
                used += level * per;
            }
            var buildings = x["buildings"];
            if (buildings == null) throw new ArgumentNullException("source");
            double levels = 0;
            foreach (var b in buildings)
            {
                if (nationCol == null) nationCol = new Reader(w, x["states"]["nation"]);
                if (nationCol.Get((int)b["state"]) == n) levels += Treasury(b);
            }
            usedLines.Add(Obj(new { factor = "treasury_buildings", value = levels, levels },
                a => new JObject { ["factor"] = S(a.factor), ["value"] = D(a.value), ["levels"] = D(a.levels) }));
            used += levels;
            double d = produced > 0 ? Math.Max(0, Math.Min(1, (used - produced) / produced)) : 1;
            double surplus = produced > 0 ? Math.Max(0, Math.Min(1, 2 * (produced - used) / produced)) : 0;
            var bureau = Obj(new { elected, produced, used, balance = produced - used, d, s = surplus,
                producedLines = new[] { new { factor = "base", value = 100d }, new { factor = "government_offices", value = offices } },
                usedLines, perLevel = Cost("schools"), effects = new { taxWaste = d, constructionMult = .1 * surplus },
                costLines = schoolLines, principle }, a =>
                {
                    var pl = new JArray();
                    foreach (var p in a.producedLines) pl.Add(new JObject { ["factor"] = S(p.factor), ["value"] = D(p.value) });
                    return new JObject {
                        ["elected"] = B(a.elected), ["produced"] = D(a.produced), ["used"] = D(a.used), ["balance"] = D(a.balance),
                        ["d"] = D(a.d), ["s"] = D(a.s), ["producedLines"] = pl, ["usedLines"] = a.usedLines,
                        ["perLevel"] = D(a.perLevel),
                        ["effects"] = new JObject { ["taxWaste"] = D(a.effects.taxWaste), ["constructionMult"] = D(a.effects.constructionMult) },
                        ["costLines"] = a.costLines, ["principle"] = a.principle
                    };
                });

            Reader techCol = null;
            bool Knows(string key)
            {
                if (!t.Has("techs") || !(x["nations"]["tech"] is JObject tech)) return true;
                int i = t["techs"].IndexOf(key);
                if (i < 0) return false;
                if (techCol == null) techCol = new Reader(w, tech);
                return techCol.Get(n * t["techs"].Count + i) == 1;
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
                return Obj(new { min, max, law, level, size, effective = max > 0 ? Math.Max(1, size) : 0,
                    research, weeks = Math.Ceiling(Math.Abs(level - size) / Speed), effects, cost = Cost(id) },
                    a => new JObject {
                        ["min"] = I(a.min), ["max"] = I(a.max), ["law"] = I(a.law), ["level"] = D(a.level), ["size"] = D(a.size),
                        ["effective"] = D(a.effective), ["research"] = a.research, ["weeks"] = D(a.weeks),
                        ["effects"] = new JObject {
                            ["turmoil"] = D(a.effects.turmoil), ["revolution"] = D(a.effects.revolution),
                            ["activism"] = D(a.effects.activism), ["radicals"] = D(a.effects.radicals),
                            ["loyalists"] = D(a.effects.loyalists), ["landowners"] = D(a.effects.landowners),
                            ["armed"] = D(a.effects.armed), ["mortality"] = D(a.effects.mortality),
                            ["petty"] = D(a.effects.petty), ["officers"] = D(a.effects.officers),
                            ["harvest"] = D(a.effects.harvest)
                        },
                        ["cost"] = D(a.cost)
                    });
            }

            JObject Institution(string id, int step, string field, params (string key, int add, string factor)[] caps)
            {
                var capLines = new JArray();
                int capSum = 0;
                if (step > 0) foreach (var (key, add, factor) in caps)
                    if (Knows(key))
                    {
                        capLines.Add(Obj(new { factor, id = key, value = add },
                            a => new JObject { ["factor"] = S(a.factor), ["id"] = S(a.id), ["value"] = I(a.value) }));
                        capSum = checked(capSum + add);
                    }
                int min = step > 0 ? 1 : 0, max = min == 0 ? 0 : caps.Length == 0 ? 5 :
                    Math.Max(1, Math.Min(5, capSum));
                double initial = (double?)t.Find("startNations", (string)t["nations"][n]["id"])?[field] ?? (id == "socsec" ? 2 : min);
                double level = Math.Min(max, Math.Max(min, Read(w, x[id]?["level"], n, initial)));
                double size = max == 0 ? 0 : Read(w, x[id]?["size"], n, level);
                double eff = size <= 0 ? 0 : Math.Max(1, Math.Min(5, size));
                double costLevel = Cost(id);
                bool boosted = id == "schools" || id == "workplace";
                var result = Obj(new { step, level, size, min, max, costLevel, costNow = costLevel * level,
                    costNext = level < max ? costLevel * (level + 1) : (double?)null, people, speed = Speed * (boosted ? 1 + boost : 1) },
                    a => new JObject {
                        ["step"] = I(a.step), ["level"] = D(a.level), ["size"] = D(a.size), ["min"] = I(a.min), ["max"] = I(a.max),
                        ["costLevel"] = D(a.costLevel), ["costNow"] = D(a.costNow), ["costNext"] = DN(a.costNext),
                        ["people"] = D(a.people), ["speed"] = D(a.speed)
                    });
                if (boosted) { result["speedBase"] = Speed; result["speedBoost"] = boost; }
                else result["capLines"] = capLines;
                if (id == "schools")
                {
                    result["rate"] = SchoolRate[step];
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
                    double wagePer = WagePerStep[step];
                    var lines = new JArray();
                    if (step > 0) lines.Add(Obj(new { factor = "social_security", value = .2 * eff, per = .2, level = eff },
                        a => new JObject { ["factor"] = S(a.factor), ["value"] = D(a.value), ["per"] = D(a.per), ["level"] = D(a.level) }));
                    if (step == 3) lines.Add(Obj(new { factor = "old_age_pension", value = .1 * eff, per = .1, level = eff },
                        a => new JObject { ["factor"] = S(a.factor), ["value"] = D(a.value), ["per"] = D(a.per), ["level"] = D(a.level) }));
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

        struct Choice
        {
            public int Lg, Step, Stance;
            public string Name;
        }

        static JObject ChoiceObj(Choice c) => Obj(new { lg = c.Lg, step = c.Step, name = c.Name, stance = c.Stance },
            a => new JObject { ["lg"] = I(a.lg), ["step"] = I(a.step), ["name"] = S(a.name), ["stance"] = I(a.stance) });

        static JObject Wants(NativeWorld w, JObject row, int[][] ordered)
        {
            var choices = new List<Choice>();
            JToken lawRows = null;
            for (int lg = 0; lg < NativePolitics.LawKeys.Length; lg++)
            {
                string group = NativePolitics.LawKeys[lg];
                if (!(row["stances"]?[group] is JObject stances)) continue;
                int[] rows = ordered[lg] ?? (ordered[lg] = NativePolitics.Ordered(w, lg));
                for (int step = 0; step < rows.Length; step++)
                {
                    if (lawRows == null) lawRows = w.Data["laws"]["rows"];
                    var law = lawRows[rows[step]];
                    string key = ((string)law["id"]).Substring(group.Length + 1);
                    int stance = (int?)stances[key] ?? 0;
                    if (stance == 0) continue;
                    var c = new Choice { Lg = lg, Step = step, Name = (string)law["name"], Stance = stance };
                    // stable descending insert (same order as OrderByDescending on stance)
                    int pos = choices.Count;
                    while (pos > 0 && choices[pos - 1].Stance < stance) pos--;
                    choices.Insert(pos, c);
                }
            }
            var approve = new JArray();
            for (int i = 0, k = 0; i < choices.Count && k < 3; i++)
                if (choices[i].Stance > 0) { approve.Add(ChoiceObj(choices[i])); k++; }
            var disapprove = new JArray();
            for (int i = choices.Count - 1, k = 0; i >= 0 && k < 3; i--)
                if (choices[i].Stance < 0) { disapprove.Add(ChoiceObj(choices[i])); k++; }
            return new JObject { ["approve"] = approve, ["disapprove"] = disapprove };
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
            Dictionary<int, JObject> wantsByType = null;
            int[][] ordered = null;
            JObject WantsOf(int type, JObject row)
            {
                if (wantsByType == null)
                {
                    wantsByType = new Dictionary<int, JObject>();
                    ordered = new int[NativePolitics.LawKeys.Length][];
                }
                if (!wantsByType.TryGetValue(type, out var r))
                {
                    r = Wants(w, row, ordered);
                    wantsByType.Add(type, r);
                }
                return r; // a repeat insertion is deep-cloned by JContainer (already parented)
            }
            foreach (var m in list)
            {
                int type = (int)m["type"];
                var row = (JObject)rows[type];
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
                    ["supports"] = Names(m["supports"]), ["influences"] = Names(m["influences"]), ["wants"] = WantsOf(type, row),
                    ["actions"] = Obj(new { bolster = action, suppress = action, cancel = new { ok = busy } },
                        a => new JObject {
                            ["bolster"] = new JObject { ["ok"] = B(a.bolster.ok), ["why"] = S(a.bolster.why) },
                            ["suppress"] = new JObject { ["ok"] = B(a.suppress.ok), ["why"] = S(a.suppress.why) },
                            ["cancel"] = new JObject { ["ok"] = B(a.cancel.ok) }
                        }),
                    ["revolution"] = (int?)revolution?["id"] == (int)m["id"] ?
                        new JObject { ["progress"] = revolution["progress"], ["activism"] = activism } : null,
                    ["explain"] = Obj(new { support = $"movsupport:{nation}:{typeId}", activism = $"movactivism:{nation}:{typeId}" },
                        a => new JObject { ["support"] = S(a.support), ["activism"] = S(a.activism) }) };
                movements.Add(item);
            }
            return Obj(new { nation, authority = new { capacity, usage, free, cost = 200, explain = $"authority:{nation}" },
                press = new { step, factor, available = factor > 0 }, marks = new[] { .25, .5, .75 }, movements,
                civilWar = new { start = .75, checkpointWeeks = 8 } },
                a =>
                {
                    var marks = new JArray();
                    foreach (var v in a.marks) marks.Add(D(v));
                    return new JObject {
                        ["nation"] = S(a.nation),
                        ["authority"] = new JObject {
                            ["capacity"] = D(a.authority.capacity), ["usage"] = D(a.authority.usage), ["free"] = D(a.authority.free),
                            ["cost"] = I(a.authority.cost), ["explain"] = S(a.authority.explain)
                        },
                        ["press"] = new JObject { ["step"] = I(a.press.step), ["factor"] = D(a.press.factor), ["available"] = B(a.press.available) },
                        ["marks"] = marks,
                        ["movements"] = a.movements,
                        ["civilWar"] = new JObject { ["start"] = D(a.civilWar.start), ["checkpointWeeks"] = I(a.civilWar.checkpointWeeks) }
                    };
                });
        }
    }
}
```