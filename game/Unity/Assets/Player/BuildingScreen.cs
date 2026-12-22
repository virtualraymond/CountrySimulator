using System;
using System.Collections.Generic;
using System.Linq;
using Ledger.Simulation;
using Newtonsoft.Json.Linq;
using UnityEngine;
using UnityEngine.UIElements;

namespace Ledger.Player
{
    public sealed partial class CampaignScreen
    {
        internal static Texture MethodPainting(string key)=>Painting(key);

        // An order for a building without a finished level has no building record yet.
        // Re-read both desks on entry so a completed level always opens the operating site.
        internal void OpenBuildingProject(string type,string sid)
        {
            ReadReport("buildings",buildings=>{
                var existing=buildings["buildings"].FirstOrDefault(x=>(string)x["type"]==type&&
                    (string)setup.Tables["states"][(int)x["state"]]["id"]==sid&&(double?)x["levels"]>0);
                if(existing!=null){OpenSite(buildings,(string)existing["id"]);return;}
                ReadReport("construction",view=>{
                    ProjectSheet(Panel(),view,type,sid,buildings["states"].Values<string>().Contains(sid));
                    Frame("site",()=>OpenBuildingProject(type,sid),type+"|"+sid);
                });
            });
        }

        void ProjectSheet(ScrollView page,JObject view,string type,string sid,bool own,string notice="")
        {
            page.Clear();
            page.style.paddingLeft=page.style.paddingRight=6;
            string Name(string group,string key)=>(string)setup.Tables.Find(group,key)?["name"]??key;
            string title=Name("buildings",type),state=Name("states",sid);
            bool Match(JToken x)=>(string)x["type"]==type&&(string)x["state"]==sid;
            var q=view["construction"] as JObject;
            if(q==null){Text(page,"Construction data is unavailable.");return;}
            var activeSites=q["sites"].OfType<JObject>().ToList();
            var queue=q["queue"].OfType<JObject>().ToList();
            PendingConstruction(activeSites,queue,(string)view["nation"]);
            var sites=activeSites.Where(Match).ToArray();
            var pendingOrders=queue.Select((order,index)=>(order,index)).Where(x=>Match(x.order)).ToArray();
            double levels=sites.Concat(pendingOrders.Select(x=>x.order)).Sum(x=>(double?)x["size"]??0);
            Button ActionButton(VisualElement parent,string caption,Action act)
            {
                var button=Control(parent,caption,act);
                Enamel(button);
                button.style.flexBasis=0;button.style.flexGrow=1;button.style.minWidth=0;
                button.style.paddingLeft=button.style.paddingRight=2;
                button.style.marginRight=2;button.style.fontSize=13;
                button.style.whiteSpace=WhiteSpace.Normal;
                return button;
            }
            void BandTitle(string caption)
            {
                var line=Row(page);
                line.style.marginBottom=1;
                line.style.backgroundImage=Lacquer();
                line.style.borderBottomWidth=1;line.style.borderBottomColor=Brass;
                Text(line,caption,16,true).style.marginLeft=6;
            }
            var hero=Row(page);
            var image=Art(hero,BuildingPaintingKey(type),78,78);
            image.style.opacity=.76f;Edge(image,Brass);
            var facts=new VisualElement();
            facts.style.flexBasis=0;facts.style.flexGrow=1;
            facts.style.marginLeft=7;hero.Add(facts);
            Text(facts,title,18,true);
            ActionButton(facts,"Building in "+state,()=>Navigate("state",sid,1)).style.flexBasis=32;
            var tabs=Row(page);
            foreach(var name in new[]{"Information","Workforce","Modifiers","History"})
            {
                var tab=ActionButton(tabs,name,()=>{});
                if(name!="Information"){tab.SetEnabled(false);tab.tooltip="Opens when the first level is finished.";}
            }
            var summary=Row(page);
            Art(summary,"ui-ic-crane",30,30);
            // Pending edits already hide cancelled rows. The last one may still await settlement.
            bool cancelling=levels<=0 && (q["sites"].Any(Match) || q["queue"].Any(Match));
            string status=levels>0
                ? (sites.Length>0?"Under construction":"Waiting in queue")+$" · 0 built + {levels:N0}"
                : cancelling?"Cancellation pending":"No construction planned";
            Text(summary,status,16,true).style.flexGrow=1;
            if(own)
            {
                Seal(summary,"action-choose-state","Choose the location and number of levels",27,()=>Plan(type,sid));
                RememberBuildRoom(q);
                BuildSeal(summary,type,sid,"Build another level",27);
            }
            var header=Row(page);
            Text(header,"Construction",16,true).style.flexGrow=1;
            ActionButton(header,"Open queue",()=>Open("construction"));
            if(levels<=0 && !cancelling)Text(page,$"No {title} is being built in {state} now.",14);
            var feedback=Text(page,cancelling?"Cancellation queued for weekly settlement.":notice,14,true);
            var orders=new VisualElement();page.Add(orders);
            if(own)WatchBuilds(orders,()=>ProjectSheet(page,view,type,sid,own));
            void IssueProject(string kind,object args)
            {
                if(session.Ended||orders.panel==null||!orders.enabledSelf)return;
                try
                {
                    IssueConstructionEdit(JObject.FromObject(new {kind,nation=(string)view["nation"],args}));
                }
                catch(Exception error){feedback.text="Order failed. "+error.Message;return;}
                ProjectSheet(page,view,type,sid,own,"Cancellation queued for weekly settlement.");
            }
            int cancellable=sites.Count(x=>x["cancel"] is JObject);
            var projectOrder=ReportOrder(page,"building-projects");
            if(pendingOrders.Length<2 && projectOrder.Key=="queue")projectOrder.Key=null;
            double MissingValue()=>projectOrder.Descending?double.NegativeInfinity:double.PositiveInfinity;
            var projects=new SortRows<(JObject site,string payer,string status,int? queueIndex)>(
                (x,key)=>key=="payer"?x.payer:x.status,
                (x,key)=>key switch {
                    "size"=>(double?)x.site["size"]??0,
                    "work"=>(double?)x.site["work"]??0,
                    "queue"=>x.queueIndex.HasValue?x.queueIndex.Value:MissingValue(),
                    _=>(double?)x.site["cost"]?[key]??MissingValue()
                },projectOrder);
            if(sites.Length+pendingOrders.Length>1)
            {
                projects.Strip(orders,("work","Progress",true),("size","Levels",true),("payer","Funding",false),("status","Status",false));
                if(pendingOrders.Length>1)
                    projects.Strip(orders,("paid","Paid",true),("week","Weekly",true),("left","Left",true),("queue","Queue #",true));
                else projects.Strip(orders,("paid","Paid",true),("week","Weekly",true),("left","Left",true));
            }
            foreach(var site in sites)
            {
                var cost=site["cost"] as JObject;
                bool government=(bool?)site["public"]==true;
                string payer=(string)cost?["payer"] switch
                {
                    "bank"=>"Bank · foreclosed","treasury"=>"Government treasury","owners"=>"Private owners",
                    _=>government?"Government treasury":"Private owners"
                };
                double work=Math.Max(0,Math.Min(1,(double?)site["work"]??0));
                var card=new VisualElement();
                orders.Add(card);
                var strip=Row(card);
                strip.style.backgroundColor=(Color)new Color32(22,29,31,255);
                strip.style.marginBottom=1;
                var fill=new VisualElement{pickingMode=PickingMode.Ignore};
                fill.style.position=Position.Absolute;
                fill.style.left=fill.style.top=fill.style.bottom=0;
                fill.style.width=Length.Percent((float)work*100);
                fill.style.backgroundColor=(Color)new Color32(43,92,101,255);
                strip.Add(fill);
                strip.tooltip="Progress on the first level. Each level is built separately.";
                Text(strip,$"{work:P0} built × {site["size"]}   ·   {payer}",14,true);
                var missing=site["shortages"].Any()?site["shortages"]:site["needs"];
                double? weeks=ConstructionScreen.ProjectForecast((double?)site["workLeft"]??(double?)site["left"]??0,
                    (double?)site["got"]??0,site["weeklyWork"] as JArray);
                string progress=(bool?)site["firstAllocation"]==true?"Waiting for the first weekly allocation of construction points.":
                    (bool?)site["waiting"]==true?"Earlier projects used all construction points":
                    missing.Any()?"Waiting for "+string.Join(", ",missing.Select(x=>Name("goods",(string)x))):
                    (bool?)site["stalled"]==true?"Stalled · work has stopped":
                    (weeks.HasValue?$"About {weeks:N0} weeks left":"Under way")+
                    ((double?)site["got"] is double assignedPoints?$" · {assignedPoints:N1} points this week":"");
                projects.Add((site,payer,progress,null),card);
                Text(card,progress,14);
                if(cost!=null)Text(card,$"£{(double?)cost["paid"]:N2} paid · £{(double?)cost["week"]:N2} this week · £{(double?)cost["left"]:N2} left",13)
                    .tooltip="Remaining cost at current prices";
                if(!government)Text(card,"Owners’ project",13).tooltip="Only the private owners can stop this project.";
                else if(site["cancel"] is JObject cancel)
                {
                    void Stop(bool all)=>IssueProject("state_site_cancel",new {site=(int)cancel["site"],started=(int)cancel["started"],state=sid,type,all});
                    var line=Row(card);
                    void CancelButton(string label,bool all)
                    {
                        var button=ActionButton(line,label,()=>Stop(all));
                        button.tooltip="Spent work and materials are lost. Only unspent cash returns to the treasury.";
                        button.SetEnabled(!session.Ended);
                    }
                    CancelButton("Cancel project",false);
                    if((int?)cancel["levels"]>1 && cancellable>1)CancelButton("Cancel all "+cancellable,true);
                }
            }
            foreach(var (order,index) in pendingOrders)
            {
                var card=new VisualElement();
                orders.Add(card);
                var row=Row(card);
                Text(row,$"Government queue · {index+1} of {queue.Count} × {order["size"]}",14,true).style.flexGrow=2;
                var cancel=ActionButton(row,"Cancel",()=>IssueProject("state_build_cancel",new {index,state=sid,type}));
                cancel.SetEnabled(!session.Ended);
                cancel.tooltip="No payment has been made on this waiting order.";
                string reason=(string)order["why"] switch
                {
                    "paused"=>"Government construction is paused.",
                    "share"=>"The economic system limits government construction until private projects finish or the law changes.",
                    "private_site"=>"A private project uses the last free level. This order drops if no room remains when it finishes.",
                    _=>"Waiting for construction points and budget."
                };
                Text(card,reason,14);
                projects.Add((order,"Government treasury",reason,index),card);
            }
            projects.Restore();
            BandTitle("Process");
            Text(page,"Consumption and production start with the first finished level. The owners choose its method then.",14);
            BandTitle("Vacancies");
            Text(page,"Jobs open when the first level is finished.",14);
        }

