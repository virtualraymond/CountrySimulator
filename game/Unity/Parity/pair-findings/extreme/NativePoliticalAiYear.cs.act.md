# NativePoliticalAiYear.cs (act)

- C# file: `Unity/Assets/Simulation/Native/NativePoliticalAiYear.cs`
- JavaScript reference: `core/ai/cabinet.js`
- Model: claude-opus-5-5 (high effort); 15008 tokens in, 18459 out, about $0.43
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## Changes

1. **Trade-book year conversion (`Year`)**: allocations and data layout. `values.Values<double>().ToArray()` ran Newtonsoft's generic `Convert` iterator over every element of the book, which has nNations²·nGoods entries, and grew the array several times. The new `BookValues` fills a pre-sized `double[]`. It unboxes `double` directly and converts `long` with `(double)l`, which is the same result as `Convert.ChangeType`. If any element is not a plain `JValue` holding a double or long, it falls back to the original LINQ call, so flattening of nested tokens and every exception stay the same. Estimated speedup for this step: about 3–6x (unmeasured). This is likely the largest local cost.
2. **Promise check (`Proposals`)**: algorithmic, removing repeated parsing. For every law option, `p["promises"].Any(...)` repeated the token lookup, allocated a closure and enumerator, and re-parsed four fields per promise. A `PromiseIndex` now materialises the promise list once, on the first check. It parses each field lazily, the first time the original would have parsed it, and caches it. The scan keeps the same order and short-circuit. Estimated speedup for this check: about 5–20x (unmeasured).
3. **Per-option invariants hoisted (`Proposals`)**: hot-path restructuring.
   - `Read(…"standard", n)` and `ReservesOk(w, n)` are each computed once, lazily, at the point the original first evaluated them. Later checks use the cached value.
   - The current-law id is fetched once per law group instead of per option.
   - `w.State["nations"]` is looked up once.
   - Estimated speedup for the filter part of the option loop: about 1.3–2x (unmeasured).
4. **Partner loop invariants hoisted (`Diplomacy`)**: hot-path restructuring. `d["hegemon"]` parsing is now read once, lazily, at its first original evaluation. `s["nations"]` and `w.Data["nations"]["rows"]` are also hoisted. Estimated speedup for the partner loop overhead: about 1.2–1.5x (unmeasured).
5. **`Slice` without LINQ**: allocations. `Enumerable.Range(...).Select(...)` plus the `JArray(IEnumerable)` constructor became a plain loop with `JArray.Add`. Each item goes through the same `Add` path, so the resulting tokens are identical. Estimated speedup for `Slice`: about 1.5–2x (unmeasured).
6. **`Any()` on law rows replaced by `HasValues`**: allocations. The result is equivalent for every token type and saves an enumerator allocation. Gain is negligible (unmeasured).
7. **`Concede`**: hot-path restructuring. `w.Data["laws"]["rows"]` is now fetched lazily, once, inside the loop. Gain is negligible (unmeasured).

## Risks

- **Change 2**: results are identical only if the `NativePolitics` calls made between checks (`RetryWeek`, `CampaignOpen`, `Odds`, `WindowOpen`) do not modify `politics.promises`. They are read-side queries in the reference, so this should hold. Otherwise none: exceptions from malformed promises happen at the same point as before.
- **Change 3**: results are identical only if `Read`, `ReservesOk` and the `laws` tokens are not modified by the `NativePolitics` calls made in between. These are read-only in the reference, so this should hold.
- **All other changes**: none.

