using System;
using System.Linq;
using Newtonsoft.Json.Linq;
using UnityEngine;
using UnityEngine.UIElements;

namespace Ledger.Player
{
    public sealed partial class CampaignScreen
    {
        sealed class SocietyMemory
        {
            public int tab;
            public readonly System.Collections.Generic.HashSet<string> open=new System.Collections.Generic.HashSet<string>();
        }

        static void SocietyHeading(VisualElement parent, string icon, string title)
        {
            var header = WelcomeLine(parent,icon,19);
            header.style.backgroundColor = (Color)new Color32(49,71,90,255);
            header.style.paddingLeft = 7;
            header.style.marginTop = 4;
            header.style.borderBottomWidth = 1;
            header.style.borderBottomColor = (Color)new Color32(125,97,40,255);
            Text(header,title,14,true).style.flexShrink = 1;
        }

        static VisualElement SocietyBand(VisualElement parent, double fraction, Color colour, double right = 0)
        {
            var track = new VisualElement();
            track.style.flexDirection = FlexDirection.Row;
            track.style.justifyContent = Justify.SpaceBetween;
            track.style.backgroundColor = (Color)new Color32(26,28,24,255);
            track.style.height = 6;
            track.style.marginBottom = 4;
            parent.Add(track);
            void Fill(double share,Color tint)
            {
                var mark = new VisualElement();
                mark.style.width = Length.Percent(Mathf.Clamp01((float)share)*100);
                mark.style.backgroundColor = tint;
                track.Add(mark);
            }
            Fill(fraction,colour);
            if (right > 0) Fill(right,new Color32(134,196,110,255));
            return track;
        }

        static void SocietyTabs(VisualElement parent,string[] names,Action<VisualElement,int> draw)
        {
            var row = Row(parent);
            row.style.marginBottom = 2;
            var body = new VisualElement();
            parent.Add(body);
            var memory=ReportMemory<SocietyMemory>(parent);
            var tabs = new Button[names.Length];
            void SelectTab(int index)
            {
                for (int i=0;i<tabs.Length;i++)
                {
                    tabs[i].style.borderBottomWidth = i==index ? 3 : 1;
                    tabs[i].style.borderBottomColor = i==index ? (Color)new Color32(216,184,102,255) : (Color)new Color32(93,104,115,255);
                }
                memory.tab=index;
                body.Clear();
                draw(body,index);
                Decorate(body);
            }
            for (int i=0;i<names.Length;i++)
            {
                int index=i;
                var tab = tabs[i] = Control(row,names[i],()=>SelectTab(index));
                tab.style.flexGrow = 1;
                tab.style.paddingLeft = tab.style.paddingRight = 4;
                tab.style.fontSize = 13;
                tab.style.marginRight = 2;
            }
            SelectTab(memory.tab);
        }

