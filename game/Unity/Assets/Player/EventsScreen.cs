using System;
using Ledger.Simulation;
using Newtonsoft.Json.Linq;
using UnityEngine;
using UnityEngine.UIElements;

namespace Ledger.Player
{
    public static class EventsScreen
    {
        static readonly Color Ink = new Color32(21, 34, 44, 255);
        static readonly Color Cream = new Color32(242, 233, 210, 255);
        static readonly Color Gold = new Color32(233, 193, 126, 255);

        static Label Text(VisualElement parent, string value, int size = 16, bool gold = false)
        {
            var label = new Label(value);
            label.style.color = gold ? Gold : Cream;
            label.style.fontSize = size;
            label.style.whiteSpace = WhiteSpace.Normal;
            label.style.marginTop = gold ? 12 : 4;
            label.style.marginBottom = 4;
            parent.Add(label);
            return label;
        }

        static void Button(VisualElement parent, string title, Action onClick)
        {
            var button = new Button(onClick) { text = title };
            button.style.color = Ink;
            button.style.backgroundColor = (Color)new Color32(235, 230, 215, 255);
            button.style.fontSize = 16;
            button.style.whiteSpace = WhiteSpace.Normal;
            button.style.minHeight = 34;
            button.style.marginTop = 8;
            parent.Add(button);
        }

        static VisualElement Panel(VisualElement root)
        {
            var panel = new VisualElement();
            panel.style.backgroundColor = Ink;
            panel.style.paddingLeft = 12;
            panel.style.paddingRight = 12;
            panel.style.paddingBottom = 14;
            panel.style.marginBottom = 8;
            root.Add(panel);
            return panel;
        }

        static void DescribeBloc(VisualElement target, JObject bloc)
        {
            Text(target, "From " + bloc["from"], 17, true);
            if ((string)bloc["kind"] == "impose")
            {
                Text(target, $"{bloc["lawName"]} · Enactment success +{(double)bloc["success"]:P0} · " +
                    $"Relations +{bloc["done"]} once in force.");
                if ((bool)bloc["busy"]) Text(target, "Accepting now cancels the current enactment.");
                if (bloc["principle"] is JArray principles)
                    foreach (var line in principles) Text(target, (string)line);
                return;
            }
            Text(target, $"Score {bloc["score"]} · Acceptance threshold {bloc["accept"]} · Leverage advantage {bloc["advantage"]}");
            if (bloc["parts"] is JObject parts)
                foreach (var pair in parts.Properties())
                    Text(target, pair.Name.Replace('_', ' ') + "   " + pair.Value, 15);
        }

        public static void Show(VisualElement root, GameTables tables, JObject view, Action<JObject> issue, Action back)
        {
            var header = Panel(root);
            Button(header, "Back", back);
            Text(header, "Decisions and events", 28, true);
            if (!string.IsNullOrEmpty((string)view["result"])) Text(header, (string)view["result"]);
            if (!(view["events"] is JObject events))
            {
                Text(header, "Event information is unavailable.");
                return;
            }
            string nation = (string)view["nation"];
            if ((int)events["pending"] == 0 && !(bool)events["crisis"])
                Text(header, "No decisions need your attention.");
            else Text(header, "Orders are applied when the week settles. Event deadlines continue while the game is running.");
            if ((bool)events["pause"]) Text(header, "Technology learned · " + events["tech"], 18, true);

            void Send(VisualElement panel, string caption, string kind, object args)
            {
                panel.Clear();
                Text(panel, "Queued · " + caption, 18, true);
                issue(new JObject { ["kind"] = kind, ["nation"] = nation, ["args"] = JObject.FromObject(args) });
            }
            if ((bool)events["crisisQueued"]) Text(header, "A response to the bank panic is queued.");
            if ((bool)events["crisis"])
            {
                var panic = Panel(root);
                Text(panic, "Panic in your banks", 22, true);
                Text(panic, "Choose one response for this panic. Estimates use current reserves and deposits.");
                foreach (var option in events["options"])
                {
                    string id = (string)option["id"], caption = (string)option["title"];
                    if ((string)option["lock"] is string reason) Text(panic, caption + " · " + reason, 17, true);
                    else Button(panic, caption, () => Send(panic, caption, "crisisCard", new { card = id }));
                    foreach (var line in option["lines"])
                    {
                        double value = (double)line["value"];
                        string formatted = (string)line["unit"] switch {
                            "money" => $"£{value:N2}", "pct" => value.ToString("P1"), _ => value.ToString("N0")
                        };
                        Text(panic, line["label"] + " · " + formatted, 15);
                    }
                }
            }
            foreach (var card in events["cards"])
            {
                var box = Panel(root);
                Text(box, (string)card["title"], 22, true);
                if ((int?)card["remaining"] is int remaining)
                    Text(box, remaining == 0 ? "Due at the next settlement" :
                        remaining == 1 ? "1 week to choose" : remaining + " weeks to choose", 17, true);
                if ((string)card["state"] is string state)
                    Text(box, state + ((double?)card["turmoil"] is double turmoil ? $" · Turmoil {turmoil:N0}" : ""));
                if (card["bloc"] is JObject bloc) DescribeBloc(box, bloc);
                if (!string.IsNullOrEmpty((string)card["description"])) Text(box, (string)card["description"]);
                if (!string.IsNullOrEmpty((string)card["because"])) Text(box, (string)card["because"], 15);
                string chosen = (string)card["chosen"];
                var replies = new VisualElement();
                box.Add(replies);
                int id = (int)card["id"];
                foreach (var reply in card["replies"])
                {
                    string choice = (string)reply["id"], caption = (string)reply["label"];
                    if (chosen != null)
                    {
                        if (choice == chosen) Text(replies, "Queued · " + caption, 17, true);
                        continue;
                    }
                    if (!(bool)reply["open"])
                        Text(replies, caption + ((bool)card["enactment"] ? " · Treasury cannot cover this choice." : " · Unavailable."), 16, true);
                    else
                        Button(replies, caption + ((bool)reply["default"] ? "   ·   Default" : ""),
                            () => Send(replies, caption, "event_choose", new { card = id, choice }));
                    if ((string)reply["text"] is string effects && effects.Length > 0 && effects != caption)
                        Text(replies, effects, 15);
                    if ((double?)reply["cost"] is double cost) Text(replies, $"Treasury cost £{cost:N2}", 15);
                }
                if (chosen == null) Text(replies, "If time runs out, the first available option applies.", 15);
            }
            if (events["notices"] is JArray notices && notices.Count > 0)
            {
                var history = Panel(root);
                Text(history, "Recent outcomes", 20, true);
                foreach (var record in notices)
                {
                    string result = (string)record["act"] switch { "default" => "Time expired", "auto" => "Automatic", _ => "Chosen" };
                    Text(history, $"Week {record["week"]} · {record["event"]} · {result} · {record["choice"]}");
                }
            }
            Button(root, "Back", back);
        }
    }
}
