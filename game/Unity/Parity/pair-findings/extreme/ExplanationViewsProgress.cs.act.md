# ExplanationViewsProgress.cs (act)

- C# file: `Unity/Assets/Simulation/Native/ExplanationViewsProgress.cs`
- JavaScript reference: `worker/explain/progress.js`
- Model: claude-opus-5-5 (high effort); 13439 tokens in, 12344 out, about $0.30
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## Changes

All speedups below are estimates and have not been measured.

1. **TechView "ahead of time" loop** (hot-path restructuring / hoisting). The original called `Era(x)` up to 4 times per tech, and each call did a `Row` lookup, a tier string cast and a switch. It also rebuilt the target tech's branch token (`Row("techs", tech)["branch"]`) on every iteration, and `Known` looked up `w["nations"]` on every call. Now each tech's era is computed once, and the target branch and the nations token are fetched once before the loop. Estimated 2–4× on this loop (unmeasured).
2. **ReaderLiteracy** (hoisting). The loop bound `(int)w["dims"]["nStates"]` was evaluated on every iteration, which meant two dictionary lookups and a cast each time. The `w["states"]`, `w["households"]` and `w["research"]` lookups also ran per state. All of these are now read once before the loop. It is called from both research views. Estimated 1.5–2× (unmeasured).
3. **TechView spread** (hoisting / allocation).
   - `CountryId(n)` was called twice per leg; it is now called once.
   - The `t["states"]["index"]` token is cached after the first leg that needs it, so the original exception behaviour is kept.
   - `w["diplo"]` is looked up once.
   - The empty `new JArray()` that was created when the game has no legs is gone.
   
   Estimated 1.3–2× on that block (unmeasured).
4. **PathLabel.Name** (allocations / LINQ). `FirstOrDefault` with a closure is replaced by a plain `foreach` over the same token children. Matching and exceptions behave the same. Estimated 1.2–1.5× per label (unmeasured).
5. **Static tables** (allocations). The source keys, icons and labels in InnovationView, the year names in TechView, and the press-law multipliers in SpreadFactor were arrays rebuilt on every call. They are now `static readonly` fields. An out-of-range index still throws `IndexOutOfRangeException`. Small gain (unmeasured).
6. **InnovationView links** (redundant work). `Row("techs", head)` was looked up twice; it is now looked up once. Small gain (unmeasured).
7. **Extras** (hoisting). `entry["lines"]` was looked up and cast once per added row. It is now done once, and only when there are rows to add, so the original exception behaviour is unchanged. Small gain (unmeasured).
8. **Progress and ScoreView** (LINQ / redundant calls).
   - `args.ElementAtOrDefault(1)` is replaced by an explicit length check.
   - In the "total" case, `CountryId(n)` is computed once instead of once per measure.
   
   Negligible to small gain (unmeasured).

## Risks

None. Every hoisted lookup is a read-only `JObject` indexer or a pure helper (`Row`, `CountryId`) that the original already evaluated with the same arguments. Lookups that could throw are hoisted lazily or behind the same guards, so exceptions still occur under the same conditions. Floating-point accumulation order is unchanged.

