using System;
using System.Linq;
using Ledger.Simulation;
using Newtonsoft.Json.Linq;
using UnityEngine;
using UnityEngine.UIElements;

namespace Ledger.Player
{
    public sealed partial class CampaignScreen
    {
        internal static void QueueArt(VisualElement row,string type)
        {
            var icon=Art(row,BuildingPaintingKey(type),34,34);
            if(icon.image==null) icon.image=Painting("ui-ic-crane");
            Edge(icon,Brass,1,3);
        }
        internal static void QueueStyle(Button button) => Enamel(button);
        internal static Button QueueSeal(VisualElement root,string key,string tip,Action action) =>
            Seal(root,"ui-ic-"+key,tip,24,action);
        internal void QueuePlanner() => Plan(null);
        internal void QueueSector(VisualElement root,JObject q)
        {
            var line=Row(root);
            line.style.flexWrap=Wrap.NoWrap;
            line.style.marginBottom=3;
            var tile=Art(line,"bi-construction",61,61);
            if(tile.image==null)tile.image=Painting("ui-ic-crane",true);
            Edge(tile,Brass,1,4);
            var main=new VisualElement();
            main.style.flexGrow=1;main.style.flexBasis=0;
            line.Add(main);
            var title=Text(main,"Construction Sector",16,true);
            title.style.backgroundImage=Lacquer(true);
            title.style.marginTop=title.style.marginBottom=0;
            var stats=Row(main);
            stats.style.marginBottom=0;
            Art(stats,"ui-ic-crane",18,18);
            Text(stats,$"{(double)q["eff"]["used"]:N1} / {(double)q["points"]["made"]:N1}",13);
            Text(stats,$"   £{(double)q["spend"]["gov"]["week"]:N1} /wk",13,true);
            Seal(line,"ui-ic-coin","Open the budget",28,()=>Open("budget"));
            BuildSeal(line,"construction",null,"Build a construction sector",28);
            var pool=Text(root,$"Investment pool   £{(double)q["pool"]["cash"]:N2}",14,true);
            pool.style.backgroundColor=(Color)new Color32(39,65,66,255);
            pool.style.marginTop=pool.style.marginBottom=0;
            pool.style.paddingTop=pool.style.paddingBottom=6;
            pool.style.paddingLeft=5;
        }
    }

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
            scroll.style.paddingLeft = scroll.style.paddingRight = 6;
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
            var desktop = back?.Target as CampaignScreen;
            if(desktop==null)Click(scroll,"Back",back);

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
                status.text = "Submitting order…";
                scroll.scrollOffset = Vector2.zero;
                try
                {
                    issue(JObject.FromObject(new { kind, nation, args }));
                    status.text = "Order submitted for the next weekly settlement.";
                }
                catch(Exception e){ status.text="Order failed. "+e.Message; }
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
            desktop?.QueueSector(body,q);
            var summary=Row(body);
            summary.style.backgroundColor=(Color)new Color32(42,57,71,255);
            summary.style.justifyContent=Justify.SpaceAround;
            void Metric(string name,string number)
            {
                var box=new VisualElement();
                box.style.flexGrow=1;
                box.style.alignItems=Align.Center;
                summary.Add(box);
                Text(box,number,17,true);
                Text(box,name,12);
            }
            Metric("Points left",$"{(double)p["queued"]:N1}");
            Metric("Points used",$"{(double)q["eff"]["used"]:N1}");
            Metric("Produced /wk",$"{(double)p["made"]:N1}");
            var funding=Row(body);
            funding.style.backgroundColor=(Color)new Color32(35,47,48,255);
            var fundingLabel=Text(funding,eta,16,true);
            fundingLabel.style.flexGrow=1;
            var ledger=new VisualElement();
            var show=Click(funding,"Spending",()=>{
                ledger.style.display=ledger.style.display.value==DisplayStyle.None?DisplayStyle.Flex:DisplayStyle.None;
            });
            show.tooltip="Weekly spending, treasury and reserve";
            ledger.style.display=desktop==null?DisplayStyle.Flex:DisplayStyle.None;
            body.Add(ledger);
            Text(ledger, $"Weekly spending · Government £{(double)q["spend"]["gov"]["week"]:N2} · Private £{(double)q["spend"]["priv"]["week"]:N2}",14);
            Text(ledger, $"Treasury £{view["treasury"]:N2} · Above reserve £{q["budgetRoom"]:N2}");
            var shortages = q["eff"]["shorts"].Select(x => $"{Good(x["good"])} {x["fill"]:P0} supplied").ToArray();
            if (shortages.Length != 0) Text(body, "Construction sector shortages · " + string.Join(" · ", shortages), 16, true);
            bool paused = (bool)q["paused"], auto = (bool)q["autoPause"];
            if ((bool)q["forced"]) Text(body, "Government construction is restricted by forced spending cuts.", 16, true);
            if ((bool)q["cashHold"]) Text(body, "Paused until the treasury has money again.", 16, true);
            var controls = Row(body);
            controls.style.flexWrap=Wrap.NoWrap;
            Button Policy(string label,string tooltip,string kind,object args)
            {
                var button=Click(controls,label,()=>{});
                button.style.minWidth=0;button.style.flexBasis=0;button.style.flexGrow=1;
                button.style.paddingLeft=button.style.paddingRight=2;
                button.tooltip=tooltip;
                button.clicked+=()=>{
                    Send(kind,args);
                    if(status.text.StartsWith("Order submitted")){button.text="Queued";button.SetEnabled(false);}
                };
                return button;
            }
            Policy(paused?"Resume works":"Pause works","Pause or resume government construction.",
                "set_works_pause",new {paused=!paused}).SetEnabled(!(bool)q["cashHold"]);
            Policy(auto?"Stop auto-pause":"Auto-pause","Pause government construction when the treasury is empty.",
                "set_works_autopause",new {on=!auto});
            bool automatic=(bool?)q["autoBuild"]==true;
            Policy(automatic?"Stop auto-build":"Auto-build","Automatically queue government projects after existing orders, subject to cash, room and labour.",
                "set_auto_build",new {on=!automatic});
            if(desktop!=null) Click(body,"Order construction",desktop.QueuePlanner);
            else if (states.Length > 0 && states[0]["choices"].HasValues)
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

