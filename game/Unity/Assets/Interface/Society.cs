using System;
using System.Linq;
using Newtonsoft.Json.Linq;
using UnityEngine.UIElements;

namespace Ledger.Player
{
    public sealed partial class CampaignScreen
    {
        void Society(string route, JObject view)
        {
            var panel = Panel();
            bool unrest = route == "radicals", compact = route == "oligs";
            Text(panel, unrest ? "Radicals and Loyalists" : compact ? "Interest Groups by clout" : "Government and Interest Groups", 28, true);
            var links = Row(panel);
            Control(links, "Back", Desk);
            if (unrest || compact) Control(links, "Government", () => Navigate("interests"));
            if (!unrest) Control(links, "Radicals", () => Navigate("radicals"));
            Control(links, "Laws", () => Open("laws"));
            if (!(view["society"] is JObject data))
            {
                Text(panel, "No government has been formed in this scenario.");
                return;
            }
            if (unrest) { AllegiancePanel(panel, data); return; }
            if (!compact) CabinetPanel(panel, data, view);
            foreach (var g in data["groups"].OrderByDescending(x => (double)x["clout"]))
            {
                Text(panel, $"{g["name"]}    {(double)g["clout"]:P1} clout    ·    {g["role"]}", 19, true);
                string party = (string)g["party"];
                Text(panel, $"{g["mood"]}    ·    Approval {(double)g["approval"]:+0.0;-0.0;0}" +
                    (party == null ? "" : $"    ·    {party}    ·    {(double)g["votes"]:P1} votes"));
                if (compact) continue;
                if (!string.IsNullOrEmpty((string)g["backers"])) Text(panel, (string)g["backers"], 15);
                if (g["wants"].Any()) Text(panel, "Favours " + string.Join(", ", g["wants"].Values<string>()), 15);
            }
        }

        void CabinetPanel(VisualElement panel, JObject data, JObject view)
        {
            int week = (int)view["week"], election = (int)data["election"], free = (int)data["freeUntil"];
            Text(panel, (election < 0 ? "No election scheduled" : $"Election in {election-week} weeks") +
                (free > week ? $"    ·    Free reform for {free-week} weeks" : ""), 16);
            void Breakdown(VisualElement parent, JToken c)
            {
                Text(parent, $"{c["score"]} / 100    ·    {c["level"]}    ·    {c["names"]}", 19, true);
                Text(parent, string.Join("    ·    ", ((JObject)c["parts"]).Properties().Where(x => (double)x.Value != 0)
                    .Select(x => $"{(x.Name=="head" ? "Head of state" : x.Name)} {(double)x.Value:+0.0;-0.0;0}")), 15);
                if (c["conflicts"].Any()) Text(parent, "Disagreements over " + string.Join(", ", c["conflicts"].Values<string>()), 15);
            }
            Breakdown(panel, data["current"]);
            var options = data["options"].ToList();
            if (options.Count == 0) { Text(panel, "No other eligible coalition."); return; }
            var preview = new VisualElement();
            void SelectOption(int index)
            {
                preview.Clear();
                var c = options[index];
                Breakdown(preview, c);
                Text(preview, $"{(double)c["cost"]:P2} of the population exposed to radicalisation.");
                bool warn = (int)c["score"] < 25;
                if (warn) Text(preview, "Illegitimate government. Passing laws may require a political movement.", 16, true);
                var confirm = Control(preview, warn ? "Confirm illegitimate government" : "Reform government", () =>
                {
                    try
                    {
                        session.Issue(new JObject { ["kind"]="reform_government", ["nation"]=view["nation"],
                            ["args"]=new JObject { ["mask"]=c["mask"], ["confirmed"]=warn } });
                        pending = "Government reform queued. Check the result after settlement.";
                        Desk();
                    }
                    catch (Exception error) { Text(preview, error.Message); }
                });
                confirm.SetEnabled(!session.Ended);
            }
            Choice(panel, "Compare eligible coalitions", options.Select(x => $"{x["score"]}  ·  {x["names"]}").ToArray(), 0, SelectOption);
            panel.Add(preview);
            SelectOption(0);
        }

        void AllegiancePanel(VisualElement panel, JObject data)
        {
            void Counts(VisualElement parent, string caption, JToken x)
            {
                double people = (double)x["people"], r = (double)x["rad"], l = (double)x["loy"];
                if (people <= 0) return;
                Text(parent, $"{caption}    ·    {r*1000:N0} radicals ({r/people:P1})    ·    {l*1000:N0} loyalists ({l/people:P1})");
            }
            Counts(panel, "Nation", data["total"]);
            Text(panel, "Last month    ·    Change in people", 19, true);
            bool any = false;
            foreach (var item in ((JObject)data["causes"]).Properties())
            {
                double r = (double)item.Value["rad"]*1000, l = (double)item.Value["loy"]*1000;
                if (Math.Abs(r)+Math.Abs(l) < 0.5) continue;
                any = true;
                string cause = item.Name switch {
                    "sol_fall" => "Falling standard of living", "sol_rise" => "Rising standard of living",
                    "below_expected" => "Below expected living standard", "diluted" => "Migration and deaths",
                    "turned" => "Loyalists turning neutral", "cooled" => "Radicals turning neutral",
                    "moves" => "Living standard after moving", "fired" => "Lost jobs", _ => item.Name };
                Text(panel, $"{cause}    ·    {r:+#,0;-#,0;0} radicals    ·    {l:+#,0;-#,0;0} loyalists");
            }
            if (!any) Text(panel, "No monthly changes recorded.");
            var links = Row(panel);
            Control(links, "Food and living standards", () => Open("population"));
            Control(links, "Wages", () => Open("workforce"));
            Control(links, "Taxes", () => Open("budget"));
            Control(links, "Construction", () => Open("construction"));
            var body = new VisualElement();
            string[] keys = { "states", "professions", "groups" };
            void ShowGroup(int index)
            {
                body.Clear();
                foreach (var x in data[keys[index]].OrderByDescending(x => (double)x["rad"]))
                    Counts(body, (string)x["name"], x);
                if (body.childCount == 0) Text(body, "No members recorded.");
            }
            Choice(panel, "Most radicals first", new[] { "States", "Professions", "Interest Groups" }, 0, ShowGroup);
            panel.Add(body);
            ShowGroup(0);
        }
    }
}
