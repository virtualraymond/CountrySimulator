using System;
using System.Linq;
using Ledger.Simulation;
using Newtonsoft.Json.Linq;
using UnityEngine;
using UnityEngine.UIElements;

namespace Ledger.Player
{
    public static class LawsScreen
    {
        static readonly Color Cream = new Color32(242, 233, 210, 255);
        static readonly Color Gold = new Color32(233, 193, 126, 255);
        static readonly Color Ink = new Color32(21, 34, 44, 255);

        static Label Text(VisualElement parent, string text, int size = 16, bool gold = false)
        {
            var label = new Label(text);
            label.style.color = gold ? Gold : Cream;
            label.style.fontSize = size;
            label.style.marginTop = gold ? 12 : 4;
            label.style.marginBottom = 4;
            label.style.whiteSpace = WhiteSpace.Normal;
            parent.Add(label);
            return label;
        }

        static Button ActionButton(VisualElement parent, string caption, Action click)
        {
            var button = new Button(click) { text = caption };
            button.style.whiteSpace = WhiteSpace.Normal;
            button.style.color = Ink;
            button.style.backgroundColor = (Color)new Color32(235, 230, 215, 255);
            button.style.minHeight = 32;
            button.style.fontSize = 16;
            button.style.marginTop = 6;
            parent.Add(button);
            return button;
        }

        static string Percent(JToken token) => (double?)token is double x ? x.ToString("0.#%") : "—";
        static string Money(JToken token) => (double?)token is double x ? $"£{x:N2}" : "—";

        static void Outlook(VisualElement parent, JToken odds)
        {
            Text(parent, $"Chance of enactment {Percent(odds["win"])}   ·   Expected duration {(double?)odds["weeks"]:N0} weeks");
            Text(parent, $"Checkpoint every {odds["interval"]} paid weeks   ·   Pass {Percent(odds["pass"])}    " +
                $"Advance {Percent(odds["adv"])}    Debate {Percent(odds["debate"])}    Stall {Percent(odds["stall"])}");
            foreach (string key in new[] { "support", "opposition" })
                if (odds[key] is JArray names && names.Count > 0)
                    Text(parent, (key == "support" ? "Cabinet support · " : "Cabinet opposition · ") +
                        string.Join(", ", names.Values<string>()), 15);
        }

