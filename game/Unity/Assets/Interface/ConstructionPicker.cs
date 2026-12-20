using System;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;
using UnityEngine;
using UnityEngine.UIElements;

namespace Ledger.Player
{
    public sealed partial class CampaignScreen
    {
        // Pending orders have not yet reached the worker's queue. Account for
        // them when reopening the picker before settlement.
        readonly Dictionary<(string type,string state),double> submittedLevels = new Dictionary<(string,string),double>();
        CampaignSession pickerSession;
        int pickerWeek;

        void ConstructionPicker(JObject view)
        {
            var panel = Panel();
            if (!(view["construction"] is JObject plan) || !(plan["states"]?.First?["choices"] is JArray first) || first.Count==0)
            {
                Text(panel,"No government construction is available.",14);
                Control(panel,"Construction queue",()=>Open("construction"));
                return;
            }
            if (pickerSession!=session || pickerWeek!=(int)view["week"])
            {
                submittedLevels.Clear();
                pickerSession=session;
                pickerWeek=(int)view["week"];
            }
            var types=first.Select(x=>(string)x["type"]).ToArray();
            JObject Building(string id)=>setup.Tables.Find("buildings",id);
            string Name(string id)=>(string)Building(id)?["name"] ?? id;
            string Group(string id)=>((string)Building(id)?["group"] ?? "Other").Split(':',',','(')[0].Split(new[]{" and "},StringSplitOptions.None)[0].Trim();
            string State(string id)=>(string)setup.Tables.Find("states",id)?["name"] ?? id;
            string Icon(string id)=>paintings?["bi-"+id]!=null ? "bi-"+id : id=="construction" ? "ui-ic-crane" : "ui-rail-building";
            string selected=(string)view["pickedType"];
            if (!types.Contains(selected)) selected=types[0];
            string group=Group(selected);
            int levels=1;
            bool availableOnly=false;
            var dock=new VisualElement { name="plans" };
            page.Add(dock);
            dock.style.backgroundImage=Lacquer(true);
            dock.style.borderTopWidth=2;
            dock.style.borderTopColor=Brass;
            var tabs=Row(dock);
            tabs.style.marginBottom=0;
            tabs.style.justifyContent=Justify.Center;
            var tiles=new ScrollView(ScrollViewMode.Horizontal);
            tiles.style.flexGrow=1;
            tiles.style.minHeight=0;
            tiles.horizontalScrollerVisibility=ScrollerVisibility.Auto;
            tiles.contentContainer.style.flexDirection=FlexDirection.Row;
            tiles.contentContainer.style.justifyContent=Justify.Center;
            dock.Add(tiles);

            Button ButtonAt(VisualElement root,string text,Action click,bool active=false)
            {
                var button=Control(root,text,click);
                button.style.paddingLeft=button.style.paddingRight=7;
                button.style.fontSize=13;
                button.style.height=25;
                button.style.marginRight=2;
                Enamel(button);
                if (active) Edge(button,Brass,2);
                return button;
            }
            void PaintDock()
            {
                tabs.Clear();
                tiles.Clear();
                foreach (string category in types.Select(Group).Distinct())
                    ButtonAt(tabs,category,()=>{ group=category; tiles.scrollOffset=Vector2.zero; PaintDock(); },group==category);
                var catalog=types.Where(x=>Group(x)==group).ToList();
                tiles.contentContainer.style.justifyContent=catalog.Count>14 ? Justify.FlexStart : Justify.Center;
                foreach (string id in catalog)
                {
                    var item=ButtonAt(tiles,"",()=>{ selected=id; PaintDock(); PaintRows(); },id==selected);
                    item.style.flexDirection=FlexDirection.Column;
                    item.style.flexShrink=0;
                    item.style.paddingLeft=item.style.paddingRight=2;
                    item.style.width=86;
                    item.style.height=87;
                    item.style.alignItems=Align.Center;
                    item.style.justifyContent=Justify.Center;
                    Art(item,Icon(id),38,38);
                    if ((string)first[Array.IndexOf(types,id)]["reason"]=="locked")
                    {
                        var icon=Art(item,"ui-ic-lock",16,16);
                        icon.style.position=Position.Absolute;
                        icon.style.right=icon.style.top=2;
                        item.style.opacity=.65f;
                    }
                    var title=Text(item,Name(id),11);
                    title.style.marginTop=title.style.marginBottom=0;
                    title.style.width=80;
                    title.style.unityTextAlign=TextAnchor.MiddleCenter;
                    title.pickingMode=PickingMode.Ignore;
                    int index=Array.IndexOf(types,id);
                    var cost=plan["states"].Select(x=>(double?)x["choices"][index]["cost"]).Min();
                    if (cost.HasValue)
                    {
                        var price=Text(item,$"From £{cost:N0}",11,true);
                        price.style.marginTop=price.style.marginBottom=0;
                        price.pickingMode=PickingMode.Ignore;
                    }
                    item.tooltip=Name(id)+" · Select to compare state estimates";
                }
            }
            var hero=WelcomeLine(panel,Icon(selected),42);
            var picture=hero.Q<Image>();
            var heading=Text(hero,"",16,true);
            heading.style.flexShrink=1;
            var estimate=Text(panel,"",13,true);
            estimate.style.unityTextAlign=TextAnchor.MiddleCenter;
            var links=Row(panel);
            links.style.marginBottom=1;
            ButtonAt(links,"Construction queue",()=>Open("construction"));
            ButtonAt(links,"Technology",()=>Open("research"));
            var filter=ButtonAt(links,"All states",null);
            filter.style.color=Paper;

            filter.tooltip="Toggle between all states and eligible states only";
            var sizes=Row(panel);
            sizes.style.marginBottom=1;
            Button all=null;
            var status=Text(panel,(string)view["result"] ?? "",13,true);
            var list=new VisualElement();
            panel.Add(list);
            var orders=new Dictionary<string,JObject>();
            all=ButtonAt(panel,"Build all",()=>Queue(null));
            filter.clicked+=()=>{availableOnly=!availableOnly; PaintRows();};
            all.PlaceInFront(sizes);

            void Queue(string target)
            {
                double total=0;
                int count=0;
                string error=null;
                foreach (var pair in orders)
                {
                    if (target!=null && pair.Key!=target) continue;
                    try
                    {
                        session.Issue(new JObject {["kind"]="state_build",["nation"]=view["nation"],["args"]=pair.Value});
                        var key=(selected,pair.Key);
                        submittedLevels.TryGetValue(key,out double sent);
                        double size=(double)pair.Value["size"];
                        submittedLevels[key]=sent+size;
                        total+=size;
                        count++;
                    }
                    catch(Exception e) {error=e.Message;break;}
                }
                pending=$"{Name(selected)} · {total:0.##} levels submitted in {count} state(s). Check the queue after settlement.";
                status.text=pending+(error==null ? "" : " "+error);
                PaintRows();
            }

            void PaintRows()
            {
                heading.text="Select in which State to build "+Name(selected);
                picture.image=Painting(Icon(selected));
                sizes.Clear();
                Text(sizes,"Levels    ",13);
                foreach (int value in new[]{1,5,10,100,0})
                    ButtonAt(sizes,value==0 ? "Max" : value.ToString(),()=>{levels=value; PaintRows();},levels==value);
                list.Clear();
                orders.Clear();
                filter.text=availableOnly?"Eligible only":"All states";
                int column=Array.IndexOf(types,selected);
                var prices=plan["states"].Select(x=>(double?)x["choices"][column]["cost"]).Where(x=>x.HasValue).Select(x=>x.Value).ToArray();
                estimate.text=prices.Length==0 ? "No construction estimate" :
                    prices.Max()-prices.Min()<1 ? $"£{prices.Min():N0} per level" : $"£{prices.Min():N0} to £{prices.Max():N0} per level";
                var header=WelcomeLine(list,null);
                header.style.backgroundImage=Lacquer(true);
                void Cell(VisualElement parent,string text,int width)
                {
                    var label=Text(parent,text,13);
                    if (width==0) { label.style.flexGrow=1; label.style.flexShrink=1; label.style.minWidth=0; }
                    else { label.style.width=width; label.style.flexShrink=0; }
                    label.style.marginTop=label.style.marginBottom=2;
                }
                Cell(header,"State",0); Cell(header,"Room",56); Cell(header,"Levels",53); Cell(header,"Estimate",88); Cell(header,"",42);
                foreach (var state in plan["states"])
                {
                    string id=(string)state["state"];
                    var quote=state["choices"][column];
                    string reason=(string)quote["reason"];
                    double? room=(double?)quote["room"],cost=(double?)quote["cost"];
                    submittedLevels.TryGetValue((selected,id),out double sent);
                    if (room.HasValue) room=Math.Max(0,room.Value-sent);
                    if (room<1 && reason==null) reason="no_room";
                    double size=levels==0 ? room ?? 1 : Math.Min(levels,room ?? levels);
                    bool allowed=reason==null && cost.HasValue && !session.Ended;
                    if (allowed)
                    {
                        var args=new JObject {["state"]=id,["type"]=selected,["size"]=size};
                        if (quote["leg"]?.Type==JTokenType.Integer) args["leg"]=quote["leg"];
                        orders[id]=args;
                    }
                    else if (availableOnly) continue;
                    var line=WelcomeLine(list,null);
                    line.style.backgroundColor=(Color)(allowed ? new Color32(32,64,40,255) : new Color32(54,47,41,255));
                    if(id==(string)view["pickedState"]){
                        Edge(line,BarGold,1,2);
                        line.schedule.Execute(()=>{if(line.panel!=null)panel.ScrollTo(line);});
                    }
                    line.style.marginBottom=2;
                    line.style.paddingLeft=4;
                    string place=State(id)+((string)quote["end"] is string end ? " → "+State(end) : "");
                    Cell(line,place+(sent>0 ? $" (+{sent:0.##})" : ""),0);
                    if (allowed)
                    {
                        Cell(line,room.HasValue ? $"{room:0.##}" : "—",56);
                        Cell(line,$"{size:0.##}",53);
                        Cell(line,$"£{size*cost:N0}",88);
                        var add=ButtonAt(line,"+",()=>Queue(id));
                        add.style.width=34;
                        add.style.fontSize=18;
                        add.style.color=(Color)new Color32(148,224,147,255);
                        Edge(add,Brass,1,5);
                        add.tooltip=$"Queue {size:0.##} in {place} · {quote["weeks"]} weeks per level at full pace";
                        string materials=string.Join(" · ",quote["materials"].Select(m=>
                            $"{setup.Tables.Find("goods",(string)m["good"])?["name"] ?? m["good"]} × {(double)m["qty"]*size:N2}"+((bool)m["shortage"]?" (shortage)":"")));
                        var details=Text(list,$"{quote["weeks"]} weeks per level at full pace    "+materials,12);
                        details.style.display=DisplayStyle.None;
                        line.RegisterCallback<ClickEvent>(e=>{
                            if (e.target is Button) return;
                            details.style.display=details.style.display.value==DisplayStyle.None ? DisplayStyle.Flex : DisplayStyle.None;
                        });
                        line.tooltip=materials;
                    }
                    else Cell(line,reason switch {
                        "locked"=>"Requires research", "no_room"=>"No room", "no_leg"=>"No eligible rail link",
                        "no_fiscal"=>"No government construction", _=>reason?.Replace('_',' ') ?? "Unavailable"
                    },230);
                }
                all.text=$"Build All · Queue in {orders.Count} eligible states";
                all.SetEnabled(orders.Count>0);
                if (orders.Count==0 && availableOnly) Text(list,"No eligible states. Clear the filter to see why.",13);
            }
            PaintDock();
            PaintRows();
            Decorate(panel);
        }
    }
}
