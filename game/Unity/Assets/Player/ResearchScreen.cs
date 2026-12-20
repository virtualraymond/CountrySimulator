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

        static readonly Color Border=new Color32(115,96,62,255);
        static readonly Color Dim=new Color32(204,193,166,255);
        static readonly Color Jade=new Color32(135,188,150,255);
        static string Crest(string lane)=>lane=="P"?"tc-production":lane=="T"?"tc-statecraft":"tc-society";

        static VisualElement Box(VisualElement parent,bool horizontal=false)
        {
            var element=new VisualElement();
            parent.Add(element);
            if(horizontal){
                element.style.flexDirection=FlexDirection.Row;
                element.style.alignItems=Align.Center;
            }
            return element;
        }

        static Label Type(VisualElement parent,string words,int size,Color ink,bool bold=false)
        {
            var label=Text(parent,words,size);
            label.style.color=ink;
            label.style.marginTop=label.style.marginBottom=0;
            label.style.unityFontStyleAndWeight=bold?FontStyle.Bold:FontStyle.Normal;
            label.style.textShadow=new TextShadow{offset=new Vector2(0,1),blurRadius=1.3f,color=Color.black};
            label.pickingMode=PickingMode.Ignore;
            return label;
        }

        static void Track(VisualElement parent,double fraction,Color color)
        {
            var trough=Box(parent);
            trough.style.height=5;
            trough.style.marginTop=2;
            trough.style.backgroundColor=Color.black;
            CampaignScreen.Edge(trough,new Color32(10,15,22,255),1,2);
            var mark=Box(trough);
            mark.style.width=Length.Percent(Mathf.Clamp01((float)fraction)*100);
            mark.style.height=3;
            mark.style.backgroundColor=color;
        }

        static void Medal(VisualElement parent,GameTables tables,string id,string branch,int diameter)
        {
            var rim=Box(parent,true);
            rim.pickingMode=PickingMode.Ignore;
            rim.style.width=rim.style.height=diameter;
            rim.style.marginRight=5;
            rim.style.flexShrink=0;
            rim.style.justifyContent=Justify.Center;
            rim.style.overflow=Overflow.Hidden;
            rim.style.backgroundColor=Ink;
            CampaignScreen.Edge(rim,new Color32(203,171,112,255),diameter>=40?2:1,diameter*.5f);
            var unlocks=tables.Find("techs",id)?["unlockIds"];
            if(unlocks!=null)foreach(string unlock in unlocks.Values<string>()){
                string key=tables.Find("buildings",unlock)!=null?"bi-"+unlock:
                    tables.Find("goods",unlock)!=null?"g-"+unlock:null;
                if(key==null)continue;
                var icon=CampaignScreen.Art(rim,key,diameter-3,diameter-3);
                if(icon.image!=null)return;
                icon.RemoveFromHierarchy();
            }
            CampaignScreen.Art(rim,Crest(branch),diameter-3,diameter-3);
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
            string lane="P";
            bool focus=false,inspecting=false;
            var banner=Box(panel,true);
            banner.style.height=121;
            banner.style.backgroundImage=CampaignScreen.Lacquer();
            banner.style.paddingLeft=banner.style.paddingRight=10;
            CampaignScreen.Edge(banner,Border);
            var current=Box(banner,true);
            current.style.flexGrow=1;
            current.style.flexBasis=0;
            current.style.minWidth=0;
            var recent=Box(banner);
            recent.style.width=Length.Percent(39);
            recent.style.paddingLeft=10;
            recent.style.borderLeftColor=Border;
            recent.style.borderLeftWidth=1;
            var innovation=Box(banner);
            innovation.style.alignItems=Align.Center;
            innovation.style.width=184;
            innovation.style.borderLeftWidth=1;
            innovation.style.borderLeftColor=Border;
            Type(innovation,"INNOVATION",11,Gold,true);
            var points=Box(innovation,true);
            CampaignScreen.Art(points,"ui-nav-techtree",27,27);
            Type(points,Math.Floor((double)r["rate"]+.5).ToString("0"),23,Cream,true);
            points.tooltip=$"{(double)r["rate"]:N1} per week · {(double)r["pool"]:N1} research points banked";
            Type(innovation,$"Innovation a week, cap {(double)r["cap"]:0}",12,Dim);
            Type(innovation,$"{rows.Count(x=>(bool)x["known"])} / {rows.Count} known",12,Dim);
            var options=Box(innovation);
            var lanes=Box(panel,true);
            lanes.style.height=65;
            var legend=Box(panel,true);
            legend.style.height=22;
            foreach(var pair in new[]{("Known",Gold),("Studying",(Color)new Color32(92,181,218,255)),
                    ("Available",Cream),("Locked",Dim),("Needs",Border),("Needs, known",Gold),("Queued",Jade)}){
                var key=Box(legend);key.style.width=14;
                key.style.height=pair.Item1.StartsWith("Needs")?2:9;
                key.style.backgroundColor=pair.Item2;
                Type(legend,pair.Item1,12,Dim).style.marginRight=14;
            }
            foreach(var (symbol,label) in new[]{("ui-ic-timer","Ahead of its time"),("ui-ic-flag","Rivals know it"),("tc-society","Needs a tech of another branch")}){
                CampaignScreen.Art(legend,symbol,13,13);
                Type(legend,label,12,Dim).style.marginRight=12;
            }
            var filters=Box(panel,true);
            filters.style.height=35;
            var status=Type(filters,!active?"Orders are unavailable.":(bool)r["submitted"]?
                "Research orders await weekly settlement.":"Select a technology for unlock details.",13,Dim);
            status.style.flexGrow=1;
            status.style.flexBasis=0;
            var filter = Control(filters, new DropdownField(new List<string>
                { "All technologies", "Available", "Locked", "Known" }, 0));
            filter.style.width = 204;
            Type(filters,"Search",12,Dim);
            var search = Control(filters, new TextField());
            search.style.width=162;
            search.style.minWidth = 125;
            var body = Row(panel);
            body.style.alignItems = Align.FlexStart;
            var list = new ScrollView();
            body.style.flexWrap=Wrap.NoWrap;
            list.style.width=trees.Children<JProperty>().Max(x=>(int)x.Value["width"])+21;
            list.style.backgroundColor=(Color)new Color32(26,32,31,255);
            CampaignScreen.Edge(list,Border);
            var watermark=CampaignScreen.Art(list.contentViewport,"bg-techtree",920,530);
            watermark.style.position=Position.Absolute;
            watermark.scaleMode=ScaleMode.ScaleAndCrop;
            watermark.style.left=watermark.style.top=0;
            watermark.style.width=watermark.style.height=Length.Percent(100);
            watermark.style.opacity=.12f;
            watermark.SendToBack();
            list.style.height=391;
            list.style.flexShrink=0;
            body.Add(list);
            var detail = new ScrollView();
            detail.style.flexGrow=1;
            detail.style.flexBasis=0;
            detail.style.height=391;
            detail.style.minWidth=0;
            detail.style.backgroundImage=CampaignScreen.Lacquer(true);
            detail.style.paddingLeft=detail.style.paddingRight=10;
            CampaignScreen.Edge(detail,Gold);
            body.Add(detail);
            var infoPanel=Box(detail);
            var queueRow=Box(detail);
            var automation=Box(detail);
            void Section(VisualElement parent,string title)
            {
                var line=Box(parent,true);
                line.style.height=32;line.style.backgroundImage=CampaignScreen.Lacquer();
                line.style.marginBottom=5;
                Type(line,title,15,Cream,true).style.marginLeft=7;
            }
            Type(recent,"LATEST RESEARCH",11,Gold,true);
            var grid=Box(recent,true);
            grid.style.flexWrap=Wrap.Wrap;
            var knownRows=rows.Where(x=>(bool)x["known"]).Reverse()
                .OrderByDescending(x=>(int)tables["techs"][(string)x["id"]]["decade"]).Take(6);
            foreach(var item in knownRows){
                string key=(string)item["id"];
                var line=Box(grid,true);
                line.style.width=Length.Percent(50);
                line.style.height=30;
                Medal(line,tables,key,(string)tables["techs"][key]["branch"],23);
                Type(line,Name(key),12,Cream).style.flexShrink=1;
                CampaignScreen.Art(line,"ui-ic-check",12,12);
                line.RegisterCallback<ClickEvent>(_=>Select(key));
            }
            if(grid.childCount==0)Type(grid,"Nothing known yet.",13,Dim);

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
                inspecting=true;
                selected = id;
                lane=(string)tables["techs"][id]["branch"];
                filter.SetValueWithoutNotify(filter.choices[0]);
                search.SetValueWithoutNotify("");
                focus=true;
                Refresh();
            }

            void DrawDetail()
            {
                var detail=infoPanel;
                detail.Clear();
                Section(detail,inspecting?Name(selected):"Pick a tech");
                if(!inspecting){
                    Type(detail,"Hover a tech to read it here, click it for its cost and the queue.",14,Dim);
                    return;
                }
                var tech = techs[selected];
                var info = tables["techs"][selected];
                var missing = tech["missing"].Values<string>().ToList();
                bool known = (bool)tech["known"], open = (bool)tech["open"];
                Medal(detail,tables,selected,lane,43);
                Type(detail,$"{selected}  ·  {info["strand"]}",13,Dim);
                Text(detail,$"{info["decade"]}s  ·  Era {info["tier"]}  ·  {(known?"Known":selected==(string)r["studying"]?"Studying":open?"Available":"Locked")}",14);
                if((bool?)tech["ahead"]==true)Type(detail,"Ahead of its time: more expensive before "+info["decade"],13,Gold);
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
                Section(detail,"Known by");
                if(tech["rivals"] is JArray rivals&&rivals.Count>0)
                    Type(detail,string.Join(", ",rivals.Values<string>().Select(id=>(string)tables.Find("nations",id)?["name"]??id)),13,Dim);
                else Type(detail,"Nobody else yet.",13,Dim);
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
                current.Clear();
                automation.Clear();
                options.Clear();
                string studying=(string)r["studying"];
                if(studying!=null&&!techs.ContainsKey(studying))studying=null;
                Medal(current,tables,studying,studying==null?lane:(string)tables["techs"][studying]["branch"],61);
                var description=Box(current);
                description.style.flexGrow=1;
                description.style.flexBasis=0;
                description.style.paddingRight=12;
                Type(description,"CURRENT RESEARCH",12,Gold,true);
                if(studying==null){
                    var none=Type(description,"Studying nothing: pick an available tech and queue it",15,Dim);
                    none.style.unityFontStyleAndWeight=FontStyle.Italic;
                }else{
                    var chosen=techs[studying];
                    double done=(double)chosen["progress"],cost=(double)chosen["cost"];
                    Type(description,Name(studying),18,Cream,true);
                    Track(description,done/Math.Max(1,cost),Jade);
                    Type(description,$"{done:N0} / {cost:N0} RP    ·    {Math.Max(0,cost-done):N0} left",13,Dim);
                    description.RegisterCallback<ClickEvent>(_=>Select(studying));
                }
                ButtonFor(automation, "Auto research · " + (auto ? "On" : "Off"),
                    () => Send("setResearchAuto", new JObject { ["on"] = !auto },
                        "Automatic research change submitted.", () => auto = !auto), active)
                    .tooltip = "Choose the cheapest available technology when the queue empties.";
                ButtonFor(options, "Auto-upgrade methods: " + (methods ? "On" : "Off"),
                    () => Send("setAutoMethods", new JObject { ["on"] = !methods },
                        "Automatic method change submitted.", () => methods = !methods), active)
                    .tooltip = "Apply newly unlocked production methods automatically.";
                queueRow.Clear();
                Section(queueRow,$"Research Queue   {queue.Count}/{limit}");
                for (int i = 0; i < queue.Count; i++)
                {
                    string id = queue[i];
                    var studyRow=ButtonFor(queueRow, $"#{i+1}  {Name(id)}", () => Select(id));
                    studyRow.style.height=StyleKeyword.Auto;
                    studyRow.style.minHeight=25;
                    studyRow.style.whiteSpace=WhiteSpace.Normal;
                    Type(queueRow,id==studying?"Studying":(bool)techs[id]["known"]?"Known":
                        (bool)techs[id]["open"]?"Next":"Waits for its needs",12,Dim);
                }
                if(queue.Count==0)Type(queueRow,"The queue is empty.",13,Dim);
                Type(queueRow,$"{(double)r["pool"]:N1} banked · Spent at month end",12,Dim);
                lanes.Clear();
                foreach(var tab in new[]{("P","Production"),("T","Transport and money"),("S","Society")})
                {
                    var branch=trees[tab.Item1];
                    int knownCount=branch["nodes"].Count(x=>(bool)techs[(string)x["id"]]["known"]);
                    var button=ButtonFor(lanes,"",()=>{
                        lane=tab.Item1;
                        selected=(string)trees[lane]["nodes"].First()["id"];
                        inspecting=false;
                        ResetList();
                    });
                    var bs=button.style;
                    bs.flexGrow=1;bs.flexBasis=0;bs.height=55;
                    bs.flexDirection=FlexDirection.Row;
                    bs.alignItems=Align.Center;
                    if(tab.Item1==lane){
                        bs.backgroundImage=CampaignScreen.Lacquer(true);
                        CampaignScreen.Edge(button,Gold,1,4);
                    }
                    Medal(button,tables,null,tab.Item1,40);
                    var caption=Box(button);
                    caption.style.flexGrow=1;caption.style.flexBasis=0;
                    Type(caption,tab.Item2,16,Cream,true);
                    Type(caption,$"{knownCount} / {branch["nodes"].Count()} known",12,Dim);
                    Track(caption,knownCount/(double)branch["nodes"].Count(),tab.Item1=="P"?new Color32(218,157,92,255):
                        tab.Item1=="T"?new Color32(186,146,218,255):new Color32(118,197,230,255));
                }
                var offset=list.scrollOffset;
                list.Clear();
                var tree=trees[lane];
                var canvas=new VisualElement();
                canvas.style.width=(int)tree["width"];
                canvas.style.height=(int)tree["height"];
                canvas.style.flexShrink=0;
                list.Add(canvas);
                var eraLabels=new List<VisualElement>();
                int stripe=0;
                foreach(var era in tree["eras"])
                {
                    var shade=Box(canvas);
                    shade.style.position=Position.Absolute;
                    shade.style.left=shade.style.right=0;
                    shade.style.top=(float)era["y"];
                    shade.style.height=(float)era["h"];
                    shade.style.backgroundColor=stripe++%2==0?new Color(.42f,.47f,.46f,.07f):new Color(0,0,0,.075f);
                    shade.pickingMode=PickingMode.Ignore;
                    var label=Text(canvas,$"    {era["decade"]}   ·   Era {tables["techs"][(string)tree["nodes"].First(n=>(int)n["decade"]==(int)era["decade"])["id"]]["tier"]}",14,true);
                    label.style.position=Position.Absolute;
                    label.style.top=(int)era["y"];
                    eraLabels.Add(label);
                    label.style.width=114;
                    label.style.paddingLeft=8;
                    label.style.unityTextAlign=TextAnchor.MiddleLeft;
                    label.style.backgroundColor=(Color)new Color32(28,34,32,255);
                    label.style.height=24;
                    label.style.borderTopWidth=1;
                    label.style.borderTopColor=new Color(.8f,.68f,.45f,.25f);
                }
                var edges=new VisualElement{pickingMode=PickingMode.Ignore};
                edges.style.position=Position.Absolute;
                edges.StretchToParentSize();
                canvas.Add(edges);
                foreach(var eraLabel in eraLabels)eraLabel.BringToFront();
                edges.generateVisualContent+=ctx=>{
                    var pen=ctx.painter2D;
                    foreach(var edge in tree["edges"])
                    {
                        string from=(string)edge["from"],to=(string)edge["to"];
                        bool hot=inspecting&&(from==selected||to==selected);
                        pen.strokeColor=hot?Cream:(bool)techs[from]["known"]?Gold:Border;
                        pen.lineWidth=hot?2:1;
                        var path=edge["points"].Select(pt=>new Vector2((float)pt[0],(float)pt[1])).ToArray();
                        pen.BeginPath();pen.MoveTo(path[0]);
                        for(int j=1;j<path.Length-1;j++){
                            Vector2 point=path[j],incoming=path[j-1]-point,outgoing=path[j+1]-point;
                            float radius=Mathf.Min(10,.47f*Mathf.Min(incoming.magnitude,outgoing.magnitude));
                            pen.LineTo(point+incoming.normalized*radius);
                            pen.QuadraticCurveTo(point,point+outgoing.normalized*radius);
                        }
                        pen.LineTo(path.Last());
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
                    s.paddingLeft=s.paddingRight=3;
                    s.paddingTop=s.paddingBottom=0;
                    s.flexDirection=FlexDirection.Row;
                    s.alignItems=Align.Center;
                    s.opacity=match?1:.22f;
                    bool queued=queue.Contains(id);
                    bool lit=inspecting&&selected==id;
                    if(known)s.backgroundImage=CampaignScreen.Lacquer(true);
                    Color tint=known?new Color(1.08f,.98f,.84f):!open?new Color(.40f,.42f,.46f):new Color(.76f,.80f,1);
                    if(id==studying)tint=new Color(.69f,1.15f,1.31f);
                    s.unityBackgroundImageTintColor=tint;
                    card.RegisterCallback<PointerLeaveEvent>(_=>s.unityBackgroundImageTintColor=tint);
                    CampaignScreen.Edge(card,lit?Cream:queued?Jade:known||open?Border:Ink,lit?2:1,4);
                    s.borderTopLeftRadius=s.borderBottomLeftRadius=25;
                    s.overflow=Overflow.Visible;
                    if(match)
                    {
                        count++;
                        if((focus&&selected==id)||(!focus&&count==1&&(!string.IsNullOrEmpty(search.value)||filter.index>0)))target=(float)node["y"];
                    }
                    Medal(card,tables,id,lane,39);
                    var words=new VisualElement{pickingMode=PickingMode.Ignore};
                    words.style.flexBasis=0;words.style.flexGrow=1;card.Add(words);
                    var title=Type(words,Name(id),Name(id).Length>24?10:11,Cream,true);
                    title.style.unityTextAlign=TextAnchor.MiddleLeft;
                    title.style.marginBottom=1;
                    string state=known?"Known":queue.Contains(id)?$"Queue #{queue.IndexOf(id)+1}":open?"Available":"Locked";
                    int unlocks=info["grants"]?.Count()??0;
                    string countText=unlocks==0?"Prerequisite":unlocks==1?"1 unlock":unlocks+" unlocks";
                    double rp=(double)tech["base"];
                    string price=rp>=1000?(rp/1000).ToString("0.#")+"k":rp.ToString("0");
                    var numbers=Type(words,$"{info["tier"]} {price}   {countText}",10,Gold);
                    numbers.style.unityTextAlign=TextAnchor.MiddleLeft;
                    var awards=Box(words,true);
                    awards.style.height=15;
                    var foreign=tech["needs"].Values<string>().Where(k=>techs.ContainsKey(k))
                        .Select(k=>(string)tables["techs"][k]["branch"]).Where(k=>k!=lane).Distinct();
                    foreach(var other in foreign)CampaignScreen.Art(awards,Crest(other),14,14);
                    if(info["grants"] is JArray grantList){
                        foreach(var grant in grantList.Take(3)){
                            var code=(string)grant["id"];
                            var icon=(string)grant["kind"] switch{
                                "building"=>"bi-"+code,"method"=>"pm-"+code,"law"=>"law-"+code.Replace('.','-'),
                                "project"=>"ui-ic-crane","budget"=>"ui-ic-coin","movement"=>"ui-ic-people",_=>"ui-ic-book"
                            };
                            var image=CampaignScreen.Art(awards,icon,14,14);
                            if(image.image==null){
                                image.RemoveFromHierarchy();
                                string bi=(string)grant["building"];
                                CampaignScreen.Art(awards,bi==null?"ui-ic-book":"bi-"+bi,14,14);
                            }
                        }
                    }
                    if((bool?)tech["ahead"]==true)CampaignScreen.Art(awards,"ui-ic-timer",13,13);
                    if(tech["rivals"] is JArray rivals&&rivals.Count>0){
                        CampaignScreen.Art(awards,"ui-ic-flag",12,12).style.marginLeft=2;
                        foreach(string rival in rivals.Take(3).Values<string>()){
                            int i=tables["nations"].IndexOf(rival);
                            var dot=Box(awards);
                            dot.style.width=dot.style.height=6;
                            dot.style.marginLeft=2;
                            dot.style.backgroundColor=i>=0&&ColorUtility.TryParseHtmlString((string)r["colours"]?[i],out var ink)?ink:Dim;
                            CampaignScreen.Edge(dot,Color.clear,0,3);
                        }
                        if(rivals.Count>3)Type(awards,"+"+(rivals.Count-3),10,Dim);
                    }
                    if(known||!open||queued){
                        var badge=Box(card,true);
                        badge.style.position=Position.Absolute;
                        badge.style.right=-3;badge.style.top=-4;
                        badge.style.width=badge.style.height=17;badge.style.justifyContent=Justify.Center;
                        badge.style.backgroundColor=known?Gold:Ink;
                        CampaignScreen.Edge(badge,Border,1,9);
                        if(queued)Type(badge,(queue.IndexOf(id)+1).ToString(),11,Jade,true);
                        else CampaignScreen.Art(badge,known?"ui-ic-check":"ui-ic-lock",14,14);
                    }
                    card.RegisterCallback<PointerLeaveEvent>(_=>{if(!inspecting)DrawDetail();});
                    card.RegisterCallback<PointerEnterEvent>(_=>{
                        if(inspecting)return;
                        infoPanel.Clear();
                        Section(infoPanel,Name(id));
                        Type(infoPanel,$"{state} · {(double)tech["cost"]:0} RP",13,Gold);
                        Type(infoPanel,(string)info["unlocks"]??"",13,Cream);
                    });
                    card.tooltip=Name(id)+" · "+info["strand"]+"\n"+info["unlocks"];
                    if(tech["rivals"] is JArray others&&others.Count>0)
                        card.tooltip+="\nKnown by "+string.Join(", ",others.Values<string>().Select(key=>(string)tables.Find("nations",key)?["name"]??key));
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