```csharp
using System;
using System.Collections.Generic;
using System.Linq;
using System.Globalization;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed partial class ExplanationViews
    {
        static readonly double[] PressSpread = { -.15, -.1, 0, .25 };
        static readonly string[] SrcKeys = { "base", "uni", "lab", "patents", "cap" };
        static readonly string[] SrcIcons = { "laurel", "book", "gear-run", "scroll", "lock" };
        static readonly string[] SrcLabels = { "Base", "Universities (1 a staffed level, 1.5 with The research seminar)", "Laboratories (2 a staffed level)", "Strong patents (× 1.1)", "Above the literacy cap (goes to tech spread)" };
        static readonly string[] EraYears = { "", "before 1836", "1836–61", "1862–86", "1887–1911" };

        partial void Progress(string kind, string[] args, string id, ref JObject entry)
        {
            if (kind != "rp" && kind != "techcost" && kind != "standing" && kind != "verdict") return;
            int n = Idx("nations", args[0]);
            if (kind == "rp" || kind == "techcost")
            {
                if (!(w["research"] is JObject)) throw new ArgumentException("explain: research (P6) is off in this game (no techs table)");
                entry = kind == "rp" ? InnovationView(n, id) : TechView(n, Idx("techs", args[1]), id);
                return;
            }
            if (!(w["verdict"] is JObject v) || !(w["progress"] is JObject)) throw new ArgumentException("explain: the Verdict (P6) is off in this game");
            if (kind == "verdict") { entry = ScoreView(n, (args.Length > 1 ? args[1] : null) ?? "total", id); return; }
            double value = Get(v, "standing", n);
            string cid = CountryId(n);
            entry = Readout(id, "Prestige: " + DisplayRow("nations", n), "laurel", "qty", value, false, new JArray(
                Info("share", "Share of the continent's real output, last 5 years", "scales", Get(v, "share", n), ViewUnit("pct")),
                Info("full", "Full Prestige (100) at a 20% share", "laurel", null, new JObject { ["word"] = true })),
                value > 0 ? "Updated at year ends." : "The first score comes at the end of the first year.",
                $"verdict:{cid}:weight", $"verdict:{cid}:total");
            entry["spark"] = ViewSpark("standing", n);
        }

        static JObject ViewSpark(string field, int n) => new JObject { ["field"] = field, ["axis"] = "N", ["index"] = n };
        static JObject Extras(JObject entry, JArray extra)
        {
            if (extra.Count > 0)
            {
                var lines = (JArray)entry["lines"];
                foreach (var row in extra) lines.Add(row);
            }
            entry["extraInfo"] = extra.Count;
            return entry;
        }
        double ReaderLiteracy(int n)
        {
            double literate = 0, total = 0;
            int nStates = (int)w["dims"]["nStates"];
            var states = w["states"];
            var households = w["households"];
            var research = w["research"];
            for (int s = 0; s < nStates; s++) if (Get(states, "nation", s) == n)
                {
                    double people = Get(households, "pop", s) * 1000;
                    total += people;
                    literate += people * Get(research, "lit", s);
                }
            return total > 0 ? 100 * literate / total : 0;
        }
        double SchoolBonus(int n, string key)
        {
            double size = Get(w["schools"], "size", n);
            return NativeBlocs.Fx(world, n, key) * (size <= 0 ? 0 : Math.Max(1, Math.Min(5, size)));
        }
        double SpreadFactor(int n, double lit)
        {
            int press = (int)Get(w["politics"], "law", n * 21 + 10, 2);
            double excess = Math.Max(0, -Get(w["research"], "src", n * 5 + 4));
            return (1 + PressSpread[press]) * (1 + SchoolBonus(n, "spread")) * (1 + .2 * excess / (25 + 75 * lit / 100));
        }

        JObject InnovationView(int n, string id)
        {
            var r = w["research"];
            double value = Get(r, "rate", n);
            var parts = new JArray();
            for (int i = 0; i < 5; i++)
            {
                double x = Get(r, "src", 5 * n + i);
                if (i < 2 || Math.Abs(x) > 1e-9) parts.Add(Line(SrcKeys[i], SrcLabels[i], SrcIcons[i], x));
            }
            var lines = Ledger(value, parts, Remainder("rounding", "Rounding", "info"));
            double lit = ReaderLiteracy(n), cap = SchoolBonus(n, "innovCap");
            var extra = new JArray(Info("capv", "Cap: 50 + 150 × people who read" + (cap > 0 ? " + Trade League principle (below)" : ""), "lock", 50 + 150 * Math.Max(0, Math.Min(100, lit)) / 100 + cap, ViewUnit("qty")));
            if (cap > 0) extra.Add(Info("bloc:innovCap", "Trade League principle: Advanced research +5 a Schools level × " + PlainNumber(JsRound(Get(w["schools"], "size", n) * 100) / 100), "crown", cap, ViewUnit("qty")));
            extra.Add(Info("lit", "People who read", "book", lit / 100, ViewUnit("pct")));
            if (Get(r, "src", n * 5 + 4) < 0) extra.Add(Info("spread", "Tech spread from Innovation above the cap and the Press law", "diplomacy", SpreadFactor(n, lit) - 1, ViewUnit("pct")));
            extra.Add(Info("fund", "Education funding (budget slider, universities run at half when unfunded)", "coin", Get(r, "fund", n), ViewUnit("pct")));
            foreach (var x in BlocInfo(n, "spread")) extra.Add(x);
            int head = (int)Get(r, "queue", n * (world.Column(r["queue"]).Length / (int)w["dims"]["nNations"]));
            var headRow = Row("techs", head);
            var entry = Readout(id, "Research: " + DisplayRow("nations", n), "rp", "qty", value, true, lines,
                "Innovation a week, recomputed at month ends. Build universities to raise it; literacy raises the cap.",
                headRow == null ? Array.Empty<string>() : new[] { $"techcost:{CountryId(n)}:{headRow["id"]}" });
            entry["spark"] = ViewSpark("rpWeek", n);
            return Extras(entry, extra);
        }

        JObject TechView(int n, int tech, string id)
        {
            var r = w["research"];
            var nations = w["nations"];
            int nt = t["techs"]["rows"].Count(), nn = (int)w["dims"]["nNations"], i = n * nt + tech;
            int Era(int x) => (string)Row("techs", x)["tier"] switch { "I" or "II" or "III" => 2, "IV" or "V" => 3, "VI" => 4, _ => 0 };
            int era = Era(tech);
            double basis = era switch { 2 => 10000, 3 => 12500, 4 => 15000, _ => 0 }, value = Get(r, "cost", i);
            bool Known(int n0, int t0) => Get(nations, "tech", n0 * nt + t0) == 1;
            bool active = era > 0 && !Known(n, tech);
            var parts = new JArray(Line("base", "Base cost (Era)", "rp", basis));
            var counts = new int[era];
            double raw = 0;
            var branch = Row("techs", tech)["branch"];
            for (int x = 0; x < nt; x++)
            {
                int ex = Era(x);
                if (ex > 0 && ex < era && JToken.DeepEquals(Row("techs", x)["branch"], branch) && !Known(n, x))
                {
                    counts[ex]++;
                    raw += .25 * (era - ex);
                }
            }
            double mult = Math.Max(-1, SchoolBonus(n, "aheadPerSchool"));
            if (active || value != 0)
            {
                for (int x = 0; x < era; x++) if (counts[x] > 0)
                        parts.Add(Line("ahead:" + x, $"Ahead of time: {counts[x]} unknown {EraYears[x]} tech{(counts[x] == 1 ? "" : "s")} in this branch × 25%" + (era - x > 1 ? $" × {era - x} eras apart" : ""), "calendar", basis * .25 * counts[x] * (era - x)));
                if (mult != 0) parts.Add(Line("ahead:schools", "Trade League principle: Advanced research, −5% of the penalty a Schools level", "book", basis * raw * mult));
            }
            double exp = active ? .35 * Get(r, "exp", i) : 0, spread = 0;
            if (active)
            {
                var adjacent = new HashSet<string>();
                string self = CountryId(n);
                JToken stateIndex = null;
                string StateNation(JToken state)
                {
                    if (stateIndex == null) stateIndex = t["states"]["index"];
                    return stateIndex[(string)state] is JToken index ? (string)Row("states", (int)index)["nation"] : null;
                }
                if (t["legs"]?["rows"] is JArray legs)
                {
                    foreach (var leg in legs)
                    {
                        var a = StateNation(leg["from"]); var b = StateNation(leg["to"]);
                        if (a == self) adjacent.Add(b);
                        if (b == self) adjacent.Add(a);
                    }
                }
                var diplo = w["diplo"];
                for (int m = 0; m < nn; m++) if (m != n && Known(m, tech))
                        spread += (adjacent.Contains(CountryId(m)) ? .06 : 0) + .01 * YearTrade(n, m) / 100000 + .04 * Get(diplo, "pact", n * nn + m);
                int first = (int)Get(r, "first", tech);
                double pat = Get(nations, "patents", n, 1) == 0 ? 1.5 : 1, lit = ReaderLiteracy(n);
                if (first >= 0 && first != n && Get(nations, "patents", first, 1) == 2 && (int)w["week"] - Get(r, "firstWeek", tech) < 780) pat *= .5;
                spread = Math.Min(.4, spread * SpreadFactor(n, lit)) * pat * Math.Min(1, lit / 60);
            }
            double cut = basis * (1 + raw * (1 + mult)) * Math.Min(.7, exp + spread), share = exp + spread > 0 ? exp / (exp + spread) : 0;
            parts.Add(Line("exp", "Experience: our buildings that use it", "gear-run", -cut * share));
            parts.Add(Line("spread", "Spread from nations that know it", "diplomacy", -cut * (1 - share)));
            double prog = Get(r, "prog", i);
            var extra = new JArray(Info("prog", "Points already put in", "rp", prog, ViewUnit("qty")), Info("left", "Points left", "rp", Math.Max(0, value - prog), ViewUnit("qty")));
            foreach (var x in BlocInfo(n, "spread", "aheadPerSchool")) extra.Add(x);
            return Extras(Readout(id, $"Cost of {DisplayRow("techs", tech)}: {DisplayRow("nations", n)}", "rp", "qty", value, true,
                Ledger(value, parts, Remainder("snapshot", "Change since the month-end cost snapshot", "timer")),
                value == 0 ? "Already known." : "Learn the earlier techs of this branch to lower the Ahead of Time Penalty. Discounts together are capped at 70%.", "rp:" + CountryId(n)), extra);
        }

        string PathLabel(JToken goal)
        {
            string kind = (string)goal["kind"], x = PlainNumber((double?)goal["x"] ?? 0), pct = PlainNumber(JsRound(((double?)goal["x"] ?? 0) * 100)) + "%";
            string Name(string table, string key)
            {
                string item = (string)goal[key];
                var rows = t[table]?["rows"];
                JToken found = null;
                if (rows != null)
                {
                    foreach (JToken row in rows)
                    {
                        if ((string)row["id"] == item) { found = row; break; }
                    }
                }
                return (string)found?["name"] ?? item.Replace('_', ' ');
            }
            return kind switch
            {
                "made_share" => $"Make {pct} of the continent's {Name("goods", "good")}",
                "svc_share" => $"Sell {pct} of the continent's {Name("services", "service")}",
                "foreign" => $"Lend abroad {pct} of a year's output",
                "deposits_share" => $"Hold {pct} of the continent's bank deposits",
                "techs" => $"Own {x} techs",
                "firsts" => $"Be first to {x} techs",
                "literacy" => $"Reach {pct} literacy",
                "pop_ratio" => $"Grow your people {x} times over",
                "wage_g" => $"Raise workers' real income {x} times",
                "works" => $"Finish {x} great work{(x == "1" ? "" : "s")}",
                "law_not" => $"End {Name("laws", "step")} ({((string)goal["group"]).Replace('_', ' ')})",
                _ => kind.Replace('_', ' ') + " ≥ " + x
            };
        }

        JObject ScoreView(int n, string m, string id)
        {
            var p = w["progress"];
            double V(string key) => Get(w["verdict"], key, n);
            int k = Array.IndexOf(MeasureKeys, m);
            string title = k < 0 ? "Verdict" : MeasureNames[k], icon = k < 0 ? "laurel" : MeasureIcons[k], hint = null;
            var parts = new JArray(); var extra = new JArray();
            var rest = Remainder("clamp", "Kept within 0-100");
            switch (m)
            {
                case "total":
                    {
                        string cid = CountryId(n);
                        for (int i = 0; i < MeasureKeys.Length; i++)
                        {
                            string key = MeasureKeys[i];
                            parts.Add(Line(key, $"{MeasureNames[i]} {JsRound(V(key))} × {JsRound(MeasureWeights[i] * 100)}%", MeasureIcons[i], MeasureWeights[i] * V(key), ViewLink($"verdict:{cid}:{key}")));
                        }
                    }
                    rest = Remainder("early", "Early end: capped at 49", "warning");
                    extra.Add(Info("rank", "Rank (1 = first)", "crown", V("rank"), ViewUnit("qty")));
                    hint = "Scored at every year end from the last five years; final at the end of 1900.";
                    break;
                case "weight":
                    parts.Add(Line("standing", "Prestige: share of the continent's real output × 60%", "laurel", .6 * V("standing"), ViewLink("standing:" + CountryId(n))));
                    parts.Add(Line("rise", "Rise of that share since the first year × 40%", "trend", .4 * V("wRise")));
                    extra.Add(Info("share", "Share of real output, last 5 years", "scales", V("share"), ViewUnit("pct")));
                    break;
                case "pros":
                    parts.Add(Line("level", "Income a head against the median nation × 60%", "coin", .6 * V("pLevel")));
                    parts.Add(Line("rise", "Rise of that ratio since the first year × 40%", "trend", .4 * V("pRise")));
                    extra.Add(Info("r", "Real income a head ÷ the median nation", "coin", V("r"), ViewUnit("ratio")));
                    break;
                case "welfare":
                    parts.Add(Line("growth", "Growth of workers' real income × 60%", "trend", .6 * V("growth")));
                    parts.Add(Line("level", "Workers' real income against the median × 40%", "worker", .4 * V("wLevel")));
                    extra.Add(Info("g", "Workers' real income now ÷ around 1850", "trend", V("g"), ViewUnit("ratio")));
                    extra.Add(Info("wRatio", "Workers' real income ÷ the median nation", "worker", V("wRatio"), ViewUnit("ratio")));
                    break;
                case "knowledge":
                    int count = t["techs"]?["rows"]?.Count() ?? 0;
                    parts.Add(Line("tree", $"Techs owned (40% → 0, 90% → 100 of {(count == 0 ? 124 : count)}) × 70%", "rp", .7 * V("tree")));
                    parts.Add(Line("lit", "Literacy (15% → 0, 90% → 100) × 30%", "book", .3 * V("lit")));
                    extra.Add(Info("literacy", "Literacy now", "book", At((p["feed"] as JObject)?["literacy"], n), ViewUnit("pct")));
                    break;
                case "stability":
                    parts.Add(Line("base", "Start", "flag", 100));
                    parts.Add(Line("marks", "Marks: defaults, famines, turbulent years, falls", "warning", -Get(p, "marks", n)));
                    rest = Remainder("clamp", "Kept within 0-100; an early end scores 0");
                    break;
                case "destiny":
                    string arch = (string)Row("archetypes", (int)Get(p, "archetype", n))?["id"];
                    var goals = arch != null ? t["pathGoals"]?[arch]?[Get(p, "fork", n) == 1 ? 1 : 0] as JArray : null;
                    int goalCount = goals?.Count ?? 0;
                    for (int j = 0; j < goalCount; j++)
                    {
                        double done = Get(w["verdict"], "goal", n * 3 + j);
                        parts.Add(Line("goal" + j, $"Goal: {PathLabel(goals[j])} ({JsRound(100 * done)}% done)", "paths", done >= 1 ? 25 : 15 * Math.Max(0, done)));
                    }
                    parts.Add(Line("works", "Great works (12.5 each, at most 2)", "laurel", V("workPts")));
                    rest = Remainder("cap", "Capped at 100");
                    hint = "Each goal: 25 points when met, else 15 × the share done.";
                    break;
                default: throw new ArgumentException($"explain verdict: unknown measure \"{m}\" (total, {string.Join(", ", MeasureKeys)})");
            }
            return Extras(Readout(id, title + ": " + DisplayRow("nations", n), icon, "score", V(m), true, Ledger(V(m), parts, rest), hint), extra);
        }
    }
}
```