using System;
using System.Collections.Generic;
using System.Linq;
using Ledger.Simulation;
using Newtonsoft.Json.Linq;
using UnityEngine;
using UnityEngine.UIElements;

namespace Ledger.Player
{
    public static class TradeScreen
    {
        static readonly Color Ink = new Color32(17, 30, 39, 255);
        static readonly Color Cream = new Color32(236, 227, 202, 255);
        static readonly Color Gold = new Color32(229, 190, 121, 255);

        static VisualElement Row(VisualElement parent)
        {
            var row = new VisualElement();
            row.style.flexDirection = FlexDirection.Row;
            row.style.alignItems = Align.Center;
            row.style.flexWrap = Wrap.Wrap;
            row.style.marginBottom = 6;
            parent.Add(row);
            return row;
        }

        static Label Text(VisualElement parent, string value, int size = 16, bool accent = false)
        {
            var label = new Label(value);
            label.style.color = accent ? Gold : Cream;
            label.style.whiteSpace = WhiteSpace.Normal;
            label.style.fontSize = size;
            label.style.marginBottom = 6;
            parent.Add(label);
            return label;
        }

        static T Control<T>(VisualElement parent, T item) where T : VisualElement
        {
            item.style.color = Ink;
            item.style.height = 32;
            item.style.fontSize = 15;
            item.style.marginRight = 6;
            parent.Add(item);
            return item;
        }

        static Button ButtonFor(VisualElement parent, string title, Action action, bool enabled = true)
        {
            var button = Control(parent, new Button(action) { text = title });
            button.style.backgroundColor = Cream;
            button.style.paddingLeft = button.style.paddingRight = 10;
            button.SetEnabled(enabled);
            return button;
        }

        static DropdownField Choice(VisualElement parent, IEnumerable<string> values, int selected = 0)
        {
            var field = Control(parent, new DropdownField(values.ToList(), selected));
            field.style.width = 256;
            return field;
        }

