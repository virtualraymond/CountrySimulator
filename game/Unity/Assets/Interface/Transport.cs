using System;
using System.Linq;
using Newtonsoft.Json.Linq;
using UnityEngine.UIElements;

namespace Ledger.Player
{
    public sealed partial class CampaignScreen
    {
        void Transport(string route, JObject view)
        {
            var panel = Panel();
            var nav = Row(panel);
            Control(nav, "Back", Desk);
            Control(nav, "Trade", () => Open("trade"));
            Control(nav, "Construction", () => Open("construction"));
            Control(nav, "Population", () => Open("population"));
            if (route == "freight")
            {
                Control(nav, "Overseas", () => Navigate("overseas"));
                FreightPanel(panel, view);
            }
            else
            {
                Control(nav, "Freight", () => Navigate("freight"));
                OverseasPanel(panel, view);
            }
        }

        void FreightPanel(VisualElement panel, JObject view)
        {
            var needs = view["needs"];
            Text(panel, "Freight bottlenecks", 28, true);
            Text(panel, $"{needs.Sum(x => (double)x["goods"]):N1} goods turned away per week across your states · recent average", 19);

            void Order(VisualElement row, string caption, string kind, JToken args)
            {
                var receipt = new Label();
                receipt.style.whiteSpace = WhiteSpace.Normal;
                Control(row, caption, () =>
                {
                    try
                    {
                        session.Issue(new JObject { ["kind"] = kind, ["nation"] = nation, ["args"] = args });
                        pending = caption + " · Submitted for weekly settlement";
                        receipt.text = pending;
                        row.SetEnabled(false);
                    }
                    catch (Exception error) { receipt.text = error.Message; }
                }).SetEnabled(!session.Ended);
                row.Add(receipt);
            }
            void Build(VisualElement row, JToken quote, string name)
            {
                if ((string)quote["reason"] is string reason)
                {
                    Text(row, reason == "locked" ? "Research required" : reason.Replace('_',' '), 15);
                    return;
                }
                var args = quote["args"];
                Order(row, $"Build {args["size"]} × {name}", "state_build", args);
            }
            if (!needs.Any()) Text(panel, "No freight shortages recorded.");
            foreach (var x in needs)
            {
                Text(panel, $"{x["name"]}   ·   {x["word"]}   ·   {(double)x["goods"]:N1} goods turned away per week", 19, true);
                Text(panel, $"{x["buildName"]} levels needed {x["want"]}   ·   Coming {x["coming"]}   ·   Idle {x["idle"]}   ·   No room for {x["blocked"]}", 16);
                var row = Row(panel);
                foreach (var q in x["orders"]) Build(row, q, (string)x["buildName"]);
                if ((int)x["idle"] > 0)
                    Control(row, "Review staffing", () => Open("buildings", (string)x["state"]));
            }
            Text(panel, "Traffic diverted to roads", 22, true);
            if (!view["detours"].Any()) Text(panel, "No diversions recorded.");
            foreach (var x in view["detours"])
            {
                Text(panel, $"{x["from"]} to {x["to"]}   ·   {x["modes"]} full   ·   {(double)x["used"]:N1} diverted");
                Build(Row(panel), x["order"], "Railway");
            }
            Text(panel, "Debug settings · affect every nation", 17, true);
            bool free = (bool)view["freeFreight"];
            Order(Row(panel), free ? "Restore freight limits and costs" : "Remove freight limits and costs",
                "debug_free_freight", new JObject { ["on"] = !free });
            if ((bool?)view["eventsOff"] is bool off)
                Order(Row(panel), off ? "Resume political events" : "Disable political events",
                    "debug_political_events", new JObject { ["off"] = !off });
        }

