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
            CampaignScreen.Enamel(button);
            button.style.fontSize=13;
            button.style.height=26;
            button.style.paddingLeft = button.style.paddingRight = 10;
            button.SetEnabled(enabled);
            return button;
        }

        public static void Show(VisualElement root, GameTables tables, JObject view, Action<JObject> issue, JObject trees)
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
            string Name(string id) => ((string)tables.Find("techs", id)?["name"] ?? id).Split('[')[0].Trim();
            string selected = queue.FirstOrDefault(techs.ContainsKey) ??
                (string)(rows.FirstOrDefault(x => (bool)x["open"]) ?? rows[0])["id"];
            Text(panel, $"{(double)r["rate"]:N1} innovation per week  ·  Cap {(double)r["cap"]:N1}  ·  Banked {(double)r["pool"]:N1} research points  ·  {rows.Count(x => (bool)x["known"])} of {rows.Count} known");
            var options = Row(panel);
            var queueRow = Row(panel);
            var status = Text(panel, !active ? "Orders are unavailable." : (bool)r["submitted"] ?
                "Research orders await weekly settlement." : "Research points are spent at month end.", 15, true);
            var filters = Row(panel);
            var lanes=Row(filters);
            string lane=(string)tables["techs"][selected]["branch"];
            bool focus=false;
            var filter = Control(filters, new DropdownField(new List<string>
                { "All technologies", "Available", "Locked", "Known" }, 0));
            filter.style.width = 204;
            Text(filters, "Search");
            var search = Control(filters, new TextField());
            search.style.flexGrow = 1;
            search.style.minWidth = 125;
            var body = Row(panel);
            body.style.alignItems = Align.FlexStart;
            var list = new ScrollView();
            body.style.flexWrap=Wrap.NoWrap;
            list.style.width=703;
            list.style.height=454;
            list.style.flexShrink=0;
            body.Add(list);
            var detail = new ScrollView();
            detail.style.flexGrow=1;
            detail.style.flexBasis=0;
            detail.style.height=454;
            detail.style.backgroundImage=CampaignScreen.Lacquer(true);
            detail.style.paddingLeft=detail.style.paddingRight=10;
            CampaignScreen.Edge(detail,Gold);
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
                lane=(string)tables["techs"][id]["branch"];
                filter.SetValueWithoutNotify(filter.choices[0]);
                search.SetValueWithoutNotify("");
                focus=true;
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
                Text(detail, $"{info["strand"]}  ·  Era {info["tier"]}  ·  {(known ? "Known" : open ? "Available" : "Locked")}");
                if (!known)
                {
                    double cost = (double)tech["cost"], done = (double)tech["progress"];
                    Text(detail, $"{done:N1} / {cost:N1} research points  ·  Base {tech["base"]}");
                    var bar=new VisualElement();
                    detail.Add(bar);
                    bar.style.height=10;
                    bar.style.backgroundColor=Ink;
                    CampaignScreen.Edge(bar,Gold);
                    var fill=new VisualElement();
                    bar.Add(fill);
                    fill.style.height=8;
                    fill.style.width=Length.Percent(cost>0?(float)Math.Min(100,100*done/cost):0);
                    fill.style.backgroundColor=(Color)new Color32(116,186,145,255);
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
                var next=techs.Values.Where(t=>t["needs"].Values<string>().Contains(selected)).ToArray();
                if(next.Length>0)
                {
                    Text(detail,"Leads to",15,true);
                    foreach(var child in next)
                    {
                        string key=(string)child["id"];
                        ButtonFor(detail,Name(key),()=>Select(key));
                    }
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
                lanes.Clear();
                foreach(var tab in new[]{("P","Production"),("T","Transport and money"),("S","Society")})
                {
                    var branch=trees[tab.Item1];
                    int knownCount=branch["nodes"].Count(x=>(bool)techs[(string)x["id"]]["known"]);
                    var button=ButtonFor(lanes,$"{tab.Item2}   {knownCount}/{branch["nodes"].Count()}",()=>{
                        lane=tab.Item1;
                        selected=(string)trees[lane]["nodes"].First()["id"];
                        ResetList();
                    });
                    if(tab.Item1==lane)CampaignScreen.Edge(button,Gold,2);
                }
                var offset=list.scrollOffset;
                list.Clear();
                var tree=trees[lane];
                var canvas=new VisualElement();
                canvas.style.width=(int)tree["width"];
                canvas.style.height=(int)tree["height"];
                canvas.style.flexShrink=0;
                list.Add(canvas);
                foreach(var era in tree["eras"])
                {
                    var label=Text(canvas,$"    {era["decade"]}   ·   Era {tables["techs"][(string)tree["nodes"].First(n=>(int)n["decade"]==(int)era["decade"])["id"]]["tier"]}",14,true);
                    label.style.position=Position.Absolute;
                    label.style.top=(int)era["y"];
                    label.style.width=Length.Percent(100);
                    label.style.backgroundImage=CampaignScreen.Lacquer();
                }
                var edges=new VisualElement{pickingMode=PickingMode.Ignore};
                edges.style.position=Position.Absolute;
                edges.StretchToParentSize();
                canvas.Add(edges);
                edges.generateVisualContent+=ctx=>{
                    var pen=ctx.painter2D;
                    foreach(var edge in tree["edges"])
                    {
                        string from=(string)edge["from"],to=(string)edge["to"];
                        bool hot=from==selected||to==selected;
                        pen.strokeColor=hot?Gold:(bool)techs[from]["known"]?new Color32(114,172,150,255):new Color32(113,109,102,255);
                        pen.lineWidth=hot?2:1;
                        var path=edge["points"].Select(pt=>new Vector2((float)pt[0],(float)pt[1])).ToArray();
                        pen.BeginPath();pen.MoveTo(path[0]);
                        foreach(var point in path.Skip(1))pen.LineTo(point);
                        var end=path.Last();
                        pen.LineTo(end+new Vector2(-3,-5));pen.MoveTo(end);pen.LineTo(end+new Vector2(3,-5));pen.Stroke();
                    }
                };
                int count=0;
                float? target=null;
                foreach(var node in tree["nodes"])
                {
                    string id=(string)node["id"];
                    var tech=techs[id];
                    var info=tables["techs"][id];
                    bool known=(bool)tech["known"],open=(bool)tech["open"];
                    bool match=(filter.index==0||filter.index==(known?3:open?1:2)) &&
                        (id+" "+Name(id)+" "+info["unlocks"]).IndexOf(search.value??"",StringComparison.OrdinalIgnoreCase)>=0;
                    var card=ButtonFor(canvas,"",()=>Select(id));
                    var s=card.style;
                    s.position=Position.Absolute;
                    s.left=(float)node["x"]; s.top=(float)node["y"];
                    s.width=(float)node["w"];s.height=(float)node["h"];
                    s.marginLeft=s.marginTop=0;
                    s.paddingLeft=s.paddingRight=4;
                    s.flexDirection=FlexDirection.Row;
                    s.alignItems=Align.Center;
                    s.opacity=match?1:.22f;
                    if(known)s.unityBackgroundImageTintColor=new Color(.63f,1,.74f);
                    if(!known&&!open)s.backgroundImage=CampaignScreen.Lacquer(true);
                    if(selected==id||queue.Contains(id))CampaignScreen.Edge(card,Gold,selected==id?2:1,6);
                    if(match)
                    {
                        count++;
                        if((focus&&selected==id)||(!focus&&count==1&&(!string.IsNullOrEmpty(search.value)||filter.index>0)))target=(float)node["y"];
                    }
                    string key=info["unlockIds"]?.Values<string>().FirstOrDefault(u=>tables.Find("buildings",u)!=null);
                    var art=CampaignScreen.Art(card,"bi-"+key,34,34);
                    if(art.image==null)
                    {
                        art.RemoveFromHierarchy();
                        CampaignScreen.Art(card,lane=="P"?"ui-rail-building":lane=="T"?"ui-dock-trade":"ui-literacy",30,30);
                    }
                    var words=new VisualElement{pickingMode=PickingMode.Ignore};
                    words.style.flexBasis=0;words.style.flexGrow=1;card.Add(words);
                    var title=Text(words,Name(id),12);
                    title.style.marginBottom=1;
                    string state=known?"Known":queue.Contains(id)?$"Queue #{queue.IndexOf(id)+1}":open?"Available":"Locked";
                    Text(words,known?state:$"{state} · {(double)tech["cost"]:0} RP",11,true).style.marginBottom=0;
                    card.tooltip=Name(id)+" · "+info["strand"]+"\n"+info["unlocks"];
                }
                if(count==0) Text(canvas,"No matches in this branch.",15,true).style.backgroundColor=Ink;
                focus=false;
                list.scrollOffset=target.HasValue?new Vector2(0,Math.Max(0,target.Value-90)):offset;
                DrawDetail();
                CampaignScreen.Decorate(body);
            }

            void ResetList()
            {
                list.scrollOffset = Vector2.zero;
                Refresh();
            }
            search.RegisterValueChangedCallback(_ => ResetList());

            filter.RegisterValueChangedCallback(_ => ResetList());
            Refresh();
        }
    }
}
