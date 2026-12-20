using System;
using System.Linq;
using Ledger.Simulation;
using Newtonsoft.Json.Linq;
using UnityEngine;
using UnityEngine.UIElements;

namespace Ledger.Player
{
    public static class ConstructionScreen
    {
        static readonly Color Ink = new Color32(22, 35, 46, 255);
        static readonly Color Cream = new Color32(236, 227, 202, 255);
        static readonly Color Gold = new Color32(229, 190, 121, 255);

        // Weekly samples arrive oldest first. Include idle weeks in the mean
        // but suppress an ETA when the most recent week itself was idle.
        internal static double? ProjectForecast(double left, double last, JArray samples)
        {
            if (!(left > 0 && last > 0)) return null;
            int count = samples?.Count ?? 0;
            if (count == 0) return Math.Ceiling(left / last);
            double sum = 0;
            for (int i = 0; i < count; i++) sum += (double)samples[i];
            double pace = sum / count;
            return pace > 0 ? Math.Ceiling(left / pace) : (double?)null;
        }

        public static void Show(VisualElement root, GameTables tables, JObject view, Action<JObject> issue, Action back)
        {
            root.Clear();
            var scroll = root as ScrollView;
            if (scroll == null)
            {
                scroll = new ScrollView();
                scroll.style.flexGrow = 1;
                scroll.style.minHeight = 0;
                root.Add(scroll);
            }
            scroll.style.width = Length.Percent(100);
            scroll.style.maxWidth = 1050;
            scroll.style.alignSelf = Align.Center;
            scroll.style.backgroundColor = Ink;
            scroll.style.paddingLeft = scroll.style.paddingRight = 14;
            scroll.style.paddingTop = 12;
            string nation = (string)view["nation"];
            string Name(string table, JToken token)
            {
                string id = (string)token;
                return (string)tables.Find(table, id)?["name"] ?? id;
            }
            string State(JToken id) => Name("states", id);
            string Building(JToken id) => Name("buildings", id);
            string Good(JToken id) => Name("goods", id);
            var title = Row(scroll);
            Text(title, "Construction · " + Name("nations", nation), 26, true).style.flexGrow = 1;
            Click(title, "Back", back);
            if (!(view["construction"] is JObject q)) { Text(scroll, "Construction data is unavailable."); return; }
            var status = Text(scroll, (string)view["result"] ?? "", 16, true);
            var confirmation = new VisualElement();
            scroll.Add(confirmation);
            var body = new VisualElement();
            scroll.Add(body);
            var states = q["states"].OfType<JObject>().ToArray();
            var sites = q["sites"].OfType<JObject>().ToArray();
            var queue = q["queue"].OfType<JObject>().ToArray();
            void Send(string kind, object args)
            {
                status.text = "Order submitted for the next weekly settlement.";
                scroll.scrollOffset = Vector2.zero;
                issue(JObject.FromObject(new { kind, nation, args }));
            }
            void Confirm(string question, Action action)
            {
                confirmation.Clear();
                body.SetEnabled(false);
                status.text = question;
                scroll.scrollOffset = Vector2.zero;
                var actions = Row(confirmation);
                void Close() { confirmation.Clear(); body.SetEnabled(true); status.text = ""; }
                Click(actions, "Keep project", Close);
                Click(actions, "Cancel construction", () => { Close(); action(); });
            }

            var p = q["points"];
            string eta = (int?)p["weeks"] is int weeks ? $"About {weeks} weeks left" :
                (double)p["queued"] > .05 ? "No construction points available" : "Queue empty";
            Text(body, $"{eta} · {p["queued"]:N1} points remaining · {q["eff"]["used"]:N1} used of {p["made"]:N1} produced this week", 18);
            Text(body, $"Weekly spending · Government £{q["spend"]["gov"]["week"]:N2} · Private £{q["spend"]["priv"]["week"]:N2} · Investment pool £{q["pool"]["cash"]:N2}");
            Text(body, $"Treasury £{view["treasury"]:N2} · Above reserve £{q["budgetRoom"]:N2}");
            var shortages = q["eff"]["shorts"].Select(x => $"{Good(x["good"])} {x["fill"]:P0} supplied").ToArray();
            if (shortages.Length != 0) Text(body, "Construction sector shortages · " + string.Join(" · ", shortages), 16, true);
            bool paused = (bool)q["paused"], auto = (bool)q["autoPause"];
            if ((bool)q["forced"]) Text(body, "Government construction is restricted by forced spending cuts.", 16, true);
            if ((bool)q["cashHold"]) Text(body, "Paused until the treasury has money again.", 16, true);
            var controls = Row(body);
            Click(controls, paused ? "Resume government construction" : "Pause government construction",
                () => Send("set_works_pause", new { paused = !paused })).SetEnabled(!(bool)q["cashHold"]);
            Click(controls, auto ? "Disable automatic pause" : "Pause when treasury is empty",
                () => Send("set_works_autopause", new { on = !auto }));

            if (states.Length > 0 && states[0]["choices"].HasValues)
            {
                Text(body, "Order construction", 22, true);
                int stateIndex = Math.Max(0, Array.FindIndex(states, s => (string)s["state"] == (string)view["selectedState"])), typeIndex = 0, quantity = 0, position = 0;
                int[] quantities = { 1, 5, 10, 0 };
                var types = states[0]["choices"].Select(x => Building(x["type"])).ToArray();
                var quote = new VisualElement();
                void Quote()
                {
                    quote.Clear();
                    var selected = states[stateIndex];
                    var b = selected["choices"][typeIndex];
                    string type = (string)b["type"], state = (string)selected["state"];
                    double? room = (double?)b["room"];
                    double size = quantities[quantity] == 0 ? Math.Max(1, room ?? 1) : quantities[quantity];
                    if (room >= 1) size = Math.Min(size, room.Value);
                    string route = (string)b["end"] != null ? " to " + State(b["end"]) : "";
                    int queued = queue.Count(x => (string)x["type"] == type && (string)x["state"] == state);
                    int active = sites.Count(x => (string)x["type"] == type && (string)x["state"] == state);
                    Text(quote, $"{Building(type)} in {State(state)}{route} · {active} sites · {queued} waiting orders", 18, true);
                    if (room.HasValue) Text(quote, $"Remaining capacity · {Math.Max(0, room.Value):N2} levels");
                    if ((double?)b["cost"] is double unitCost)
                    {
                        Text(quote, $"{size:0.##} levels · About £{unitCost * size:N2} in total · {b["weeks"]} weeks per level at full pace");
                        var materials = b["materials"].Select(m =>
                            $"{Good(m["good"])} × {(double)m["qty"] * size:N2}" + ((bool)m["shortage"] ? " (shortage)" : "")).ToArray();
                        if (materials.Length > 0) Text(quote, "Materials · " + string.Join(" · ", materials), 16);
                    }
                    string reason = (string)b["reason"];
                    if (reason != null)
                    {
                        Text(quote, reason switch
                        {
                            "locked" => "Research the required technology first.",
                            "no_room" => "No room for another level here. Choose a different state.",
                            "no_leg" => "No eligible rail connection starts here.",
                            "no_fiscal" => "Government construction is unavailable in this scenario.",
                            _ => reason.Replace('_', ' ')
                        }, 16, true);
                        return;
                    }
                    if ((double?)b["cost"] == null) return;
                    Click(quote, "Add to construction queue", () =>
                    {
                        var args = new JObject { ["state"] = state, ["type"] = type, ["size"] = size };
                        if ((int?)b["leg"] is int leg) args["leg"] = leg;
                        if (position == 1) args["priority"] = true;
                        if (position == 2) args["front"] = true;
                        Send("state_build", args);
                    });
                }
                Choice(body, "State", states.Select(s => State(s["state"])).ToArray(), i => { stateIndex = i; Quote(); }, stateIndex);
                Choice(body, "Building", types, i => { typeIndex = i; Quote(); });
                Choice(body, "Levels", new[] { "1", "5", "10", "Maximum available (1 if unlimited)" }, i => { quantity = i; Quote(); });
                Choice(body, "Position", new[] { "End of queue", "Priority", "First, ahead of ongoing projects" }, i => { position = i; Quote(); });
                body.Add(quote);
                Quote();
            }

            Text(body, $"Waiting government orders · {queue.Length}", 22, true);
            if (queue.Length == 0) Text(body, "No orders waiting.");
            for (int i = 0; i < queue.Length; i++)
            {
                int index = i;
                var item = queue[i];
                string state = (string)item["state"], type = (string)item["type"];
                string name = $"{Building(type)} × {item["size"]} · {State(state)}";
                string why = (string)item["why"] switch
                {
                    "paused" => "Government spending paused",
                    "share" => "Waiting for the government share of construction",
                    "private_site" => "Waiting on private construction",
                    _ => "Waiting to start"
                };
                Text(body, $"{index + 1}. {name} · {why}");
                var actions = Row(body);
                void Move(string label, string dir, bool enabled) =>
                    Click(actions, label, () => Send("state_build_move", new { index, state, type, dir })).SetEnabled(enabled);
                Move("First", "top", i > 0);
                Move("Up", "up", i > 0);
                Move("Down", "down", i < queue.Length - 1);
                Move("Last", "bottom", i < queue.Length - 1);
                Click(actions, "Cancel order", () => Confirm("Remove " + name + " from the queue?",
                    () => Send("state_build_cancel", new { index, state, type })));
            }

            Text(body, $"Under construction · {sites.Length}", 22, true);
            if (sites.Length == 0) { Text(body, "No active sites."); return; }
            var projects = new VisualElement();
            void ShowProjects(int category)
            {
                projects.Clear();
                var filtered = sites.Where(s => category == 0 || (bool)s["public"] == (category == 1)).ToArray();
                if (filtered.Length == 0) Text(projects, "No projects for this funding source.");
                foreach (var site in filtered)
                {
                    string name = Building(site["type"]) + " · " + State(site["state"]);
                    if ((string)site["to"] != null) name += " to " + State(site["to"]);
                    Text(projects, name + ((bool)site["public"] ? " · Government" : " · Private"), 18, true);
                    var cost = site["cost"];
                    var samples = site["weeklyWork"] as JArray;
                    double? weeksLeft = ProjectForecast((double?)site["workLeft"] ?? (double?)site["left"] ?? 0,
                        (double?)site["got"] ?? 0, samples);
                    string pace = weeksLeft.HasValue ? $"{weeksLeft:0} weeks at the recent pace ({samples?.Count ?? 1} wk)" :
                        (bool)site["waiting"] ? "Waiting for points" : "No completion estimate";
                    if ((double?)site["work"] is double progress)
                        projects.Add(new ProgressBar { value = (float)(100 * progress), title = $"{progress:P1} · {pace}" });
                    else Text(projects, pace);
                    Text(projects, $"Points this week {site["got"]:N1} · Paid £{cost["paid"]:N2} · Remaining estimate £{cost["left"]:N2}", 16);
                    var needs = site["needs"].Concat(site["shortages"]).Select(Good).Distinct().ToArray();
                    if (needs.Length > 0) Text(projects, "Materials needed · " + string.Join(", ", needs), 16);
                    if ((bool)site["stalled"]) Text(projects, $"Stalled for {site["stuck"]} weeks", 16, true);
                    if (!(site["cancel"] is JObject order)) continue;
                    var actions = Row(projects);
                    void Cancel(bool all)
                    {
                        string what = all ? "all government levels of " : "one project for ";
                        Confirm("Stop " + what + name + "? Only unspent cash returns to the treasury.", () =>
                            Send("state_site_cancel", new { site = (int)order["site"], started = (int)order["started"],
                                state = (string)order["state"], type = (string)order["type"], all }));
                    }
                    Click(actions, "Cancel project", () => Cancel(false));
                    if ((int?)order["levels"] > 1) Click(actions, $"Cancel all {order["levels"]} levels", () => Cancel(true));
                }
            }
            Choice(body, "Funding source", new[] { "All projects", "Government", "Private" }, ShowProjects);
            body.Add(projects);
            ShowProjects(0);
        }

