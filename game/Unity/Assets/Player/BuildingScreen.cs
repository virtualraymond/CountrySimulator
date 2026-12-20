using System;
using System.Collections.Generic;
using System.Linq;
using Ledger.Simulation;
using Newtonsoft.Json.Linq;
using UnityEngine;
using UnityEngine.UIElements;

namespace Ledger.Player
{
    public static class BuildingScreen
    {
        static readonly Color Cream = new Color32(236, 227, 202, 255);
        static readonly Color Gold = new Color32(229, 190, 121, 255);
        static readonly Color Ink = new Color32(22, 35, 46, 255);

        public static void Show(VisualElement root, GameTables tables, JObject view, Action<JObject> issue, Action back)
        {
            root.Clear();
            var page = root as ScrollView;
            if (page == null)
            {
                page = new ScrollView();
                page.style.flexGrow = 1;
                root.Add(page);
            }
            page.style.backgroundColor = Ink;
            page.style.width = Length.Percent(100);
            page.style.maxWidth = 1050;
            page.style.alignSelf = Align.Center;
            page.style.minHeight = 0;
            page.style.paddingLeft = page.style.paddingRight = 14;
            page.style.paddingTop = 12;
            var recipes = new Recipes(tables);
            var services = tables.Has("services") ? tables.Rows("services").ToArray()
                : tables.Rows("goods").Where((_, i) => MarketOrder.ServiceSlot(tables, i)).ToArray();
            var nation = (string)view["nation"];
            var states = new HashSet<string>(view["states"].Values<string>());
            var retooling = new HashSet<string>(view["retooling"]?.Values<string>() ?? Enumerable.Empty<string>());
            var buildings = view["buildings"].OfType<JObject>().ToArray();
            string search = (string)tables.Find("states", (string)view["selectedState"])?["name"] ?? "";
            int offset = 0;
            const int count = 12;

            JObject State(JObject b) => tables["states"][(int)b["state"]];
            string Name(JObject b) => Caption(tables.Find("buildings", (string)b["type"])) ?? (string)b["type"];
            string Summary(JObject b)
            {
                double cap = Math.Max(0, Number(b, "capacity"));
                double idle = Flag(b, "mothballed") ? cap : Math.Min(cap, Math.Max(0, Number(b, "moth")));
                string status = Flag(b, "closed") ? "Closed" : $"{cap - idle:0.##} open · {idle:0.##} idle";
                if (Flag(b, "short")) status += " · Short of inputs";
                return status;
            }

            void List()
            {
                page.Clear();
                page.scrollOffset = Vector2.zero;
                Button(page, "Back", back);
                Text(page, "Buildings", 30, true);
                Text(page, "Filter by building, state or production method");
                var filter = new TextField { value = search };
                filter.style.fontSize = 17;
                filter.style.color = Ink;
                page.Add(filter);
                var list = new VisualElement();
                page.Add(list);
                var items = buildings.Select(b => new {
                    building = b, name = Name(b), state = Caption(State(b)),
                    method = Caption(tables.Find("methods", ((string)b["method"] ?? "").Split('+')[0]))
                }).OrderBy(x => x.name, StringComparer.Ordinal).ThenBy(x => x.state, StringComparer.Ordinal).ToArray();

                void DrawRows()
                {
                    list.Clear();
                    var visible = items.Where(x => $"{x.name} {x.state} {x.method} {x.building["method"]}"
                        .IndexOf(search.Trim(), StringComparison.OrdinalIgnoreCase) >= 0).ToArray();
                    if (visible.Length == 0) { Text(list, "No matching buildings."); return; }
                    offset = Math.Min(offset, (visible.Length - 1) / count * count);
                    var paging = Row(list);
                    Button(paging, "Previous", () => { offset -= count; DrawRows(); }).SetEnabled(offset > 0);
                    Text(paging, $"{offset + 1}–{Math.Min(offset + count, visible.Length)} of {visible.Length}", 16, true);
                    Button(paging, "Next", () => { offset += count; DrawRows(); }).SetEnabled(offset + count < visible.Length);
                    foreach (var item in visible.Skip(offset).Take(count))
                    {
                        var line = Row(list);
                        var open = Button(line, item.name + " · " + item.state, () => Details(item.building));
                        open.style.flexBasis = 340;
                        open.style.flexGrow = 1;
                        var summary = Text(line, Summary(item.building), 16);
                        summary.style.flexBasis = 275;
                        summary.style.flexGrow = 1;
                        summary.style.marginLeft = 10;
                    }
                }
                filter.RegisterValueChangedCallback(e => { search = e.newValue; offset = 0; DrawRows(); });
                DrawRows();
            }

            void Details(JObject b)
            {
                page.Clear();
                page.scrollOffset = Vector2.zero;
                string id = (string)b["id"], type = (string)b["type"];
                var state = State(b);
                var definition = tables.Find("buildings", type);
                var recipe = recipes.ForBuilding(b);
                bool own = states.Contains((string)state["id"]) && !Flag(b, "plot");
                Button(page, "Back to buildings", List);
                Text(page, Name(b) + " · " + Caption(state), 27, true);
                Text(page, $"{Summary(b)} · Run rate {Number(b, "run"):P0} · Staff filled {Number(b, "staffFill"):P0}");
                if (b["acct"] is JObject a)
                    Text(page, $"Last week · Revenue £{Number(a,"revenue"):N2} · Inputs £{Number(a,"inputs"):N2} · Wages £{Number(a,"wages"):N2} · Profit £{Number(a,"profit"):N2}");
                Text(page, $"Cash £{Number(b,"cash"):N2} · {((int?)b["ownerType"] == 4 || Flag(definition,"public") ? "State owned" : "Private ownership")}");
                var feedback = Text(page, "", 16, true);
                void Send(string kind, object args)
                {
                    feedback.text = "Order submitted. Check the next settlement for results.";
                    page.scrollOffset = Vector2.zero;
                    issue(JObject.FromObject(new { kind, nation, args }));
                }

                string reason = !own ? "The government cannot manage this building." :
                    Flag(b, "closed") ? "This building is closed." :
                    type == "school" || type == "trade_centre" ? "Capacity follows education or trade demand." :
                    !Flag(definition, "public") && (int?)b["ownerType"] != 4 && (int?)view["econ"] != 3 ?
                        "Private owners decide when to idle or reopen levels." : null;
                if (reason != null) Text(page, reason);
                else
                {
                    double cap = Math.Max(0, Number(b, "capacity"));
                    double idle = Flag(b, "mothballed") ? cap : Math.Min(cap, Math.Max(0, Number(b, "moth")));
                    var orders = Row(page);
                    Button(orders, "Idle one level", () => Send("set_idle", new { building = id, op = "idle", buildingName = Name(b) })).SetEnabled(cap > idle);
                    Button(orders, "Reopen one level", () => Send("set_idle", new { building = id, op = "open", buildingName = Name(b) })).SetEnabled(idle > 0);
                    Text(page, "Levels you idle stay idle until you reopen them.", 15);
                }

                void ShowRecipe(VisualElement target, Recipe r)
                {
                    string Flow(Recipe.Flow f) => $"{Caption(f.IsService ? services[f.Index] : tables["goods"][f.Index])} × {f.PerCapacity:0.####}";
                    string Job(Recipe.Job j) => $"{(j.Profession < 0 ? "Workers" : Caption(tables["professions"][j.Profession]))} × {j.PerCapacity:0.####}";
                    Text(target, "Weekly amounts per unit of capacity at full production", 16, true);
                    if (r.Outputs.Length > 0) Text(target, "Output · " + string.Join(" · ", r.Outputs.Select(Flow)));
                    if (r.Inputs.Length + r.Running.Length > 0) Text(target, "Inputs · " + string.Join(" · ", r.Inputs.Concat(r.Running).Select(Flow)));
                    if (r.Staff.Length > 0) Text(target, "Staff · " + string.Join(" · ", r.Staff.Select(Job)));
                }

                Text(page, "Production methods", 22, true);
                var methods = tables.Rows("methods").Where(m => (string)m["building"] == type).ToArray();
                if (methods.Length == 0) { ShowRecipe(page, recipe); return; }
                var parts = recipe.Id.Split('+');
                var steps = tables.Rows("methodsteps").Where(m => (string)m["building"] == type &&
                    (string)m["group"] != "alias" && (string)m["group"] != "retired")
                    .GroupBy(m => (string)m["group"]).OrderBy(g => (int?)g.First()["groupOrder"] ?? int.MaxValue)
                    .Select(g => g.OrderBy(m => (int)m["step"]).ToArray());
                var groups = new[] { methods }.Concat(steps).ToArray();
                var selected = groups.Select(group => group.FirstOrDefault(m => parts.Contains((string)m["id"])) ?? group[0]).ToArray();
                Text(page, "Current · " + string.Join(" · ", selected.Select(Caption)));
                if (Flag(b, "playerMethod")) Text(page, "Owners will keep your chosen methods.", 15);
                var preview = new VisualElement();
                void Forecast(Recipe target)
                {
                    if (Flag(b, "plot") || !(view["methodInputs"]?[(string)b["state"]] is JObject local))
                    {
                        ShowRecipe(preview, target);
                        return;
                    }
                    double capacity = Number(b, "capacity");
                    double levels = capacity > 0 ? capacity : 1;
                    bool active = recipe.Id == target.Id;
                    var result = MethodForecast.Compare(tables, local, capacity, recipe, target);
                    double delta = (result.Predicted - result.Current) / levels;
                    Text(preview, "At full capacity · per level each week", 18, true);
                    Text(preview, active ? $"Weekly balance £{result.Current / levels:N2}" :
                        $"Weekly balance £{result.Current / levels:N2} → £{result.Predicted / levels:N2}   ·   Change {delta:+£#,0.00;-£#,0.00;£0.00}", 19, true);
                    if (!active)
                    {
                        Text(preview, "The estimate adjusts local goods prices for the change in production and purchases. It assumes the building can hire everyone it needs.", 15);
                        if (result.Items.Any(x => x.Service))
                            Text(preview, "Current earnings include services. The switch estimate excludes service revenue and costs.", 15);
                    }
                    foreach (bool output in new[] { true, false })
                    {
                        var lines = new List<string>();
                        foreach (var x in result.Items)
                        {
                            double before = (output ? x.Made : x.Used) / levels;
                            double after = (output ? x.NextMade : x.NextUsed) / levels;
                            if (before <= 0 && after <= 0) continue;
                            string name = Caption(x.Service ? services[x.Index] : tables["goods"][x.Index]);
                            string price = x.Price.HasValue ? $" at £{x.Price:N2}" : "";
                            if (!active && x.Price.HasValue && x.NextPrice.HasValue && Math.Abs(x.NextPrice.Value - x.Price.Value) >= .005)
                                price += $" → £{x.NextPrice:N2}";
                            string quantity = active ? $"{before:N1}" : $"{before:N1} → {after:N1}";
                            lines.Add($"{name} {quantity}{price}");
                        }
                        if (lines.Count > 0) Text(preview, (output ? "Output · " : "Inputs · ") + string.Join("   ·   ", lines));
                    }
                    var jobs = new List<string>();
                    foreach (var j in result.Jobs)
                    {
                        if (!active && Math.Abs(j.after - j.before) <= .0005) continue;
                        string name = j.profession < 0 ? "Workers" : Caption(tables["professions"][j.profession]);
                        double people = (active ? j.after : j.after - j.before) * 1000 / levels;
                        jobs.Add(name + " " + people.ToString(active ? "N0" : "+#,0;-#,0;0"));
                    }
                    if (jobs.Count > 0) Text(preview, (active ? "Jobs · " : "Change in jobs · ") + string.Join("   ·   ", jobs));
                }

                void Preview(int picked = -1)
                {
                    preview.Clear();
                    string Locked(JObject option) => (string)view["methodLocks"]?[(string)option["id"]] ??
                        (Flag(option, "river") && !Flag(state, "river") ? "This production method needs a river." : null);
                    string problem = !own ? "You cannot change this building’s methods." :
                        Flag(b, "bankHeld") ? "The bank controls the building until it is sold." :
                        retooling.Contains(id) ? "Retooling is underway." : null;
                    var mix = MethodForecast.Resolve(groups, selected, picked, Locked, out string unavailable);
                    problem ??= unavailable;
                    string method = string.Join("+", mix.Select(x => (string)x["id"]));
                    var target = recipes.Find(method);
                    if (target == null) { Text(preview, "This combination is unavailable."); return; }
                    if (!mix.SequenceEqual(selected))
                        Text(preview, "Required combination · " + string.Join(" · ", mix.Select(Caption)), 17, true);
                    Forecast(target);
                    if (problem != null) { if (picked >= 0) Text(preview, "Locked · " + problem, 16, true); return; }
                    if (target.Id == recipe.Id) return;
                    Text(preview, "Switching is free. Owners will keep this choice until you change it.", 15);
                    Button(preview, "Apply production methods", () => Send("set_method", new {
                        building = id, method, methodName = string.Join(" · ", mix.Select(Caption)), buildingName = Name(b)
                    }));
                }

                for (int i = 0; i < groups.Length; i++)
                {
                    int pos = i;
                    var group = groups[i];
                    Text(page, i == 0 ? "Technique" : (string)group[0]["groupName"] ?? (string)group[0]["group"], 16, true);
                    var field = new DropdownField(group.Select(Caption).ToList(), Array.IndexOf(group, selected[i]));
                    field.style.color = Ink;
                    field.style.height = 32;
                    field.style.fontSize = 16;
                    field.SetEnabled(own && !Flag(b,"bankHeld") && !retooling.Contains(id));
                    field.RegisterValueChangedCallback(_ => { selected[pos] = group[field.index]; Preview(pos); });
                    page.Add(field);
                }
                if (!own || Flag(b, "bankHeld") || retooling.Contains(id))
                    Text(page, Flag(b, "bankHeld") ? "Under bank control until sold." : !own ? "Outside government control." : "Retooling is underway.");
                page.Add(preview);
                Preview();
            }
            var selectedBuilding = buildings.FirstOrDefault(x => (string)x["id"] == (string)view["selectedBuilding"]);
            if (selectedBuilding != null) Details(selectedBuilding);
            else List();
        }

        static string Caption(JObject row) => (string)row?["name"] ?? (string)row?["id"];
        static double Number(JObject row, string key) => (double?)row?[key] ?? 0;
        static bool Flag(JObject row, string key)
        {
            var value = row?[key];
            if (value == null || value.Type == JTokenType.Null) return false;
            if (value.Type == JTokenType.String) return !string.IsNullOrEmpty((string)value);
            return value.Type == JTokenType.Boolean ? (bool)value : value.Type != JTokenType.Integer || (int)value != 0;
        }

        static Label Text(VisualElement parent, string value, int size = 17, bool gold = false)
        {
            var label = new Label(value) { enableRichText = false };
            label.style.whiteSpace = WhiteSpace.Normal;
            label.style.fontSize = size;
            label.style.marginTop = 5;
            label.style.marginBottom = 5;
            label.style.color = gold ? Gold : Cream;
            parent.Add(label);
            return label;
        }

        static Button Button(VisualElement parent, string text, Action action)
        {
            var b = new Button(action) { text = text, enableRichText = false };
            b.style.color = Ink;
            b.style.fontSize = 16;
            b.style.minHeight = 34;
            b.style.whiteSpace = WhiteSpace.Normal;
            parent.Add(b);
            return b;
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
    }
}
