# SocietyViews.cs (act)

- C# file: `Unity/Assets/Simulation/Native/SocietyViews.cs`
- JavaScript reference: `ui/screens/population.js`
- Model: claude-opus-5-5 (high effort); 29712 tokens in, 35814 out, about $0.84
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## Changes

1. **Lean `Describe` path in `Cabinets`** (allocations, hot-path restructuring). `Cabinets` can run up to 255 legitimacy breakdowns. Each one used to build the full breakdown `JObject`: conflict objects with nested position arrays, two `Level` objects (6 array allocations each), entities, modifiers. `Describe` then cloned the parts it needed out of that. The lean path builds only the parts object, the score, the level name and the conflict law names. **Estimate (unmeasured): 4–10× on the interests panel.**

2. **Ideology rows cached once per `Cabinets` call** (data layout, caching). Per row and per group, the cache stores the `values` token, the converted doubles and the `weight`. Clash is now computed in one pass with allocation-free Max/Min instead of LINQ closures that re-indexed and re-converted JSON twice per member per row. The helpers reproduce LINQ's NaN semantics exactly. **Estimate (unmeasured): 3–6× on the conflict scan, which is the dominant inner loop.**

3. **Per-nation memoisation across all 255 masks** (algorithmic, caching). Bloc masks, `RelevantGroup`, supporters, clout, votes, whips (strongest of a bloc), `fr`, `kind`, head group, tax tier, confidence loss and imposition are each computed at most once. Previously this was roughly 255×8 repeated `PVal`/`Coalition`/`RelevantGroup` calls, plus O(8²) clout lookups per `Strongest`. **Estimate (unmeasured): 2–4× on the mask filter and breakdown setup.**

4. **Legitimacy total summed from locals** (allocations, hot path). It no longer goes through `parts.Properties().Aggregate` with JSON casts. The order and the `0d` start are unchanged, and the double/long values round-trip exactly, so the result is bit-identical. **Estimate (unmeasured): 1.2×.**

5. **Options sorted with a plain comparison** (allocations). Score, cost and mask are kept as typed locals and sorted with a static comparison, replacing LINQ `OrderByDescending/ThenBy` over JSON casts. Masks are unique, so the order is identical. The free-reform week check is cached on first use and still uses the same expression. **Estimate (unmeasured): 1.1–1.3× on the sort.**

6. **`Read` "wants" loop restructured** (hoisting, caching).
   - `PVal("law")`, `LawRow` and `Ordered` do not depend on the group, so they are now computed once per law instead of 8 times.
   - The stance of the current best law is cached instead of recomputed for every candidate.
   - Together this roughly halves the `Stance` calls. **Estimate (unmeasured): 2–3× for the interests group list.**

7. **Cabinet names cached per group** (allocations). `(string)name` is read once per group and the string is joined from a reused buffer, replacing `Where`/`Select` closures per mask. **Estimate (unmeasured): minor.**

8. **`Level` tables made static arrays** (allocations). The output is the same. **Estimate (unmeasured): minor.**

Note on the reference: the supplied JavaScript (`ui/screens/population.js`) does not implement this view (interest groups and cabinet legitimacy). I therefore treated the current C# behaviour as the reference and kept every output value, type, key order and option order identical.

## Risks

- Changes 1–3 and 6 assume these are pure, deterministic reads of world state for a fixed world and nation: `PVal`, `NativePolitics.Coalition`, `RelevantGroup`, `PositionView`, `Stance`, `LawRow` and `Ordered`. Under that assumption the results are identical; only call counts and their relative order change. If any of them had side effects, those side effects would happen less often.
- Change 2 assumes `PositionView` returns the same rows on repeated calls within one `Cabinets` invocation.
- Change 4 assumes `PVal` returns `double`, which the existing `double x = PVal(...)` usages indicate.

## Optimised file