        void Society(string route, JObject view)
        {
            var panel = Panel();
            if (!(view["society"] is JObject data))
            {
                Text(panel, "No government has been formed in this scenario.");
                return;
            }
            if (route=="radicals") { AllegiancePanel(panel,data,(int?)view["initialTab"]??0); return; }
            var expanded=ReportMemory<SocietyMemory>(panel).open;
            void GroupCard(VisualElement parent,JToken g,bool compact)
            {
                var row = WelcomeLine(parent,"ig-"+g["id"],compact ? 30 : 42);
                var detail = new VisualElement();
                detail.style.flexGrow = detail.style.flexShrink = 1;
                detail.style.minWidth = 0;
                row.Add(detail);
                string title = $"{g["name"]}    ·    {(double)g["clout"]:P1} clout";
                Text(detail,title,14,true).style.marginBottom = 0;
                Text(detail,$"{g["role"]}    ·    {g["mood"]}    ·    Approval {(double)g["approval"]:+0.0;-0.0;0}",12);
                SocietyBand(detail,(double)g["clout"],new Color32(216,184,102,255));
                if (compact) return;
                string groupKey=(string)g["id"];
                var fold = new Foldout { text="Backers and preferred laws", value=expanded.Contains(groupKey) };
                fold.RegisterValueChangedCallback(e=>{if(e.newValue)expanded.Add(groupKey);else expanded.Remove(groupKey);});
                parent.Add(fold);
                fold.style.color = (Color)new Color32(236,228,207,255);
                if (!string.IsNullOrEmpty((string)g["backers"])) Text(fold,(string)g["backers"],13);
                Text(fold,g["wants"].Any() ? "Favours "+string.Join(", ",g["wants"].Values<string>()) :
                    "No preferred changes to current laws.",13);
                Control(fold,"Enact a Law",()=>Open("laws"));
            }
            var groups = data["groups"].OrderByDescending(x=>(double)x["clout"]).ToList();
            if (route=="oligs")
            {
                SocietyHeading(panel,"ui-ic-ig","Interest Groups by clout");
                foreach (var g in groups) GroupCard(panel,g,true);
                Control(panel,"Government",()=>Navigate("interests"));
                return;
            }
            var links = Row(panel);
            WelcomeAction(links,"ui-rail-laws","Enact a Law",()=>Open("laws"));
            WelcomeAction(links,"ui-ic-people","Radicals",()=>Navigate("radicals"));
            SocietyTabs(panel,new[]{"Government","Opposition","Reform"},(body,index)=>
            {
                if (index==2) { CabinetPanel(body,data,view,true); return; }
                bool government=index==0;
                if (government) CabinetPanel(body,data,view,false);
                SocietyHeading(body,government ? "ui-ic-crown" : "ui-ic-warning",government ? "Government" : "Opposition");
                Text(body,government ? "Only governing parties and independents vote on laws. Movements can still influence the outcome." :
                    "Opposition groups have no law vote. They can still win elections, join movements and react to laws.",13);
                var selected = groups.Where(x=>government ? ((string)x["role"]=="Government" || (string)x["role"]=="Ruling") : (string)x["role"]=="Opposition");
                if (!selected.Any()) Text(body,government ? "No governing groups." : "No group opposes you.",13);
                foreach (var bloc in selected.GroupBy(x=>(string)x["party"]))
                {
                    SocietyHeading(body,"ui-ic-flag",bloc.Key==null ? "Independent" :
                        $"{bloc.Key} Party    ·    {bloc.Sum(x=>(double)x["votes"]):P1} votes");
                    foreach (var g in bloc) GroupCard(body,g,false);
                }
                if (government) return;
                var marginal=groups.Where(x=>(string)x["role"]=="Marginal").ToList();
                if (marginal.Count==0) return;
                SocietyHeading(body,"ui-ic-warning",$"Marginalized Interest Groups ({marginal.Count})");
                Text(body,"Cannot back an enactment.",13);
                foreach (var g in marginal) GroupCard(body,g,false);
            });
        }
        void CabinetPanel(VisualElement panel, JObject data, JObject view, bool reform)
        {
            int week = (int)view["week"], election = (int)data["election"], free = (int)data["freeUntil"];
            Text(panel, (election < 0 ? "No election scheduled" : $"Election in {election-week} weeks") +
                (free > week ? $"    ·    Free reform for {free-week} weeks" : ""), 16);
            void Breakdown(VisualElement parent, JToken c)
            {
                Text(parent, $"{c["score"]} / 100    ·    {c["level"]}", 18, true);
                SocietyBand(parent,(double)c["score"]/100,new Color32(216,184,102,255));
                Text(parent,(string)c["names"],14);
                Text(parent, string.Join("    ·    ", ((JObject)c["parts"]).Properties().Where(x => (double)x.Value != 0)
                    .Select(x => $"{(x.Name=="head" ? "Head of state" : x.Name)} {(double)x.Value:+0.0;-0.0;0}")), 15);
                if (c["conflicts"].Any()) Text(parent, "Disagreements over " + string.Join(", ", c["conflicts"].Values<string>()), 15);
            }
            SocietyHeading(panel,"ui-ic-scales","Legitimacy");
            Breakdown(panel, data["current"]);
            if (!reform) return;
            var options = data["options"].ToList();
            if (options.Count == 0) { Text(panel, "No other eligible coalition."); return; }
            var preview = new VisualElement();
            void SelectOption(int index)
            {
                preview.Clear();
                var c = options[index];
                Breakdown(preview, c);
                Text(preview, $"{(double)c["cost"]:P2} of the population exposed to radicalisation.");
                bool warn = (int)c["score"] < 25;
                if (warn) Text(preview, "Illegitimate government. Passing laws may require a political movement.", 16, true);
                var apply = Control(preview, "Reform government", () =>
                {
                    try
                    {
                        session.Issue(new JObject { ["kind"]="reform_government", ["nation"]=view["nation"],
                            ["args"]=new JObject { ["mask"]=c["mask"], ["confirmed"]=warn } });
                        pending = "Government reform queued. Check the result after settlement.";
                        Desk();
                    }
                    catch (Exception error) { Text(preview, error.Message); }
                });
                if(warn)apply.tooltip="This government will be illegitimate. Passing laws may require a political movement.";
                apply.SetEnabled(!session.Ended);
                Decorate(preview);
            }
            SocietyHeading(panel,"ui-ic-crown","Proposed government");
            Choice(panel, "Compare eligible coalitions", options.Select((x,i) => $"{i+1}.    Legitimacy {x["score"]}    ·    {(double)x["cost"]:P2} at risk").ToArray(), 0, SelectOption);
            panel.Add(preview);
            SelectOption(0);
        }