        static Label Text(VisualElement parent, string text, int size = 17, bool gold = false)
        {
            var label = new Label(text) { enableRichText = false };
            label.style.fontSize = size;
            label.style.whiteSpace = WhiteSpace.Normal;
            label.style.color = gold ? Gold : Cream;
            label.style.marginTop = label.style.marginBottom = 5;
            parent.Add(label);
            return label;
        }

        static VisualElement Row(VisualElement parent)
        {
            var row = new VisualElement();
            row.style.flexDirection = FlexDirection.Row;
            row.style.flexWrap = Wrap.Wrap;
            row.style.alignItems = Align.Center;
            parent.Add(row);
            return row;
        }

        static Button Click(VisualElement parent, string name, Action action)
        {
            var button = new Button(action) { text = name };
            button.style.color = Ink;
            button.style.fontSize = 16;
            button.style.minHeight = 32;
            parent.Add(button);
            return button;
        }

        static void Choice(VisualElement parent, string label, string[] options, Action<int> choose, int initial = 0)
        {
            Text(parent, label, 15, true);
            var select = new DropdownField(options.ToList(), initial);
            select.style.color = Ink;
            select.style.fontSize = 16;
            select.style.height = 32;
            select.RegisterValueChangedCallback(_ => choose(select.index));
            parent.Add(select);
        }
    }
}