        public static void Show(VisualElement root, GameTables tables, JObject view, Action<JObject> issue, Action back)
        {
            var page = new VisualElement();
            page.style.backgroundColor = Ink;
            page.style.paddingLeft = 12;
            page.style.paddingRight = 12;
            page.style.paddingBottom = 18;
            root.Add(page);
            ActionButton(page, "Back", back);
            Text(page, "Laws and enactment", 28, true);
            if (view["result"]?.Type == JTokenType.String && !string.IsNullOrWhiteSpace((string)view["result"]))
                Text(page, (string)view["result"], 17, true);
            if (!(view["laws"] is JObject model) || !(model["groups"] is JArray groups) || groups.Count == 0)
            {
                Text(page, "No laws are available for this nation.");
                return;
            }
            string nation = (string)view["nation"];
            Text(page, $"Legitimacy {(double?)model["legitimacy"]:N0}   ·   Treasury {Money(view["treasury"])}   ·   Enactment {Money(model["cost"])} per week");
            if ((double?)view["treasury"] < (double?)model["cost"])
                Text(page, "The treasury cannot cover the next paid week. Restore funding to keep enactment moving.", 16, true);
            void Order(VisualElement target, string caption, string kind, object args)
            {
                var box = new VisualElement();
                target.Add(box);
                ActionButton(box, caption, () => {
                    box.Clear();
                    Text(box, "Queued for next week · " + caption, 16, true);
                    issue(new JObject { ["kind"] = kind, ["nation"] = nation, ["args"] = JObject.FromObject(args) });
                });
            }
            if (model["demand"] is JObject demand)
            {
                Text(page, $"Demand from {demand["from"]} · {demand["law"]}", 21, true);
                Text(page, $"Enactment receives +{Percent(demand["bonus"])} success and improves relations by {demand["done"]} on passage.");
                string block = (string)demand["block"];
                if (block == null)
                {
                    if (model["campaign"] is JObject) Text(page, "Accepting cancels the law currently under debate.");
                    Order(page, "Accept and enact", "imposeAnswer", new { choice = "enact" });
                }
                else Text(page, block == "enacting" ? "Already being enacted." :
                    block == "locked" ? "This proposal is still in its cooldown." : "The law’s requirements are unmet.");
                if ((bool)demand["enacted"]) Text(page, "Refusal cancels enactment of the imposed law.");
                Order(page, $"Refuse · Relations {demand["relations"]}, cohesion {demand["cohesion"]}",
                    "imposeAnswer", new { choice = "refuse" });
            }
            if (model["campaign"] is JObject campaign)
            {
                Text(page, "Enacting · " + campaign["name"], 23, true);
                Text(page, $"Phase {campaign["phase"]} of {campaign["phases"]}   ·   Setbacks {campaign["setbacks"]} of {campaign["limit"]}   ·   Spent {Money(campaign["spent"])}");
                Text(page, $"Next checkpoint in {campaign["next"]} paid weeks   ·   {campaign["checks"]} completed" +
                    (string.IsNullOrEmpty((string)campaign["last"]) ? "" : "   ·   Last outcome " + campaign["last"]));
                if ((bool)campaign["stalled"]) Text(page, "Enactment halted. The treasury cannot pay.", 16, true);
                if ((bool)campaign["needsMovement"]) Text(page, "Restore legitimacy to 25 or secure an active movement’s support.", 16, true);
                Outlook(page, campaign["forecast"]);
                foreach (var mod in campaign["modifiers"])
                    Text(page, $"{mod["name"]} · Success {Percent(mod["success"])} · Speed {Percent(mod["speed"])}");
                var opponents = (JArray)campaign["opponents"];
                if (opponents.Count > 0)
                {
                    Text(page, "Negotiate with opponents", 19, true);
                    Text(page, $"A concession halves one group’s opposition. Fulfil the promised law within {campaign["promiseWeeks"]} weeks.");
                    Text(page, $"Patronage removes that group’s opposition. Reform approval changes by {campaign["reform"]} for {campaign["reformWeeks"]} weeks." +
                        ((int)campaign["unrest"] > 0 ? $" Unrest rises by {campaign["unrest"]}." : ""));
                    foreach (var opponent in opponents)
                    {
                        string group = (string)opponent["id"];
                        bool patron = (bool)opponent["patron"];
                        Text(page, (string)opponent["name"] + (patron ? " · Patronage granted" :
                            (bool)opponent["conceded"] ? " · Concession granted" : ""), 17, true);
                        if (patron) continue;
                        if (!(bool)campaign["conceded"] && tables.Find("laws", (string)opponent["promise"]) is JObject promise)
                            Order(page, "Promise " + promise["name"], "concede",
                                new { group, lawGroup = (string)promise["group"], step = (string)promise["id"] });
                        Order(page, "Grant patronage · " + Money(campaign["patronCost"]), "patronage", new { group });
                    }
                }
                if ((bool)campaign["canCancel"])
                {
                    Text(page, "Abandoning forfeits money spent." + ((int)campaign["checks"] > 0 ?
                        $" This proposal will be locked for {campaign["cooldown"]} weeks." : ""));
                    Order(page, "Abandon enactment", "cancelCampaign", new { });
                }
                else Text(page, "A foreign demand prevents cancellation.", 16, true);
            }

            Text(page, "Law groups", 23, true);
            var details = new VisualElement();
            var choices = groups.Select(g => $"{g["name"]} · {g["current"]}").ToList();
            var picker = new DropdownField(choices, 0);
            picker.style.height = 36;
            picker.style.fontSize = 16;
            picker.style.color = Ink;
            page.Add(picker);
            page.Add(details);
            void Draw(int index)
            {
                if (index < 0 || index >= groups.Count) return;
                var group = groups[index];
                details.Clear();
                foreach (var step in group["steps"])
                {
                    bool active = (bool)step["active"], running = (bool)step["running"];
                    Text(details, step["name"] + (active ? " · In force" : running ? " · In debate" : ""), 20, true);
                    var row = tables.Find("laws", (string)step["id"]);
                    string effects = (string)row?["effects"];
                    if (!string.IsNullOrEmpty(effects)) Text(details, effects);
                    string needs = (string)row?["needsText"];
                    if (!string.IsNullOrEmpty(needs) && needs != "start") Text(details, "Requirements · " + needs, 15);
                    if (active || running) continue;
                    var blocked = (JArray)step["blocked"];
                    if (blocked.Count > 0)
                    {
                        Text(details, string.Join(" ", blocked.Values<string>()), 16, true);
                        continue;
                    }
                    Outlook(details, step["forecast"]);
                    Order(details, "Start enacting " + step["name"], "startCampaign",
                        new { lawGroup = (string)group["id"], step = (string)step["id"] });
                }
            }
            picker.RegisterValueChangedCallback(_ => Draw(picker.index));
            Draw(0);
            ActionButton(page, "Back", back);
        }
    }
}
