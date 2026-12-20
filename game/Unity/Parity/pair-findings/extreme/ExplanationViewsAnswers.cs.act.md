# ExplanationViewsAnswers.cs (act)

- C# file: `Unity/Assets/Simulation/Native/ExplanationViewsAnswers.cs`
- JavaScript reference: `worker/explain/answers.js`
- Model: claude-opus-5-5 (high effort); 7193 tokens in, 10482 out, about $0.24
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## Changes

This code builds one explanation entry per request. Most of its cost is in `Get`, `Row` and the JSON lookups, which live in other partial files. The changes below cut the number of those calls and remove LINQ and allocations. They do not change what any call returns. All speedups are **unmeasured estimates**.

1. **Algorithmic, allocations: `VerdictGap` rival search caches the best total.** Each step now does one `Get(v,"total",i)` lookup and compares it against a cached `best`. Before, it did two lookups per step, plus another for `total[r]` at the end. The values compared are the same. Estimate: about 2x on the rival loop, about 1.3–1.5x for the whole `gap` entry.
2. **Algorithmic, allocations: law grouping in one pass with no LINQ.** The old `Rows("economic_system")` and `Rows("tariff")` were two LINQ scans of all laws, each casting `group` and running `OrderBy`. Now one scan collects both index lists. Each list is then sorted with a stable insertion sort on the same `(int?)order ?? 0` key, which gives the same order as `OrderBy`. The econ sort still runs before `Planned`, and the tariff sort after it, so any exception happens at the same point. Estimate: 2–4x on that section, plus no enumerator, closure or delegate allocations.
3. **Hoisting: `CountryId(n)` resolved once in the `gap` measure loop instead of six times.** It is filled in lazily on the first iteration, after that iteration's `Get` calls, so evaluation order and exceptions are unchanged. Estimate: about 1.2x on the parts build.
4. **Hoisting: `YearTrade` computes its two base offsets once.** The per-good index work is now an add instead of two multiplies. A private overload reuses the `count` that `AgreementAnswer` has already read. The summation order is unchanged, and the original `YearTrade(n, m)` is kept for other partial files. Estimate: about 1.1–1.3x on that loop; `Get` still dominates.
5. **Allocations: `recorded` test uses a plain loop.** `rec.Any(lambda)` becomes a short-circuit `foreach`. `Column(...).Cast<object>().Any(Convert.ToBoolean)` becomes `foreach (object x …)`, calling the same `Convert.ToBoolean(object)` on the same boxed values. The `v["rec"]` token is read once instead of twice. Estimate: small, no delegate or iterator allocations.
6. **Hoisting: `DisplayRow` calls `Row` once instead of twice** when `name` is missing. Estimate: up to 2x for that helper.
7. **Allocations, short-circuit (micro):**
   - `args.ElementAtOrDefault(2)` becomes a length check.
   - `rows.Any()` becomes `HasValues`, which gives the same result for JContainer and JValue.
   - `tariffs[0]` is hoisted out of the group loop; it is safe because `tariffs[own]` has already been indexed before the loop.
   - With the LINQ lambdas gone, the remaining local functions can use struct closures.

   Estimate: negligible to small.

A larger gain is possible but not taken. `Get(book, "year", …)` in `YearTrade` and the `Get(v, key, …)` calls could be replaced by fetching the column once with `world.Column(...)` and indexing the array directly. That depends on the semantics of `Get` in another file, so it is listed under Risks.

## Risks