        void AllegianceActions(VisualElement parent,params string[] labels)
        {
            if(labels.Length==0)return;
            var links=ReportLine(parent);
            links.style.flexWrap=Wrap.Wrap;
            foreach(string label in labels){
                (string icon,string hint,Action follow) action=label switch {
                    "Taxes"=>("ui-ic-coin","Review tax rates in the budget",()=>Open("budget")),
                    "Works programme"=>("ui-ic-worker","Public works employ the jobless",()=>Open("budget")),
                    "Politics"=>("ui-ic-ig","Interest groups and their demands",()=>Navigate("interests")),
                    "Government"=>("ui-ic-ig","Review the coalition and its legitimacy",()=>Navigate("interests")),
                    "Movements"=>("ui-ic-ig","Review demands and the laws each movement supports",()=>Open("laws","movements")),
                    "Wages"=>("ui-ic-worker","Compare wages between professions",()=>Open("workforce")),
                    "Population"=>("ui-ic-people","Inspect living standards and migration",()=>Open("population")),
                    "Prices"=>("ui-nav-market","Dear goods lower the standard of living",()=>Open("markets")),
                    "Food security"=>("g-grain","Who is starving and the relief you can order",()=>FoodScope("own")),
                    "Build"=>("ui-ic-crane","New buildings hire the jobless",()=>Plan(null)),
                    _=>throw new ArgumentOutOfRangeException(nameof(label),label,"Unknown allegiance action")
                };
                // A Button containing an image no longer measures its own text.
                // Let the row measure both children, keeping the whole pair clickable.
                var link=ReportLink(links,"",action.follow);
                link.name=label;
                link.tooltip=action.hint;
                link.style.flexDirection=FlexDirection.Row;
                link.style.alignItems=Align.Center;
                link.style.justifyContent=Justify.Center;
                link.style.flexShrink=0;
                link.style.flexGrow=1;
                Art(link,action.icon,16,16).style.marginRight=4;
                ReportCopy(link,label,13).style.whiteSpace=WhiteSpace.NoWrap;
            }
        }