        public static void Show(VisualElement root, GameTables tables, JObject view, Action<JObject> issue, Action back)
        {
            root.Clear();
            var panel = root as ScrollView ?? new ScrollView();
            if (panel != root)
            {
                root.Add(panel);
                panel.style.width = Length.Percent(94);
                panel.style.maxWidth = 1080;
                panel.style.flexGrow = 1;
            }
            panel.style.backgroundColor = Ink;
            var heading = Row(panel);
            Text(heading, "Trade", 26, true).style.flexGrow = 1;
            ButtonFor(heading, "Back", back);
            if (!(view["trade"] is JObject data) || !(data["goods"] is JArray goods) || goods.Count == 0)
            {
                Text(panel, "Trade is unavailable on this map.");
                return;
            }
            string nation = (string)view["nation"];
            bool active = issue != null && !string.IsNullOrEmpty(nation);
            string Name(string tab, string id) => (string)tables.Find(tab, id)?["name"] ?? id;
            string Good(string id) => Name("goods", id);
            string State(string id) => Name("states", id);
            string Country(string id) => Name("nations", id);
            string Leg(JToken leg) => $"{State((string)leg["from"])} – {State((string)leg["to"])} · {leg["id"]}";
            var states = view["states"].Values<string>().ToList();
            var own = new HashSet<string>(states);
            var targets = data["targets"].Values<string>().ToList();
            var legs = tables.Rows("legs").Where(l => own.Contains((string)l["from"]) || own.Contains((string)l["to"])).ToList();
            var embargoes = new HashSet<string>(data["embargoes"].Values<string>());
            bool canCancel = (bool)data["canCancel"];
            var keys = goods.Select(g => (string)g["good"]).ToList();
            int chosen = Math.Max(0, keys.IndexOf("grain"));
            int weeks = (int)data["weeks"];
            Text(panel, $"{data["count"]} routes touching your states  ·  {data["interrupted"]} blocked  ·  Weekly tariffs £{(double)data["income"]:N1}  ·  Export subsidies £{(double)data["subsidy"]:N1}");
            var tabs = Row(panel);
            var status = Text(panel, !active ? "Orders unavailable." : (int)data["pending"] > 0 ?
                $"{data["pending"]} orders await settlement." : "Merchants choose routes. Orders take effect at weekly settlement.", 15, true);
            var body = new VisualElement();
            panel.Add(body);

            void Submit(string kind, JObject args, string description)
            {
                if (!active) return;
                try
                {
                    issue(new JObject { ["kind"] = kind, ["nation"] = nation, ["args"] = args });
                    status.text = "Submitted · " + description + ". Awaiting settlement.";
                    if (kind == "override") canCancel = false;
                    else if ((string)args["kind"] == "embargo") embargoes.Add((string)args["good"]);
                    else embargoes.Remove((string)args["good"]);
                    Orders();
                }
                catch (Exception error) { status.text = "Order failed. " + error.Message; }
            }

            void Begin(string title)
            {
                body.Clear();
                panel.scrollOffset = Vector2.zero;
                Text(body, title, 21, true);
            }

            void Routes()
            {
                Begin("Shipments by good");
                Text(body, "Weekly shipments exclude domestic traffic from imports and exports. Select a good to inspect its busiest routes.", 15);
                var selected = new VisualElement();
                body.Add(selected);
                void Inspect()
                {
                    selected.Clear();
                    var g = goods[chosen];
                    var line = Row(selected);
                    Text(line, $"{Good(keys[chosen])}  ·  {g["count"]} routes  ·  {g["blocked"]} blocked", 18, true);
                    ButtonFor(line, "Manage orders", Orders);
                    var routes = (JArray)g["routes"];
                    if (routes.Count == 0) Text(selected, "No routes for this good.");
                    if (routes.Count < (int)g["count"]) Text(selected, "Showing the top three by shipments and the largest blocked request, if different.", 14);
                    foreach (var route in routes)
                    {
                        string blocked = (string)route["blocked"];
                        Text(selected, $"{route["from"]} → {route["to"]}  ·  {(double)route["shipped"]:N2} shipped  ·  {(double)route["asked"]:N2} requested" +
                            ((bool)route["sea"] ? "  ·  Sea" : "") + (string.IsNullOrEmpty(blocked) ? "" : "  ·  Blocked by " + blocked.Replace('_',' ')));
                    }
                }
                Inspect();
                var filters = Row(body);
                Text(filters, "Search");
                var search = Control(filters, new TextField());
                search.style.width = 230;
                var mode = Choice(filters, new[] { "Most routes", "Most blocked", "Name" });
                var list = new VisualElement();
                body.Add(list);
                void Populate()
                {
                    list.Clear();
                    var matches = Enumerable.Range(0, keys.Count).Where(i =>
                        (Good(keys[i]) + " " + keys[i]).IndexOf(search.value ?? "", StringComparison.OrdinalIgnoreCase) >= 0);
                    var sorted = mode.index == 2 ? matches.OrderBy(i => Good(keys[i])) :
                        matches.OrderByDescending(i => (int)goods[i][mode.index == 0 ? "count" : "blocked"]);
                    foreach (int i in sorted)
                    {
                        var g = goods[i];
                        var row = Row(list);
                        ButtonFor(row, Good(keys[i]), () => { chosen = i; Inspect(); panel.scrollOffset = Vector2.zero; }).style.width = 215;
                        Text(row, $"In {(double)g["imports"]:N2}  ·  Out {(double)g["exports"]:N2}  ·  Domestic {(double)g["internal"]:N2}  ·  {g["count"]} routes  ·  {g["blocked"]} blocked");
                    }
                    if (list.childCount == 0) Text(list, "No matching goods.");
                }
                mode.RegisterValueChangedCallback(_ => Populate());
                search.RegisterValueChangedCallback(_ => Populate());
                Populate();
            }

            void Orders()
            {
                Begin("Trade orders");
                var form = Row(body);
                var kind = Choice(form, new[] { "Guarantee supply", "Ban exports", "Embargo a nation", "Close a leg" });
                Text(form, "Weeks");
                var duration = Control(form, new IntegerField { value = weeks });
                duration.style.width = 76;
                Text(form, $"1–{weeks}");
                var fields = new VisualElement();
                body.Add(fields);
                void Configure()
                {
                    fields.Clear();
                    int mode = kind.index;
                    bool all = mode == 1 || mode == 2;
                    var row = Row(fields);
                    DropdownField good = null, location = null;
                    if (mode != 3)
                    {
                        Text(row, "Good");
                        var labels = keys.Select(Good).ToList();
                        if (all) labels.Insert(0, "All goods");
                        good = Choice(row, labels, chosen + (all ? 1 : 0));
                        good.RegisterValueChangedCallback(_ =>
                        {
                            int i = good.index - (all ? 1 : 0);
                            if (i >= 0) chosen = i;
                        });
                    }
                    var options = mode == 3 ? legs.Select(Leg).ToList() : mode == 2 ?
                        targets.Select(id => Country(id) + " · " + id).ToList() : states.Select(id => State(id) + " · " + id).ToList();
                    if (mode == 1) options.Insert(0, "All states");
                    if (options.Count == 0) { Text(fields, "No eligible target for this order."); return; }
                    Text(row, mode == 3 ? "Leg" : mode == 2 ? "Nation" : "State");
                    location = Choice(row, options);
                    Text(fields, new[] { "Treasury payments can cover merchant losses on deliveries to this state.",
                        "Keeps goods at home and reduces opportunities for export sales.",
                        "Blocks trade with the named nation. Power bloc rules can exclude partners.",
                        "Closes the selected connection for all traffic." }[mode]);
                    ButtonFor(fields, "Submit order", () =>
                    {
                        int length = duration.value;
                        if (length < 1 || length > weeks) { status.text = $"Choose 1–{weeks} weeks."; return; }
                        var args = new JObject { ["weeks"] = length, ["kind"] = new[] { "guarantee", "export_ban", "embargo", "close_leg" }[mode] };
                        if (good != null)
                        {
                            int i = good.index - (all ? 1 : 0);
                            args["good"] = i < 0 ? null : keys[i];
                        }
                        int pos = location.index;
                        if (mode == 3) args["leg"] = legs[pos]["id"];
                        else if (mode == 2) args["target"] = targets[pos];
                        else if (mode == 1) args["state"] = pos == 0 ? null : states[pos - 1];
                        else args["state"] = states[pos];
                        Submit("override", args, $"{kind.value} · {good?.value ?? ""} · {location.value} · {length} weeks");
                    }, active);
                }
                kind.RegisterValueChangedCallback(_ => Configure());
                Configure();
                Text(body, "Active orders", 18, true);
                var orders = (JArray)data["orders"];
                if (orders.Count == 0) Text(body, "No temporary orders are active.");
                if (orders.Count > 0 && !canCancel) Text(body, "Wait for pending orders to settle before cancelling another order.");
                foreach (var o in orders)
                {
                    string action = ((string)o["kind"]).Replace('_',' ');
                    string target = (string)o["target"], state = (string)o["state"], good = (string)o["good"];
                    string scope = (string)o["leg"] ?? ((good == null ? "All goods" : Good(good)) +
                        (state == null ? "" : " · " + State(state)) + (target == null ? "" : " · " + Country(target)));
                    var row = Row(body);
                    Text(row, $"{action} · {scope} · {o["left"]} weeks left");
                    ButtonFor(row, "Cancel", () => Submit("override", new JObject { ["cancel"] = (int)o["index"] },
                        "Cancel " + action + " · " + scope), active && canCancel);
                }
                Text(body, "Import embargoes", 18, true);
                Text(body, "Stops imports of one good from every foreign source until lifted.");
                var controls = Row(body);
                var product = Choice(controls, keys.Select(Good), chosen);
                var toggle = ButtonFor(controls, "", () =>
                {
                    string key = keys[product.index];
                    bool lift = embargoes.Contains(key);
                    Submit("tariffException", new JObject { ["good"] = key, ["kind"] = lift ? null : "embargo" },
                        (lift ? "Lift embargo on " : "Embargo ") + Good(key));
                }, active);
                void SetLabel() => toggle.text = embargoes.Contains(keys[product.index]) ? "Lift embargo" : "Embargo imports";
                product.RegisterValueChangedCallback(_ => { chosen = product.index; SetLabel(); });
                SetLabel();
            }

            void Overseas()
            {
                Begin("Overseas markets");
                var regions = (JArray)data["markets"];
                if (regions.Count == 0) { Text(body, "No overseas regions are available on this map."); return; }
                var region = Choice(body, regions.Select(x => (string)x["name"]));
                var details = new VisualElement();
                body.Add(details);
                void Draw()
                {
                    details.Clear();
                    var market = regions[region.index];
                    Text(details, $"Spending power £{(double)market["purse"]:N0} · Prices in your currency. Volume compares the last 52 weeks with normal trade.");
                    foreach (var item in market["goods"])
                    {
                        string id = (string)item["good"];
                        var row = Row(details);
                        ButtonFor(row, Good(id), () => { chosen = keys.IndexOf(id); Routes(); }).style.width = 205;
                        var volume = (double?)item["share"];
                        Text(row, $"{item["side"]} at £{(double)item["price"]:N2} · Normal £{(double)item["normal"]:N2} · Volume {volume?.ToString("P0") ?? "—"} · {item["status"]}");
                    }
                }
                region.RegisterValueChangedCallback(_ => Draw());
                Draw();
            }
            ButtonFor(tabs, "Routes", Routes);
            ButtonFor(tabs, "Orders", Orders);
            ButtonFor(tabs, "Overseas", Overseas);
            Routes();
        }
    }
}
