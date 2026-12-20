# SocietyViewsRadicals.cs (act)

- C# file: `Unity/Assets/Simulation/Native/SocietyViewsRadicals.cs`
- JavaScript reference: `ui/screens/radicals.js`
- Model: claude-opus-5-5 (high effort); 15349 tokens in, 16987 out, about $0.40
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## Changes

1. **Accumulators instead of JSON (data layout and allocations).** All running sums now live in plain `double` arrays and locals, with separate ones for provinces, jobs, groups, total, history and causes. In the old code each `Add` did a string-keyed `JObject` lookup, an unboxing cast and allocated a new `JValue`. That happened about 5 times per (state × profession) and 24 more times per pair when members are tracked. Results are written into the JSON once, at the end. Estimated 3–6× faster for the bookkeeping in the main loop, and 1.5–3× for the whole method depending on how much `PVal` costs (unmeasured).
2. **History by index (hot-path restructuring).** The old code walked the history `JArray` once per owned state and read `entry["week"]` for each entry. The new code precomputes `week % 53` once into an `int[]` and adds into arrays. Removes about 53 × (owned states) token reads and writes; estimated 2–4× faster for that part (unmeasured).
3. **Causes hoisted (hoisting and algorithmic).** Before, every owned state re-checked `p[field] is JObject` and fetched `w.Column(...)` for both source tables. That check now runs once, on the first owned state. The `monthHeads` value used as the basis was looked up once per key (18 per state); it is now looked up once per state. Each cause key maps to a fixed slot in a static table, so `causes[key]` string lookups are gone. Estimated 5–15× faster for that block (unmeasured).
4. **Interest-group leanings from arrays (data layout).** The leaning split now reads the per-profession sums from arrays rather than `jobs[j][key]` and `groups[g][key]` tokens, and drops the `new[] {...}` key arrays it allocated. Estimated 3–5× faster for that block (unmeasured).
5. **Invariants hoisted out of the inner loop (hoisting).** `households["wl"]`, `state["health"]["solAdd"]`, `p["policeRelief"] is JObject`, `t["states"]` and the job count are now read once. Small to moderate gain, about 1.1–1.3× when expectations are tracked (unmeasured).
6. **Tooltip and effects without per-state overhead (allocations).** The `params double[]` arrays are now static. The local closure, the LINQ `Select` with `string.Join`, and the `ToLowerInvariant` calls on every state are gone. The output strings are character-for-character the same and still use the same culture formatting. Minor, about 1.05× (unmeasured).
7. **Distinct cause-key list built once (allocations).** It is now a static array instead of LINQ `Concat`/`Distinct` on every call. Negligible gain.

## Risks

- **Where an out-of-range error surfaces.** If `NativePolitics.GroupKeys` had fewer than 8 entries, the old code failed inside the loop and the new code fails during the final write-back. Both points come before any `data[...]` field except `ready` is assigned, so the visible state is the same.
- **Integer zeros are kept.** A JSON field that the original never touched stays an integer `0`, and a touched field becomes a double. This matters because Newtonsoft writes the two differently. The new code tracks which fields were touched, so the saved output is the same.
- **Not done: reading columns directly instead of calling `PVal`.** Reading the `rad`, `loy`, `memberShares`, `moodHistory` and `expected` arrays straight from `w.Column<double>(...)` would probably be the next large gain. I left it out because `PVal`'s rules for fallbacks, NaN and bounds live in `CampaignFields` and are not visible here. It needs that file reviewed first.

## Optimised file