        sealed class SiteComparison { public string group,pin; }

        internal VisualElement SitePanel(ScrollView page,JObject record,JObject[] buildings,JObject b,string title,string sid,string state,Func<string,object,bool> send)
        {
            string id=(string)b["id"],type=(string)b["type"];
            var t=setup.Tables;
            if(record==null)
            {
                Text(page,"This building is no longer available.");
                Control(page,"Back",Back);
                return page;
            }
            string Name(string table,string key)=>(string)t.Find(table,key)?["name"]??key;
            string Compact(double n)=>Math.Abs(n)>=1e6?$"{n/1e6:0.##}m":Math.Abs(n)>=1000?$"{n/1000:0.##}k":n.ToString("N1");
            VisualElement Strip(VisualElement root)
            {
                var row=Row(root);
                row.style.flexWrap=Wrap.NoWrap;
                row.style.marginBottom=3;
                row.style.backgroundColor=(Color)new Color32(31,43,48,225);
                return row;
            }
            Label Caption(VisualElement root,string text,bool gold=false)
            {
                var field=Text(root,text,13,gold);
                field.style.marginTop=field.style.marginBottom=3;
                if(root.style.flexDirection.value==FlexDirection.Row){field.style.flexGrow=1;field.style.flexBasis=0;}
                field.style.minWidth=0;
                return field;
            }
            Button Link(VisualElement root,string label,Action next)
            {
                var button=Control(root,label,next);
                Enamel(button);
                button.style.minWidth=0;button.style.flexGrow=1;button.style.flexBasis=0;
                button.style.fontSize=12;
                button.style.height=32;
                button.style.paddingLeft=button.style.paddingRight=2;
                button.style.marginLeft=button.style.marginRight=1;
                button.style.whiteSpace=WhiteSpace.Normal;
                return button;
            }
            VisualElement Heading(VisualElement parent,string label)
            {
                var band=Strip(parent);
                band.style.backgroundImage=Lacquer();
                band.style.borderTopWidth=1;
                band.style.borderTopColor=Brass;
                band.style.minHeight=28;
                band.style.alignItems=Align.Center;
                band.style.justifyContent=Justify.SpaceBetween;
                band.style.marginTop=6;
                band.style.paddingLeft=6;
                band.style.borderBottomWidth=1;
                band.style.borderBottomColor=Brass;
                Text(band,label,15,true);
                return band;
            }
            void Gauge(VisualElement parent,double amount,Color tint,bool midpoint=false)
            {
                var track=new VisualElement{pickingMode=PickingMode.Ignore};
                track.style.backgroundColor=(Color)new Color32(14,21,24,255);
                track.style.height=7;
                track.style.marginLeft=track.style.marginRight=3;
                Edge(track,new Color32(83,82,71,255));
                var fill=new VisualElement{pickingMode=PickingMode.Ignore};
                fill.style.flexGrow=1;
                fill.style.width=Length.Percent(Mathf.Clamp01((float)amount)*100);
                fill.style.backgroundColor=tint;
                track.Add(fill);
                if(midpoint)
                {
                    var mark=new VisualElement{pickingMode=PickingMode.Ignore};
                    mark.style.position=Position.Absolute;
                    mark.style.left=Length.Percent(50);
                    mark.style.width=1;
                    mark.style.height=6;
                    mark.style.backgroundColor=Brass;
                    track.Add(mark);
                }
                parent.Add(track);
            }
            var hero=Strip(page);
            bool luxury=type is ("garment" or "furniture") && record["methods"] is JObject reportMethods &&
                reportMethods["groups"] is JArray slots &&
                slots.Any(slot=>(string)slot["group"]=="luxury" &&
                    slot["cards"].Any(card=>(bool?)card["current"]==true && (int?)card["step"]>0));
            var picture=Art(hero,BuildingVariant(type,luxury),79,79);
            Edge(picture,Brass,1,4);
            var facts=new VisualElement();
            facts.style.flexGrow=1;facts.style.flexBasis=0;hero.Add(facts);
            Text(facts,title,18,true);
            Link(facts,"Building in "+state,()=>Navigate("state",sid,1));
            bool pinnedSite=IsPinned("site",id);
            Seal(hero,pinnedSite?"action-pinned":"action-pin","Pin building",28,()=>Pin("site",id,title+" · "+state),pinnedSite);
            var build=BuildSeal(hero,type,sid,"Add a level in "+state,28);
            if((bool?)record["levels"]?["fixed"]==true)
            {
                build.SetEnabled(false);
                build.style.backgroundImage=Painting("action-unavailable");
                build.tooltip="Capacity follows demand.";
            }
            var bar=Strip(page);
            var parts=new List<VisualElement>();
            void Select(int selected)
            {
                page.userData=selected;
                for(int k=0;k<parts.Count;k++)
                {
                    parts[k].style.display=k==selected?DisplayStyle.Flex:DisplayStyle.None;
                    bar[k].style.opacity=k==selected?1:.78f;
                    bar[k].style.backgroundImage=Lacquer(k==selected);
                    bar[k].style.borderTopColor=k==selected?Brass:Color.clear;
                    bar[k].style.borderBottomWidth=2;
                    bar[k].style.borderBottomColor=k==selected?Brass:Color.clear;
                }
            }
            foreach(var caption in new[]{"Information","Workforce","Modifiers","History"})
            {
                int index=parts.Count;
                Link(bar,caption,()=>Select(index));
                var pane=new VisualElement();
                page.Add(pane);parts.Add(pane);
            }
            var info=parts[0];
            var staff=parts[1];
            var modifiers=parts[2];
            var charts=parts[3];
            string capture=Environment.GetCommandLineArgs().Contains("-ledgerLayoutCheck")?
                Environment.GetEnvironmentVariable("LEDGER_UI_ROUTE"):null;
            Select(refreshVisit?.content?.userData is int previousTab ? previousTab : capture switch {"site-workforce"=>1,"site-modifiers"=>2,"site-history"=>3,_=>0});
            var a=b["acct"];
            var ranks=Strip(info);
            if((int?)record["balanceRank"] is int balanceRank)
                Caption(ranks,$"#{balanceRank:N0} {title}",true).tooltip=$"Weekly balance among {record["balancePeers"]} {title} sites worldwide.";
            else
            {
                // Older readers can compare only the domestic sites in this report.
                var peers=buildings.Where(x=>(string)x["type"]==type).OrderByDescending(x=>(double?)x["acct"]?["profit"]??0).ToList();
                Caption(ranks,$"#{peers.IndexOf(b)+1:N0} at home",true).tooltip=$"Weekly balance among your {peers.Count} {title} sites. The worldwide balance rank is unavailable.";
            }
            if((int?)record["rankAll"] is int rank)
                Caption(ranks,$"#{rank:N0} in the world",true).tooltip=$"Productivity among {record["ofAll"]} buildings worldwide.";
            double workers=record["workforce"].Sum(x=>(double?)x["employed"]??0);
            double need=record["workforce"].Sum(x=>(double?)x["need"]??0);
            double revenue=(double?)a?["revenue"]??0, inputs=(double?)a?["inputs"]??0, wages=(double?)a?["wages"]??0;
            var numbers=Strip(info);
            var size=Caption(numbers,$"Size\n{b["levels"]} levels",true);
            size.style.flexGrow=.75f;
            var profits=record["history"].Select(x=>(double)x["profit"]).ToArray();
            if(profits.Length>=2)
            {
                var spark=new VisualElement();
                spark.style.width=68;spark.style.height=36;spark.style.backgroundColor=(Color)new Color32(22,28,32,255);
                spark.tooltip=$"Weekly profit · £{profits.Last():N2} · click for history";
                spark.AddToClassList(CampaignScreen.PressSurface);
                spark.RegisterCallback<ClickEvent>(_=>Select(3));
                spark.generateVisualContent+=context=>{
                    var pen=context.painter2D;
                    double low=Math.Min(0,profits.Min()),span=Math.Max(.01,Math.Max(0,profits.Max())-low);
                    float Y(double value)=>spark.contentRect.height-4-(float)((value-low)*(spark.contentRect.height-8)/span);
                    pen.lineWidth=1;pen.strokeColor=new Color32(91,91,83,255);
                    pen.BeginPath();pen.MoveTo(new Vector2(0,Y(0)));pen.LineTo(new Vector2(spark.contentRect.width,Y(0)));pen.Stroke();
                    pen.strokeColor=Brass;pen.lineWidth=1.5f;pen.BeginPath();
                    for(int i=0;i<profits.Length;i++)
                    {
                        var point=new Vector2(3+(spark.contentRect.width-6)*i/(profits.Length-1),Y(profits[i]));
                        if(i==0)pen.MoveTo(point);else pen.LineTo(point);
                    }
                    pen.Stroke();
                };
                numbers.Add(spark);
            }
            double productivity=workers>0?52*(revenue-inputs)/workers:0;
            string comparison=workers>0&&(double?)record["typeAvg"] is double average&&average>0?
                $"\n{productivity/average-1:+0%;-0%;0%} vs {title}":"";
            Caption(numbers,workers>0?$"Productivity\n£{productivity:N2}"+comparison:"Productivity\n—",true).tooltip="Value added each year per 1,000 workers · (Revenue − Inputs) × 52 ÷ staff in thousands"
                +((double?)record["typeAvg"] is double avg?$"\n{title} average £{avg:N2}":"")
                +((double?)record["allAvg"] is double all?$"\nWorld average £{all:N2}":"");
            Caption(numbers,workers>0?$"Annual wage\n£{52*wages/workers:N1}":"Annual wage\n—",true).tooltip="Annual pay per 1,000 workers";
            bool Active(string key)=>b[key]?.Type switch
            {
                JTokenType.Boolean=>(bool)b[key],JTokenType.Integer=>(int)b[key]!=0,
                JTokenType.String=>!string.IsNullOrEmpty((string)b[key]),_=>false
            };
            string status=Active("closed")?"Closed":Active("mothballed")?"Idle":Active("strike")?"On strike":
                Active("short")?"Short of inputs":(double?)b["staffFill"]<.9?"Short of staff":(double?)a?["profit"]<0?"Losing money":"Running";
            var outlook=record["bstaff"] as JObject;
            var statusButton=Readout(ranks,status);
            if(status=="Short of staff" && outlook?["short"]!=null)
            {
                statusButton.text+=" · "+outlook["short"];
                statusButton.style.height=StyleKeyword.Auto;
                statusButton.style.minHeight=32;
                statusButton.tooltip=(string)outlook["value"];
            }
            var actions=Strip(info);
            var methods=new VisualElement();
            var rack=Strip(info);
            var plates=Row(rack);
            plates.style.flexBasis=0;plates.style.flexGrow=1;
            var bars=new VisualElement();
            bars.style.flexBasis=0;bars.style.flexGrow=1;rack.Add(bars);
            var stats=new VisualElement();bars.Add(stats);
            var labor=Link(stats,$"{Compact(workers*1000)} / {Compact(need*1000)} staff",()=>Select(1));
            labor.style.unityBackgroundImageTintColor=new Color(.55f,1,.93f);
            var cash=Readout(stats,$"Cash £{(double?)b["cash"]:N1}");
            cash.style.unityBackgroundImageTintColor=new Color(1,.72f,.38f);
            labor.tooltip=need>0?$"Employment · {workers*1000:N0} of {need*1000:N0} jobs filled ({workers/need:P1})":"No current hiring target";
            double cashHeld=(double?)b["cash"]??0;
            var reserve=(double?)record["bReserve"];
            cash.tooltip=reserve.HasValue?$"Cash · {Math.Min(1,reserve.Value):P1} of the reserve against costs":"Cash held by this building";

            var employment=new VisualElement();
            var reserves=new VisualElement();
            employment.style.flexShrink=reserves.style.flexShrink=0;
            employment.style.height=reserves.style.height=8;

            Gauge(employment,need>0?workers/need:workers>0?1:0,new Color32(61,172,179,255));
            Gauge(reserves,reserve??(cashHeld>0?1:0),new Color32(196,139,55,255));
            foreach(var link in new VisualElement[]{labor,cash})
            {
                link.style.flexBasis=StyleKeyword.Auto;
                link.style.height=26;
            }

            stats.Insert(1,employment);stats.Add(reserves);
            var choices=new VisualElement();
            info.Add(choices);
            bool hasCards=record["methods"] is JObject mc && mc["groups"] is JArray groups && groups.Count>0;
            if(hasCards)
            {
                var methodsData=(JObject)record["methods"];
                var list=methodsData["groups"].OfType<JObject>().ToList();
                var active=list.SelectMany(g=>g["cards"]).FirstOrDefault(c=>(bool?)c["current"]==true);
                double current=(double?)active?["profit"]??0;
                var (scale,forecastUnit)=BuildingScreen.ForecastScale((double?)b["capacity"]??0,b);
                string Flows(JToken card,string side,double divisor)=>!card[side].Any()?"None":string.Join(" · ",card[side].Select(x=>{
                    string good=((string)x["good"]).Replace("service:","");
                    return $"{Name(t.Find("goods",good)!=null?"goods":"services",good)} {(double)x["qty"]/divisor:N1}";
                }));
                string Icon(JToken card)
                {
                    if(LuxuryChoice(type,card) is string variant)return variant;
                    string method=(string)card["id"];
                    if(Painting("pm-"+method)!=null)return "pm-"+method;
                    if((string)card["group"]=="technique")
                    {
                        foreach(var flow in card["outputs"].Concat(card["inputs"]))
                            if(Painting("g-"+flow["good"])!=null)return "g-"+flow["good"];
                        return "ui-ic-gear-run";
                    }
                    string special=method.Split('.').Last() switch
                    {
                        "hand" or "muscle"=>"unrest","horse"=>"wagon","water"=>"river",_=>null
                    };
                    if(special!=null && Painting("ui-ic-"+special)!=null)return "ui-ic-"+special;
                    var step=t.Find("methodsteps",method);
                    foreach(var source in new[]{(step?["delta"] as JObject)?["inputs"],step?["equipment"]})
                        if(source is JArray flows)
                            foreach(var flow in flows)
                                if(Painting("g-"+flow["good"])!=null)return "g-"+flow["good"];
                    return (string)card["group"] switch {"power"=>"ui-ic-gear-run","labour"=>"ui-ic-worker",_=>"ui-ic-crate"};
                }
                string ForecastTip(JToken card)
                {
                    var jobs=card["staff"] as JObject;
                    return $"{card["name"]} · full staffing\nWeekly estimate per {forecastUnit}\nBalance £{(double)card["profit"]/scale:N2} · Change {((double)card["profit"]-current)/scale:+£0.00;-£0.00;£0.00}"
                        +"\nProduction · "+Flows(card,"outputs",scale)+"\nConsumption · "+Flows(card,"inputs",scale)
                        +"\nJobs · "+string.Join(" · ",jobs.Properties().Select(p=>$"{Name("professions",p.Name)} {(double)p.Value*1000/scale:N0}"))
                        +$"\nRevenue £{(double)card["revenue"]/scale:N2} · Inputs £{(double)card["inputCost"]/scale:N2} · Wages £{(double)card["wages"]/scale:N2}";
                }
                var methodComparison=ReportMemory<SiteComparison>(page);
                string GroupKey(JObject g)=>(string)g["cards"].First?["group"]??(string)g["label"];
                void CloseComparison()
                {
                    methodComparison.group=methodComparison.pin=null;
                    choices.Clear();
                }
                void Compare(JObject selected)
                {
                    string key=selected==null?"*":GroupKey(selected);
                    if(methodComparison.group!=key)methodComparison.pin=null;
                    methodComparison.group=key;
                    choices.Clear();
                    var header=Strip(choices);
                    Caption(header,selected==null?"Compare methods":(string)selected["label"],true);
                    BindBack(header,CloseComparison);
                    Link(header,"Back to building",CloseComparison);
                    Caption(choices,$"Weekly estimates per {forecastUnit} at full staffing and current prices. Select a method to pin its breakdown.");
                    foreach(var group in list.Where(g=>selected==null||selected==g))
                    {
                        if(selected==null)Heading(choices,(string)group["label"]);
                        var order=new ListSort(ReportOrder(page,"building-methods:"+id+":"+GroupKey(group)));
                        if(group["cards"].Count()>1)
                            order.Strip(choices,()=>Compare(selected),("name","Method",false),("profit","Profit",true),
                                ("status","Status",false),("workers","Workers",true));
                        double Workers(JToken method)=>((JObject)method["staff"]).Properties().Sum(p=>(double)p.Value)*1000/scale;
                        string Status(JToken method)
                        {
                            if((bool?)method["current"]==true)return "Active";
                            if((bool?)method["switchTo"]==true)return "Switching";
                            return (bool?)method["open"]==true&&(bool?)methodsData["canSwitch"]==true&&(int?)methodsData["lockLeft"]==0
                                &&methodsData["switching"] is not JObject&&!Active("bankHeld")&&!session.Ended?"Switch":"Locked";
                        }
                        foreach(var card in order.Apply(group["cards"],(m,k)=>k=="status"?Status(m):(string)m["name"],
                            (m,k)=>k=="profit"?(double)m["profit"]:Workers(m)))
                        {
                            string methodStatus=Status(card);
                            bool on=methodStatus=="Active";
                            bool available=(bool?)card["open"]==true;
                            var frame=new VisualElement();
                            Edge(frame,on?Brass:new Color32(52,57,59,255));
                            frame.style.marginBottom=3;
                            choices.Add(frame);
                            string tip=ForecastTip(card);
                            var line=Strip(frame);
                            Art(line,Icon(card),31,31);
                            var pin=Link(line,(string)card["name"],()=>{});
                            pin.tooltip=tip;
                            var delta=((double)card["profit"]-current)/scale;
                            Caption(line,$"£{(double)card["profit"]/scale:N2}\n{delta:+£0.00;-£0.00;£0.00}",true).tooltip=tip;
                            if(on)Caption(line,"Active",true);
                            else if(methodStatus=="Switching")Caption(line,$"Switching · {(double?)methodsData["switching"]?["got"]:P0}");
                            else if(methodStatus=="Switch")
                                Link(line,"Switch",()=>send("set_method",new {building=id,method=(string)card["send"]??(string)card["id"],methodName=(string)card["name"],buildingName=title}))
                                    .tooltip="Change at no cost. "+string.Join(", ",card["with"]?.Values<string>()??Enumerable.Empty<string>());
                            else Caption(line,"Locked");
                            if(!on&&!available)
                            {
                                Caption(frame,(string)card["lock"]?["text"]??(string)card["needsText"]);
                                foreach(string tech in card["needs"].Values<string>())
                                    Link(Strip(frame),Name("techs",tech),()=>Open("research",tech));
                            }
                            var flowLine=Row(frame);
                            flowLine.style.marginBottom=2;flowLine.tooltip=tip;
                            foreach(string side in new[]{"inputs","outputs"})
                            {
                                if(side=="outputs")Art(flowLine,"ui-ic-push-arrow",17,17);
                                if(!card[side].Any())Text(flowLine,side=="inputs"?"No inputs":"No output",12);
                                foreach(var flow in card[side])
                                {
                                    string good=((string)flow["good"]).Replace("service:","");
                                    var cell=Strip(flowLine);
                                    cell.style.marginRight=4;
                                    if(Painting("g-"+good)!=null)Art(cell,"g-"+good,20,20);
                                    else Text(cell,Name("services",good),12);
                                    Text(cell,$"{(double)flow["qty"]/scale:N1}",13).tooltip=Name(t.Find("goods",good)!=null?"goods":"services",good)+" · "+tip;
                                }
                            }
                            Art(flowLine,"ui-ic-worker",18,18);
                            Text(flowLine,Compact(Workers(card)),13);
                            if(card["unskilled"] is JObject un)
                                Caption(frame,$"{un["prof"]} · better above £{(double?)un["wStar"]:N2}, now £{(double?)un["wageNow"]:N2}");
                            else if(card["breakEven"] is JObject be)
                                Caption(frame,(string)be["any"]=="always"?"Better at any wage":(string)be["any"]=="never"?"Never better":
                                    $"Better {be["side"]} £{(double?)be["wage"]:N2} · now £{(double?)be["wageNow"]:N2}");
                            var detail=Caption(frame,tip,true);
                            string pinKey=GroupKey(group)+"/"+card["id"];
                            detail.style.display=methodComparison.pin==pinKey?DisplayStyle.Flex:DisplayStyle.None;
                            pin.clicked+=()=>{
                                methodComparison.pin=methodComparison.pin==pinKey?null:pinKey;
                                foreach(var item in choices.Query<Label>("site-prediction").ToList())item.style.display=DisplayStyle.None;
                                if(methodComparison.pin!=null)detail.style.display=DisplayStyle.Flex;
                            };
                            detail.name="site-prediction";
                        }
                    }
                }
                foreach(var group in list)
                {
                    var now=group["cards"].FirstOrDefault(x=>(bool?)x["current"]==true)??group["cards"].First();
                    var tile=Control(plates,"",()=>Compare(group));
                    tile.AddToClassList("site-method-tile");
                    tile.userData=now;
                    tile.style.width=tile.style.height=49;
                    tile.style.paddingLeft=tile.style.paddingRight=0;
                    tile.style.paddingTop=tile.style.paddingBottom=0;
                    tile.style.justifyContent=Justify.Center;
                    tile.style.marginLeft=tile.style.marginRight=1;
                    tile.style.alignItems=Align.Center;
                    tile.style.backgroundColor=(Color)new Color32(70,57,41,255);
                    Edge(tile,new Color32(126,108,77,255));
                    Art(tile,Icon(now),39,39);
                    var cards=group["cards"];
                    int count=cards.Count(c=>(bool?)c["open"]==true||(bool?)c["current"]==true);
                    var fresh=cards.Where(c=>(bool?)c["open"]==true&&(bool?)c["current"]!=true
                        &&c["needs"].Any()&&((int?)c["step"]??0)>((int?)now["step"]??0)).ToArray();
                    var next=cards.FirstOrDefault(c=>(bool?)c["open"]!=true&&(bool?)c["current"]!=true);
                    var change=cards.FirstOrDefault(c=>(bool?)c["switchTo"]==true);
                    tile.tooltip=group["label"]+" · "+ForecastTip(now)
                        +(change!=null?$"\nSwitching to {change["name"]} · {(double?)methodsData["switching"]?["got"]:P0} of equipment in"
                        :fresh.Length>0?"\nNew · "+string.Join(", ",fresh.Select(c=>(string)c["name"]))
                        :next!=null?$"\nNext · {next["name"]} · {(string)(next["lock"] as JObject)?["text"]??(string)next["needsText"]}":"")
                        +$"\n{count} available · click to view options";
                    if(count>1)
                    {
                        var badge=Caption(tile,count.ToString(),true);
                        badge.style.position=Position.Absolute;badge.style.right=0;badge.style.top=-2;
                        badge.style.width=badge.style.height=16;badge.style.unityTextAlign=TextAnchor.MiddleCenter;
                        badge.style.marginTop=badge.style.marginBottom=0;
                        badge.style.color=(Color)new Color32(154,220,136,255);
                        Edge(badge,fresh.Length>0?Brass:Dark,1,8);
                        badge.style.backgroundColor=(Color)new Color32(26,53,41,255);
                        badge.pickingMode=PickingMode.Ignore;
                    }
                }
                Link(actions,"Compare methods",()=>Compare(null));
                if(methodComparison.group=="*" || capture=="site-compare")Compare(null);
                else if(methodComparison.group!=null && list.FirstOrDefault(g=>GroupKey(g)==methodComparison.group) is JObject restored)Compare(restored);
                if(capture=="site-method")Compare(list[0]);
            }
            else plates.style.display=DisplayStyle.None;
            var balance=Heading(info,"Process");
            double operating=revenue-inputs-wages;
            double profit=(double?)a?["profit"]??operating;
            double fees=profit-operating;
            var weekly=Readout(balance,$"Weekly balance {profit:+£#,0.00;-£#,0.00;£0.00}");
            weekly.style.color=profit>0?(Color)new Color32(144,214,114,255):profit<0?(Color)new Color32(255,127,108,255):Paper;
            weekly.tooltip=$"Revenue £{revenue:N2} − inputs £{inputs:N2} − wages £{wages:N2}"
                    +(Math.Abs(fees)<.005?"":fees>0?$" + subsidy £{fees:N2}":$" − licence fee £{-fees:N2}");
            if(Math.Abs(fees)>=.005)Caption(info,fees>0?$"Subsidy +£{fees:N2}":$"Licence fee −£{-fees:N2}");
            Caption(info,$"Revenue £{revenue:N2} · Inputs £{inputs:N2} · Wages £{wages:N2}");
            if(record["trade"] is not JObject && record["process"] is JObject process)
            {
                var flow=Strip(info);
                flow.style.alignItems=Align.FlexStart;
                foreach(string side in new[]{"inputs","outputs"})
                {
                    if(side=="outputs")
                    {
                        var direction=Art(flow,"ui-ic-push-arrow",20,20);
                        direction.style.alignSelf=Align.Center;
                    }
                    var column=new VisualElement();
                    column.style.flexBasis=0;
                    column.style.flexGrow=1;
                    column.style.minWidth=0;
                    flow.Add(column);
                    Caption(column,side=="inputs"?"Inputs per week":"Outputs per week",true);
                    if(side=="inputs"&&!process[side].Any())Caption(column,"No inputs · labour and land");
                    foreach(var item in process[side])
                    {
                        var row=Strip(column);
                        row.style.backgroundImage=Lacquer();
                        Edge(row,new Color32(26,23,20,255));
                        row.style.alignItems=Align.Center;
                        string key=(string)item["good"];
                        Art(row,"g-"+key,21,21);
                        if(t.Find("goods",key)!=null)
                            Link(row,Name("goods",key),()=>Navigate("good",key+"|"+sid)).tooltip=$"Local price £{(double?)item["price"]:N2}";
                        else Caption(row,Name("services",key));
                        var amount=Caption(row,$"{(double?)item["qty"]:N1}\n£{(double?)item["value"]:N2}");
                        if(t.Find("goods",key)!=null)
                        {
                            amount.tooltip=$"Local price £{(double?)item["price"]:N2}";
                            amount.pickingMode=PickingMode.Position;
                        }
                    }
                }
                var throughput=Strip(info);
                throughput.style.justifyContent=Justify.FlexEnd;
                Readout(throughput,$"Throughput {(double?)process["throughput"]:P1}");
            }
            if(record["admin"] is JObject admin)
                Link(Strip(info),$"{(double?)admin["points"]:N1} bureaucracy · Institutions",()=>Open("laws","institutions"));
            if(record["trade"] is JObject trade)
            {
                Heading(info,"Trade in this state");
                Caption(info,$"{(double?)trade["units"]:N1} units each week · {(double?)trade["per"]:N1} per level · {(double?)trade["need"]:N1} levels needed");
                if(!trade["goods"].Any())Caption(info,"No routes touch this state.");
                foreach(bool goods in new[]{true,false})
                {
                    var rows=trade[goods?"goods":"partners"].Take(goods?15:10).ToArray();
                    if(rows.Length==0)continue;
                    var buttons=Strip(info);
                    var body=new VisualElement();info.Add(body);
                    var choice=ReportOrder(page,goods?"building-trade-goods":"building-trade-partners");
                    var order=new ListSort(choice);
                    string[] keys=goods?new[]{"good","in","out","value"}:new[]{"name","in","out"};
                    string[] titles=goods?new[]{"Good","In","Out","Value"}:new[]{"Partner","From","To"};
                    var headings=new Button[titles.Length];
                    void Draw()
                    {
                        body.Clear();
                        for(int n=0;n<headings.Length;n++)
                            headings[n].text=titles[n]+(choice.Key!=keys[n]?" ↕":choice.Descending?" ↓":" ↑");
                        foreach(var item in order.Apply(rows,(x,_)=>goods?Name("goods",(string)x["good"]):(string)x["name"],
                            (x,k)=>(double?)x[k]??(choice.Descending?double.NegativeInfinity:double.PositiveInfinity)))
                        {
                            var row=Strip(body);
                            if(goods)
                            {
                                string key=(string)item["good"];
                                Link(row,Name("goods",key),()=>Navigate("good",key+"|"+sid));
                            }
                            else if((string)item["state"] is string other)Link(row,(string)item["name"],()=>Navigate("state",other));
                            else Caption(row,(string)item["name"]);
                            Caption(row,$"{(double?)item["in"]:N1}");
                            Caption(row,$"{(double?)item["out"]:N1}");
                            if(goods)Caption(row,$"£{(double?)item["value"]:N2}");
                        }
                    }
                    for(int k=0;k<titles.Length;k++)
                    {
                        int column=k;
                        headings[k]=Link(buttons,titles[k],()=>{
                            bool numeric=column>0;
                            if(choice.Key!=keys[column])
                            {
                                choice.Key=keys[column];
                                choice.Descending=choice.Numeric=numeric;
                            }
                            else if(choice.Descending==numeric)choice.Descending=!numeric;
                            else choice.Key=null;
                            Draw();
                        });
                        headings[k].tooltip="Sort by "+titles[k]+". Click again to reverse, then restore the original order.";
                    }
                    Draw();
                }
                Link(Strip(info),"Open trade",()=>Open("trade"));
            }
            Heading(modifiers,"Modifier entries");
            Caption(modifiers,$"Output run {Math.Min(1,(double?)b["run"]??0):P1} · Staffing {((double?)b["staffFill"]??0):P1}").tooltip="Staff, inputs and idle levels";
            if((double?)record["bOutM"] is double outputFactor)
                Caption(modifiers,"Turmoil, laws and events · "+(outputFactor>=.995?"±0":$"−{1-outputFactor:P1}")).tooltip="Interest groups, laws and strikes";
            foreach(var ledger in new[]{record["buse"] as JObject,outlook})
            {
                if(ledger?["lines"] is not JArray lines)continue;
                foreach(var line in lines)
                {
                    var row=Strip(modifiers);
                    string icon=(string)line["icon"]??"gauge";
                    Art(row,icon.StartsWith("g-")?icon:"ui-ic-"+icon,18,18);
                    var label=Caption(row,(string)line["label"]);
                    label.style.flexGrow=3;
                    // Scale caps count levels even when the parent utilization ledger reports a percentage.
                    var unit=(string)line["unit"]??(((string)line["key"])?.StartsWith("eos_cap_",StringComparison.Ordinal)==true
                        ?"levels":(string)ledger["unit"]);
                    var value=Caption(row,Figure(line["value"],unit),true);
                    value.style.unityTextAlign=TextAnchor.MiddleRight;
                }
                Heading(modifiers,ledger["title"]+" · "+Figure(ledger["value"],(string)ledger["unit"]));
                if(!string.IsNullOrEmpty((string)ledger["hint"]))Caption(modifiers,(string)ledger["hint"]);
            }
            foreach(var (label,key) in new[]{("Output and input limits","buse:"),("Hiring, pay and staffing","bstaff:"),("Revenue, costs and balance","bprofit:")})
                Readout(Strip(modifiers),label);
            if(record["stockView"] is JObject stock && (stock["inputs"].Any()||stock["outputs"].Any()))
            {
                Heading(info,"Stockpile");
                Caption(info,"Weeks of use or output · the gold mark is the normal level.");
                foreach(var side in new[]{"inputs","outputs"})
                {
                    if(!stock[side].HasValues)continue;
                    Caption(info,side=="inputs"?"Inputs":"Outputs",true);
                    foreach(var item in stock[side])
                    {
                        var entry=Strip(info);
                        string key=(string)item["good"];
                        Art(entry,"g-"+key,23,23);
                        if(t.Find("goods",key)!=null)Link(entry,Name("goods",key),()=>Navigate("good",key+"|"+sid));
                        else Caption(entry,Name("services",key));
                        Caption(entry,(bool?)item["service"]==true?$"Fill {(double?)item["fill"]:P0}":
                            $"{(double?)item[side=="inputs"?"stock":"held"]:N1} held");
                        if((double?)item["weeks"] is double weeks && (bool?)item["service"]!=true)
                        {
                            bool input=side=="inputs";
                            double normal=input?(double?)item["normal"]??4:(double?)item["cover"]??0;
                            double loss=(1-((double?)item["fill"]??1))*(1-((double?)stock["floor"]??.5));
                            double change=((double?)item["ask"]??1)-1;
                            string warning=input?loss>.0005?$"Short · output −{loss:P1}":""
                                :change<-.05?$"Piling up · asks {change:P1}":change>.05?$"Low · asks +{change:P1}":"";
                            var gauge=new VisualElement();
                            gauge.style.flexGrow=1;gauge.style.flexBasis=0;
                            entry.Add(gauge);
                            Caption(gauge,$"{weeks:N1} weeks");
                            if(normal>0)Gauge(gauge,weeks/(2*normal),loss>.0005||change<-.05?Brass:new Color32(109,166,197,255),true);
                            entry.tooltip=input?$"Needs {(double?)item["need"]:N1} per week · normal stock {normal:N1} weeks. Output uses the scarcest input, with a floor of {(double?)stock["floor"]:P0}."
                                :$"Normal output {(double?)item["normal"]:N1} a week · normal stock {normal:N1} weeks. Asks {(double?)item["ask"]:P1} of normal price."+(change<-.05?" Find export buyers or cut output.":"");
                            if(warning.Length>0)Caption(info,Name("goods",key)+" · "+warning,true);
                        }
                        else Caption(entry,"—");
                    }
                }
            }
            var missing=(record["buse"] as JObject)?["lines"]?.Where(x=>
                ((string)x["key"])?.StartsWith("fill_")==true && (double?)x["value"]<.95).ToArray()??Array.Empty<JToken>();
            bool shortStaff=need>0&&workers/need<.9;
            if(shortStaff||missing.Length>0||record["staffShort"].Any())Heading(info,"What holds this building back");
            foreach(var input in missing)
            {
                string key=((string)input["icon"]??"").Replace("g-","");
                var line=Strip(info);
                Caption(line,$"{input["label"]} · {(double?)input["value"]:P1}");
                if(t.Find("goods",key)!=null)Link(line,Name("goods",key)+" · Market",()=>Navigate("good",key+"|"+sid));
            }
            if(shortStaff)
            {
                Caption(info,$"Staffed {Compact(workers*1000)} / {Compact(need*1000)} workers ({workers/need:P1}) · {outlook?["value"]}");
                var staffing=Strip(info);
                Link(staffing,"Workers here",()=>Open("workforce",sid));
                Link(staffing,"Migration",()=>Open("population"));
            }
            Heading(info,"Vacancies");
            var openJobs=record["workforce"].Where(x=>(double)x["need"]-(double)x["employed"]>.0005).ToList();
            if(openJobs.Count==0 && !record["staffShort"].Any())
            {
                var employmentCaption=Caption(info,"Building is fully employed");
                employmentCaption.style.minHeight=58;
                employmentCaption.style.fontSize=17;
                employmentCaption.style.unityTextAlign=TextAnchor.MiddleCenter;
                employmentCaption.style.opacity=.72f;
            }
            foreach(var position in openJobs)
            {
                var line=Strip(info);
                Art(line,"pf-"+position["prof"],23,23);
                Link(line,(string)position["name"],()=>Open("workforce","profession:"+position["prof"]))
                    .tooltip=$"{(double)position["employed"]*1000:N0} of {(double)position["need"]*1000:N0} jobs filled · Find unemployed workers";
                Caption(line,Compact(((double)position["need"]-(double)position["employed"])*1000)+" open");
                Caption(line,$"£{(double?)position["wage"]:N2}/wk");
            }
            foreach(var vacancy in record["staffShort"])
            {
                string job=Name("professions",(string)vacancy["prof"]);
                Caption(info,$"{job} · {Compact((double)vacancy["short"]*1000)} vacancies · {Compact((double)vacancy["joblessHere"]*1000)} jobless here");
                if(vacancy["nearest"] is JObject nearby)
                {
                    string next=(string)nearby["state"];
                    Link(Strip(info),Name("states",next)+" · "+Compact((double)nearby["jobless"]*1000)+" jobless",()=>Navigate("state",next,2));
                }
            }
            Heading(info,"Ownership");
            var ownership=Strip(info);
            ownership.style.height=20;
            var columns=Strip(info);
            var shareSort=new ListSort(ReportMemory<ListSort.State>(page));
            var shareRows=new VisualElement();
            info.Add(shareRows);
            string OwnerName(JToken share)
            {
                int id=(int?)share["nation"]??-1;
                return (id>=0?(string)t["nations"][id]["name"]:"")+" "+share["kind"];
            }
            void PaintShares()
            {
                shareRows.Clear();
                ownership.Clear();
                foreach(var share in shareSort.Apply(record["shares"].Children(),(x,k)=>OwnerName(x),(x,k)=>(double?)x[k]??0))
                {
                    int owner=(int?)share["nation"]??-1;
                    string country=owner>=0?(string)t["nations"][owner]["name"]:"";
                    var stake=new VisualElement();
                    stake.style.width=Length.Percent((float)share["pct"]*100);
                    stake.style.height=18;
                    stake.style.backgroundColor=(Color)((string)share["kind"]=="state"?new Color32(78,123,167,255):
                        (string)share["kind"]=="bank"?new Color32(167,122,67,255):new Color32(55,142,144,255));
                    Edge(stake,new Color32(32,40,41,255));
                    stake.tooltip=$"{country} {share["kind"]} · {(double?)share["pct"]:P1} · Book value £{(double?)share["book"]:N2}";
                    ownership.Add(stake);
                    var line=Strip(shareRows);
                    Caption(line,$"{country} {share["kind"]}",true);
                    Caption(line,$"{share["lv"]} · {(double?)share["pct"]:P1}");
                    Caption(line,$"£{(double?)share["div"]:N2}");
                }
            }
            foreach(var (column,key) in new[]{("Owner","owner"),("Levels owned","lv"),("Dividends","div")})
                shareSort.Bind(Caption(columns,column,true),key,key!="owner",PaintShares);
            PaintShares();
            var finances=Strip(info);
            Caption(finances,$"Cash £{cashHeld:N2}");
            var loans=record["loans"].OfType<JObject>().ToList();
            double owed=loans.Sum(x=>((double?)x["principal"]??0)+((double?)x["arrears"]??0));
            Caption(finances,$"Debt £{owed:N2}").tooltip="Loans and arrears";
            if(loans.Count>0)
            {
                var headers=Strip(info);
                var entries=new VisualElement();info.Add(entries);
                string sort=null;bool highFirst=false;
                void Loans(string key)
                {
                    highFirst=sort==key?!highFirst:key!="kind";sort=key;
                    entries.Clear();
                    var ordered=key=="kind"?loans.OrderBy(x=>(string)x["kind"]):loans.OrderBy(x=>(double?)x[key]);
                    foreach(var loan in highFirst?ordered.Reverse():ordered)
                    {
                        var row=Strip(entries);
                        Caption(row,(string)loan["kind"]+((int?)loan["foreign"]==1?" · foreign":""));
                        Caption(row,$"£{(double?)loan["principal"]:N2}").tooltip=$"Arrears £{(double?)loan["arrears"]:N2}";
                        Caption(row,$"{(double?)loan["rate"]:P1}");
                        Caption(row,$"£{(double?)loan["weekly"]:N2}");
                    }
                }
                foreach(var (label,key) in new[]{("Loan","kind"),("Owed","principal"),("Rate","rate"),("A week","weekly")})
                    Link(headers,label,()=>Loans(key));
                Loans("kind");
            }
            actions.style.marginBottom=2;
            var nudges=record["nudges"];
            if((bool?)nudges?["subsidy"]?["eligible"]==true)
            {
                bool on=(bool)nudges["subsidy"]["on"];
                var subsidy=Link(actions,on?"Stop subsidy":"Subsidise",()=>{});
                subsidy.clicked+=()=>{
                    if(!send("nudge",new {kind="subsidy",building=id,on=!on,buildingName=title}))return;
                    subsidy.text=on?"Stopping · pending":"Subsidy · pending";
                    subsidy.SetEnabled(false);
                };
                subsidy.tooltip=$"The treasury covers weekly losses. Paid £{(double?)nudges["subsidy"]["paid"]:N2} last week.";
            }
            if((bool?)nudges?["private"]==true)
            {
                if(nudges["guarantee"] is JObject guarantee)
                    Link(actions,"Stop guarantee",()=>send("nudge",new {cancel=(int)guarantee["id"],buildingName=title}));
                else Link(actions,$"Guarantee {(double?)nudges["guaranteeReturn"]:P0} return",()=>send("nudge",new {kind="guarantee",building=id,buildingName=title}))
                    .tooltip=$"Treasury tops up the owners’ return for {nudges["guaranteeYears"]} years.";
            }
            if(b["sale"] is JObject sale)
            {
                bool listed=(bool)sale["on"];
                var saleButton=Link(actions,listed?"Withdraw from sale":"Privatise",()=>send("nudge",new {kind="privatize",building=id,on=!listed,buildingName=title}));
                saleButton.SetEnabled(!(bool)sale["blocked"]&&!(bool)sale["forced"]);
                saleButton.tooltip=(bool)sale["forced"]?"Required by law":(string)sale["wait"]??"Offer state levels for sale";
            }
            if(b["bankHeld"]?.Type==JTokenType.Boolean && (bool)b["bankHeld"])Link(Strip(info),"Buy from the bank",()=>send("buy_held",new {building=id,buildingName=title}));
            if(b["nat"] is JObject offer && (int?)offer["levels"]>0)
            {
                int maximum=(int)offer["levels"];
                string block=(string)offer["code"];
                if(block!=null)Caption(info,block=="law"?"Market Economy forbids nationalisation":"Nationalisation unavailable · "+block.Replace('_',' '));
                else
                {
                    var quote=Caption(info,$"{maximum} private levels · £{(double?)offer["perLevel"]:N2} for one · £{(double?)offer["total"]:N2} for all");
                    quote.tooltip=string.Join("\n",offer["lines"].Select(x=>(string)x["label"]+" · "+((string)x["fmt"]=="pct"?$"{(double?)x["value"]:P1}":$"{(double?)x["value"]:N2}")));
                    var buy=Strip(info);
                    var levels=new DropdownField(Enumerable.Range(1,maximum).Select(x=>x.ToString()).ToList(),maximum-1);
                    // Keep the native value and disclosure visible beside the two possible purchase actions.
                    levels.style.width=76;
                    levels.style.flexShrink=0;
                    levels.style.height=32;
                    levels.style.marginTop=levels.style.marginBottom=0;
                    levels.style.paddingTop=levels.style.paddingBottom=0;
                    levels.style.fontSize=14;
                    if(levels.Q<VisualElement>(className:"unity-base-field__input") is VisualElement well)
                    {
                        well.style.minWidth=0;
                        well.style.marginLeft=well.style.marginRight=0;
                        well.style.paddingLeft=well.style.paddingRight=4;
                        well.style.paddingTop=well.style.paddingBottom=0;
                        well.style.flexDirection=FlexDirection.Row;
                        well.style.alignItems=Align.Center;
                        if(well.Q<TextElement>() is TextElement number)
                        {
                            number.style.flexGrow=number.style.flexShrink=1;
                            number.style.minWidth=0;
                            number.style.height=24;
                            number.style.marginLeft=number.style.marginRight=0;
                            number.style.paddingLeft=number.style.paddingRight=0;
                            number.style.marginTop=number.style.marginBottom=0;
                            number.style.paddingTop=number.style.paddingBottom=0;
                            number.style.fontSize=14;
                            number.style.whiteSpace=WhiteSpace.NoWrap;
                            number.style.unityTextAlign=TextAnchor.MiddleCenter;
                            number.style.color=Paper;
                        }
                        if(well.Q<VisualElement>(className:"unity-base-popup-field__arrow") is VisualElement arrow)
                        {
                            arrow.style.width=arrow.style.height=14;
                            arrow.style.flexShrink=0;
                            arrow.style.marginLeft=arrow.style.marginRight=0;
                            arrow.style.unityBackgroundImageTintColor=BarGold;
                        }
                    }
                    buy.Add(levels);
                    void Nationalize(bool paid)
                    {
                        send("nationalize",new {building=id,levels=levels.index+1,paid,buildingName=title});
                    }
                    Link(buy,"Nationalise",()=>Nationalize(true));
                    if((bool?)offer["unpaid"]==true)
                        Link(buy,"Without compensation",()=>Nationalize(false)).tooltip="Triple the radicalism and diplomatic penalties.";
                }
            }
            Link(Strip(info),"Back",Back);
            var workforceSummary=Strip(staff);
            workforceSummary.style.alignItems=Align.Center;
            workforceSummary.style.minHeight=82;
            Edge(workforceSummary,new Color32(102,93,70,255));
            var workforceTotals=new VisualElement();
            workforceTotals.style.flexGrow=1;
            workforceTotals.style.marginLeft=8;
            workforceSummary.Add(workforceTotals);
            Text(workforceTotals,$"Employees · {workers*1000:N0}",16,true);
            if((double?)record["staffFill"] is double staffingRatio)
                Caption(workforceTotals,$"Jobs filled · {staffingRatio:P1}");
            int shownProfessions=0;
            foreach(var profession in record["workforce"])
            {
                if(((double?)profession["employed"]??0)<=0)continue;
                string professionArt="pf-"+profession["prof"];
                if(Painting(professionArt)==null)continue;
                var likeness=Art(workforceSummary,professionArt,63,78);
                likeness.pickingMode=PickingMode.Position;
                likeness.tooltip=$"{profession["name"]} · {(double)profession["employed"]*1000:N0} employed";
                if(++shownProfessions==3)break;
            }
            Heading(staff,"Workforce");
            var head=Strip(staff);
            string sorting=null;
            bool descending=false;
            var jobs=new VisualElement();staff.Add(jobs);
            void Employment(string key)
            {
                jobs.Clear();
                var records=record["workforce"].OfType<JObject>();
                descending=sorting==key?!descending:key!="name";
                sorting=key;
                foreach(var button in head.Children().OfType<Button>())
                    button.text=button.text.TrimEnd(' ','▲','▼')+((string)button.userData==key?descending?" ▼":" ▲":"");
                IEnumerable<JObject> ordered=key==null?records:key=="name"?records.OrderBy(x=>(string)x["name"]):records.OrderBy(x=>(double?)x[key]);
                foreach(var job in key!=null&&descending?ordered.Reverse():ordered)
                {
                    var occupation=new VisualElement();
                    occupation.style.marginBottom=4;
                    occupation.style.backgroundColor=(Color)new Color32(26,35,37,223);
                    Edge(occupation,new Color32(96,84,62,255));
                    jobs.Add(occupation);
                    var line=Strip(occupation);
                    line.style.alignItems=Align.Center;
                    string portrait="pf-"+job["prof"];
                    Art(line,Painting(portrait)!=null?portrait:"ui-ic-worker",44,52);
                    Caption(line,(string)job["name"],true).style.flexGrow=1.1f;
                    Caption(line,$"£{(double?)job["wage"]:N2}");
                    double hired=(double)job["employed"],requiredStaff=(double)job["need"];
                    var staffingCell=new VisualElement();
                    staffingCell.style.flexBasis=0;
                    staffingCell.style.flexGrow=1.55f;
                    line.Add(staffingCell);
                    Caption(staffingCell,Compact(hired*1000)+" / "+Compact(requiredStaff*1000));
                    if(requiredStaff>0)
                    {
                        Gauge(staffingCell,hired/requiredStaff,new Color32(61,172,179,255));
                        staffingCell.tooltip=$"{hired*1000:N0} of {requiredStaff*1000:N0} positions filled · {hired/requiredStaff:P1}";
                    }
                    Caption(line,(double?)job["sol"] is double sol?sol.ToString("N0"):"—").style.flexGrow=.65f;
                    var goods=Row(line);
                    goods.style.marginBottom=0;
                    goods.style.flexBasis=0;goods.style.flexGrow=1;
                    if(!job["spend"].Any())Caption(goods,"—");
                    foreach(var item in job["spend"])
                    {
                        string good=(string)item["good"];
                        var image=Art(goods,"g-"+good,19,19);
                        image.pickingMode=PickingMode.Position;
                        image.tooltip=$"{Name("goods",good)} · £{(double?)item["value"]:N2} per week";
                    }
                }
                if(!records.Any())Caption(jobs,"No hired staff.");
            }
            foreach(var (label,key,weight) in new[]{("Profession","name",1.55f),("Wage /wk","wage",1f),("Staff / need","employed",1.55f),("SoL","sol",.65f)})
            {
                var sortButton=Link(head,label,()=>Employment(key));
                sortButton.userData=key;sortButton.style.flexGrow=weight;
                sortButton.style.fontSize=11;
                if(key=="wage")sortButton.style.minWidth=76;
                sortButton.tooltip=key switch {"wage"=>"Going wage per week in this state","employed"=>"Employed / needed","sol"=>"Standard of living",_=>"Sort by profession"};
            }
            Caption(head,"Spends on",true).tooltip="The goods this profession spent most on last week";
            Employment("wage");
            if(record["hires"] is JObject hires && (double?)hires["staff"]>0)
                Caption(staff,$"Demand from hires · +£{(double?)hires["demand"]:N2} per week",true)
                    .tooltip=$"{(double?)hires["staff"]:N2} thousand workers × (wage £{(double?)hires["wage"]:N2} − peasant spending £{(double?)hires["peasantSpend"]:N2}). An upper bound because hiring the jobless adds less demand.";
            if(!record["history"].Any())Caption(charts,"No historical data");
            Link(Strip(staff),"Workforce",()=>Open("workforce"));
            var historyPair=new VisualElement();
            historyPair.style.flexDirection=FlexDirection.Row;
            foreach(var (label,key) in new[]{("Profit per week","profit"),("Output a week","made"),("Staff","staff")})
            {
                var values=record["history"].Select(x=>(double)x[key]*(key=="staff"?1000:1)).ToArray();
                if(values.Length==0)continue;
                var section=new VisualElement();
                if(key=="profit")charts.Add(section);
                else
                {
                    section.style.flexGrow=1;section.style.flexBasis=0;
                    section.style.marginRight=3;historyPair.Add(section);
                }
                Heading(section,label);
                if(values.Length==1){Caption(section,"Too few weeks yet. The chart fills in as the game runs.");continue;}
                Caption(section,(key=="profit"?"£":"")+Compact(values.Last()),true);
                var plot=new VisualElement();
                plot.style.height=key=="profit"?120:76;
                string Point(int index)=>$"Week {record["history"][index]["week"]} · {label} {(key=="profit"?"£":"")}{values[index]:N2}";
                plot.tooltip=Point(values.Length-1);
                plot.RegisterCallback<PointerMoveEvent>(e=>{
                    float position=Mathf.Clamp01((e.localPosition.x-4)/Mathf.Max(1,plot.contentRect.width-8));
                    plot.tooltip=Point(Mathf.RoundToInt(position*(values.Length-1)));
                });
                plot.style.backgroundColor=(Color)new Color32(21,32,35,255);
                section.Add(plot);
                plot.generateVisualContent+=context=>{
                    var pen=context.painter2D;
                    pen.lineWidth=2;pen.strokeColor=key=="profit"?Brass:key=="made"?new Color32(217,143,176,255):new Color32(120,180,230,255);
                    double low=Math.Min(0,values.Min()),span=Math.Max(.01,values.Max()-low);
                    pen.BeginPath();
                    for(int j=0;j<values.Length;j++)
                    {
                        var point=new Vector2(4+(plot.contentRect.width-8)*j/(values.Length-1),plot.contentRect.height-5-(float)((values[j]-low)*(plot.contentRect.height-10)/span));
                        if(j==0)pen.MoveTo(point);else pen.LineTo(point);
                    }
                    pen.Stroke();
                };
            }
            charts.Add(historyPair);
            info.Add(methods);
            methods.name=hasCards?"site-method-cards":"site-method-fallback";
            if(record["levels"] is JObject authority)
                methods.userData=authority;
            return methods;
        }
    }

