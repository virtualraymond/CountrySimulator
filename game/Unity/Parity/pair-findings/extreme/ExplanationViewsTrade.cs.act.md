# ExplanationViewsTrade.cs (act)

- C# file: `Unity/Assets/Simulation/Native/ExplanationViewsTrade.cs`
- JavaScript reference: `worker/explain/trade.js`
- Model: claude-opus-5-5 (high effort); 8624 tokens in, 11577 out, about $0.27
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## Changes
Ranked from largest to smallest expected gain. All estimates are unmeasured. These are UI explanation builders, so the per-call gains below apply to building one entry, not to the simulation tick.

1. **Tariff exception scan (algorithmic + allocations).** `TariffEntry` used to call `CountryId(n)` for every exception row and `Row("goods", g)["id"]` for every row whose nation matched. Both are now fetched lazily, at most once each, at the same point in evaluation order. The LINQ `FirstOrDefault` and its closure are replaced by a plain loop. Estimated 2–10× on the scan when there are many exceptions.
2. **Embargo preview loop (hot-path restructuring).** The per-route `x["flow"]` lookup and double conversion now happen once instead of twice. The `w["states"]` lookup is hoisted out of the per-route `ImportedRoute` call. Estimated 1.5–2× on the loop.
3. **Route filters in `TariffEntry` and `PreviewTariffException` (hoisting).** The predicate passed to `LiveRoute` used to look up `w["states"]` up to twice per candidate route. It now uses a value captured once per call, through a new private `ImportedRoute` overload that also takes `states`. The original `ImportedRoute(JToken, int)` is kept for other partial files. Estimated 1.2–1.5× on route filtering.
4. **`RouteEntry` lookup and fill minimum (allocations, LINQ removal).**
   - The LINQ `FirstOrDefault` over the route view is now a plain loop.
   - The fill minimum used `Values<double>().Where().DefaultIfEmpty().Min()`, which builds four enumerators. It is now a single pass using the same Newtonsoft conversion, with a fast path for `JValue` doubles.
   - `flow`, `margin` and `landed` are captured when they are first converted, not looked up and converted again 2–4 more times.
   - `r["nation"]` is read once instead of twice.
   - Estimated 1.3–2× on the entry build.
5. **Static tables (allocations).** The level-name `string[7]` and the fraction `double[4]` were allocated on every `TariffEntry` call. They are now `static readonly`. Saves 2 allocations per call, about 1.05×.
6. **Repeated lookups (hoisting).** `w["nations"]` is read once in `fx` and in `TariffEntry`. `w["dims"]["nGoods"]` is read once in the embargo preview. About 1.02×.

## Risks
None. Evaluation order and short-circuiting are kept for every operation that could throw: the token reads come before the `CountryId`/`Row` calls, and both casts in `ImportedRoute` happen before the checks.

- The fill minimum uses the same `Convert` path as `Values<double>()`.
- Min semantics are unchanged: strict `<`, first value kept on ties and for `-0`, and 1 when the list is empty.
- The `w["states"]`/`w["nations"]` reads are pure `JObject` indexers, so reading them once gives the same result.