        static void OverseasTrend(VisualElement body, JToken values)
        {
            double[] data = values.Values<double>().ToArray();
            if (data.Length < 2) return;
            var row = Row(body);
            double low = data.Min(), high = data.Max(), first = data[0], last = data[data.Length-1];
            string delta = first > 0 ? (last/first - 1).ToString("+0.0%;-0.0%;0%") : "No baseline";
            Text(row, $"{data.Length} observations   ·   £{first:N2} to £{last:N2}   ·   {delta}", 15);
            var chart = new VisualElement { tooltip = $"Low £{low:N2}   ·   High £{high:N2}" };
            chart.style.width = 180;
            chart.style.height = 32;
            chart.style.marginLeft = 12;
            chart.generateVisualContent += context =>
            {
                var pen = context.painter2D;
                pen.strokeColor = new UnityEngine.Color32(122, 210, 196, 255);
                pen.lineWidth = 2;
                pen.BeginPath();
                for (int i = 0; i < data.Length; i++)
                {
                    float y = high > low ? 29 - 26 * (float)((data[i]-low)/(high-low)) : 16;
                    var point = new UnityEngine.Vector2(i * chart.contentRect.width / (data.Length-1), y);
                    if (i == 0) pen.MoveTo(point);
                    else pen.LineTo(point);
                }
                pen.Stroke();
            };
            row.Add(chart);
        }

        void OverseasPanel(VisualElement panel, JObject view)
        {
            string Name(string table, JToken id) => (string)setup.Tables[table][(string)id]["name"] ?? (string)id;
            string Share(JToken v) => (double?)v is double ratio ? ratio.ToString("P1") : "unknown";
            var regions = view["regions"];
            var migration = view["migration"];
            Text(panel, "Overseas markets", 28, true);
            if (!regions.Any()) Text(panel, "This map has no overseas markets.");
            else
            {
                var body = new VisualElement();
                void Region(int index)
                {
                    body.Clear();
                    var r = regions[index];
                    double purse = (double)r["purse"], normal = (double)r["normalPurse"];
                    string mood = normal <= 0 ? "" : purse >= normal * 1.5 ? "Boom" : purse <= normal * .5 ? "Bust" : "Steady";
                    Text(body, $"{mood}    Purse £{purse:N2}   ·   Normal £{normal:N2}   ·   Appetite {Share(r["appetite"])}", 20, true);
                    OverseasTrend(body, r["quarter"]);
                    if ((double?)r["wage"] is double wage && wage > 0)
                        Text(body, $"Hands earn £{wage:N2} a month here");
                    Text(body, "Your ports · Freight per unit of grain", 19, true);
                    if (!r["ports"].Any()) Text(body, "No sea route from your states.");
                    foreach (var p in r["ports"])
                    {
                        string cost = (double?)p["freight"] is double f ? $"£{f:N2}" : "No quote";
                        Text(body, $"{Name("states",p["state"])}   ·   {p["sailWeeks"]} weeks by {((bool)p["steam"] ? "steam" : "sail")}   ·   {cost}");
                    }
                    Text(body, "Prices · Volume against normal over 52 weeks", 19, true);
                    foreach (var g in r["goods"])
                    {
                        Text(body, $"{r["name"]} {g["side"]} {Name("goods",g["good"])}    £{(double)g["price"]:N2}   ·   Normal £{(double)g["normal"]:N2}   ·   {Share(g["share"])}   ·   {g["status"]}");
                        OverseasTrend(body, g["history"]);
                    }
                    Text(body, "Routes serving your states", 19, true);
                    if (!r["routes"].Any()) Text(body, "No routes yet.");
                    foreach (var x in r["routes"].OrderByDescending(x => (double)x["flow"]))
                    {
                        string flow = (bool)x["blocked"] ? "Blocked" : $"{(double)x["flow"]:N1} per week";
                        Text(body, $"{x["state"]} {((bool)x["outgoing"] ? "exports" : "imports")} {x["good"]}   ·   {flow}");
                    }
                }
                Choice(panel, "Trading region", regions.Select(x => (string)x["name"]).ToArray(), 0, Region);
                panel.Add(body);
                Region(0);
            }
            Text(panel, "Migration", 22, true);
            if (!(bool)migration["on"]) { Text(panel, "Migration is off on this map."); return; }
            if ((double?)migration["homeMonth"] is double home) Text(panel, $"Hands at home earn £{home:N2} per month");
            if (!migration["states"].Any()) Text(panel, "No arrivals or departures recorded.");
            string People(JToken x) => $"{(double)x["out"]*1000:N0} left    {(double)x["in"]*1000:N0} arrived    {(double)x["back"]*1000:N0} returned";
            foreach (var s in migration["states"])
            {
                Text(panel, Name("states",s["state"]), 18, true);
                Text(panel, "This year    " + People(s["year"]) + "\nLast year    " + People(s["last"]));
            }
        }
    }
}