    public static class BuildingScreen
    {
        internal static (double scale,string unit) ForecastScale(double capacity,JObject building) =>
            capacity>0 ? (capacity,"unit of capacity") : (Math.Max(1,(double?)building["levels"]??1),"level");

        static readonly Color Cream = new Color32(236, 227, 202, 255);
        static readonly Color Gold = new Color32(229, 190, 121, 255);
        static readonly Color Ink = new Color32(22, 35, 46, 255);

        public static void Show(VisualElement root, GameTables tables, JObject view, Action<JObject> issue, Action back, CampaignScreen desktop=null,JObject record=null,string buildingId=null)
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
            page.style.paddingLeft = page.style.paddingRight = desktop==null?14:4;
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
                var directorySort=new CampaignScreen.ListSort(CampaignScreen.ReportMemory<CampaignScreen.ListSort.State>(page));

                var items = buildings.Select(b => new {
                    building = b, name = Name(b), state = Caption(State(b)),
                    method = Caption(tables.Find("methods", ((string)b["method"] ?? "").Split('+')[0]))
                }).OrderBy(x => x.name, StringComparer.Ordinal).ThenBy(x => x.state, StringComparer.Ordinal).ToArray();

                directorySort.Strip(page,()=>{offset=0;DrawRows();},("name","Building",false),("state","State",false),("method","Method",false));
                page.Add(list);
                void DrawRows()
                {
                    list.Clear();
                    var visible = directorySort.Apply(items,(x,k)=>k=="name"?x.name:k=="state"?x.state:x.method,(x,k)=>0).Where(x => $"{x.name} {x.state} {x.method} {x.building["method"]}"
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
                if(desktop==null)
                {
                    Button(page, "Back to buildings", List);
                    Text(page, Name(b) + " · " + Caption(state), 22, true);
                    Text(page, Summary(b));
                }
                var feedback = Text(page, "", 16, true);
                bool Send(string kind, object args)
                {
                    feedback.text = "Order submitted. Check the next settlement for results.";
                    page.scrollOffset = Vector2.zero;
                    try{issue(JObject.FromObject(new { kind, nation, args }));return true;}
                    catch(Exception error){feedback.text="Order failed. "+error.Message;return false;}
                }

                var sheet=desktop?.SitePanel(page,record,buildings,b,Name(b),(string)state["id"],Caption(state),Send)??page;
                if(desktop!=null)Text(sheet,Summary(b),14,true);
                string reason = !own ? "The government cannot manage this building." :
                    Flag(b, "closed") ? "This building is closed." :
                    type == "school" || type == "trade_centre" ? "Capacity follows education or trade demand." :
                    !Flag(definition, "public") && (int?)b["ownerType"] != 4 && (int?)view["econ"] != 3 ?
                        "Private owners decide when to idle or reopen levels." : null;
                if(sheet.userData is JObject authority && own && !Flag(b,"closed"))
                    reason=(bool)authority["canChange"]?null:(bool)authority["fixed"]?"Capacity follows demand.":"Private owners decide when to idle or reopen levels.";
                if (reason != null) Text(sheet, reason);
                else
                {
                    double cap = Math.Max(0, Number(b, "capacity"));
                    double idle = Flag(b, "mothballed") ? cap : Math.Min(cap, Math.Max(0, Number(b, "moth")));
                    var orders = Row(sheet);
                    Button(orders, "Idle one level", () => Send("set_idle", new { building = id, op = "idle", buildingName = Name(b) })).SetEnabled(cap > idle);
                    Button(orders, "Reopen one level", () => Send("set_idle", new { building = id, op = "open", buildingName = Name(b) })).SetEnabled(idle > 0);
                    Button(orders,"Downsize",()=>Send("downsize",new {building=id,buildingName=Name(b)}))
                        .SetEnabled(Number(b,"levels")>=2 && !Flag(b,"bankHeld"));
                    Text(sheet, "Levels you idle stay idle until you reopen them.", 13);
                }

                if(sheet.name=="site-method-cards")return;

                void ShowRecipe(VisualElement target, Recipe r)
                {
                    string Flow(Recipe.Flow f) => $"{Caption(f.IsService ? services[f.Index] : tables["goods"][f.Index])} × {f.PerCapacity:0.####}";
                    string Job(Recipe.Job j) => $"{(j.Profession < 0 ? "Workers" : Caption(tables["professions"][j.Profession]))} × {j.PerCapacity:0.####}";
                    Text(target, "Weekly amounts per unit of capacity at full production", 16, true);
                    if (r.Outputs.Length > 0) Text(target, "Output · " + string.Join(" · ", r.Outputs.Select(Flow)));
                    if (r.Inputs.Length + r.Running.Length > 0) Text(target, "Inputs · " + string.Join(" · ", r.Inputs.Concat(r.Running).Select(Flow)));
                    if (r.Staff.Length > 0) Text(target, "Staff · " + string.Join(" · ", r.Staff.Select(Job)));
                }

                Text(sheet, "Production methods", 22, true);
                var methods = tables.Rows("methods").Where(m => (string)m["building"] == type).ToArray();
                if (methods.Length == 0) { ShowRecipe(sheet, recipe); return; }
                var parts = recipe.Id.Split('+');
                var steps = tables.Rows("methodsteps").Where(m => (string)m["building"] == type &&
                    (string)m["group"] != "alias" && (string)m["group"] != "retired")
                    .GroupBy(m => (string)m["group"]).OrderBy(g => (int?)g.First()["groupOrder"] ?? int.MaxValue)
                    .Select(g => g.OrderBy(m => (int)m["step"]).ToArray());
                var groups = new[] { methods }.Concat(steps).ToArray();
                var selected = groups.Select(group => group.FirstOrDefault(m => parts.Contains((string)m["id"])) ?? group[0]).ToArray();
                Text(sheet, "Current · " + string.Join(" · ", selected.Select(Caption)));
                if (Flag(b, "playerMethod")) Text(sheet, "Owners will keep your chosen methods.", 15);
                var preview = new VisualElement();
                void Forecast(Recipe target)
                {
                    if (Flag(b, "plot") || !(view["methodInputs"]?[(string)b["state"]] is JObject local))
                    {
                        ShowRecipe(preview, target);
                        return;
                    }
                    double capacity = Number(b, "capacity");
                    var (scale,forecastUnit) = ForecastScale(capacity,b);
                    bool active = recipe.Id == target.Id;
                    var result = MethodForecast.Compare(tables, local, capacity, recipe, target);
                    double delta = (result.Predicted - result.Current) / scale;
                    Text(preview, $"At full staffing · per {forecastUnit} each week", 18, true);
                    Text(preview, active ? $"Weekly balance £{result.Current / scale:N2}" :
                        $"Weekly balance £{result.Current / scale:N2} → £{result.Predicted / scale:N2}   ·   Change {delta:+£#,0.00;-£#,0.00;£0.00}", 19, true);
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
                            double before = (output ? x.Made : x.Used) / scale;
                            double after = (output ? x.NextMade : x.NextUsed) / scale;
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
                        double people = (active ? j.after : j.after - j.before) * 1000 / scale;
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
                    var line=Row(sheet);
                    line.style.flexWrap=Wrap.NoWrap;
                    string PlateKey()=>CampaignScreen.LuxuryChoice(type,selected[pos])??"pm-"+selected[pos]["id"];
                    var plate=CampaignScreen.Art(line,PlateKey(),32,32);
                    Text(line,i==0?"Technique":(string)group[0]["groupName"]??(string)group[0]["group"],13,true).style.width=96;
                    var field = new DropdownField(group.Select(Caption).ToList(), Array.IndexOf(group, selected[i]));
                    field.style.color = Cream;
                    field.style.height = 32;
                    field.style.fontSize = 13;
                    field.style.flexGrow=1;field.style.flexBasis=0;field.style.minWidth=0;
                    field.SetEnabled(own && !Flag(b,"bankHeld") && !retooling.Contains(id));
                    field.RegisterValueChangedCallback(_ => {
                        selected[pos] = group[field.index];
                        plate.image=CampaignScreen.MethodPainting(PlateKey());
                        Preview(pos);
                    });
                    line.Add(field);
                }
                if (!own || Flag(b, "bankHeld") || retooling.Contains(id))
                    Text(sheet, Flag(b, "bankHeld") ? "Under bank control until sold." : !own ? "Outside government control." : "Retooling is underway.");
                sheet.Add(preview);
                Preview();
            }
            buildingId ??= (string)view["selectedBuilding"];
            var selectedBuilding = buildings.FirstOrDefault(x => (string)x["id"] == buildingId);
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
            label.style.fontSize = Math.Min(17,size>15?size-2:size);
            label.style.marginTop = 2;
            label.style.marginBottom = 2;
            label.style.color = gold ? Gold : Cream;
            parent.Add(label);
            return label;
        }

        static Button Button(VisualElement parent, string text, Action action)
        {
            var b = new Button(action) { text = text, enableRichText = false };
            CampaignScreen.Enamel(b);
            b.style.fontSize = 13;
            b.style.minHeight = 27;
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