A bigger gain would come from reading `states.nation`, `markets.price` and the route columns once as typed arrays instead of calling `Get` per element. That needs the `Get`/`RouteView`/`World.Column` internals in other files to expose typed storage, so it is left out.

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
        static readonly string[] TariffLevelNames = { "Maximum Subventions", "High Subventions", "Low Subventions", "No Tariffs or Subventions", "Low Tariffs", "High Tariffs", "Maximum Tariffs" };
        static readonly double[] TariffLevelFractions = { 0, .25, .5, 1 };

        partial void Trade(string kind, string[] args, string id, ref JObject entry)
        {
            if (kind == "tariff") entry = TariffEntry(Idx("nations", args[0]), Idx("goods", args[1]), id);
            if (kind == "route") entry = RouteEntry(string.Join(":", args), id);
            if (kind == "fx")
            {
                int n = Idx("nations", args[0]), m = Idx("nations", args[1]);
                var nations = w["nations"];
                double a = Get(nations, "par", n, 1), b = Get(nations, "par", m, 1);
                entry = Readout(id, $"Exchange {DisplayRow("nations", n)} → {DisplayRow("nations", m)}", "coin", "ratio", n == m ? 1 : a / b, false,
                    new JArray(Info("par_n", $"Par of {CountryId(n)} (gold per unit)", "gold", a),
                        Info("par_m", $"Par of {CountryId(m)} (gold per unit)", "gold", b),
                        Info("fee", "Exchange fee on each conversion", "coin", .005, ViewUnit("pct"))));
            }
        }

        bool ImportedRoute(JToken route, int n)
        {
            int dst = (int)route["dst"], src = (int)route["src"];
            return dst >= 0 && Get(w["states"], "nation", dst) == n && (src < 0 || Get(w["states"], "nation", src) != n);
        }

        bool ImportedRoute(JToken route, int n, JToken states)
        {
            int dst = (int)route["dst"], src = (int)route["src"];
            return dst >= 0 && Get(states, "nation", dst) == n && (src < 0 || Get(states, "nation", src) != n);
        }

        JObject TariffEntry(int n, int g, string id)
        {
            var states = w["states"];
            var r = LiveRoute(g, x => ImportedRoute(x, n, states));
            var nations = w["nations"];
            int law = (int)Get(nations, "tariffLevel", n);
            double cap = law == 0 ? 0 : .5;
            int level = (int)Get(nations, "tariffImp", n * (int)w["dims"]["nGoods"] + g, law == 0 ? 0 : 1);
            double fraction = TariffLevelFractions[Math.Abs(level)];
            var lines = new JArray(Info("level", "Import tariff cap of the Trade Policy law", "tax", cap, ViewUnit("pct")),
                Info("good_level", "Import level on this good: " + TariffLevelNames[level + 3], "tax", fraction * (level > 0 ? cap : law == 1 ? -.2 : -.5), ViewUnit("pct")));

            JToken exc = null;
            if ((w["trade"] as JObject)?["exceptions"] is JArray excs)
            {
                string cid = null, gidStr = null;
                bool haveCid = false, haveGid = false;
                foreach (var x in excs)
                {
                    string xn = (string)x["nation"];
                    if (!haveCid) { cid = CountryId(n); haveCid = true; }
                    if (xn != cid) continue;
                    string xg = (string)x["good"];
                    if (!haveGid) { gidStr = (string)Row("goods", g)["id"]; haveGid = true; }
                    if (xg == gidStr) { exc = x; break; }
                }
            }
            if (exc != null) lines.Add(Info("exception", "Exception: " + (string)exc["kind"], "barred-gate", null, ViewUnit("pct")));

            double rate = (double?)r?["tariff"] ?? 0, border = (double?)r?["border"] ?? 0;
            if (r != null)
            {
                lines.Add(Info("rate", "Rate on this route (agreements, tariff wars included)", "tax", rate, ViewUnit("pct")));
                lines.Add(Info("border", "Border value (source + freight before the border)", "coin", border, ViewUnit("money")));
            }
            return Readout(id, "Tariff on " + DisplayRow("goods", g), "tax", "money", r == null ? null : (double?)(rate * border), false, lines,
                r == null ? "No goods come in by a live route this week." : $"Largest route in: from {EndLabel((int)r["src"])}.",
                r == null ? Array.Empty<string>() : new[] { "route:" + (string)r["key"] });
        }

        public JObject PreviewTariffException(JObject args)
        {
            int n = Idx("nations", (string)args["nation"]), g = Idx("goods", (string)args["good"]);
            var states = w["states"];
            var r = LiveRoute(g, x => ImportedRoute(x, n, states));
            var result = new JObject { ["title"] = "Tariff exception", ["icon"] = "shield", ["lines"] = new JArray() };
            if (r == null) result["hint"] = "No goods come in by a live route: no first-order change.";
            else if ((string)args["kind"] == "embargo")
            {
                int count = 0; double flow = 0;
                foreach (var x in NativeWorld.RouteView(w["trade"]["routes"], good: g))
                {
                    if ((int)x["good"] != g) continue;
                    double? f = (double?)x["flow"];
                    if (!(f > 0)) continue;
                    if (!string.IsNullOrEmpty((string)x["blocked"])) continue;
                    if (!ImportedRoute(x, n, states)) continue;
                    count++;
                    flow += f.Value;
                }
                int nGoods = (int)w["dims"]["nGoods"];
                result["title"] = "Embargo";
                result["icon"] = "barred-gate";
                result["lines"] = new JArray(Info("flow_in", $"Imports across the border, a week ({count} route{(count == 1 ? "" : "s")}: all stop)", "trade", flow, ViewUnit("qty")),
                    Info("price_here", "Price there today", "coin", Get(w["markets"], "price", (int)r["dst"] * nGoods + g), ViewUnit("money")));
                result["hint"] = "Embargo: every route of this good across your border stops. Less supply at home: the price rises until home makers or other goods fill the gap.";
            }
            return result;
        }

        JArray RouteArray(JToken a) => a as JArray ?? (a is JObject ? new JArray(world.Column(a)) : new JArray());

        static double FillValue(JToken item)
        {
            // Same conversion path as JToken.Values<double>(), with a fast path for plain double values.
            if (item is JValue v && v.Value is double d) return d;
            return Newtonsoft.Json.Linq.Extensions.Value<double>(item);
        }

        JObject RouteEntry(string key, string id)
        {
            JToken r = null;
            if (NativeWorld.RouteView((w["trade"] as JObject)?["routes"], key: key) is JArray view)
            {
                foreach (var x in view)
                    if ((string)x["key"] == key) { r = x; break; }
            }
            if (r == null) return Readout(id, "Trade route", "trade", "money", null, false, new JArray(), "This route is no longer traded.");
            int g = (int)r["good"], src = (int)r["src"], dst = (int)r["dst"];
            string source = EndLabel(src), destination = EndLabel(dst), gid = (string)Row("goods", g)["id"];
            double flowV, marginV, landedV;
            var lines = new JArray(Info("flow", "Flow a week", "trade", flowV = (double?)r["flow"] ?? 0, ViewUnit("qty")),
                Info("target", "Flow the traders aim for", "trade", (double?)r["target"] ?? 0, ViewUnit("qty")),
                Info("source", "Source price in " + source, "coin", (double?)r["srcPrice"] ?? 0, ViewUnit("money")),
                Info("freight", "Freight a unit", "wagon", (double?)r["freightUnit"] ?? 0, new JObject { ["unit"] = "money", ["modes"] = RouteArray(r["modes"]) }),
                Info("tariff", "Tariff rate", "tax", (double?)r["tariff"] ?? 0, ViewUnit("pct")),
                Info("margin", "Buyer's price less landed cost, a unit", "trade", marginV = (double?)r["margin"] ?? 0, ViewUnit("money")),
                Info("landed", "Landed cost a unit", "coin", landedV = (double?)r["landed"] ?? 0, ViewUnit("money")));
            var nationTok = r["nation"];
            int n = nationTok?.Type == JTokenType.Integer ? (int)nationTok : (int?)t["nations"]["index"][(string)nationTok ?? ""] ?? -1;
            if (n >= 0) foreach (var item in BlocInfo(n, "tradeAdv")) lines.Add(item);
            string hint = null;
            if (!string.IsNullOrEmpty((string)r["blocked"])) hint = "Blocked this week.";
            else if (marginV < 0)
            {
                double buyer = landedV + marginV, par = n >= 0 ? Get(w["nations"], "par", n) : 0;
                double cap = 1.75 * ((double?)Row("goods", g)["basePrice"] ?? 0) / (par == 0 ? 1 : par);
                string Money(double x) => Fixed(x, 2).Replace(",", "");
                hint = $"The buyer pays {Money(buyer)}, {Money(Math.Abs(marginV))} less than the landed cost, so the traders keep only the smallest flow (5 a week)." +
                    (cap > 0 && buyer >= cap * .99 ? " That price is the ceiling (1.75× base) and cannot rise further: only cheaper freight (better roads, a railway) lets this route grow." : " Cheaper freight (better roads, a railway) would let it grow.");
            }
            else
            {
                var fill = RouteArray(r["fill"]);
                double lo = 1;
                bool any = false;
                foreach (var item in fill)
                {
                    double x = FillValue(item);
                    if (double.IsInfinity(x) || double.IsNaN(x)) continue;
                    if (!any || x < lo) { lo = x; any = true; }
                }
                if (lo < .99) hint = $"Freight is short: the freight asked for was only {JsRound(lo * 100)}% filled, so the rest of the goods wait for next week. More wagon yards or ports, or a railway, lift it.";
            }
            return Readout(id, $"{DisplayRow("goods", g)}: {source} → {destination}", "trade", "qty", flowV, false, lines, hint,
                src < 0 ? null : $"price:{EndName(src)}:{gid}", dst < 0 ? null : $"price:{EndName(dst)}:{gid}");
        }
    }
}
```