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
        static readonly string[] MeasureKeys = { "weight", "pros", "welfare", "knowledge", "stability", "destiny" };
        static readonly string[] MeasureNames = { "Weight", "Prosperity", "Welfare", "Knowledge", "Stability", "Destiny" };
        static readonly string[] MeasureIcons = { "scales", "trend", "worker", "book", "flag", "paths" };
        static readonly double[] MeasureWeights = { .2, .2, .2, .15, .1, .15 };
        string CountryId(int n) => (string)Row("nations", n)["id"];
        string DisplayRow(string table, int i) => (string)Row(table, i)?["name"] ?? (string)Row(table, i)?["id"];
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

        JObject AgreementAnswer(string[] args, string id)
        {
            if (!(w["diplo"] is JObject diplo) || !(w["politics"] is JObject politics)) throw new ArgumentException("explain: diplomacy (P5) is off in this game");
            int a = Idx("nations", args[0]), b = Idx("nations", args[1]), count = (int)w["dims"]["nNations"];
            string kind = args.ElementAtOrDefault(2) ?? "treaty";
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
            if ((kind == "treaty" || kind == "pact") && t["laws"]?["rows"]?.Any() == true)
            {
                double ga = NativeDiplomacy.GdpGold(world, a), gb = NativeDiplomacy.GdpGold(world, b);
                double cmp = 5 * (ga - gb) / Math.Max(Math.Max(ga, gb), 1e-9), min = Math.Max(30000, Math.Min(ga, gb));
                double trade = YearTrade(a, b) / 52;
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
                var laws = (JArray)t["laws"]["rows"];
                int[] Rows(string group) => Enumerable.Range(0, laws.Count).Where(i => (string)laws[i]["group"] == group).OrderBy(i => (int?)laws[i]["order"] ?? 0).ToArray();
                var econ = Rows("economic_system");
                bool Planned(int n) => (string)laws[econ[(int)Get(politics, "law", n * 21)]]["id"] == "economic_system.planned_economy";
                int penalty = Planned(a) != Planned(b) ? -50 : 0;
                Add("econ", "Exactly one side has a Planned economy (-50)", "scales", penalty);
                string[] keys = { "millmasters", "squires", "devout", "leagues", "grange", "reform_clubs", "petty_bourgeoisie", "armed_forces" };
                string[] names = { "Industrialists", "Landowners", "Devout", "Trade Unions", "Rural Folk", "Intelligentsia", "Petite Bourgeoisie", "Armed Forces" };
                var tariffs = Rows("tariff");
                int own = tariffs[(int)Get(politics, "law", b * 21 + 1)];
                double groups = 0;
                for (int g = 0; g < 8; g++)
                {
                    double c = Get(politics, "clout", b * 8 + g);
                    double part = 12.5 * c * (NativePolitics.Stance(world, b, g, tariffs[0]) - NativePolitics.Stance(world, b, g, own));
                    groups += part;
                    Add("g_" + keys[g], $"{names[g]}: Clout {JsRound(100 * c)}% x stance on freer trade, x 12.5", "people", part);
                }
                score = score + penalty + groups;
                Add("score", $"Total (needs 0 or more; groups {(groups >= 0 ? "+" : "")}{PlainNumber(JsRound(groups * 10) / 10)})", "scales", score);
            }
            return Readout(id, $"Answer of {bn} to a {kind} from {an}", "scroll", "word", rel >= bar && score >= 0 ? "yes" : "no", false, lines,
                (int?)(w["setup"] as JObject)?["player"] == b ? "You answer this on a card; the lines show what an AI government in your place would weigh." : "An AI government answers at once by these two tests.", link);
        }

        double YearTrade(int n, int m)
        {
            int count = (int)w["dims"]["nNations"], goods = (int)w["dims"]["nGoods"];
            var book = (w["trade"] as JObject)?["book"];
            double value = 0;
            for (int g = 0; g < goods; g++) value += Get(book, "year", (n * count + m) * goods + g) + Get(book, "year", (m * count + n) * goods + g);
            return value;
        }

        JObject VerdictGap(int n, string id)
        {
            if (!(w["verdict"] is JObject v) || !(w["progress"] is JObject)) throw new ArgumentException("explain: the Verdict (P6) is off in this game");
            int count = (int)w["dims"]["nNations"], r = -1;
            for (int i = 0; i < count; i++) if (i != n && (r < 0 || Get(v, "total", i) > Get(v, "total", r))) r = i;
            string name = DisplayRow("nations", n);
            if (r < 0) return Readout(id, "Gap: " + name, "laurel", "qty", 0, false, new JArray(), "No other nation to compare.");
            var parts = new JArray();
            for (int i = 0; i < MeasureKeys.Length; i++)
            {
                string key = MeasureKeys[i];
                double a = Get(v, key, n), b = Get(v, key, r), weight = MeasureWeights[i];
                parts.Add(Line(key, $"{MeasureNames[i]}: {JsRound(a)} against {JsRound(b)} x {JsRound(weight * 100)}%", MeasureIcons[i], weight * (a - b), ViewLink($"verdict:{CountryId(n)}:{key}")));
            }
            double value = Get(v, "total", n) - Get(v, "total", r);
            bool recorded = v["rec"] is JArray rec ? rec.Any(x => x.Type != JTokenType.Null && (!(x is JValue) || (bool)x)) :
                v["rec"] is JObject && world.Column(v["rec"]).Cast<object>().Any(Convert.ToBoolean);
            return Readout(id, $"{(value >= 0 ? "Lead over" : "Gap to")} {DisplayRow("nations", r)}: {name}", "laurel", "qty", value, true,
                Ledger(value, parts, Remainder("cap", "Early-end cap on either total")), recorded ? "Verdict points; scored at year ends." : "The first score comes at the end of the first year.",
                $"verdict:{CountryId(n)}:total", $"verdict:{CountryId(r)}:total");
        }
    }
}
#endif
