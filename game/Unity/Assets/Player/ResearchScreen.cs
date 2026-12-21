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
        sealed class ResearchMemory
        {
            public readonly CampaignScreen.ListSort.State recentOrder=new CampaignScreen.ListSort.State();
            public string selected,lane,query,filter;
            public bool wide,compact,inspecting;
        }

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
            button.style.paddingLeft = button.style.paddingRight = 10;
            button.style.maxWidth=Length.Percent(98);
            button.style.whiteSpace=WhiteSpace.Normal;
            button.style.height=StyleKeyword.Auto;
            button.style.minHeight=26;
            button.SetEnabled(enabled);
            return button;
        }

        static readonly Color Border=new Color32(115,96,62,255);
        static readonly Color Unfinished=new Color32(133,155,167,255);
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

        static void Medal(VisualElement parent,GameTables tables,string id,string branch,int diameter,string tier=null)
        {
            if(!string.IsNullOrEmpty(tier)&&tier!="retired"){
                var medal=Box(parent);
                medal.pickingMode=PickingMode.Ignore;
                medal.style.width=medal.style.height=diameter;
                medal.style.marginRight=5;medal.style.flexShrink=0;
                parent=medal;
            }else tier=null;
            var rim=Box(parent,true);
            rim.pickingMode=PickingMode.Ignore;
            rim.style.width=rim.style.height=diameter;
            if(tier==null)rim.style.marginRight=5;
            rim.style.flexShrink=0;
            rim.style.justifyContent=Justify.Center;
            rim.style.overflow=Overflow.Hidden;
            rim.style.backgroundColor=Ink;
            CampaignScreen.Edge(rim,new Color32(203,171,112,255),diameter>=40?2:1,diameter*.5f);
            if(tier!=null){
                CampaignScreen.Edge(rim,Border,2,diameter*.5f);
                rim.style.borderTopColor=(Color)new Color32(208,181,128,255);
                rim.style.borderLeftColor=(Color)new Color32(163,132,85,255);
                rim.style.borderBottomColor=(Color)new Color32(62,47,32,255);
                rim.style.backgroundColor=(Color)new Color32(30,32,29,255);
                var mark=Type(parent,tier,10,Cream,true);
                mark.style.position=Position.Absolute;mark.style.bottom=-3;
                mark.style.width=20;mark.style.height=13;mark.style.left=(diameter-20)*.5f;
                mark.style.whiteSpace=WhiteSpace.NoWrap;mark.style.unityTextAlign=TextAnchor.MiddleCenter;
                mark.style.backgroundColor=(Color)new Color32(35,32,25,250);
                CampaignScreen.Edge(mark,Border,.6f,4);
            }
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

        public static void Show(VisualElement root, GameTables tables, JObject view, Action<JObject> issue, JObject trees, Action<string,string> navigate = null)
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

            var catalog=r["catalog"] as JObject;
            bool readOnly=catalog!=null;
            if(readOnly)trees=(JObject)r["trees"];
            JObject Info(string key)=>readOnly?(JObject)catalog[key]:tables.Find("techs",key);
            var techs = rows.Cast<JObject>().ToDictionary(x => (string)x["id"]);
            // A hover follows adjacency lists, including cross-branch requirements.
            var parents=new Dictionary<string,string[]>();
            var children=new Dictionary<string,List<string>>();
            foreach(var pair in techs){
                var needs=pair.Value["needs"].Values<string>().ToArray();
                parents.Add(pair.Key,needs);
                foreach(var need in needs){
                    if(!children.TryGetValue(need,out var links))children.Add(need,links=new List<string>());
                    links.Add(pair.Key);
                }
            }
            var queue = r["queue"].Values<string>().ToList();
            var limit = (int)r["limit"];
            bool auto = (bool)r["auto"], methods = (bool)r["methods"];
            string nation = (string)view["nation"];
            bool active = !readOnly && issue != null && nation != null;
            string Name(string id) => ((string)Info(id)?["name"] ?? id).Split('[')[0].Trim();
            string selected = queue.FirstOrDefault(techs.ContainsKey) ??
                (string)(rows.FirstOrDefault(x => (bool)x["open"]) ?? rows[0])["id"];
            string lane="P";
            bool focus=false,inspecting=false;
            string Branch(string b) => b=="P"?"Production":b=="T"?"Transport and money":"Society";
            string State(string key) => readOnly||!techs.ContainsKey(key)?"Not yet":(bool)techs[key]["known"]?"Known":key==(string)r["studying"]?"Studying":
                (bool)techs[key]["open"]?"Available":"Locked";
            var banner=Box(panel,true);
            banner.style.minHeight=84;
            banner.style.backgroundImage=CampaignScreen.Lacquer();
            banner.style.paddingLeft=banner.style.paddingRight=10;
            CampaignScreen.ReportPainting(banner,"bn-laboratory",.34f);
            CampaignScreen.Edge(banner,Border);banner.style.borderTopColor=Gold;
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
            innovation.style.width=226;
            innovation.style.flexShrink=0;
            innovation.style.borderLeftWidth=1;
            innovation.style.borderLeftColor=Border;
            var points=Box(innovation,true);
            Type(points,"INNOVATION",12,Gold,true).style.marginRight=5;
            CampaignScreen.Art(points,"ui-nav-techtree",27,27);
            if(readOnly)Type(points,"Not yet",14,Dim);
            else
            {
                Type(points,Math.Floor((double)r["rate"]+.5).ToString("0"),23,Cream,true);
                points.tooltip=$"{(double)r["rate"]:N1} per week · {(double)r["pool"]:N1} research points banked";
                Type(innovation,$"Innovation a week, cap {(double)r["cap"]:0}",12,Dim);
            }
            Type(innovation,$"{rows.Count(x=>(bool)x["known"])} / {rows.Count} known",12,Dim);
            var options=Box(innovation);
            options.style.width=216;
            var lanes=Box(panel,true);
            lanes.style.height=39;
            var legend=Box(panel,true);
            legend.style.height=22;
            foreach(var pair in new[]{("Known",Gold),("Studying",(Color)new Color32(92,181,218,255)),
                    ("Available",Cream),("Locked",Dim),("Incomplete link",Unfinished),("Completed link",Gold),("Queued",Jade)}){
                var key=Box(legend);key.style.width=14;
                key.style.height=pair.Item1.EndsWith(" link",StringComparison.Ordinal)?2:9;
                key.style.backgroundColor=pair.Item2;
                Type(legend,pair.Item1,12,Dim).style.marginRight=8;
            }
            foreach(var (symbol,label) in new[]{("ui-ic-timer","Ahead of its time"),("ui-ic-flag","Rivals know it"),("tc-society","Needs a tech of another branch")}){
                CampaignScreen.Art(legend,symbol,13,13);
                Type(legend,label,12,Dim).style.marginRight=12;
            }
            var filters=Box(panel,true);
            filters.style.height=35;
            // Share the flexible status area without replacing order feedback or moving filters.
            var messages=Box(filters,true);
            messages.style.flexGrow=1;
            messages.style.flexBasis=0;
            messages.style.minWidth=0;
            var status=Type(messages,readOnly?"This map has no research yet. Explore the technologies and their prerequisites.":!active?"Orders are unavailable.":(bool)r["submitted"]?
                "Research orders await weekly settlement.":"Select a technology for unlock details.",13,Dim);
            status.style.flexGrow=1;
            status.style.flexBasis=0;
            status.style.minWidth=0;
            var noResults=Type(messages,"",13,Dim);
            noResults.style.marginRight=6;
            var filter = Control(filters, new DropdownField(new List<string>
                { "All technologies", "Available", "Locked", "Known" }, 0));
            filter.style.width = 204;
            Type(filters,"Search",12,Dim);
            var search = Control(filters, new TextField{name="technology-search"});
            search.style.width=162;
            search.style.minWidth = 125;
            var clear=new Button(()=>{search.value="";search.Focus();}){
                name="technology-search-clear",text="×",tooltip="Clear technology search"};
            filters.Add(clear);
            clear.style.width=clear.style.height=24;clear.style.marginLeft=-32;
            clear.style.backgroundColor=Ink;clear.style.backgroundImage=StyleKeyword.None;
            clear.style.fontSize=16;clear.style.color=Gold;
            CampaignScreen.Edge(clear,Border,1,2);
            var searchInput=search.Q<VisualElement>("unity-text-input");
            if(searchInput!=null)searchInput.style.paddingRight=25;
            // Give the graph the full report until a technology or queue needs
            // the inspector. Hover never moves a card under the pointer.
            bool wide=queue.Count==0;
            bool compact=!readOnly;
            var memory=CampaignScreen.ReportMemory<ResearchMemory>(root);
            bool restoring=memory.selected!=null&&techs.ContainsKey(memory.selected);
            if(restoring){
                selected=memory.selected;
                lane=memory.lane;
                inspecting=memory.inspecting;
                wide=memory.wide;
                compact=memory.compact;
                filter.SetValueWithoutNotify(memory.filter);
                search.SetValueWithoutNotify(memory.query);
            }
            const float overviewPitch=.72f, detailPitch=1.21f;
            var density=ButtonFor(filters,"",null);
            density.name="technology-density";
            density.style.width=120;
            density.style.marginLeft=8;
            var toggle=ButtonFor(filters,"",null);
            toggle.name="technology-inspector-toggle";
            toggle.style.width=174;
            toggle.style.marginLeft=10;
            var body = Row(panel);
            body.style.alignItems = Align.FlexStart;
            // Preserve the source graph and its clear routing channels. Spread node
            // centres apart independently of the artwork and font sizes.

            var list = new ScrollView(ScrollViewMode.VerticalAndHorizontal){name="technology-tree"};
            body.style.flexWrap=Wrap.NoWrap;
            float graphWidth=trees.Children<JProperty>().Max(x=>(int)x.Value["width"]);
            list.style.backgroundColor=(Color)new Color32(34,41,39,255);
            CampaignScreen.Edge(list,Border);
            var watermark=CampaignScreen.Art(list.contentViewport,"bg-techtree",920,530);
            watermark.style.position=Position.Absolute;
            watermark.scaleMode=ScaleMode.ScaleAndCrop;
            watermark.style.left=watermark.style.top=0;
            watermark.style.width=watermark.style.height=Length.Percent(100);
            watermark.tintColor=new Color(.62f,.79f,.81f);
            watermark.style.opacity=.30f;
            watermark.SendToBack();
            list.style.height=371;
            list.style.flexShrink=0;
            body.Add(list);
            var detail = new ScrollView{name="technology-inspector"};
            detail.style.flexGrow=1;
            detail.style.flexBasis=0;
            detail.style.height=371;
            detail.style.minWidth=0;
            detail.style.backgroundImage=CampaignScreen.Lacquer(true);
            detail.style.paddingLeft=detail.style.paddingRight=10;
            CampaignScreen.Edge(detail,Gold);
            body.Add(detail);
            // Give both scrolling panes the space remaining below the branch controls.
            void FitTree(GeometryChangedEvent _)
            {
                var available=panel.contentViewport.layout.height-body.layout.y-6;
                if(!float.IsFinite(available))return;
                float height=Mathf.Max(371,Mathf.Floor(available));
                if(list.style.height.value.value!=height)list.style.height=detail.style.height=height;
            }
            panel.contentViewport.RegisterCallback<GeometryChangedEvent>(FitTree);
            body.RegisterCallback<GeometryChangedEvent>(FitTree);
            body.RegisterCallback<DetachFromPanelEvent>(_=>panel.contentViewport.UnregisterCallback<GeometryChangedEvent>(FitTree));
            Action applyFilter=null;
            Func<string,Func<string,string,string,Action,Button>,bool> suggest=null;
            var dismiss=CampaignScreen.SearchSuggestions(panel,panel.contentContainer,search,search,noResults,
                "No matches in this branch.",(query,add)=>suggest!=null&&suggest(query,add));
            void SearchState(string value){
                memory.query=value;
                clear.style.display=string.IsNullOrEmpty(value)?DisplayStyle.None:DisplayStyle.Flex;
            }
            SearchState(search.value);
            var empty=new Label {pickingMode=PickingMode.Ignore};
            empty.style.position=Position.Absolute;
            empty.style.left=empty.style.top=15;
            empty.style.color=Gold;
            empty.style.fontSize=15;
            list.contentViewport.Add(empty);

            var infoPanel=Box(detail);
            var queueRow=Box(detail);
            var automation=Box(detail);
            void Section(VisualElement parent,string title)
            {
                var line=Box(parent,true);
                line.style.minHeight=32;line.style.backgroundImage=CampaignScreen.Lacquer();
                line.style.marginBottom=5;
                var caption=Type(line,title,15,Cream,true);
                caption.style.marginLeft=7;caption.style.flexShrink=1;
            }
            var recentOrder=new CampaignScreen.ListSort(memory.recentOrder);
            var recentHeading=Box(recent,true);
            Type(recentHeading,"LATEST RESEARCH   ",11,Gold,true);
            var grid=Box(recent,true);
            grid.style.flexWrap=Wrap.Wrap;
            var latest=r["recent"].Values<string>().ToList();
            var knownRows=rows.Where(x=>(bool)x["known"]).Reverse()
                .OrderBy(x=>{var rank=latest.IndexOf((string)x["id"]);return rank<0?int.MaxValue:rank;})
                .ThenByDescending(x=>(int)Info((string)x["id"])["decade"]).Take(6).ToArray();
            recentOrder.Bind(Type(recentHeading,"Name",11,Gold,true),"name",false,DrawRecent);
            recentOrder.Bind(Type(recentHeading,"   Era",11,Gold,true),"era",true,DrawRecent);
            DrawRecent();
            void DrawRecent()
            {
                grid.Clear();
                foreach(var item in recentOrder.Apply(knownRows,(x,k)=>Name((string)x["id"]),(x,k)=>(int)Info((string)x["id"])["decade"])){
                    string key=(string)item["id"];
                    var line=Box(grid,true);
                    line.tooltip=$"{Name(key)} ({Info(key)["decade"]}s)";
                    line.style.width=Length.Percent(50);
                    line.style.height=27;
                    Medal(line,tables,key,(string)Info(key)["branch"],23);
                    Type(line,Name(key),12,Cream).style.flexShrink=1;
                    CampaignScreen.Art(line,"ui-ic-check",12,12);
                    line.RegisterCallback<ClickEvent>(_=>Select(key));
                }
                if(grid.childCount==0)Type(grid,"Nothing known yet.",13,Dim);
            }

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
                detail.scrollOffset=Vector2.zero;
                inspecting=true;
                wide=false;
                root.userData=id;
                selected = id;
                lane=(string)Info(id)["branch"];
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
                var info = Info(selected);
                var missing = tech["missing"].Values<string>().ToList();
                bool known = (bool)tech["known"], open = (bool)tech["open"];
                var identity=Box(detail,true);
                Medal(identity,tables,selected,lane,41);
                var facts=Box(identity);
                facts.style.flexBasis=0;
                facts.style.flexGrow=1;
                Type(facts,$"{selected}  ·  {Branch(lane)}  ·  {info["strand"]}",13,Dim);
                Type(facts,$"{info["decade"]}s  ·  Era {info["tier"]}  ·  {State(selected)}",13,Gold);
                if((bool?)tech["ahead"]==true)Type(detail,"Ahead of its time: more expensive before "+info["decade"],13,Gold);
                if (!known && !readOnly)
                {
                    double cost = (double)tech["cost"], done = (double)tech["progress"];
                    Type(detail, $"{done:N1} / {cost:N1} RP  ·  Base {(double)tech["base"]:N0}",14,Cream);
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
                if (!known && !readOnly)
                {
                    bool queued = queue.Contains(selected);
                    var actions = Row(detail);
                    if (queued)
                    {
                        ButtonFor(actions, "Study next", () => SubmitQueue(new[] { selected }.Concat(queue.Where(x => x != selected)).ToList()), active);
                        ButtonFor(actions, "Remove from queue", () => SubmitQueue(queue.Where(x => x != selected).ToList()), active);
                    }
                    else
                        ButtonFor(actions, $"Add to research queue ({queue.Count}/{limit})", () => SubmitQueue(queue.Append(selected).ToList()),
                            active && queue.Count < limit);
                    if (missing.Count>0) Text(detail,"Study waits until you know every prerequisite.",14);
                    if (!queued && queue.Count >= limit) Text(detail, "Remove a technology to make room.", 14);
                }
                var needs = tech["needs"].Values<string>().ToList();
                if (needs.Count > 0)
                {
                    Text(detail, "Prerequisites", 16, true);
                    var links = Row(detail);
                    foreach (string id in needs)
                        ButtonFor(links, State(id)+" · "+Name(id),
                            () => Select(id), techs.ContainsKey(id));
                }
                var items=(JArray)tech["items"];
                Section(detail,items.Count==0?"No direct unlocks":items.Count==1?"1 unlock":items.Count+" unlocks");
                foreach(var item in items){
                    var tile=Box(detail);
                    tile.style.backgroundColor=new Color(.05f,.08f,.12f,.5f);
                    tile.style.paddingLeft=tile.style.paddingRight=6;
                    tile.style.paddingTop=tile.style.paddingBottom=4;
                    tile.style.marginBottom=3;
                    var head=Box(tile,true);
                    string icon=(string)item["icon"];
                    CampaignScreen.Art(head,icon.StartsWith("b-")?"bi-"+icon.Substring(2):"ui-ic-"+icon,20,20);
                    Type(head,(string)item["title"],13,Cream,true).style.flexShrink=1;
                    if(!string.IsNullOrEmpty((string)item["impact"]))Type(tile,(string)item["impact"],12,Gold);
                    tile.tooltip=string.Join("\n",item["lines"].Values<string>());
                    if(navigate!=null && (string)item["kind"]=="law")
                        ButtonFor(tile,"View law",()=>navigate("laws",(string)item["group"]));
                }
                if(tech["economy"] is JArray economy && economy.Count>0){
                    Section(detail,"In your economy now");
                    foreach(var row in economy){
                        string building=(string)row["building"];
                        string name=(string)tables.Find("buildings",building)?["name"]??building;
                        int better=(int)row["better"];
                        Type(detail,$"{row["name"]} · {row["sites"]} {name}",14,Cream,true);
                        Type(detail,better>0?$"{better} would earn more, +£{(double)row["gain"]:N2} a week together":"None would earn more at today’s prices",13,better>0?Jade:Dim);
                        var also=row["alsoNeeds"].Values<string>().Select(Name);
                        if(also.Any())Type(detail,"Also needs "+string.Join(", ",also),13,Gold);
                        if(known&&better>0&&navigate!=null)ButtonFor(detail,"Build…",()=>navigate("planner",building));
                    }
                    Text(detail,"At this week’s local prices and wages. You can switch state-owned sites, or any site under a Command Economy.",13);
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
                if(readOnly)return;
                Section(detail,"Known by");
                if(tech["holders"] is JArray rivals&&rivals.Count>0)
                    Type(detail,string.Join(", ",rivals.Values<string>().Select(id=>(string)tables.Find("nations",id)?["name"]??id)),13,Dim);
                else Type(detail,"Nobody else yet.",13,Dim);
                if (known) return;
                Text(detail, "Licence", 17, true).name="licence-heading";
                var sellers = tech["sellers"].Values<string>().ToList();
                if ((bool)tech["pending"]) { Text(detail, "Licence ordered for month end."); return; }
                if (sellers.Count == 0) { Text(detail, "No nation offers a licence."); return; }
                if (!open) { Text(detail, "Learn its prerequisites first. A licence cannot skip the tree."); return; }
                var seller = Control(detail, new DropdownField(sellers.Select(s =>
                    ((string)tables.Find("nations", s)?["name"] ?? s) + " · " + s).ToList(), 0));
                double price = (double)tech["price"], treasury = (double)r["treasury"];
                Text(detail, $"Treasury £{treasury:N0}. Settled at month end. A licence replaces any progress. Royalties are a share of revenue from buildings using the technology.", 14);
                void Buy(string mode) => Send("buyLicence", new JObject { ["tech"] = selected,
                    ["seller"] = sellers[seller.index], ["mode"] = mode }, "Licence submitted for month end.",
                    () => tech["pending"] = true);
                var licence = Row(detail);
                ButtonFor(licence, $"Pay £{price:N0}", () => Buy("sum"), active && treasury >= price);
                ButtonFor(licence, $"{(double)r["royalty"]:P0} for {r["years"]} years", () => Buy("royalty"), active);
                if (treasury < price) Text(detail, "Insufficient treasury for a lump sum.", 14);
            }

            void Refresh(float scrollScale=1)
            {
                memory.selected=selected;
                memory.lane=lane;
                memory.inspecting=inspecting;
                memory.wide=wide;
                memory.compact=compact;
                memory.filter=filter.value;
                dismiss();
                SearchState(search.value);
                current.Clear();
                automation.Clear();
                options.Clear();
                string studying=(string)r["studying"];
                if(studying!=null&&!techs.ContainsKey(studying))studying=null;
                Medal(current,tables,studying,studying==null?lane:(string)Info(studying)["branch"],61);
                var description=Box(current);
                description.style.flexGrow=1;
                description.style.flexBasis=0;
                description.style.paddingRight=12;
                Type(description,studying==null?"No current research":"Current research",13,Gold,true);
                if(studying==null){
                    Type(description,readOnly?"Explore technologies and prerequisites":"Select new research",18,Cream,true);
                }else{
                    var chosen=techs[studying];
                    double done=(double)chosen["progress"],cost=(double)chosen["cost"];
                    Type(description,Name(studying),18,Cream,true);
                    Track(description,done/Math.Max(1,cost),Jade);
                    double left=Math.Max(0,cost-done), rate=(double)r["rate"];
                    string eta=rate<=0?"":left==0?" · Awaiting month-end review":$" · about {Math.Ceiling(left/rate):N0} wk";
                    Type(description,$"{done/Math.Max(1,cost):P0}   {done:N0} / {cost:N0} RP · {left:N0} left{eta}",13,Dim);
                    var next=queue.Where(x=>x!=studying).Take(2).Select(Name);
                    if(next.Any())Type(description,"Next: "+string.Join(" → ",next),12,Gold);
                    description.RegisterCallback<ClickEvent>(_=>Select(studying));
                }
                ButtonFor(automation, "Auto research · " + (auto ? "On" : "Off"),
                    () => Send("setResearchAuto", new JObject { ["on"] = !auto },
                        "Automatic research change submitted.", () => auto = !auto), active)
                    .tooltip = "Choose the cheapest available technology when the queue empties.";
                var upgrade=ButtonFor(options, "Auto-upgrade methods: " + (methods ? "On" : "Off"),
                    () => Send("setAutoMethods", new JObject { ["on"] = !methods },
                        "Automatic method change submitted.", () => methods = !methods), active);
                upgrade.style.height=28;
                upgrade.style.whiteSpace=WhiteSpace.NoWrap;
                upgrade.style.paddingLeft=upgrade.style.paddingRight=5;
                upgrade.tooltip = "Switch buildings to newly unlocked methods automatically. Ownership stays the same. Newer methods may earn less, particularly where labour is cheap.";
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
                if(readOnly)automation.style.display=options.style.display=DisplayStyle.None;
                else Type(queueRow,$"{(double)r["pool"]:N1} banked · Spent at month end",12,Dim);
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
                    button.name="branch-"+tab.Item1;
                    var bs=button.style;
                    bs.flexGrow=1;bs.flexBasis=0;bs.height=37;
                    bs.flexDirection=FlexDirection.Row;
                    bs.alignItems=Align.Center;
                    bool currentBranch=tab.Item1==lane;
                    CampaignScreen.ReportTab(button,currentBranch);
                    Medal(button,tables,null,tab.Item1,28);
                    var title=Type(button,tab.Item2,15,currentBranch?Cream:Dim,currentBranch);
                    title.style.flexGrow=1;
                    title.style.unityTextAlign=TextAnchor.MiddleCenter;
                    int total=branch["nodes"].Count();
                    Type(button,$"{knownCount} / {total} known",12,Dim);
                    var track=Box(button);
                    track.pickingMode=PickingMode.Ignore;
                    track.style.position=Position.Absolute;
                    track.style.bottom=track.style.left=0;
                    track.style.height=2;
                    track.style.width=Length.Percent(100f*knownCount/Math.Max(1,total));
                    Color branchTint=tab.Item1=="P"?new Color32(218,157,92,255):
                        tab.Item1=="T"?new Color32(186,146,218,255):new Color32(118,197,230,255);
                    track.style.backgroundColor=branchTint;
                }
                density.text=compact?"Large cards":"Compact tree";
                density.tooltip=compact?"Show costs, unlocks and research progress":"Show more eras at once. Select a technology for details.";
                float pitchY=compact?overviewPitch:detailPitch;
                float cardWidth=compact?150:182,cardHeight=compact?42:74;
                float channelTurn=compact?23:38;
                float Top(float y)=>32+(y-38)*pitchY;
                float pitchX=wide?1.55f:1.22f;
                list.style.width=wide?Length.Percent(100):new Length(Mathf.Ceil(graphWidth*pitchX)+21);
                list.style.maxWidth=Length.Percent(wide?100:79);
                detail.style.display=wide?DisplayStyle.None:DisplayStyle.Flex;
                toggle.text=wide?$"Research queue   {queue.Count}/{limit}":"Expand tree";
                toggle.tooltip=wide?"Show research details, queue and automation":"Use the full width for the technology tree";
                var offset=list.scrollOffset;
                offset.y*=scrollScale;
                list.Clear();
                var tree=trees[lane];
                var canvas=new VisualElement{name="technology-canvas"};
                canvas.style.width=(int)tree["width"]*pitchX;
                canvas.style.height=Top((int)tree["height"]-72)+cardHeight;
                canvas.style.flexShrink=0;
                list.Add(canvas);
                var eraLabels=new List<VisualElement>();
                int stripe=0;
                foreach(var era in tree["eras"])
                {
                    var shade=Box(canvas);
                    shade.style.position=Position.Absolute;
                    shade.style.left=shade.style.right=0;
                    shade.style.top=Top((float)era["y"]+30)-32;
                    shade.style.height=(float)era["h"]*pitchY;
                    shade.style.backgroundColor=stripe++%2==0?new Color(.46f,.53f,.51f,.05f):new Color(.04f,.06f,.06f,.07f);
                    shade.pickingMode=PickingMode.Ignore;
                    int year=(int)era["decade"];
                    string span=stripe<tree["eras"].Count()?$"{year}–{((int)tree["eras"][stripe]["decade"]-1)%100:00}":year+" onward";
                    var label=Text(canvas,$"Era {Info((string)tree["nodes"].First(n=>(int)n["decade"]==year)["id"])["tier"]}   {span}",12,true);
                    label.style.position=Position.Absolute;
                    label.style.top=shade.style.top;
                    eraLabels.Add(label);
                    label.style.width=134;
                    label.style.paddingLeft=8;
                    label.style.unityTextAlign=TextAnchor.MiddleLeft;
                    label.style.backgroundColor=(Color)new Color32(45,52,50,255);
                    label.style.height=24;
                    label.style.borderTopWidth=1;
                    label.style.borderTopColor=new Color(.8f,.68f,.45f,.25f);
                }
                var edges=new VisualElement{pickingMode=PickingMode.Ignore};
                edges.style.position=Position.Absolute;
                edges.StretchToParentSize();
                canvas.Add(edges);
                foreach(var eraLabel in eraLabels)eraLabel.BringToFront();
                var cards=new List<(string id,Button card,int state,string keywords,float y)>();
                var matches=new HashSet<string>();
                var chain=new HashSet<string>();
                var traced=new HashSet<string>();
                void Trace(string id,bool up)
                {
                    if(!traced.Add(id))return;
                    chain.Add(id);
                    if(up){
                        if(parents.TryGetValue(id,out var required))
                            foreach(var parent in required)Trace(parent,true);
                    }else if(children.TryGetValue(id,out var next)){
                        foreach(var child in next)Trace(child,false);
                    }
                }
                void Highlight(string key)
                {
                    bool preview=key!=null;
                    if(!preview&&inspecting)key=selected;
                    chain.Clear();
                    if(key!=null){
                        traced.Clear();Trace(key,true);
                        traced.Clear();Trace(key,false);
                    }
                    foreach(var entry in cards)
                        entry.card.style.opacity=!matches.Contains(entry.id) ? .22f:
                            key==null||chain.Contains(entry.id) ? 1f : preview ? .38f : .72f;
                    edges.MarkDirtyRepaint();
                }
                // Two and four point paths join adjacent rows. Longer paths use
                // the layout's free vertical lane between intervening cards.
                var paths=new List<(string from,string to,Vector2 start,Vector2 end,float laneX,bool known)>();
                foreach(var edge in tree["edges"]){
                    string from=(string)edge["from"],to=(string)edge["to"];
                    var path=(JArray)edge["points"];
                    var first=path[0];
                    var last=path[path.Count-1];
                    var start=new Vector2((float)first[0]*pitchX,Top((float)first[1]-72)+cardHeight);
                    var end=new Vector2((float)last[0]*pitchX,Top((float)last[1]));
                    float channel=path.Count>4?(float)path[2][0]*pitchX:-1;
                    paths.Add((from,to,start,end,channel,(bool)techs[from]["known"]&&(bool)techs[to]["known"]));
                }
                edges.generateVisualContent+=ctx=>{
                    var pen=ctx.painter2D;
                    foreach(var path in paths)
                    {
                        bool hot=chain.Count>0?chain.Contains(path.from)&&chain.Contains(path.to):
                            inspecting&&(path.from==selected||path.to==selected);
                        var ink=hot?Cream:path.known?Gold:Unfinished;
                        ink.a=hot?1:chain.Count>0?.13f:path.known?.8f:.72f;
                        // Trace the same curve under incomplete links to separate them from the painting.
                        int layers=!hot&&!path.known&&chain.Count==0?2:1;
                        for(int layer=layers;layer>0;layer--){
                            pen.strokeColor=layer==2?new Color(.035f,.05f,.06f,.8f):ink;
                            pen.lineWidth=layer==2?1.7f:hot?2.2f:path.known?1.25f:.8f;
                            Vector2 start=path.start,end=path.end;
                            pen.BeginPath();pen.MoveTo(start);
                            if(path.laneX<0){
                                var bend=Vector2.up*((end.y-start.y)*.6f);
                                pen.BezierCurveTo(start+bend,end-bend,end);
                            }else{
                                var a=new Vector2(path.laneX,start.y+channelTurn);
                                var b=new Vector2(path.laneX,end.y-channelTurn);
                                var bend=Vector2.up*(channelTurn*.56f);
                                pen.BezierCurveTo(start+bend,a-bend,a);
                                pen.LineTo(b);
                                pen.BezierCurveTo(b+bend,end-bend,end);
                            }
                            pen.Stroke();
                        }
                    }
                };
                foreach(var node in tree["nodes"])
                {
                    string id=(string)node["id"];
                    var tech=techs[id];
                    var info=Info(id);
                    bool known=(bool)tech["known"],open=(bool)tech["open"];
                    var card=ButtonFor(canvas,"",()=>Select(id));
                    card.name="technology-"+id;
                    CampaignScreen.ContextLink(card,"research",id);
                    cards.Add((id,card,known?3:open?1:2,id+" "+Name(id)+" "+info["unlocks"],Top((float)node["y"])));
                    var s=card.style;
                    s.position=Position.Absolute;
                    s.left=((float)node["x"]+(float)node["w"]*.5f)*pitchX-cardWidth*.5f;
                    s.top=Top((float)node["y"]);
                    s.width=cardWidth;s.height=cardHeight;
                    s.marginLeft=s.marginTop=0;
                    s.paddingLeft=s.paddingRight=3;
                    s.paddingTop=s.paddingBottom=0;
                    s.flexDirection=FlexDirection.Row;
                    s.alignItems=Align.Center;
                    bool queued=queue.Contains(id);
                    bool lit=inspecting&&selected==id;
                    if(known)s.backgroundImage=CampaignScreen.Lacquer(true);
                    Color tint=known?new Color(1.15f,.97f,.81f):!open?new Color(.40f,.42f,.46f):new Color(.68f,.74f,1.12f);
                    if(id==studying)tint=new Color(.69f,1.15f,1.31f);
                    s.unityBackgroundImageTintColor=tint;
                    card.RegisterCallback<PointerLeaveEvent>(_=>s.unityBackgroundImageTintColor=tint);
                    CampaignScreen.Edge(card,lit?Cream:queued?Jade:known||open?Border:Ink,lit?2:1,4);
                    s.borderTopLeftRadius=s.borderBottomLeftRadius=25;
                    s.overflow=Overflow.Visible;
                    Medal(card,tables,id,lane,compact?34:48,(string)info["tier"]);
                    var words=new VisualElement{pickingMode=PickingMode.Ignore};
                    words.style.flexBasis=0;words.style.flexGrow=1;card.Add(words);
                    var title=Type(words,Name(id),compact||Name(id).Length>24?11:12,Cream,true);
                    title.style.unityTextAlign=TextAnchor.MiddleLeft;
                    title.style.marginBottom=1;
                    string state=State(id)+(queued?$" · Queue #{queue.IndexOf(id)+1}":"");
                    if(id==studying)Track(words,(double)tech["progress"]/Math.Max(1,(double)tech["cost"]),Jade);
                    int unlocks=info["grants"]?.Count()??0;
                    if(!compact)
                    {
                        string countText=unlocks==0?"Prerequisite":unlocks==1?"1 unlock":unlocks+" unlocks";
                        double rp=(double)tech["base"];
                        string price=rp>=1000?(rp/1000).ToString("0.#")+"k":rp.ToString("0");
                        var modifiers=info["modifiers"] is JArray mods?string.Join(" ",mods.Values<string>()):"";
                        var numbers=Type(words,$"{modifiers} {price}  ·  {countText}",10,Gold);
                        numbers.pickingMode=PickingMode.Position;
                        numbers.tooltip=readOnly?$"Era {info["tier"]} · {rp:N0} base Innovation":$"Era {info["tier"]} · {rp:N0} base Innovation. Missing earlier technologies raise the cost by 25% per era apart. Experience, spread and licences reduce it.";
                        numbers.style.unityTextAlign=TextAnchor.MiddleLeft;
                        var awards=Box(words,true);
                        awards.style.height=15;
                        var foreign=tech["needs"].Values<string>().Where(k=>techs.ContainsKey(k))
                            .Select(k=>(string)Info(k)["branch"]).Where(k=>k!=lane).Distinct();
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
                    string needs=string.Join(", ",tech["needs"].Values<string>().Select(k=>
                        $"{Name(k)} ({Branch((string)Info(k)?["branch"])}, {State(k)})"));
                    // The full list remains in the scrollable inspector. On Earth it
                    // can otherwise push even the cost and title off the screen.
                    var knowers=(JArray)tech["rivals"];
                    var lines=new List<string>{$"{info["decade"]}s · {info["strand"]} · Era {info["tier"]}",state};
                    if((bool?)tech["ahead"]==true)lines.Add("Ahead of its time");
                    if(needs.Length>0)lines.Add("Needs "+needs);
                    var effects=(JArray)tech["items"];
                    foreach(var item in effects.Take(4))lines.Add((string)item["title"]);
                    if(effects.Count>4)lines.Add($"+{effects.Count-4} more in details");
                    if(unlocks==0&&children.TryGetValue(id,out var successors)){
                        foreach(var child in successors.Take(4))lines.Add("Leads to "+Name(child));
                        if(successors.Count>4)lines.Add($"+{successors.Count-4} more in details");
                    }
                    if(knowers.Count>0){
                        string names=string.Join(", ",knowers.Values<string>().Take(3)
                            .Select(key=>(string)tables.Find("nations",key)?["name"]??key));
                        lines.Add("Known by "+names+(knowers.Count>3?$" and {knowers.Count-3} more":""));
                    }
                    if(!string.IsNullOrEmpty((string)info["anchor"]))lines.Add((string)info["anchor"]);
                    lines.Add(readOnly?"Click to review its unlocks.":"Click for its cost and the queue.");
                    card.AddToClassList("technology-hint");
                    string costLine=!readOnly&&!known?$" · {(double)tech["cost"]:N0} Innovation":"";
                    card.tooltip=Name(id)+"\n"+state+costLine+"\n"+string.Join("\n",lines.Where(line=>line!=state));
                    void Preview(bool visible){
                        Highlight(visible?id:null);
                        if(inspecting||wide)return;
                        if(!visible){DrawDetail();return;}
                        infoPanel.Clear();
                        var heading=Box(infoPanel,true);
                        CampaignScreen.Edge(heading,Border);
                        heading.style.backgroundColor=(Color)new Color32(75,56,61,255);
                        Medal(heading,tables,id,lane,36);
                        Type(heading,Name(id),15,Cream,true).style.flexShrink=1;
                        if(!readOnly&&!known)Type(infoPanel,$"Cost · {(double)tech["cost"]:N0} Innovation",13,Gold);
                        foreach(var line in lines)Type(infoPanel,line,13,line==state?Gold:Cream);
                    }
                    card.RegisterCallback<PointerEnterEvent>(_=>Preview(true));
                    card.RegisterCallback<PointerLeaveEvent>(_=>Preview(false));
                    card.RegisterCallback<FocusInEvent>(_=>Preview(true));
                    card.RegisterCallback<FocusOutEvent>(_=>Preview(false));
                }
                // Only the state dropdown filters the graph. Text search leaves its layout intact.
                suggest=(query,add)=>{
                    foreach(var entry in cards){
                        if(matches.Contains(entry.id)&&string.Equals(query,entry.id,StringComparison.OrdinalIgnoreCase)){
                            list.ScrollTo(entry.card);
                            return false;
                        }
                    }
                    foreach(var entry in cards){
                        if(!matches.Contains(entry.id)||entry.keywords.IndexOf(query,StringComparison.OrdinalIgnoreCase)<0)continue;
                        string id=entry.id;
                        var result=add(id,Name(id),Crest(lane),()=>Select(id));
                        // The suggestion and its hover card use the same live research art and facts.
                        var medal=entry.card.Q<Image>();
                        if(medal?.image!=null)result.Q<Image>().image=medal.image;
                        result.tooltip=entry.card.tooltip;
                        result.AddToClassList("technology-hint");
                    }
                    return true;
                };
                void FilterCards(bool initial)
                {
                    matches.Clear();
                    bool searching=filter.index>0;
                    float top=float.PositiveInfinity;
                    foreach(var entry in cards){
                        if(filter.index!=0&&filter.index!=entry.state)continue;
                        matches.Add(entry.id);
                        if(focus ? selected==entry.id : searching&&entry.y<top)top=entry.y;
                    }
                    bool none=matches.Count==0;
                    empty.text=none?"No matches in this branch.":"";
                    canvas.style.visibility=none?Visibility.Hidden:Visibility.Visible;
                    Highlight(null);
                    var wanted=float.IsFinite(top)?new Vector2(0,Math.Max(0,top-90)):initial?offset:Vector2.zero;
                    list.scrollOffset=wanted;
                    if(initial&&(float.IsFinite(top)||scrollScale!=1)){
                        void Reveal(GeometryChangedEvent evt){
                            canvas.UnregisterCallback<GeometryChangedEvent>(Reveal);
                            canvas.schedule.Execute(()=>list.scrollOffset=wanted);
                        }
                        canvas.RegisterCallback<GeometryChangedEvent>(Reveal);
                    }
                }
                applyFilter=()=>FilterCards(false);
                FilterCards(true);
                focus=false;
                DrawDetail();
                CampaignScreen.Decorate(body);
            }

            void ResetList()
            {
                list.scrollOffset = Vector2.zero;
                Refresh();
            }
            density.clicked+=()=>{
                compact=!compact;
                Refresh(compact?overviewPitch/detailPitch:detailPitch/overviewPitch);
            };
            toggle.clicked+=()=>{
                wide=!wide;
                Refresh();
            };
            search.RegisterValueChangedCallback(e=>SearchState(e.newValue));

            filter.RegisterValueChangedCallback(e => { dismiss();memory.filter=e.newValue; applyFilter?.Invoke(); });
            var requested=(string)view["selectedState"];
            if(!restoring&&requested!=null&&techs.ContainsKey(requested))Select(requested);
            else Refresh();
            if(Environment.GetCommandLineArgs().Contains("-ledgerLayoutCheck")){
                string route=Environment.GetEnvironmentVariable("LEDGER_UI_ROUTE");
                if(route==null||!route.StartsWith("research-"))return;
                // Drive the same controls as keyboard navigation. No campaign orders.
                void Submit(Button button){
                    using var ev=NavigationSubmitEvent.GetPooled();
                    ev.target=button;
                    button.SendEvent(ev);
                }
                if(route=="research-compact"||route=="research-large"){
                    if(compact!=(route=="research-compact"))Submit(density);
                    return;
                }
                if(route=="research-empty"){search.value="No matches";return;}
                if(route=="research-queue"){if(wide)Submit(toggle);return;}
                if(route=="research-transport"||route=="research-society"){
                    Submit(lanes.Q<Button>(route=="research-transport"?"branch-T":"branch-S"));
                    return;
                }
                var target=techs.FirstOrDefault(pair=>route switch {
                    "research-known" or "research-hover"=>State(pair.Key)=="Known",
                    "research-locked"=>State(pair.Key)=="Locked",
                    "research-available"=>State(pair.Key)=="Available",
                    "research-licence"=>State(pair.Key)=="Available"&&pair.Value["sellers"].Any(),
                    _=>false
                }).Key;
                // A market with no seller still has a licence section and a reason.
                if(target==null&&route=="research-licence")
                    target=techs.FirstOrDefault(pair=>State(pair.Key)=="Available").Key;
                if(target==null)return;
                string branch=(string)Info(target)["branch"];
                if(lane!=branch)Submit(lanes.Q<Button>("branch-"+branch));
                var card=list.Q<Button>("technology-"+target);
                if(route=="research-hover")card.schedule.Execute(card.Focus);
                else {
                    Submit(card);
                    if(route=="research-licence"){
                        var heading=infoPanel.Q<Label>("licence-heading");
                        heading?.RegisterCallback<GeometryChangedEvent>(_=>{
                            detail.schedule.Execute(()=>detail.scrollOffset=new Vector2(0,heading.layout.y));
                        });
                    }
                }
            }
        }
    }
}
