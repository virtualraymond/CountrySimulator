using System;
using System.Linq;
using Newtonsoft.Json.Linq;
using UnityEngine.UIElements;

namespace Ledger.Player
{
    public sealed partial class CampaignScreen
    {
        void Workforce(JObject view)
        {
            var panel = Panel();
            var header = Row(panel);
            Text(header, "Workforce", 28, true).style.flexGrow = 1;
            Control(header, "Back", Desk);
            var data = view["workforce"];
            var rows = data["rows"].Children<JObject>().ToArray();
            if (rows.Length == 0) { Text(panel, "No workforce data available."); return; }
            var states = data["states"].Children<JObject>().ToArray();
            var pool = data["pool"];
            int at = Array.FindIndex(states, x => (string)x["id"] == (string)view["selectedState"]);
            if (at < 0) at = (int)data["initial"];

            string People(double? x) => x.HasValue ? (x.Value * 1000).ToString("N0") : "—";
            string Money(JToken x) => (double?)x is double v ? "£" + v.ToString("N2") : "—";
            string Good(JToken x) => (string)setup.Tables.Find("goods", (string)x["good"])?["name"] ?? (string)x["good"];
            Text(panel, $"Unemployed {People(rows.Sum(x => (double?)x["jobless"]))}    ·    Open jobs {People(rows.Sum(x => (double?)x["open"]))}    ·    " +
                $"On the land {People((double?)pool["nation"]["peasants"])}    ·    Average wage {Money(data["wage"])}");
            foreach (var x in data["short"])
            {
                var near = x["near"];
                string where = near is JObject
                    ? $"Nearest unemployed workers in {near["name"]} ({People((double?)near["jobless"])}, {near["hops"]} land connections away)"
                    : "No unemployed workers of this profession reachable by land";
                Text(panel, $"Short of {x["name"]}   ·   {People((double?)x["open"])} jobs for {People((double?)x["jobless"])} workers" +
                    (x["peasants"] != null ? " including peasants" : "") + $"   ·   Most openings in {x["atName"]}. {where}.", 16, true);
            }
            foreach (var x in data["covered"])
                Text(panel, $"Peasants can cover the shortage of {x["name"]} if wages are high enough.");

            var tabs = Row(panel);
            var body = new VisualElement();
            panel.Add(body);
            Control(tabs, "Professions", Professions);
            Control(tabs, "Peasant pool", Pool);
            Control(tabs, "Laws", () => Open("laws"));
            Control(tabs, "Research", () => Open("research"));

            void Links(VisualElement parent, string id)
            {
                var nav = Row(parent);
                Control(nav, "Population", () => Open("population", id));
                Control(nav, "Markets", () => Open("markets", id));
                Control(nav, "Buildings", () => Open("buildings", id));
                Control(nav, "Construction", () => Open("construction", id));
            }

            string Counts(JToken r)
            {
                double? open = (double?)r["open"], jobless = (double?)r["jobless"];
                string ratio = open > .05 ? jobless > .05 ? $"   ·   {open / jobless:N1} jobs per unemployed worker" : "   ·   No unemployed workers" : "";
                return $"People {People((double?)r["heads"])}   ·   On plots {People((double?)r["onPlot"])}   ·   Unemployed {People(jobless)}   ·   Open {People(open)}" + ratio;
            }

            string Conditions(JToken r, JToken x)
            {
                if ((double?)x["heads"] < .05) return "None here";
                double? fed = (double?)x["fed"];
                string warning = fed < .8 ? " hungry" : fed < .95 ? " short" : "";
                string pay = (bool)r["owner"] && !((double?)x["wage"] > 0)
                    ? ((string)r["education"]).Contains("land") ? "Rent" : "Dividends"
                    : $"Wage {Money(x["wage"])}   ·   Real wage {Money(x["real"])}";
                return pay + $"   ·   Living standard {(double?)x["living"]:N1}   ·   Food {fed:P0}{warning}   ·   Literacy {(double?)x["literacy"]:P0}";
            }

            void Detail(VisualElement parent, JObject r)
            {
                Text(parent, (string)r["qualification"] ?? (string)r["education"] ?? "", 16, true);
                if ((string)r["id"] == "cottagers")
                    Text(parent, "Peasants eat what their family plot grows. Surplus spoils. Farms they invest in appear under Buildings.");
                if ((string)r["id"] == "servants")
                {
                    var hands = rows.FirstOrDefault(x => (string)x["id"] == "hands");
                    Text(parent, "Servants work for wealthy households. Local laborer wage " + Money(hands?["byState"][at]["wage"]));
                }
                var d = r["detail"];
                Text(parent, "Employers across the nation", 19, true);
                if (!d["employers"].HasValues) Text(parent, "No recorded building employment.");
                foreach (var e in d["employers"])
                {
                    string name = (string)setup.Tables.Find("buildings", (string)e["type"])?["name"] ?? (string)e["type"];
                    Text(parent, $"{name}   ·   {e["sites"]} sites   ·   {People((double?)e["employed"])} employed of {People((double?)e["full"])} at capacity");
                }
                Text(parent, "Household purchases across the nation", 19, true);
                if ((int?)d["week"] == null) Text(parent, "Purchases available after the next weekly settlement.");
                else
                {
                    Text(parent, $"Week {d["week"]}   ·   Total spent {Money(d["value"])}");
                    foreach (var need in d["needs"])
                    {
                        string prices = string.Join("   ·   ", need["prices"].Select(x =>
                            $"{Good(x)} {(double)x["share"]:P0} at {(double)x["ratio"]:N2}× normal"));
                        Text(parent, $"{need["name"]}   ·   {(double)need["fill"]:P0} of planned purchases met   ·   {prices}");
                    }
                    foreach (var x in d["rows"])
                        Text(parent, $"{Good(x)}   ·   {(double)x["qty"]:N2} units   ·   {Money(x["value"])}   ·   {(double)x["share"]:P1} of spending");
                }
            }

            void Professions()
            {
                body.Clear();
                var list = new VisualElement();
                var keys = new[] { "name", "heads", "onPlot", "jobless", "open", "wage", "real", "living", "fed", "literacy" };
                int sort = -1;
                bool ascending = false;
                JObject expanded = rows.FirstOrDefault(r=>(string)r["id"]==(string)view["selectedProfession"] && view["selectedProfession"]!=null);
                Choice(body, "Local wages and living conditions", states.Select(x => (string)x["name"]).ToArray(), at, i => { at = i; Draw(); });
                Choice(body, "Sort by", new[] { "Table order", "Profession", "People", "On plots", "Unemployed", "Open jobs", "Wage", "Real wage", "Living standard", "Food", "Literacy" },
                    0, i => { sort = i - 1; ascending = sort == 0; Draw(); });
                body.Add(list);
                void Draw()
                {
                    list.Clear();
                    Links(list, (string)states[at]["id"]);
                    Text(list, "Counts are national. Weekly pay is per 1,000 workers in the selected state. Select a profession for details.", 16);
                    if (sort >= 0) Control(list, ascending ? "Ascending ↑" : "Descending ↓", () => { ascending = !ascending; Draw(); });
                    var ordered = rows.AsEnumerable();
                    if (sort == 0) ordered = rows.OrderBy(x => (string)x["name"]);
                    if (sort > 0) ordered = rows.OrderBy(x => (double?)(sort < 5 ? x : x["byState"][at])[keys[sort]]);
                    if (sort >= 0 && !ascending) ordered = ordered.Reverse();
                    foreach (var r in ordered)
                    {
                        Control(list, (expanded == r ? "−  " : "+  ") + (string)r["name"], () => { expanded = expanded == r ? null : r; Draw(); });
                        Text(list, Counts(r));
                        Text(list, Conditions(r, r["byState"][at]), 16, true);
                        if (expanded != r) continue;
                        Detail(list, r);
                        Text(list, "Compare states", 19, true);
                        var order = Enumerable.Range(0, states.Length);
                        if (sort == 0) order = order.OrderBy(i => (string)states[i]["name"]);
                        if (sort > 0) order = order.OrderBy(i => (double?)r["byState"][i][keys[sort]]);
                        if (sort >= 0 && !ascending) order = order.Reverse();
                        foreach (int i in order)
                        {
                            var local = r["byState"][i];
                            Text(list, (string)states[i]["name"], 18, true);
                            Text(list, Counts(local));
                            Text(list, Conditions(r, local));
                            Links(list, (string)states[i]["id"]);
                        }
                    }
                }
                Draw();
            }

            void Pool()
            {
                body.Clear();
                var nation = pool["nation"];
                Text(body, "Peasant pool", 22, true);
                Text(body, $"Plot income {Money(nation["income"])}   ·   Leave at {Money(nation["threshold"])}   ·   Laborer wage {Money(nation["wage"])}");
                Text(body, "Peasants can take wage jobs once local pay reaches the leave threshold. Crowding compares workers on plots with the original plot jobs.");
                var b = pool["binding"];
                Text(body, $"Unfunded projects {b["capital"]["count"]} ({Money(b["capital"]["cost"])})   ·   Persistent vacancies at {b["labour"]["count"]} sites   ·   " +
                    $"Input shortages {b["resources"]["short"]}   ·   Losses {b["resources"]["loss"]}");
                if ((int)b["labour"]["quotaStates"] > 0) Text(body, $"Serfdom restricts departures in {b["labour"]["quotaStates"]} states.", 17, true);
                var statesWithPlots = pool["states"].Children<JObject>().ToArray();
                if (statesWithPlots.Length == 0) { Text(body, "No family plots."); return; }
                var list = new VisualElement();
                Choice(body, "Sort states by", new[] { "Peasants", "State", "Crowding", "Wage gap" }, 0, Draw);
                body.Add(list);
                void Draw(int sort)
                {
                    list.Clear();
                    string key = new[] { "peasants", "name", "crowd", "gap" }[sort];
                    var ordered = sort == 1 ? statesWithPlots.OrderBy(x => (string)x[key]) : statesWithPlots.OrderByDescending(x => (double)x[key]);
                    foreach (var x in ordered)
                    {
                        string crowd = (double)x["P0"] > 0 ? $"{(double)x["crowd"]:P0}" : "—";
                        string status = (double)x["gap"] >= 0 ? "Wage high enough" : "Wage too low";
                        Text(list, $"{x["name"]}   ·   {People((double)x["peasants"])} peasants   ·   Crowding {crowd}   ·   {status}" +
                            ((bool)x["quota"] ? "   ·   Quota reached" : ""), 19, true);
                        Text(list, $"Income {Money(x["income"])}   ·   Leave at {Money(x["threshold"])}   ·   Wage {Money(x["wage"])}   ·   Gap {Money(x["gap"])}");
                        foreach (var c in x["channels"]) Text(list, $"{c["label"]}   ·   {c["note"]}");
                        Links(list, (string)x["id"]);
                    }
                }
                Draw(0);
            }
            Professions();
        }
    }
}