```csharp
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

        static readonly double[] PowerMods = { .5, .2, 0 };
        static readonly int[] CloutWeights = { 120, 75, 25 };
        static readonly int[] VoteWeights = { 0, 65, 110 };
        static readonly int[] LevelThreshold = { 0, 25, 50, 75, 90 };
        static readonly string[] LevelNames = { "Illegitimate", "Unacceptable", "Contested", "Legitimate", "Righteous" };
        static readonly int[] LevelOpposition = { -3, -2, -1, 0, 0 };
        static readonly double[] LevelSpeed = { 0, -.25, 0, 0, .25 };
        static readonly double[] LevelRadicals = { .5, .25, 0, 0, 0 };
        static readonly double[] LevelLoyalists = { 0, 0, 0, .25, .33 };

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
            bool wantsLaws = route == "interests" && t.Has("laws");
            int lawCount = NativePolitics.LawKeys.Length;
            int[] lawCurrent = null;
            int[][] lawCands = null;
            if (wantsLaws)
            {
                // Law state and candidate order do not depend on the group: compute once per law.
                lawCurrent = new int[lawCount];
                lawCands = new int[lawCount][];
                var buf = new List<int>();
                for (int lg = 0; lg < lawCount; lg++)
                {
                    int step = (int)PVal(w, "law", n * lawCount + lg);
                    int current = NativePolitics.LawRow(w, lg, step);
                    lawCurrent[lg] = current;
                    if (current < 0) continue;
                    buf.Clear();
                    foreach (int candidate in NativePolitics.Ordered(w, lg)) buf.Add(candidate);
                    lawCands[lg] = buf.ToArray();
                }
            }
            for (int g = 0; g < 8; g++)
            {
                string id = NativePolitics.GroupKeys[g];
                int k = n * 8 + g;
                var row = t["interest_groups"][id];
                double approval = PVal(w, "approval", k), mood = PVal(w, "mood", k);
                var wants = new JArray();
                if (wantsLaws)
                {
                    for (int lg = 0; lg < lawCount; lg++)
                    {
                        int current = lawCurrent[lg];
                        if (current < 0) continue;
                        int[] cands = lawCands[lg];
                        if (cands.Length == 0) continue;
                        int best = current;
                        var bestStance = NativePolitics.Stance(w, n, g, best);
                        for (int i = 0; i < cands.Length; i++)
                        {
                            int candidate = cands[i];
                            var stance = NativePolitics.Stance(w, n, g, candidate);
                            if (stance > bestStance) { best = candidate; bestStance = stance; }
                        }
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

        struct CabinetOption
        {
            public JObject Option;
            public int Score;
            public double Cost;
            public int Mask;
        }

        static readonly Comparison<CabinetOption> OptionOrder = (a, b) =>
        {
            int r = b.Score.CompareTo(a.Score);
            if (r != 0) return r;
            r = a.Cost.CompareTo(b.Cost);
            if (r != 0) return r;
            return a.Mask.CompareTo(b.Mask);
        };

        sealed class CabinetNames
        {
            readonly JArray groups;
            readonly string[] names = new string[8];
            int done;
            readonly List<string> buf = new List<string>(8);

            public CabinetNames(JArray groups) { this.groups = groups; }

            public string For(int mask)
            {
                buf.Clear();
                int count = groups.Count;
                for (int g = 0; g < count; g++)
                {
                    if ((mask & (1 << g)) == 0) continue;
                    string name;
                    if ((uint)g < 8u)
                    {
                        if ((done & (1 << g)) == 0) { names[g] = (string)groups[g]["name"]; done |= 1 << g; }
                        name = names[g];
                    }
                    else name = (string)groups[g]["name"];
                    buf.Add(name);
                }
                return string.Join(" + ", buf);
            }
        }

        static JObject Describe(LegitimacyCache cache, CabinetNames names, int mask, out int score)
        {
            Compute(cache, mask, false, out var parts, out score, out int level);
            var conflicts = new JArray();
            var laws = cache.ConflictLaws;
            for (int i = 0; i < laws.Count; i++) conflicts.Add(laws[i].Token["name"]);
            return new JObject {
                ["mask"] = mask, ["score"] = score, ["level"] = LevelNames[level], ["parts"] = parts,
                ["conflicts"] = conflicts,
                ["names"] = names.For(mask)
            };
        }

        static void Cabinets(NativeWorld w, int n, int cabinet, JObject data)
        {
            var cache = new LegitimacyCache(w, n);
            var names = new CabinetNames((JArray)data["groups"]);
            data["current"] = Describe(cache, names, cabinet, out _);
            int blocked = (int)PVal(w, "insurrection", n);
            var options = new List<CabinetOption>(64);
            bool freeKnown = false, free = false;
            for (int mask = 1; mask < 256; mask++)
            {
                if (mask == cabinet || (mask & ~cabinet & blocked) != 0) continue;
                bool ok = true;
                double removed = 0;
                for (int g = 0; g < 8 && ok; g++)
                {
                    if ((mask & (1 << g)) != 0)
                    {
                        int bloc = cache.Bloc(g);
                        ok = cache.Relevant(g) && (mask & bloc) == bloc;
                    }
                    else if ((cabinet & (1 << g)) != 0) removed += cache.Supporters(g);
                }
                if (!ok) continue;
                var option = Describe(cache, names, mask, out int score);
                if (!freeKnown) { free = (int)w.State["week"] < (int)data["freeUntil"]; freeKnown = true; }
                double cost = free ? 0 : removed * .25;
                option["cost"] = cost;
                options.Add(new CabinetOption { Option = option, Score = score, Cost = cost, Mask = mask });
            }
            options.Sort(OptionOrder);
            var sorted = new JArray();
            for (int i = 0; i < options.Count; i++) sorted.Add(options[i].Option);
            data["options"] = sorted;
        }

        public static int BlocMask(NativeWorld w, int n, int g) => NativePolitics.Coalition(w, n, g);

        static double Gain(int points) => points < 50 ? (points - 50) * .0006 : points >= 75 ? (points - 74) * .0005 : 0;

        static JObject Level(int i) => new JObject {
            ["threshold"] = LevelThreshold[i],
            ["name"] = LevelNames[i],
            ["opposition"] = LevelOpposition[i], ["speed"] = LevelSpeed[i],
            ["radicals"] = LevelRadicals[i], ["loyalists"] = LevelLoyalists[i]
        };

        sealed class PositionRow
        {
            public readonly JToken Token;
            JToken values;
            bool hasValues;
            readonly double[] v = new double[8];
            int done;
            double weight;
            bool hasWeight;

            public PositionRow(JToken token) { Token = token; }

            double At(int i)
            {
                if (!hasValues) { values = Token["values"]; hasValues = true; }
                if ((uint)i >= 8u) return (double)values[i];
                if ((done & (1 << i)) == 0) { v[i] = (double)values[i]; done |= 1 << i; }
                return v[i];
            }

            public double Value(int group, int whip) => (At(group) + At(whip)) / 2;

            public double Weight()
            {
                if (!hasWeight) { weight = (double)Token["weight"]; hasWeight = true; }
                return weight;
            }
        }

        sealed class LegitimacyCache
        {
            public readonly NativeWorld W;
            public readonly int N, Fr, Kind;
            readonly double[] clout = new double[8], votes = new double[8], supporters = new double[8];
            readonly int[] bloc = new int[8], whip = new int[8];
            readonly bool[] relevant = new bool[8];
            int cloutDone, votesDone, supportersDone, blocDone, whipDone, relevantDone;
            bool headDone, tailDone, positionsDone;
            int headGroup;
            public int Tier;
            public double Loss, Imposition;
            List<PositionRow[]> positions;
            public readonly int[] MemG = new int[8], MemW = new int[8];
            public readonly double[] Vals = new double[8];
            public readonly List<PositionRow> ConflictLaws = new List<PositionRow>();

            public LegitimacyCache(NativeWorld w, int n)
            {
                W = w; N = n;
                Fr = (int)PVal(w, "law", n * 21 + 13);
                Kind = (int)PVal(w, "governance", n);
            }

            public double Clout(int g)
            {
                if ((cloutDone & (1 << g)) == 0) { clout[g] = PVal(W, "clout", N * 8 + g); cloutDone |= 1 << g; }
                return clout[g];
            }

            public double Votes(int g)
            {
                if ((votesDone & (1 << g)) == 0) { votes[g] = PVal(W, "votes", N * 8 + g); votesDone |= 1 << g; }
                return votes[g];
            }

            public double Supporters(int g)
            {
                if ((supportersDone & (1 << g)) == 0) { supporters[g] = PVal(W, "supporters", N * 8 + g); supportersDone |= 1 << g; }
                return supporters[g];
            }

            public int Bloc(int g)
            {
                if ((blocDone & (1 << g)) == 0) { bloc[g] = BlocMask(W, N, g); blocDone |= 1 << g; }
                return bloc[g];
            }

            public bool Relevant(int g)
            {
                if ((relevantDone & (1 << g)) == 0) { relevant[g] = NativePolitics.RelevantGroup(W, N, g); relevantDone |= 1 << g; }
                return relevant[g];
            }

            public int Strongest(int b)
            {
                int best = -1;
                for (int g = 0; g < 8; g++)
                    if ((b & (1 << g)) != 0 && (best < 0 || Clout(g) > Clout(best))) best = g;
                return best;
            }

            public int Whip(int g)
            {
                if ((whipDone & (1 << g)) == 0) { whip[g] = Strongest(Bloc(g)); whipDone |= 1 << g; }
                return whip[g];
            }

            public int HeadGroup()
            {
                if (!headDone) { headGroup = (int)PVal(W, "headGroup", N, -1); headDone = true; }
                return headGroup;
            }

            public void EnsureTail()
            {
                if (tailDone) return;
                int fr = Fr;
                Tier = (int)PVal(W, "taxPressure", N, 2);
                Loss = fr == 0 ? 0 : (1 - PVal(W, "confidence", N, 1)) * Math.Max(0, (fr == 1 ? .8 : 1) - PVal(W, "reliefNow", N));
                Imposition = PVal(W, "impositionBonus", N);
                tailDone = true;
            }

            public List<PositionRow[]> Positions()
            {
                if (!positionsDone)
                {
                    if (W.State["politics"]["ideology"]?[N] is JArray arr)
                    {
                        var all = new List<PositionRow[]>();
                        var list = new List<PositionRow>();
                        foreach (var rows in NativePolitics.PositionView(W, arr))
                        {
                            list.Clear();
                            foreach (var row in rows) list.Add(new PositionRow(row));
                            all.Add(list.ToArray());
                        }
                        positions = all;
                    }
                    positionsDone = true;
                }
                return positions;
            }
        }

        // Same semantics as Enumerable.Max over doubles (leading NaNs skipped, NaN only if all NaN).
        static double MaxOf(double[] v, int count)
        {
            double value = v[0];
            int i = 1;
            while (double.IsNaN(value))
            {
                if (i >= count) return value;
                value = v[i++];
            }
            for (; i < count; i++)
            {
                double x = v[i];
                if (x > value) value = x;
            }
            return value;
        }

        // Same semantics as Enumerable.Min over doubles (any NaN yields NaN).
        static double MinOf(double[] v, int count)
        {
            double value = v[0];
            if (double.IsNaN(value)) return value;
            for (int i = 1; i < count; i++)
            {
                double x = v[i];
                if (x < value) value = x;
                else if (double.IsNaN(x)) return x;
            }
            return value;
        }

        public static JObject LegitimacyBreakdown(NativeWorld w, int n, int mask) =>
            Compute(new LegitimacyCache(w, n), mask, true, out _, out _, out _);

        static JObject Compute(LegitimacyCache c, int mask, bool full, out JObject parts, out int score, out int level)
        {
            int fr = c.Fr, kind = c.Kind;
            int count = 0, seen = 0, entityCount = 0;
            double power = 0, votes = 0;
            JArray entities = full ? new JArray() : null;
            int[] memG = c.MemG, memW = c.MemW;
            for (int g = 0; g < 8; g++)
            {
                if ((mask & (1 << g)) == 0) continue;
                int bloc = c.Bloc(g);
                power += c.Clout(g);
                votes += c.Votes(g);
                memG[count] = g;
                memW[count] = c.Whip(g);
                count++;
                if ((seen & (1 << g)) == 0)
                {
                    entityCount++;
                    if (full) entities.Add(bloc);
                    seen |= bloc;
                }
            }
            int allowed = 1 + (fr != 0 ? 1 : 0) + (kind == 3 ? 1 : 0);
            int head = kind == 3 ? c.Strongest(mask) : c.HeadGroup();
            int bonus = (fr == 0 ? 30 : 0) + (kind == 1 ? 20 : kind == 2 ? 10 : 0);
            double powerMod = PowerMods[fr], governmentMod = kind == 1 ? .1 : kind == 2 ? .2 : 0;
            double mult = 1 + powerMod + governmentMod, incoherence = 0;
            JArray conflicts = full ? new JArray() : null;
            var laws = c.ConflictLaws;
            laws.Clear();
            if (count > 1 && c.Positions() is List<PositionRow[]> sets)
            {
                double[] vals = c.Vals;
                for (int s = 0; s < sets.Count; s++)
                {
                    var rows = sets[s];
                    double worst = 0;
                    PositionRow law = null;
                    for (int r = 0; r < rows.Length; r++)
                    {
                        var row = rows[r];
                        for (int i = 0; i < count; i++) vals[i] = row.Value(memG[i], memW[i]);
                        double clash = (MaxOf(vals, count) - MinOf(vals, count)) * row.Weight();
                        if (clash > worst) { law = row; worst = clash; }
                    }
                    if (law == null) continue;
                    double points = worst * 2.5 * mult;
                    incoherence -= points;
                    if (full)
                    {
                        var positionsArr = new JArray();
                        for (int i = 0; i < count; i++) positionsArr.Add(new JArray(memG[i], law.Value(memG[i], memW[i])));
                        var lt = law.Token;
                        conflicts.Add(new JObject {
                            ["law"] = lt["name"], ["group"] = lt["group"], ["points"] = points, ["weight"] = lt["weight"],
                            ["mult"] = mult, ["positions"] = positionsArr
                        });
                    }
                    else laws.Add(law);
                }
            }
            int weight = CloutWeights[fr];
            c.EnsureTail();
            int tier = c.Tier;
            double loss = c.Loss;
            double pClout = power * weight;
            double pVotes = votes * (VoteWeights[fr] + (kind == 2 ? 10 : kind == 3 ? 20 : 0));
            int pSize = Math.Min(0, 20 * (allowed - entityCount));
            int pHead = head >= 0 && (mask & (1 << head)) != 0 ? bonus : 0;
            int pTaxes = Tax[tier];
            double pConf = loss == 0 ? 0 : -50 * loss;
            double pImp = c.Imposition;
            parts = new JObject {
                ["clout"] = pClout, ["votes"] = pVotes,
                ["size"] = pSize, ["head"] = pHead,
                ["taxes"] = pTaxes, ["confidence"] = pConf, ["imposition"] = pImp,
                ["incoherence"] = incoherence
            };
            double total = 0d;
            total += pClout;
            total += pVotes;
            total += pSize;
            total += pHead;
            total += pTaxes;
            total += pConf;
            total += pImp;
            total += incoherence;
            score = Math.Clamp((int)Math.Floor(total + .5), 0, 100);
            level = score >= 90 ? 4 : score / 25;
            if (!full) return null;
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
```