        sealed class AllegianceView
        {
            public readonly ListSort.State turmoilOrder=new ListSort.State();
            public readonly ListSort.State radOrder=new ListSort.State();
            public readonly ListSort.State loyOrder=new ListSort.State();
            public readonly ListSort.State weekOrder=new ListSort.State();
            public int tab;
            public readonly System.Collections.Generic.HashSet<string> opened=new System.Collections.Generic.HashSet<string>();
            public readonly string[] keys=new string[5];
            public readonly bool[] descending=new bool[5];
        }

        AllegianceView allegianceView;
        int restoreAllegianceVersion=-1;

        // Each frame owns its own state, including when another Radicals visit
        // intervenes. A superseding navigation must not inherit a stale request.
        Action AllegianceReopen()
        {
            var saved=allegianceView;
            return ()=>{
                allegianceView=saved;
                restoreAllegianceVersion=navigationVersion+1;
                Navigate("radicals",null,saved.tab);
            };
        }

        void AllegiancePanel(VisualElement panel,JObject data,int initialTab)
        {
            var stateView=restoreAllegianceVersion==navigationVersion && allegianceView!=null
                ? allegianceView : new AllegianceView{tab=Mathf.Clamp(initialTab,0,4)};
            restoreAllegianceVersion=-1;
            allegianceView=stateView;
            if((bool?)data["ready"]==false){
                ReportCopy(panel,"Radicals and loyalists are not tracked in this game.");
                return;
            }
            var total=data["total"];
            double people=(double)total["people"],rad=(double)total["rad"],loy=(double)total["loy"];
            double neutral=Math.Max(0,people-rad-loy);
            var causes=((JObject)data["causes"]).Properties().ToList();
            double dr=causes.Sum(c=>(double)c.Value["rad"]),dl=causes.Sum(c=>(double)c.Value["loy"]);
            string Portion(double x)=>people>0?ReportRate(x/people):"—";
            string Signed(double x)=>(x>=0?"+":"−")+ReportHeads(Math.Abs(x));
            var hero=ReportLine(panel,50);
            hero.style.backgroundImage=Binding("summary");
            hero.style.paddingLeft=10;
            hero.tooltip=$"People who oppose the government. At {data["threshold"]}% radicals a state wastes taxes, builds more slowly and attracts fewer migrants.";
            Art(hero,"ui-unrest",33,33).style.marginRight=4;
            ReportCopy(hero,ReportHeads(rad),25,true).style.color=BarGold;
            ReportCopy(hero," radicals · "+Portion(rad)+" of your people",14);
            var metrics=ReportLine(panel,66);
            metrics.style.justifyContent=Justify.SpaceBetween;
            void Tile(string icon,string value,string label,Color tint){
                var card=new VisualElement();metrics.Add(card);
                card.tooltip=label.StartsWith("neutral")?"Neither radical nor loyal":
                    label.StartsWith("loyalists ·")?"People who back the government":
                    label=="radicals last month"?"Change in radicals over the last month, by cause in the Overview tab":
                    "Change in loyalists over the last month";
                card.style.width=Length.Percent(24.4f);
                card.style.height=59;
                card.style.backgroundImage=Binding("summary");
                card.style.justifyContent=Justify.Center;
                card.style.borderTopColor=tint;
                card.style.borderTopWidth=1;
                var top=ReportLine(card,23);top.style.justifyContent=Justify.Center;
                Art(top,icon,17,17).style.marginRight=3;
                ReportCopy(top,value,15,true).style.color=tint;
                ReportCopy(card,label,11).style.color=MutedInk;
            }
            Tile("ui-unrest",Signed(dr),"radicals last month",dr>0?BarRed:dr<0?BarGreen:Paper);
            Tile("ui-ic-crown",ReportHeads(loy),"loyalists · "+Portion(loy),Paper);
            Tile("ui-ic-crown",Signed(dl),"loyalists last month",dl>0?BarGreen:dl<0?BarRed:Paper);
            Tile("ui-ic-people",ReportHeads(neutral),"neutral · "+Portion(neutral),Paper);
            var tabs=ReportLine(panel,34);
            var body=new VisualElement();panel.Add(body);
            int tab=stateView.tab;
            var opened=stateView.opened;
            var keys=stateView.keys;
            var descending=stateView.descending;
            void Toggle(string key){
                if(!opened.Add(key))opened.Remove(key);
                Draw();
            }
            bool Section(string icon,string title,string amount=""){
                var line=ReportStrip(body,(opened.Contains(title)?"›   ":"▼   ")+title,icon);
                var value=ReportCopy(line,amount,14,true);
                value.style.flexGrow=1;value.style.unityTextAlign=TextAnchor.MiddleRight;
                value.style.marginRight=8;
                string tip=title switch {
                    "Radicals last month"=>"What turned people radical last month, and what calmed them. Open a cause for its lever.",
                    "States in turmoil"=>$"A state is in turmoil once its radicals pass {data["threshold"]}% of its people. Penalties grow at 50% and 75%.",
                    _=>title
                };
                BarAction(line,tip,()=>Toggle(title));
                return !opened.Contains(title);
            }
            VisualElement Pair(string label,string value){
                var line=ReportLine(body);
                line.style.minHeight=25;
                var title=ReportCopy(line,label,13,true);
                title.style.unityTextAlign=TextAnchor.MiddleLeft;
                title.style.maxWidth=Length.Percent(44);
                var right=ReportCopy(line,value,13);
                right.style.flexGrow=right.style.flexShrink=1;right.style.unityTextAlign=TextAnchor.MiddleRight;
                return line;
            }
            void Effects(JToken state){
                if(!(state["effects"] is JArray effects)||effects.Count==0)return;
                string level=new[]{"","In turmoil","In high turmoil","In extreme turmoil"}[(int)state["step"]];
                var chip=Pair(level,$"{(double)state["turmoil"]:0}%");
                chip.style.backgroundImage=Binding("upper");
                foreach(var effect in effects){
                    var line=ReportLine(body,23);
                    Art(line,"ui-ic-"+effect["icon"],16,16);
                    ReportCopy(line,(string)effect["label"]);
                    var penalty=ReportCopy(line,(string)effect["value"],13,true);
                    penalty.style.flexGrow=1;
                    penalty.style.color=BarRed;
                    penalty.style.unityTextAlign=TextAnchor.MiddleRight;
                }
            }
            void Quiet(string message,bool check=true){
                var row=ReportLine(body);
                row.style.minHeight=40;
                row.style.justifyContent=Justify.Center;
                if(check)Art(row,"ui-ic-check",16,16).style.marginRight=4;
                var note=ReportCopy(row,message);
                note.style.flexShrink=1;
                note.style.color=MutedInk;
            }
            var turmoilOrder=new ListSort(stateView.turmoilOrder);
            var radOrder=new ListSort(stateView.radOrder);
            var loyOrder=new ListSort(stateView.loyOrder);
            var weekOrder=new ListSort(stateView.weekOrder);
            void Overview(){
                if((int?)data["points"] is int points){
                    double gain=(double)data["gain"];
                    Pair("Legitimacy "+points+"/100",gain==0?"No monthly effect":$"{Math.Abs(gain)*100:0.00}% of members toward {(gain>0?"loyalty":"radicalism")} monthly");
                    if((int?)data["delta"] is int delta)Pair(data["pressure"]+" tax pressure",$"{delta:+0;-0;0} legitimacy").tooltip="The highest equivalent band among active taxes sets pressure.";
                    AllegianceActions(body,"Government","Taxes","Movements");
                }
                if(Section("ui-unrest","Radicals last month",Signed(dr)))Changes("rad");
                if(Section("ui-ic-crown","Loyalists last month",Signed(dl)))Changes("loy");
                var hot=data["states"].Where(x=>(int)x["step"]>0).OrderByDescending(x=>(double)x["turmoil"]).ToList();
                if(Section("ui-ic-warning","States in turmoil",hot.Count>0?hot.Count.ToString():"")){
                    if(hot.Count==0)Quiet($"No state is in turmoil (radicals under {data["threshold"]}% everywhere).");
                    if(hot.Count>1)turmoilOrder.Strip(body,Draw,("name","State",false),("turmoil","Turmoil",true));
                    foreach(var state in turmoilOrder.Apply(hot, (x,k)=>(string)x[k], (x,k)=>(double?)x[k]??double.NaN)){
                        ReportLink(body,(string)state["name"],()=>Navigate("state",(string)state["id"]));
                        Effects(state);
                    }
                }
            }
            void Changes(string side){
                bool red=side=="rad";
                var entries=causes.Where(x=>Math.Abs((double)x.Value[side])>=.0005).OrderByDescending(x=>(double)x.Value[side]).ToList();
                if(entries.Count==0){
                    Quiet(red?"No one turned radical last month.":"No change among loyalists last month.",red);
                }
                var causeOrder=red?radOrder:loyOrder;
                if(entries.Count>1)causeOrder.Strip(body,Draw,("name","Cause",false),("change","Change",true));
                foreach(var cause in causeOrder.Apply(entries,(x,k)=>ChangeDescription(x.Name,red).Item2,(x,k)=>(double)x.Value[side])){
                    string key=side+cause.Name;
                    double change=(double)cause.Value[side];
                    var (icon,name,help,actions)=ChangeDescription(cause.Name,red);
                    var line=ReportLine(body);line.style.minHeight=33;line.style.backgroundImage=Binding("purchase");
                    ReportCopy(line,opened.Contains(key)?" ▼ ":" › ",15,true).style.color=BarGold;
                    Art(line,icon,17,17);
                    ReportCopy(line,name,13,true).style.flexShrink=1;
                    var value=ReportCopy(line,Signed(change),13,true);
                    value.style.flexGrow=1;value.style.flexShrink=0;value.style.unityTextAlign=TextAnchor.MiddleRight;
                    value.style.color=(change>0)==red?BarRed:BarGreen;
                    BarAction(line,help,()=>Toggle(key));
                    if(opened.Contains(key)){
                        ReportCopy(body,help);
                        if(!red||change>0)AllegianceActions(body,actions);
                    }
                }
            }
            void History(){
                var weeks=data["history"].ToArray();
                if(weeks.Length<2){ReportCopy(body,"History starts after the first week.");return;}
                var first=weeks.First();var last=weeks.Last();
                ReportCopy(body,$"Change over {(int)last["week"]-(int)first["week"]} weeks",14,true);
                Pair("Radicals",Signed((double)last["rad"]-(double)first["rad"]));
                Pair("Loyalists",Signed((double)last["loy"]-(double)first["loy"]));
                if(Section("ui-ic-timer","Weekly totals")){
                    weekOrder.Strip(body,Draw,("week","Week",true),("rad","Radicals",true),("loy","Loyalists",true));
                    foreach(var x in weekOrder.Apply(weeks.Reverse(),null,(x,k)=>(double)x[k]))Pair("Week "+x["week"],ReportHeads(x["rad"])+" radicals       "+ReportHeads(x["loy"])+" loyalists");
                }
            }
            void Groups(){
                string group=new[]{"","professions","groups","states"}[tab];
                var rows=data[group].Where(x=>tab==3||(double)x["people"]>0);
                if(!rows.Any()){ReportCopy(body,tab==2?"Interest group leanings are not known yet.":"No data yet.");return;}
                var header=ReportLine(body,31);
                foreach(var (key,title,width) in new[]{("name",tab==1?"Profession":tab==2?"Interest group":"State",43),("rad","Radicals",20),("share","Share",16),("loy","Loyalists",21)}){
                    var cell=ReportLine(header,30);
                    cell.style.width=Length.Percent(width);
                    cell.style.justifyContent=Justify.Center;
                    ReportCopy(cell,title+(keys[tab]==key?(descending[tab]?" ↓":" ↑"):""),12,true).style.color=BarGold;
                    string hint=key=="share"?"Radicals as a share of these people":title;
                    hint+=keys[tab]!=key?" (click to sort)":descending[tab]?" (sorted high to low, click to flip)":" (sorted low to high, click to flip)";
                    BarAction(cell,hint,()=>{
                        bool first=key!="name";
                        if(keys[tab]!=key){ keys[tab]=key; descending[tab]=first; }
                        else if(descending[tab]==first)descending[tab]=!first;
                        else keys[tab]=null;
                        Draw();
                    });
                }
                double Fraction(JToken x)=>(double)x["people"]>0?(double)x["rad"]/(double)x["people"]:0;
                string sort=keys[tab];
                if(sort=="name")rows=descending[tab]?rows.OrderByDescending(x=>(string)x["name"]):rows.OrderBy(x=>(string)x["name"]);
                else if(sort!=null){
                    double Value(JToken x)=>sort=="share"?Fraction(x):(double)x[sort];
                    rows=descending[tab]?rows.OrderByDescending(Value):rows.OrderBy(Value);
                }
                foreach(var x in rows){
                    string id=(string)x["id"],key=group+":"+id;
                    double r=Fraction(x),l=(double)x["people"]>0?(double)x["loy"]/(double)x["people"]:0;
                    var row=ReportLine(body);row.style.minHeight=28;row.style.marginBottom=1;
                    row.style.backgroundImage=Binding("purchase");
                    var name=ReportLine(row);name.style.width=Length.Percent(43);
                    ReportCopy(name,opened.Contains(key)?" ▼ ":" › ",15,true).style.color=BarGold;
                    Art(name,tab==2?"ig-"+id:tab==1?"pf-"+id:(int)x["step"]>0?"ui-ic-warning":"ui-nav-state",22,22);
                    var label=ReportCopy(name,(string)x["name"],13,true);
                    label.style.flexShrink=1;
                    if(tab==3){
                        label.pickingMode=PickingMode.Position;
                        label.style.borderBottomWidth=.65f;
                        label.style.borderBottomColor=BarGold;
                        BarAction(label,"Open "+x["name"],()=>Navigate("state",id));
                    }
                    var amount=ReportCopy(row,ReportHeads(x["rad"]),13);
                    amount.style.width=Length.Percent(20);
                    if(100*r>=(double)data["threshold"])amount.style.color=BarRed;
                    ReportCopy(row,ReportRate(r)).style.width=Length.Percent(16);
                    ReportCopy(row,ReportHeads(x["loy"])).style.width=Length.Percent(21);
                    BarAction(row,(string)x["name"],()=>Toggle(key));
                    if(!opened.Contains(key))continue;
                    SocietyBand(body,r,BarRed,l).tooltip=$"Radicals {ReportRate(r)} · Neutral {ReportRate(Math.Max(0,1-r-l))} · Loyalists {ReportRate(l)}";
                    Pair("People",ReportHeads(x["people"]));
                    Pair("Radicals",ReportHeads(x["rad"])+" ("+ReportRate(r)+")");
                    Pair("Loyalists",ReportHeads(x["loy"])+" ("+ReportRate(l)+")");
                    if(tab==1&&(bool)data["hasExpected"]){
                        Pair("Standard of living",((double)x["actual"]/(double)x["people"]).ToString("0.00"));
                        Pair("Expected last month",((double)x["expected"]/(double)x["people"]).ToString("0.00"));
                        AllegianceActions(body,"Wages","Taxes");
                    }
                    if(tab==3){
                        Effects(x);
                        var links=ReportLine(body);
                        ReportLink(links,"Open state",()=>Navigate("state",id));
                        ReportLink(links,"Local markets",()=>Open("markets",id));
                    }
                }
            }
            void Draw(){
                tabs.Clear();body.Clear();
                foreach(int i in new[]{0,1,2,3,4}){
                    var button=ReportLink(tabs,new[]{"Overview","Professions","Interest Groups","States","History"}[i],()=>{stateView.tab=tab=i;Draw();});
                    button.style.flexGrow=1;button.style.fontSize=12;
                    ReportTab(button,i==tab);
                }
                if(tab==0)Overview();else if(tab==4)History();else Groups();
            }
            Draw();
        }


