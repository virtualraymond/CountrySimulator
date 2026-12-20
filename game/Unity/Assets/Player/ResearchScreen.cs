using System;
using System.Collections.Generic;
using System.Linq;
using Ledger.Simulation;
using Newtonsoft.Json.Linq;
using UnityEngine;
using UnityEngine.UIElements;

namespace Ledger.Player
{
    public static class ResearchScreen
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
            row.style.marginBottom = 5;
            parent.Add(row);
            return row;
        }

        static Label Text(VisualElement parent, string text, int size = 16, bool accent = false)
        {
            var field = new Label(text);
            field.style.fontSize = size;
            field.style.color = accent ? Gold : Cream;
            field.style.whiteSpace = WhiteSpace.Normal;
            field.style.marginBottom = 6;
            parent.Add(field);
            return field;
        }

        static T Control<T>(VisualElement parent, T control) where T : VisualElement
        {
            control.style.color = Ink;
            control.style.height = 32;
            control.style.fontSize = 15;
            control.style.marginRight = 5;
            parent.Add(control);
            return control;
        }

        static Button ButtonFor(VisualElement parent, string text, Action action, bool enabled = true)
        {
            var button = Control(parent, new Button(action) { text = text });
            button.style.backgroundColor = Cream;
            button.style.paddingLeft = button.style.paddingRight = 10;
            button.SetEnabled(enabled);
            return button;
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
            Text(heading, "Research", 26, true).style.flexGrow = 1;
            ButtonFor(heading, "Back", back);
            if (!(view["research"] is JObject r) || !(r["techs"] is JArray rows) || rows.Count == 0)
            {
                Text(panel, "Research is unavailable on this map.");
                return;
            }

            var techs = rows.Cast<JObject>().ToDictionary(x => (string)x["id"]);
            var queue = r["queue"].Values<string>().ToList();
            var limit = (int)r["limit"];
            bool auto = (bool)r["auto"], methods = (bool)r["methods"];
            string nation = (string)view["nation"];
            bool active = issue != null && nation != null;
            string Name(string id) => (string)tables.Find("techs", id)?["name"] ?? id;
            string selected = queue.FirstOrDefault(techs.ContainsKey) ??
                (string)(rows.FirstOrDefault(x => (bool)x["open"]) ?? rows[0])["id"];
            Text(panel, $"{(double)r["rate"]:N1} innovation per week  ·  Cap {(double)r["cap"]:N1}  ·  Banked {(double)r["pool"]:N1} research points  ·  {rows.Count(x => (bool)x["known"])} of {rows.Count} known");
            var options = Row(panel);
            var queueRow = Row(panel);
            var status = Text(panel, !active ? "Orders are unavailable." : (bool)r["submitted"] ?
                "Research orders await weekly settlement." : "Research points are spent at month end.", 15, true);
            var filters = Row(panel);
            var branch = Control(filters, new DropdownField(new List<string>
                { "All branches", "Production", "Transport and money", "Society" }, 0));
            branch.style.width = 225;
            var filter = Control(filters, new DropdownField(new List<string>
                { "All technologies", "Available", "Locked", "Known" }, 0));
            filter.style.width = 180;
            Text(filters, "Search");
            var search = Control(filters, new TextField());
            search.style.flexGrow = 1;
            search.style.minWidth = 125;
            var body = Row(panel);
            body.style.alignItems = Align.FlexStart;
            var list = new ScrollView();
            list.style.width = Length.Percent(43);
            list.style.height = 460;
            body.Add(list);
            var detail = new VisualElement();
            detail.style.width = Length.Percent(57);
            detail.style.paddingLeft = 16;
            body.Add(detail);

            void Send(string kind, JObject args, string notice, Action commit)
            {
                if (!active) return;
                try
                {
                    issue(new JObject { ["kind"] = kind, ["nation"] = nation, ["args"] = args });
                    commit();
                    status.text = notice;
                    Refresh();
                }
                catch (Exception e) { status.text = "Order failed. " + e.Message; }
            }

            void SubmitQueue(List<string> next)
            {
                Send("researchQueue", new JObject { ["ids"] = new JArray(next) },
                    "New research queue submitted for weekly settlement.", () => queue = next);
            }

            void Select(string id)
            {
                if (!techs.ContainsKey(id)) return;
                selected = id;
                Refresh();
            }

            void DrawDetail()
            {
                detail.Clear();
                var tech = techs[selected];
                var info = tables["techs"][selected];
                var missing = tech["missing"].Values<string>().ToList();
                bool known = (bool)tech["known"], open = (bool)tech["open"];
                Text(detail, Name(selected), 22, true);
                Text(detail, $"{selected}  ·  {info["strand"]}  ·  Era {info["tier"]}  ·  {(known ? "Known" : open ? "Available" : "Locked")}");
                if (!known)
                {
                    double cost = (double)tech["cost"], done = (double)tech["progress"];
                    Text(detail, $"{done:N1} / {cost:N1} research points  ·  Base {tech["base"]}");
                    var bar = new ProgressBar { lowValue = 0, highValue = 100,
                        value = cost > 0 ? (float)Math.Min(100, 100 * done / cost) : 0 };
                    detail.Add(bar);
                }
                var needs = tech["needs"].Values<string>().ToList();
                if (needs.Count > 0)
                {
                    Text(detail, "Prerequisites", 16, true);
                    var links = Row(detail);
                    foreach (string id in needs)
                        ButtonFor(links, (missing.Contains(id) ? "Need · " : "Known · ") + Name(id),
                            () => Select(id), techs.ContainsKey(id));
                }
                if (!known)
                {
                    bool queued = queue.Contains(selected);
                    bool canAdd = missing.All(queue.Contains);
                    var actions = Row(detail);
                    if (queued)
                        ButtonFor(actions, "Remove", () => SubmitQueue(queue.Where(x => x != selected).ToList()), active);
                    else
                        ButtonFor(actions, "Add to queue", () => SubmitQueue(queue.Append(selected).ToList()),
                            active && canAdd && queue.Count < limit);
                    ButtonFor(actions, "Research first",
                        () => SubmitQueue(new[] { selected }.Concat(queue.Where(x => x != selected)).ToList()),
                        active && open && queue.FirstOrDefault() != selected && (queued || queue.Count < limit));
                    if (!canAdd) Text(detail, "Queue the missing prerequisites first.", 14);
                    else if (!queued && queue.Count >= limit) Text(detail, "Remove a technology to make room.", 14);
                }
                if (!string.IsNullOrEmpty((string)info["unlocks"]))
                {
                    Text(detail, "Unlocks", 16, true);
                    Text(detail, (string)info["unlocks"], 15);
                }
                if (known || !open) return;
                Text(detail, "Licence", 17, true);
                var sellers = tech["sellers"].Values<string>().ToList();
                if ((bool)tech["pending"]) { Text(detail, "Licence ordered for month end."); return; }
                if (sellers.Count == 0) { Text(detail, "No nation offers a licence."); return; }
                var seller = Control(detail, new DropdownField(sellers.Select(s =>
                    ((string)tables.Find("nations", s)?["name"] ?? s) + " · " + s).ToList(), 0));
                double price = (double)tech["price"], treasury = (double)r["treasury"];
                Text(detail, $"Treasury £{treasury:N0}. A licence replaces any progress. Royalties come from buildings using the technology.", 14);
                void Buy(string mode) => Send("buyLicence", new JObject { ["tech"] = selected,
                    ["seller"] = sellers[seller.index], ["mode"] = mode }, "Licence submitted for month end.",
                    () => tech["pending"] = true);
                var licence = Row(detail);
                ButtonFor(licence, $"Pay £{price:N0}", () => Buy("sum"), active && treasury >= price);
                ButtonFor(licence, $"{(double)r["royalty"]:P0} for {r["years"]} years", () => Buy("royalty"), active);
                if (treasury < price) Text(detail, "Insufficient treasury for a lump sum.", 14);
            }

            void Refresh()
            {
                options.Clear();
                ButtonFor(options, "Auto research · " + (auto ? "On" : "Off"),
                    () => Send("setResearchAuto", new JObject { ["on"] = !auto },
                        "Automatic research change submitted.", () => auto = !auto), active)
                    .tooltip = "Choose the cheapest available technology when the queue empties.";
                ButtonFor(options, "Auto methods · " + (methods ? "On" : "Off"),
                    () => Send("setAutoMethods", new JObject { ["on"] = !methods },
                        "Automatic method change submitted.", () => methods = !methods), active)
                    .tooltip = "Apply newly unlocked production methods automatically.";
                queueRow.Clear();
                Text(queueRow, $"Queue {queue.Count}/{limit}", 16, true);
                for (int i = 0; i < queue.Count; i++)
                {
                    string id = queue[i];
                    ButtonFor(queueRow, $"{i+1} · {Name(id)}", () => Select(id));
                }
                if (queue.Count == 0) Text(queueRow, auto ? "Automatic selection at month end" : "Points accumulate until you choose.");
                var offset = list.scrollOffset;
                list.Clear();
                int count = 0;
                foreach (JObject tech in rows)
                {
                    string id = (string)tech["id"];
                    var info = tables["techs"][id];
                    bool known = (bool)tech["known"], open = (bool)tech["open"];
                    if (branch.index > 0 && (string)info["branch"] != "PTS"[branch.index-1].ToString()) continue;
                    if (filter.index > 0 && filter.index != (known ? 3 : open ? 1 : 2)) continue;
                    if ((id + " " + Name(id) + " " + info["unlocks"]).IndexOf(search.value ?? "", StringComparison.OrdinalIgnoreCase) < 0) continue;
                    string state = known ? "Known" : queue.Contains(id) ? $"#{queue.IndexOf(id)+1}" :
                        open ? $"{(double)tech["cost"]:N0} RP" : "Locked";
                    var item = ButtonFor(list, $"{Name(id)} · {state}", () => Select(id));
                    item.style.unityTextAlign = TextAnchor.MiddleLeft;
                    item.style.whiteSpace = WhiteSpace.Normal;
                    item.style.height = StyleKeyword.Auto;
                    item.style.minHeight = 34;
                    if (id == selected) item.style.backgroundColor = Gold;
                    count++;
                }
                if (count == 0) Text(list, "No technologies match these filters.");
                list.scrollOffset = offset;
                DrawDetail();
            }

            void ResetList()
            {
                list.scrollOffset = Vector2.zero;
                Refresh();
            }
            search.RegisterValueChangedCallback(_ => ResetList());
            branch.RegisterValueChangedCallback(_ => ResetList());
            filter.RegisterValueChangedCallback(_ => ResetList());
            Refresh();
        }
    }
}