```csharp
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

        static int Year(Desk ctx)
        {
            var w = ctx.W;
            int n = ctx.N;
            var s = w.State;
            var packet = new JObject { ["n"] = n, ["cash"] = Read(w, s["nations"], "treasury", n) };
            if (s["politics"] is JObject p && w.Data["laws"]?["rows"]?.HasValues == true)
            {
                var rows = NativePolitics.OrderedLaws(w);
                if (p["campaign"][n] is JObject c) packet["campaign"] = Concede(ctx, p, rows, c);
                else packet["laws"] = Proposals(ctx, p, rows);
            }
            var relations = s["diplo"] is JObject diplo ? Diplomacy(ctx, diplo) : null;
            var year = (s["trade"] as JObject)?["book"]?["year"];
            var result = YearDesk.Run(packet, year is JObject ? w.Column<double>(year) :
                year is JArray values ? BookValues(values) : Array.Empty<double>(), relations);
            foreach (var cmd in result["commands"])
                ctx.Queue(Scalar.Text(cmd["kind"]), (JObject)cmd["args"], Scalar.Text(cmd["act"]), (JObject)cmd["reason"]);
            return Scalar.Integer(result["units"]);
        }

        // Same result as values.Values<double>().ToArray(): fast path for flat arrays of double/long JValues,
        // exact fallback to the Newtonsoft path for anything else (nested tokens, other value types, nulls).
        static double[] BookValues(JArray values)
        {
            int count = values.Count;
            if (count == 0) return values.Values<double>().ToArray();
            var arr = new double[count];
            for (int i = 0; i < count; i++)
            {
                if (values[i] is JValue v)
                {
                    object val = v.Value;
                    if (val is double d) { arr[i] = d; continue; }
                    if (val is long l) { arr[i] = (double)l; continue; }
                }
                return values.Values<double>().ToArray();
            }
            return arr;
        }

        static JArray Slice(NativeWorld w, JObject p, int n, string key)
        {
            var a = new JArray();
            int b = n * Parties.Length;
            for (int i = 0; i < Parties.Length; i++) a.Add(Read(w, p, key, b + i));
            return a;
        }

        // Lazily parsed view of politics.promises; evaluates fields in the same order and on the same first
        // occasion as the original per-option LINQ Any, caching each parsed field afterwards.
        sealed class PromiseIndex
        {
            readonly JToken[] items;
            readonly int[] vals;
            readonly byte[] known;

            public PromiseIndex(JToken source)
            {
                if (source == null) throw new ArgumentNullException("source");
                var list = new List<JToken>();
                foreach (var x in source) list.Add(x);
                items = list.ToArray();
                vals = new int[items.Length * 4];
                known = new byte[items.Length];
            }

            int Get(int i, int f, string key)
            {
                int bit = 1 << f;
                if ((known[i] & bit) == 0)
                {
                    vals[i * 4 + f] = Scalar.Integer(items[i][key]);
                    known[i] |= (byte)bit;
                }
                return vals[i * 4 + f];
            }

            public bool Blocks(int n, int lg, int step, int week)
            {
                for (int i = 0; i < items.Length; i++)
                {
                    if (Get(i, 0, "nation") != n) continue;
                    if (Get(i, 1, "lg") != lg) continue;
                    if (Get(i, 2, "step") == step) continue;
                    if (Get(i, 3, "by") > week) return true;
                }
                return false;
            }
        }

        static JObject Proposals(Desk ctx, JObject p, int[][] rows)
        {
            int n = ctx.N;
            var w = ctx.W;
            int week = Scalar.Integer(w.State["week"]);
            var options = new JArray();
            var laws = w.Data["laws"]["rows"];
            var nations = w.State["nations"];
            PromiseIndex promises = null;
            bool standardRead = false, standardIs3 = false;
            bool reservesRead = false, reservesOk = false;
            for (int lg = 0; lg < Groups.Length; lg++)
            {
                int cur = (int)Read(w, p, "law", n * Groups.Length + lg);
                int[] steps = rows[lg];
                bool curRead = false;
                JToken curId = null;
                for (int step = 0; step < steps.Length; step++)
                {
                    if (cur == step) continue;
                    int row = steps[step];
                    string id = Scalar.Text(laws[row]["id"]);
                    bool skip = NativePolitics.RetryWeek(w, n, lg, step) > week + 1;
                    if (!skip)
                    {
                        if (promises == null) promises = new PromiseIndex(p["promises"]);
                        skip = promises.Blocks(n, lg, step, week);
                    }
                    if (!skip) skip = !string.IsNullOrEmpty(NativePolitics.CampaignOpen(w, n, lg, step));
                    if (!skip)
                    {
                        if (!standardRead) { standardIs3 = Read(w, nations, "standard", n) == 3; standardRead = true; }
                        if (standardIs3 && id.StartsWith("monetary_standard.", StringComparison.Ordinal))
                        {
                            if (!reservesRead) { reservesOk = NativePolitics.ReservesOk(w, n); reservesRead = true; }
                            skip = !reservesOk;
                        }
                    }
                    if (skip)
                    {
                        options.Add(JValue.CreateNull());
                        continue;
                    }
                    var o = NativePolitics.Odds(w, n, lg, step);
                    if (!curRead)
                    {
                        curId = cur >= 0 && cur < steps.Length ? laws[steps[cur]]["id"] : null;
                        curRead = true;
                    }
                    options.Add(new JObject
                    {
                        ["row"] = row,
                        ["id"] = id,
                        ["group"] = Groups[lg],
                        ["current"] = curId,
                        ["window"] = NativePolitics.WindowOpen(w, n, lg),
                        ["votes"] = o["st"],
                        ["win"] = o["win"],
                        ["support"] = o["S"],
                        ["weeks"] = double.IsInfinity(Scalar.OptionalReal(o["W"]) ?? 0) ? null : o["W"]
                    });
                }
            }
            var d = ctx.Dials;
            return new JObject
            {
                ["options"] = options,
                ["lean"] = Lean.TryGetValue(Scalar.Text(d["arch"]) ?? "", out var lean) ? new JArray(lean) : new JArray(),
                ["horizon"] = d["H"],
                ["hf"] = Scalar.OptionalReal(d["Hf"]) ?? 1,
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
            int n = ctx.N, lg = Scalar.Integer(c["lg"]), target = Scalar.Integer(c["target"]);
            var w = ctx.W;
            var o = NativePolitics.Odds(w, n, lg, target, c);
            int g = Scalar.Integer(YearDesk.Run(new JObject
            {
                ["opponent"] = true,
                ["win"] = o["win"],
                ["votes"] = o["st"],
                ["patrons"] = c["patron"] as JArray ?? new JArray(),
                ["clout"] = Slice(w, p, n, "clout")
            })["opponent"]);
            if (g < 0) return new JObject();
            var copy = (JObject)c.DeepClone();
            copy["conceded"] = new JArray(g);
            var next = NativePolitics.Odds(w, n, lg, target, copy);
            var promises = new JArray();
            JToken lawRows = null;
            for (int l = 0; l < Groups.Length; l++) if (l != lg)
                {
                    int step = (int)Read(w, p, "law", n * Groups.Length + l);
                    if (step < 0 || step >= rows[l].Length) continue;
                    if (lawRows == null) lawRows = w.Data["laws"]["rows"];
                    var law = lawRows[rows[l][step]];
                    promises.Add(new JArray(Groups[l], law["id"], Scalar.OptionalInteger(law["stances"]?[Parties[g]]) ?? 0));
                }
            return new JObject { ["promises"] = promises, ["group"] = Parties[g], ["before"] = o["win"], ["after"] = next["win"] };
        }

        static YearDesk.Relations Diplomacy(Desk ctx, JObject d)
        {
            int n = ctx.N;
            var w = ctx.W;
            var s = w.State;
            int count = Scalar.Integer(s["dims"]["nNations"]), goods = Scalar.Integer(s["dims"]["nGoods"]);
            int player = Scalar.OptionalInteger(s["ai"]["difficulty"]) == 2 ? Scalar.OptionalInteger((s["setup"] as JObject)?["player"]) ?? -1 : -1;
            var partners = new YearDesk.Partner[count];
            var diplomacy = new NativeDiplomacy(w);
            bool embassies = d["embassy"] is JObject;
            var nations = s["nations"];
            JToken nationRows = null;
            bool hegemonRead = false;
            int? hegemon = null;
            for (int m = 0; m < count; m++)
            {
                int i = n * count + m;
                bool embassy = Read(w, d, "embassy", i) != 0, open = false;
                string proposal = null;
                if (m != n)
                {
                    if (!hegemonRead) { hegemon = Scalar.OptionalInteger(d["hegemon"]); hegemonRead = true; }
                    if (m != hegemon)
                    {
                        double rel = Read(w, d, "rel", i);
                        string kind = rel >= 40 ? "pact" : rel >= 20 ? "treaty" : null;
                        if (kind != null && string.IsNullOrEmpty(diplomacy.ProposalError(n, m, kind))) proposal = kind;
                        if (embassies && kind == null && diplomacy.ProposalError(n, m, "treaty") == "relations"
                            && string.IsNullOrEmpty(diplomacy.EmbassyError(n, m))) open = true;
                    }
                }
                if (nationRows == null) nationRows = w.Data["nations"]["rows"];
                partners[m] = new YearDesk.Partner
                {
                    Id = Scalar.Text(nationRows[m]["id"]),
                    Level = (int)Read(w, d, "agree", i),
                    Tariff = (int)Read(w, nations, "tariffLevel", m),
                    Proposal = proposal,
                    Open = open,
                    Embassy = embassy,
                    Goodwill = embassy ? NativeDiplomacy.GoodwillOf(w, n, m) : 0
                };
            }
            double par = Read(w, nations, "par", n);
            return new YearDesk.Relations
            {
                Partners = partners,
                Player = player,
                Goods = goods,
                Appetite = Scalar.Integer(ctx.Dials["pacts"]),
                Revenue = Read(w, nations, "revenueYear", n),
                Par = par == 0 ? 1 : par,
                Cost = embassies ? (double?)NativeDiplomacy.EmbassyCost(w, n) : null,
                Recall = true,
                Improve = true
            };
        }
    }
}
```