            var tabs=Row(body);
            var waiting=new VisualElement();
            body.Add(waiting);
            var waitingHeader=Row(waiting);
            Text(waitingHeader,$"Waiting orders · {queue.Length}",16,true).style.flexGrow=1;
            var commands=new VisualElement();
            waiting.Add(commands);
            if(queue.Length>0)
            {
                var clear=Click(waitingHeader,"Clear queue",()=>{});
                clear.clicked+=()=>Confirm($"Remove all {queue.Length} waiting government orders? Active projects will continue.",()=>{
                    int sent=0;
                    try
                    {
                        // Queue positions change after each cancellation. Work backwards.
                        for(int i=queue.Length-1;i>=0;i--)
                        {
                            var args=new {index=i,state=(string)queue[i]["state"],type=(string)queue[i]["type"]};
                            issue(JObject.FromObject(new {kind="state_build_cancel",nation,args}));
                            sent++;
                        }
                        status.text=$"{sent} cancellations submitted for settlement.";
                    }
                    catch(Exception e){status.text=$"{sent} cancellations submitted. "+e.Message;}
                    if(sent>0) waiting.SetEnabled(false);
                });

            }
            if(queue.Length==0)waitingHeader.style.display=DisplayStyle.None;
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
                var line=Row(commands);
                line.style.flexWrap=Wrap.NoWrap;
                if(desktop!=null) CampaignScreen.QueueArt(line,type);
                var caption=Text(line,$"{index+1}. {name} · {why}",13);
                caption.style.flexBasis=0;caption.style.flexGrow=1;
                var actions = Row(line);
                void SubmitQueue(string kind,object args)
                {
                    Send(kind,args);
                    if(status.text.StartsWith("Order submitted"))waiting.SetEnabled(false);
                }
                void Move(string label,string dir,bool enabled)
                {
                    void Act()=>SubmitQueue("state_build_move",new {index,state,type,dir});
                    var control=desktop==null?Click(actions,label,Act):CampaignScreen.QueueSeal(actions,
                        dir=="top"?"up-arrow":dir=="bottom"?"down-arrow":dir=="up"?"step":"push-arrow",label,Act);
                    if(desktop!=null)
                    {
                        control.Q<Image>()?.RemoveFromHierarchy();
                        control.text=dir=="top"?"⇈":dir=="bottom"?"⇊":dir=="up"?"↑":"↓";
                        control.style.fontSize=15;
                    }
                    control.SetEnabled(enabled);
                }
                Move("First","top",i>0);
                Move("Up","up",i>0);
                Move("Down","down",i<queue.Length-1);
                Move("Last","bottom",i<queue.Length-1);
                void Remove()=>Confirm("Remove "+name+" from the queue?",
                    ()=>SubmitQueue("state_build_cancel",new {index,state,type}));
                if(desktop==null)Click(actions,"Cancel order",Remove);
                else CampaignScreen.QueueSeal(actions,"close","Cancel order",Remove);
                caption.text=$"{index+1}. {name}";
                caption.tooltip=why;
                line.style.backgroundColor=(Color)new Color32(28,35,38,255);
                line.style.marginBottom=2;
            }

            var activeHeader=Text(body,"Under construction",16,true);

            var projects = new VisualElement();
            void ShowProjects(int category)
            {
                projects.Clear();
                waiting.style.display=category==2?DisplayStyle.None:DisplayStyle.Flex;
                for(int k=0;k<tabs.childCount;k++)tabs[k].style.opacity=k==category?1:.66f;
                var filtered = sites.Where(s => category == 0 || (bool)s["public"] == (category == 1)).ToArray();
                activeHeader.text="Under construction · "+filtered.Length;
                if (filtered.Length == 0) Text(projects, "No projects for this funding source.");
                int ordinal=0;
                foreach (var site in filtered)
                {
                    string name = Building(site["type"]) + " · " + State(site["state"]);
                    if ((string)site["to"] != null) name += " to " + State(site["to"]);
                    var siteRow=Row(projects);
                    siteRow.style.flexWrap=Wrap.NoWrap;
                    siteRow.style.marginBottom=2;
                    siteRow.style.backgroundColor=(Color)new Color32(23,42,49,255);
                    Text(siteRow,(++ordinal).ToString(),12,true).style.width=23;
                    if(desktop!=null)CampaignScreen.QueueArt(siteRow,(string)site["type"]);
                    var cost = site["cost"];
                    var samples = site["weeklyWork"] as JArray;
                    double? weeksLeft = ProjectForecast((double?)site["workLeft"] ?? (double?)site["left"] ?? 0,
                        (double?)site["got"] ?? 0, samples);
                    string pace = weeksLeft.HasValue ? $"{weeksLeft:0} weeks at the recent pace ({samples?.Count ?? 1} wk)" :
                        (bool)site["waiting"] ? "Waiting for points" : "No completion estimate";
                    var details=new VisualElement();
                    bool expanded=(bool)site["stalled"];
                    details.style.display=expanded?DisplayStyle.Flex:DisplayStyle.None;
                    projects.Add(details);
                    var main=new VisualElement();
                    main.style.flexGrow=1;main.style.flexBasis=0;siteRow.Add(main);
                    var title=Click(main,name,()=>{
                        expanded=!expanded;
                        details.style.display=expanded?DisplayStyle.Flex:DisplayStyle.None;
                    });
                    title.text="";
                    title.style.marginTop=title.style.marginBottom=0;
                    title.style.paddingLeft=title.style.paddingRight=0;
                    title.style.overflow=Overflow.Hidden;
                    title.style.backgroundColor=(Color)new Color32(17,29,33,255);
                    title.style.unityBackgroundImageTintColor=new Color(.45f,.48f,.52f);
                    title.tooltip=((bool)site["public"]?"Government":"Private")+" · "+pace+" · Click for spending and materials";
                    if ((double?)site["work"] is double progress) {
                        var bar=new VisualElement{pickingMode=PickingMode.Ignore};
                        bar.style.position=Position.Absolute;
                        bar.style.left=bar.style.top=bar.style.bottom=0;
                        bar.style.width=Length.Percent(Mathf.Clamp01((float)progress)*100);
                        bar.style.backgroundColor=(Color)new Color32(37,90,101,255);
                        bar.style.borderRightWidth=1;
                        bar.style.borderRightColor=(Color)new Color32(122,174,176,255);
                        title.Add(bar);
                        title.tooltip+=$" · {progress:P1} complete";
                    }
                    var label=Text(title,name,13,true);
                    label.style.marginLeft=4;
                    label.style.marginTop=label.style.marginBottom=1;
                    label.style.alignSelf=Align.Stretch;
                    label.style.unityTextAlign=TextAnchor.MiddleLeft;
                    label.pickingMode=PickingMode.Ignore;
                    var timing=Text(siteRow,((bool)site["public"]?"Govt":"Private")+"\n"+(weeksLeft.HasValue?$"{weeksLeft:0} wk":"Waiting"),12,true);
                    timing.style.width=55;timing.tooltip=pace;
                    Text(details,pace,13,true);
                    Text(details, $"Points this week {site["got"]:N1} · Paid £{cost["paid"]:N2} · Remaining estimate £{cost["left"]:N2}", 16);
                    var needs = site["needs"].Concat(site["shortages"]).Select(Good).Distinct().ToArray();
                    if (needs.Length > 0) Text(details, "Materials needed · " + string.Join(", ", needs), 16);
                    if ((bool)site["stalled"]) Text(details, $"Stalled for {site["stuck"]} weeks", 16, true);
                    if (!(site["cancel"] is JObject order)) continue;
                    var actions = Row(details);
                    void Cancel(bool all)
                    {
                        string what = all ? "all government levels of " : "one project for ";
                        Confirm("Stop " + what + name + "? Only unspent cash returns to the treasury.", () =>
                            Send("state_site_cancel", new { site = (int)order["site"], started = (int)order["started"],
                                state = (string)order["state"], type = (string)order["type"], all }));
                    }
                    if(desktop!=null) CampaignScreen.QueueSeal(siteRow,"close","Cancel project",()=>Cancel(false));
                    else Click(actions, "Cancel project", () => Cancel(false));
                    if ((int?)order["levels"] > 1) Click(actions, $"Cancel all {order["levels"]} levels", () => Cancel(true));
                }
            }
            foreach(var option in new[]{"All projects","Government","Private"})
            {
                int category=tabs.childCount;
                Click(tabs,option,()=>ShowProjects(category)).style.flexGrow=1;
            }
            body.Add(projects);
            ShowProjects(0);
        }

        static Label Text(VisualElement parent, string text, int size = 17, bool gold = false)
        {
            var label = new Label(text) { enableRichText = false };
            label.style.fontSize = Math.Min(17,size>15?size-2:size);
            label.style.whiteSpace = WhiteSpace.Normal;
            label.style.color = gold ? Gold : Cream;
            label.style.marginTop = label.style.marginBottom = 3;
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
            CampaignScreen.QueueStyle(button);
            button.style.fontSize = 13;
            button.style.minHeight = 27;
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