- None of the changes above alter values, operation order, floating-point arithmetic, output or the exception raised. This rests on one assumption: `Get`, `Row` and the JSON indexers are pure reads, which is what their use implies.
- Not done, needs other files: resolving the `year`, `total` and measure columns once to a typed array and indexing it directly. This needs `Get`'s handling of missing or `null` tokens, typed columns and bounds to be confirmed, or exposed as a shared helper. Estimated gain 2–5x for `YearTrade` with many goods (unmeasured).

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
        static readonly string[] MeasureKeys = { "weight", "pros", "welfare", "knowledge", "stability", "destiny" };
        static readonly string[] MeasureNames = { "Weight", "Prosperity", "Welfare", "Knowledge", "Stability", "Destiny" };
        static readonly string[] MeasureIcons = { "scales", "trend", "worker", "book", "flag", "paths" };
        static readonly double[] MeasureWeights = { .2, .2, .2, .15, .1, .15 };
        static readonly string[] GroupKeys = { "millmasters", "squires", "devout", "leagues", "grange", "reform_clubs", "petty_bourgeoisie", "armed_forces" };
        static readonly string[] GroupNames = { "Industrialists", "Landowners", "Devout", "Trade Unions", "Rural Folk", "Intelligentsia", "Petite Bourgeoisie", "Armed Forces" };
        string CountryId(int n) => (string)Row("nations", n)["id"];
        string DisplayRow(string table, int i)
        {
            var row = Row(table, i);
            return (string)row?["name"] ?? (string)row?["id"];
        }
        static string PlainNumber(double v) => v == 0 ? "0" : v.ToString("R", CultureInfo.InvariantCulture);
        static JObject ViewUnit(string unit) => new JObject { ["unit"] = unit };
        static JObject ViewLink(string link) => new JObject { ["link"] = link };
        static JObject Remainder(string key, string label, string icon = "lock") => new JObject { ["key"] = key, ["label"] = label, ["icon"] = icon };
        static JObject Readout(string id, string title, string icon, string unit, JToken value, bool sum, JArray lines, string hint = null, params string[] links)
        {
            var entry = new JObject { ["id"] = id, ["title"] = title, ["icon"] = icon, ["unit"] = unit, ["value"] = value, ["sum"] = sum, ["lines"] = lines, ["links"] = new JArray(links) };
            if (hint != null) entry["hint"] = hint;
            return entry;
        }

        partial void Answers(string kind, string[] args, string id, ref JObject entry)
        {
            if (kind == "answer") entry = AgreementAnswer(args, id);
            if (kind == "gap") entry = VerdictGap(Idx("nations", args[0]), id);
        }

        // Stable sort of law indices by (int?)order ?? 0 — identical ordering to LINQ OrderBy (keys computed up front).
        static int[] SortByOrder(JArray laws, List<int> list)
        {
            int len = list.Count;
            var res = list.ToArray();
            var keys = new int[len];
            for (int i = 0; i < len; i++) keys[i] = (int?)laws[res[i]]["order"] ?? 0;
            for (int i = 1; i < len; i++)
            {
                int k = keys[i], v = res[i], j = i - 1;
                while (j >= 0 && keys[j] > k) { keys[j + 1] = keys[j]; res[j + 1] = res[j]; j--; }
                keys[j + 1] = k; res[j + 1] = v;
            }
            return res;
        }

        bool Planned(JArray laws, int[] econ, JObject politics, int n) =>
            (string)laws[econ[(int)Get(politics, "law", n * 21)]]["id"] == "economic_system.planned_economy";

        JObject AgreementAnswer(string[] args, string id)
        {
            if (!(w["diplo"] is JObject diplo) || !(w["politics"] is JObject politics)) throw new ArgumentException("explain: diplomacy (P5) is off in this game");
            int a = Idx("nations", args[0]), b = Idx("nations", args[1]), count = (int)w["dims"]["nNations"];
            string kind = (args.Length > 2 ? args[2] : null) ?? "treaty";
            int bar = kind switch
            {
                "treaty" => 20,
                "pact" or "guarantee" => 40,
                "alliance" => 60,
                _ => throw new ArgumentException($"explain answer: unknown agreement \"{kind}\" (treaty, pact, guarantee, alliance)")
            };
            double rel = Get(diplo, "rel", b * count + a);
            string an = DisplayRow("nations", a), bn = DisplayRow("nations", b), link = $"relations:{CountryId(b)}:{CountryId(a)}";
            var lines = new JArray(Info("rel", $"Relations of {bn} toward {an} (needs {bar} or more)", "diplomacy", rel, new JObject { ["unit"] = "qty", ["link"] = link }));
            double score = 0;
            JToken rowsTok;
            if ((kind == "treaty" || kind == "pact") && (rowsTok = t["laws"]?["rows"]) != null && rowsTok.HasValues)
            {
                double ga = NativeDiplomacy.GdpGold(world, a), gb = NativeDiplomacy.GdpGold(world, b);
                double cmp = 5 * (ga - gb) / Math.Max(Math.Max(ga, gb), 1e-9), min = Math.Max(30000, Math.Min(ga, gb));
                double trade = YearTrade(a, b, count) / 52;
                void Add(string key, string label, string icon, double value) => lines.Add(Info(key, label, icon, value, ViewUnit("qty")));
                void Side(string key, string name, double basis, double scale, double amount, double cap)
                {
                    double gdp = Math.Max(-10, Math.Min(10, scale * cmp)), volume = Math.Max(1, Math.Min(cap, amount * trade / min));
                    Add(key + "_base", name + ": V3's starting score", "scales", basis);
                    Add(key + "_gdp", name + ": the bigger economy of the two (asker's against theirs)", "trend", gdp);
                    Add(key + "_trade", name + ": the trade between you, against the smaller economy", "trade", volume);
                    score = score + basis + gdp + volume;
                }
                Side("give", "Giving the cut", -25, 2, 50000, 10);
                Side("receive", "Receiving the cut", -5, 4, 100000, 25);
                var laws = (JArray)rowsTok;
                int lawCount = laws.Count;
                var econList = new List<int>();
                var tariffList = new List<int>();
                for (int i = 0; i < lawCount; i++)
                {
                    string grp = (string)laws[i]["group"];
                    if (grp == "economic_system") econList.Add(i);
                    else if (grp == "tariff") tariffList.Add(i);
                }
                var econ = SortByOrder(laws, econList);
                int penalty = Planned(laws, econ, politics, a) != Planned(laws, econ, politics, b) ? -50 : 0;
                Add("econ", "Exactly one side has a Planned economy (-50)", "scales", penalty);
                var tariffs = SortByOrder(laws, tariffList);
                int own = tariffs[(int)Get(politics, "law", b * 21 + 1)];
                int free = tariffs[0];
                double groups = 0;
                int cloutBase = b * 8;
                for (int g = 0; g < 8; g++)
                {
                    double c = Get(politics, "clout", cloutBase + g);
                    double part = 12.5 * c * (NativePolitics.Stance(world, b, g, free) - NativePolitics.Stance(world, b, g, own));
                    groups += part;
                    Add("g_" + GroupKeys[g], $"{GroupNames[g]}: Clout {JsRound(100 * c)}% x stance on freer trade, x 12.5", "people", part);
                }
                score = score + penalty + groups;
                Add("score", $"Total (needs 0 or more; groups {(groups >= 0 ? "+" : "")}{PlainNumber(JsRound(groups * 10) / 10)})", "scales", score);
            }
            return Readout(id, $"Answer of {bn} to a {kind} from {an}", "scroll", "word", rel >= bar && score >= 0 ? "yes" : "no", false, lines,
                (int?)(w["setup"] as JObject)?["player"] == b ? "You answer this on a card; the lines show what an AI government in your place would weigh." : "An AI government answers at once by these two tests.", link);
        }

        double YearTrade(int n, int m) => YearTrade(n, m, (int)w["dims"]["nNations"]);

        double YearTrade(int n, int m, int count)
        {
            int goods = (int)w["dims"]["nGoods"];
            var book = (w["trade"] as JObject)?["book"];
            int baseNm = (n * count + m) * goods, baseMn = (m * count + n) * goods;
            double value = 0;
            for (int g = 0; g < goods; g++) value += Get(book, "year", baseNm + g) + Get(book, "year", baseMn + g);
            return value;
        }

        JObject VerdictGap(int n, string id)
        {
            if (!(w["verdict"] is JObject v) || !(w["progress"] is JObject)) throw new ArgumentException("explain: the Verdict (P6) is off in this game");
            int count = (int)w["dims"]["nNations"], r = -1;
            double best = 0;
            for (int i = 0; i < count; i++)
            {
                if (i == n) continue;
                if (r < 0) { r = i; best = Get(v, "total", i); continue; }
                double ti = Get(v, "total", i);
                if (ti > best) { r = i; best = ti; }
            }
            string name = DisplayRow("nations", n);
            if (r < 0) return Readout(id, "Gap: " + name, "laurel", "qty", 0, false, new JArray(), "No other nation to compare.");
            var parts = new JArray();
            string nid = null;
            for (int i = 0; i < MeasureKeys.Length; i++)
            {
                string key = MeasureKeys[i];
                double a = Get(v, key, n), b = Get(v, key, r), weight = MeasureWeights[i];
                string label = $"{MeasureNames[i]}: {JsRound(a)} against {JsRound(b)} x {JsRound(weight * 100)}%";
                double diff = weight * (a - b);
                if (nid == null) nid = CountryId(n);
                parts.Add(Line(key, label, MeasureIcons[i], diff, ViewLink("verdict:" + nid + ":" + key)));
            }
            double value = Get(v, "total", n) - best;
            bool recorded = false;
            var recTok = v["rec"];
            if (recTok is JArray rec)
            {
                foreach (var x in rec)
                    if (x.Type != JTokenType.Null && (!(x is JValue) || (bool)x)) { recorded = true; break; }
            }
            else if (recTok is JObject)
            {
                System.Collections.IEnumerable col = world.Column(recTok);
                foreach (object x in col)
                    if (Convert.ToBoolean(x)) { recorded = true; break; }
            }
            return Readout(id, $"{(value >= 0 ? "Lead over" : "Gap to")} {DisplayRow("nations", r)}: {name}", "laurel", "qty", value, true,
                Ledger(value, parts, Remainder("cap", "Early-end cap on either total")), recorded ? "Verdict points; scored at year ends." : "The first score comes at the end of the first year.",
                $"verdict:{CountryId(n)}:total", $"verdict:{CountryId(r)}:total");
        }
    }
}
```