        static (string icon,string name,string help,string[] actions) ChangeDescription(string key,bool red)
        {
            switch ((red,key))
            {
                case (true,"sol_fall"): return ("ui-ic-coin","Standard of living fell",
                    "People whose standard of living fell since last month turn radical (3% per point; peasants 1%).",new[]{"Population","Wages"});
                case (true,"below_expected"): return ("ui-ic-basket","Below the standard they expect",
                    "Expectations depend on social class, literacy, subsistence work and taxes. Each point short adds 0.3% a month, up to 7.5% per point.",new[]{"Taxes","Prices"});
                case (true,"hunger"): return ("g-grain","Hunger",
                    "Below 40% food security after health and welfare benefits, hunger can radicalise up to 75% of a group.",new[]{"Food security"});
                case (true,"fired"): return ("ui-ic-worker","Lost their jobs",
                    "10% of the people laid off turn radical once.",new[]{"Build","Works programme"});
                case (true,"events"): return ("ui-ic-scroll","Events",
                    "Petitions, bank failures, lockouts and other events this month.",new[]{"Politics"});
                case (true,"cooled"): return ("ui-ic-coin","Calmed (life got better, good news)",
                    "Radicals who turned neutral again.",Array.Empty<string>());
                case (true,"diluted"): return ("ui-ic-people","Migration and deaths",
                    "Net change as people arrive, leave or die. Newborns start neutral.",new[]{"Population"});
                case (true,"legitimacy"): return ("ui-ic-crown","Low legitimacy",
                    "Below 50 legitimacy, interest group members move toward radicalism.",new[]{"Government","Taxes"});
                case (true,"movements"): return ("ui-ic-ig","Political movements",
                    "Movements above 50% activism can radicalise supporters.",new[]{"Movements"});
                case (true,"moves"): return ("ui-ic-worker","Worse off after moving",
                    "People whose living standard fell after changing profession or state.",new[]{"Wages"});
                case (true,"revolution"): return ("ui-unrest","Revolution",
                    "Radicals who became neutral as a revolution began or ended.",new[]{"Government"});
                case (false,"sol_rise"): return ("ui-ic-coin","Standard of living rose",
                    "People whose standard of living rose since last month turn loyal.",Array.Empty<string>());
                case (false,"events"): return ("ui-ic-scroll","Events",
                    "Concessions, patronage and other events this month.",Array.Empty<string>());
                case (false,"turned"): return ("ui-unrest","Turned neutral (radical push)",
                    "A push toward radical first turns loyalists neutral.",Array.Empty<string>());
                case (false,"diluted"): return ("ui-ic-people","Migration and deaths",
                    "Net change as people arrive, leave or die. Newborns start neutral.",new[]{"Population"});
                case (false,"legitimacy"): return ("ui-ic-crown","High legitimacy",
                    "From 75 legitimacy, interest group members move toward loyalty.",new[]{"Government"});
                case (false,"movements"): return ("ui-ic-ig","Demands met",
                    "Supporters of a movement that welcomed a new law became loyal.",new[]{"Movements"});
                case (false,"moves"): return ("ui-ic-worker","Better off after moving",
                    "People whose living standard rose after changing profession or state.",new[]{"Wages"});
                default: return ("ui-ic-scroll",key,"",Array.Empty<string>());
            }
        }
    }
}
