#if !UNITY_5_3_OR_NEWER
using System;
using System.Collections.Generic;
using System.Linq;
using System.Globalization;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed partial class ExplanationViews
    {
        partial void Trade(string kind, string[] args, string id, ref JObject entry)
        {
            if (kind == "tariff") entry = TariffEntry(Idx("nations", args[0]), Idx("goods", args[1]), id);
            if (kind == "route") entry = RouteEntry(string.Join(":", args), id);
            if (kind == "fx")
            {
                int n = Idx("nations", args[0]), m = Idx("nations", args[1]);
                double a = Get(w["nations"], "par", n, 1), b = Get(w["nations"], "par", m, 1);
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

        JObject TariffEntry(int n, int g, string id)
        {
            var r = LiveRoute(g, x => ImportedRoute(x, n));
            int law = (int)Get(w["nations"], "tariffLevel", n);
            double cap = law == 0 ? 0 : .5;
            int level = (int)Get(w["nations"], "tariffImp", n * (int)w["dims"]["nGoods"] + g, law == 0 ? 0 : 1);
            string[] names = { "Maximum Subventions", "High Subventions", "Low Subventions", "No Tariffs or Subventions", "Low Tariffs", "High Tariffs", "Maximum Tariffs" };
            double fraction = new[] { 0, .25, .5, 1 }[Math.Abs(level)];
            var lines = new JArray(Info("level", "Import tariff cap of the Trade Policy law", "tax", cap, ViewUnit("pct")),
                Info("good_level", "Import level on this good: " + names[level + 3], "tax", fraction * (level > 0 ? cap : law == 1 ? -.2 : -.5), ViewUnit("pct")));
            var exc = ((w["trade"] as JObject)?["exceptions"] as JArray)?.FirstOrDefault(x => (string)x["nation"] == CountryId(n) && (string)x["good"] == (string)Row("goods", g)["id"]);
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
            var r = LiveRoute(g, x => ImportedRoute(x, n));
            var result = new JObject { ["title"] = "Tariff exception", ["icon"] = "shield", ["lines"] = new JArray() };
            if (r == null) result["hint"] = "No goods come in by a live route: no first-order change.";
            else if ((string)args["kind"] == "embargo")
            {
                int count = 0; double flow = 0;
                foreach (var x in NativeWorld.RouteView(w["trade"]["routes"],good:g)) if ((int)x["good"] == g && (double?)x["flow"] > 0 && string.IsNullOrEmpty((string)x["blocked"]) && ImportedRoute(x, n))
                    {
                        count++;
                        flow += (double)x["flow"];
                    }
                result["title"] = "Embargo";
                result["icon"] = "barred-gate";
                result["lines"] = new JArray(Info("flow_in", $"Imports across the border, a week ({count} route{(count == 1 ? "" : "s")}: all stop)", "trade", flow, ViewUnit("qty")),
                    Info("price_here", "Price there today", "coin", Get(w["markets"], "price", (int)r["dst"] * (int)w["dims"]["nGoods"] + g), ViewUnit("money")));
                result["hint"] = "Embargo: every route of this good across your border stops. Less supply at home: the price rises until home makers or other goods fill the gap.";
            }
            return result;
        }

        JArray RouteArray(JToken a) => a as JArray ?? (a is JObject ? new JArray(world.Column(a)) : new JArray());
        JObject RouteEntry(string key, string id)
        {
            var r = (NativeWorld.RouteView((w["trade"] as JObject)?["routes"],key:key) as JArray)?.FirstOrDefault(x => (string)x["key"] == key);
            if (r == null) return Readout(id, "Trade route", "trade", "money", null, false, new JArray(), "This route is no longer traded.");
            int g = (int)r["good"], src = (int)r["src"], dst = (int)r["dst"];
            string source = EndLabel(src), destination = EndLabel(dst), gid = (string)Row("goods", g)["id"];
            double Num(string field) => (double?)r[field] ?? 0;
            var lines = new JArray(Info("flow", "Flow a week", "trade", Num("flow"), ViewUnit("qty")),
                Info("target", "Flow the traders aim for", "trade", Num("target"), ViewUnit("qty")),
                Info("source", "Source price in " + source, "coin", Num("srcPrice"), ViewUnit("money")),
                Info("freight", "Freight a unit", "wagon", Num("freightUnit"), new JObject { ["unit"] = "money", ["modes"] = RouteArray(r["modes"]) }),
                Info("tariff", "Tariff rate", "tax", Num("tariff"), ViewUnit("pct")),
                Info("margin", "Buyer's price less landed cost, a unit", "trade", Num("margin"), ViewUnit("money")),
                Info("landed", "Landed cost a unit", "coin", Num("landed"), ViewUnit("money")));
            int n = r["nation"]?.Type == JTokenType.Integer ? (int)r["nation"] : (int?)t["nations"]["index"][(string)r["nation"] ?? ""] ?? -1;
            if (n >= 0) foreach (var item in BlocInfo(n, "tradeAdv")) lines.Add(item);
            string hint = null;
            if (!string.IsNullOrEmpty((string)r["blocked"])) hint = "Blocked this week.";
            else if (Num("margin") < 0)
            {
                double buyer = Num("landed") + Num("margin"), par = n >= 0 ? Get(w["nations"], "par", n) : 0;
                double cap = 1.75 * ((double?)Row("goods", g)["basePrice"] ?? 0) / (par == 0 ? 1 : par);
                string Money(double x) => Fixed(x, 2).Replace(",", "");
                hint = $"The buyer pays {Money(buyer)}, {Money(Math.Abs(Num("margin")))} less than the landed cost, so the traders keep only the smallest flow (5 a week)." +
                    (cap > 0 && buyer >= cap * .99 ? " That price is the ceiling (1.75× base) and cannot rise further: only cheaper freight (better roads, a railway) lets this route grow." : " Cheaper freight (better roads, a railway) would let it grow.");
            }
            else
            {
                double lo = RouteArray(r["fill"]).Values<double>().Where(x => !double.IsInfinity(x) && !double.IsNaN(x)).DefaultIfEmpty(1).Min();
                if (lo < .99) hint = $"Freight is short: the freight asked for was only {JsRound(lo * 100)}% filled, so the rest of the goods wait for next week. More wagon yards or ports, or a railway, lift it.";
            }
            return Readout(id, $"{DisplayRow("goods", g)}: {source} → {destination}", "trade", "qty", Num("flow"), false, lines, hint,
                src < 0 ? null : $"price:{EndName(src)}:{gid}", dst < 0 ? null : $"price:{EndName(dst)}:{gid}");
        }
    }
}
#endif