```csharp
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
        static readonly string[] CauseKeys = RadicalSources.Concat(LoyalSources).Distinct().ToArray();
        static readonly int[] RadicalSlot = RadicalSources.Select(k => Array.IndexOf(CauseKeys, k)).ToArray();
        static readonly int[] LoyalSlot = LoyalSources.Select(k => Array.IndexOf(CauseKeys, k)).ToArray();
        static readonly double[] TaxWasteFactors = { .75, .5, .25 };
        static readonly double[] CraneFactors = { .67, .5, .25 };
        static readonly double[] MigrationFactors = { .85, .75, .5 };

        // Untouched fields stay integer 0 (as in the JSON initialisers); touched fields become doubles.
        static JToken Num(bool touched, double value) => touched ? (JToken)value : (JToken)0;

        static int EffectValue(double[] factors, int step, double relief) =>
            (int)Math.Floor(100 * (1 - factors[step - 1]) * (1 - relief) + .5);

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
            int nJobs = jobs.Count;
            var states = new JArray();

            int now = (int)state["week"];
            bool tracking = p["historyStart"]?.Type == JTokenType.Integer;
            int histStart = 0, histLen = 0;
            if (tracking && p["moodHistory"] is JObject)
            {
                histStart = Math.Max((int)p["historyStart"], now - 52);
                histLen = histStart <= now ? now - histStart + 1 : 0;
            }
            var histMod = new int[histLen];
            for (int e = 0; e < histLen; e++) histMod[e] = (histStart + e) % 53;
            var hR = new double[histLen];
            var hL = new double[histLen];

            var households = state["households"];
            bool expected = households["wl"] is JObject && tracking && (int)p["months"] > 0 && p["expected"] is JObject;
            bool members = PVal(w, "cabinet", n) != 0 && p["memberShares"] is JObject;
            var owner = w.Column<int>(state["states"]["nation"]);
            var heads = w.Column<double>(households["heads"]);
            JToken wl = expected ? households["wl"] : null;
            JToken solAdd = expected ? (state["health"] as JObject)?["solAdd"] : null;
            bool hasRelief = p["policeRelief"] is JObject;
            var stateRows = t["states"];

            var jP = new double[nJobs];
            var jR = new double[nJobs];
            var jL = new double[nJobs];
            var jA = new double[nJobs];
            var jE = new double[nJobs];
            var gP = new double[8];
            var gR = new double[8];
            var gL = new double[8];
            int nCauses = CauseKeys.Length;
            var cR = new double[nCauses];
            var cL = new double[nCauses];
            var cRT = new bool[nCauses];
            var cLT = new bool[nCauses];
            double tP = 0, tR = 0, tL = 0;
            bool anyOwned = false;
            bool srcChecked = false, srcR = false, srcL = false;
            int nR = RadicalSources.Length, nL = LoyalSources.Length;

            for (int s = 0; s < owner.Length; s++)
            {
                if (owner[s] != n) continue;
                anyOwned = true;
                var sRow = stateRows[s];
                var stateName = sRow["name"];
                var stateId = sRow["id"];

                int hb = 53 * s;
                for (int e = 0; e < histLen; e++)
                {
                    int i = 2 * (hb + histMod[e]);
                    hR[e] += PVal(w, "moodHistory", i);
                    hL[e] += PVal(w, "moodHistory", i + 1);
                }

                double pp = 0, pr = 0, pl = 0;
                int baseK = s * nJobs;
                for (int j = 0; j < nJobs; j++)
                {
                    int k = baseK + j;
                    double h = heads[k], rad = PVal(w, "rad", k), loy = PVal(w, "loy", k);
                    pp += h; pr += h * rad; pl += h * loy;
                    jP[j] += h; jR[j] += h * rad; jL[j] += h * loy;
                    if (expected)
                    {
                        double level = CampaignFields.Read(w, wl, k) +
                            CampaignFields.Read(w, solAdd, k);
                        jA[j] += h * Math.Clamp(level, 0, 99);
                        jE[j] += h * PVal(w, "expected", k);
                    }
                    if (members)
                    {
                        int mb = k * 8;
                        for (int g = 0; g < 8; g++)
                        {
                            double c = h * PVal(w, "memberShares", mb + g);
                            gP[g] += c; gR[g] += c * rad; gL[g] += c * loy;
                        }
                    }
                }
                bool provTouched = nJobs > 0;
                tP += pp; tR += pr; tL += pl;
                double people = pp;
                double share = people > 0 ? pr / people : 0;
                double turmoil = PVal(w, "unrest", s, 100 * share);
                double relief = PVal(w, "policeRelief", s);
                int step = turmoil >= 75 ? 3 : turmoil >= 50 ? 2 : turmoil >= 25 ? 1 : 0;

                var province = new JObject {
                    ["name"] = stateName, ["id"] = stateId,
                    ["people"] = Num(provTouched, pp), ["rad"] = Num(provTouched, pr), ["loy"] = Num(provTouched, pl)
                };
                province["s"] = s;
                province["share"] = share;
                province["lshare"] = people > 0 ? pl / people : 0;
                if (hasRelief) province["relief"] = relief;
                province["turmoil"] = turmoil;
                province["step"] = step;
                var effects = new JArray();
                string tip = $"Turmoil {Math.Floor(turmoil + .5)}%: the share of this state's people who are radicals.";
                if (step == 0) tip += " Under 25% it has no effect.";
                else
                {
                    int v1 = EffectValue(TaxWasteFactors, step, relief);
                    string s1 = "+" + v1 + "%";
                    effects.Add(new JObject { ["icon"] = "tax", ["label"] = "Tax waste", ["value"] = s1 });
                    int v2 = EffectValue(CraneFactors, step, relief);
                    string s2 = "−" + v2 + "%";
                    effects.Add(new JObject { ["icon"] = "crane", ["label"] = "Construction speed", ["value"] = s2 });
                    int v3 = EffectValue(MigrationFactors, step, relief);
                    string s3 = "−" + v3 + "%";
                    effects.Add(new JObject { ["icon"] = "migration", ["label"] = "Pull on migrants", ["value"] = s3 });
                    string word = step == 1 ? "In turmoil" : step == 2 ? "In high turmoil" : "In extreme turmoil";
                    tip += string.Concat(" ", word, " (steps at 25% / 50% / 75%): ",
                        string.Concat("tax waste ", s1, ", construction speed ", s2, ", pull on migrants ", s3), ".");
                    if (relief != 0) tip += $" Police reduce penalties by {Math.Floor(relief * 100 + .5)}%.";
                    tip += " Strikes can break out.";
                }
                province["effects"] = effects;
                province["tip"] = tip;
                states.Add(province);

                if (!srcChecked)
                {
                    srcChecked = true;
                    srcR = p["gainR"] is JObject && w.Column(p["gainR"]).Length == owner.Length * nR;
                    srcL = p["gainL"] is JObject && w.Column(p["gainL"]).Length == owner.Length * nL;
                }
                if (srcR || srcL)
                {
                    double basis = tracking ? PVal(w, "monthHeads", s, people) : people;
                    if (srcR)
                    {
                        int b = s * nR;
                        for (int i = 0; i < nR; i++) cR[RadicalSlot[i]] += PVal(w, "gainR", b + i) * basis / 100;
                    }
                    if (srcL)
                    {
                        int b = s * nL;
                        for (int i = 0; i < nL; i++) cL[LoyalSlot[i]] += PVal(w, "gainL", b + i) * basis / 100;
                    }
                }
            }

            bool groupsTouched = members && anyOwned && nJobs > 0;
            if (!members && p["lean"] is JObject)
            {
                for (int g = 0; g < 8; g++)
                    for (int j = 0; j < nJobs; j++)
                    {
                        double factor = PVal(w, "lean", (n * nJobs + j) * 8 + g) / 100;
                        gP[g] += jP[j] * factor;
                        gR[g] += jR[j] * factor;
                        gL[g] += jL[j] * factor;
                    }
                if (nJobs > 0) groupsTouched = true;
            }

            if (anyOwned)
                for (int j = 0; j < nJobs; j++)
                {
                    var job = jobs[j];
                    job["people"] = jP[j];
                    job["rad"] = jR[j];
                    job["loy"] = jL[j];
                    if (expected)
                    {
                        job["actual"] = jA[j];
                        job["expected"] = jE[j];
                    }
                }
            if (groupsTouched)
                for (int g = 0; g < 8; g++)
                {
                    var grp = groups[g];
                    grp["people"] = gP[g];
                    grp["rad"] = gR[g];
                    grp["loy"] = gL[g];
                }
            var total = new JObject { ["people"] = Num(anyOwned, tP), ["rad"] = Num(anyOwned, tR), ["loy"] = Num(anyOwned, tL) };

            if (srcR) for (int i = 0; i < nR; i++) cRT[RadicalSlot[i]] = true;
            if (srcL) for (int i = 0; i < nL; i++) cLT[LoyalSlot[i]] = true;
            var causes = new JObject();
            for (int c = 0; c < nCauses; c++)
                causes[CauseKeys[c]] = new JObject { ["rad"] = Num(cRT[c], cR[c]), ["loy"] = Num(cLT[c], cL[c]) };

            var history = new JArray();
            for (int e = 0; e < histLen; e++)
                history.Add(new JObject { ["week"] = histStart + e, ["rad"] = Num(anyOwned, hR[e]), ["loy"] = Num(anyOwned, hL[e]) });

            data["states"] = states;
            // Politics indexes these rows by table slot. The Radicals screen filters empty rows.
            data["professions"] = jobs;
            data["groups"] = groups;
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
```