using System;
using System.Linq;
using System.Collections.Generic;
using Ledger.Simulation;
using Newtonsoft.Json.Linq;
using UnityEngine;
using UnityEngine.UIElements;

namespace Ledger.Player
{
    public sealed partial class CampaignScreen
    {
        static void ConstructionDetailHint(VisualElement box,VisualElement anchor,string text)
        {
            box.style.unityBackgroundImageTintColor=new Color(.78f,.71f,.66f);
            void Heading(string caption)
            {
                var heading=HintLabel(box,caption,16,true);
                heading.style.color=(Color)new Color32(247,222,172,255);
                heading.style.borderBottomWidth=1;
                heading.style.borderBottomColor=Brass;
                heading.style.paddingBottom=4;
                heading.style.marginBottom=4;
            }
            void Shortcut(string instruction)
            {
                var line=HintLabel(box,instruction,13);
                line.style.color=(Color)new Color32(123,208,193,255);
                line.style.unityFontStyleAndWeight=FontStyle.Italic;
            }
            if(anchor.ClassListContains("construction-spending-hint"))
            {
                if(!(anchor.userData is ValueTuple<JObject,GameTables> purchases))
                {
                    HintLabel(box,text,14);
                    return;
                }
                var (goods,tables)=purchases;
                Heading("Goods for Construction");
                void Amount(string caption,double value,bool total,string good=null)
                {
                    var row=new VisualElement {pickingMode=PickingMode.Ignore};
                    box.Add(row);
                    row.style.flexDirection=FlexDirection.Row;
                    row.style.alignItems=Align.Center;
                    if(good!=null)GoodsPicture(row,good,16);
                    var label=HintLabel(row,caption,13,total);
                    label.style.flexGrow=1;
                    if(total)label.style.color=BarGold;
                    var amount=HintLabel(row,$"£{value:N2}",13,total);
                    amount.style.flexShrink=0;
                    amount.style.marginLeft=8;
                    if(value>0)amount.style.color=(Color)new Color32(242,153,122,255);
                }
                Amount("Total this week",(double)goods["gov"]["total"]+(double)goods["priv"]["total"],true);
                void Purchases(string caption,JToken side)
                {
                    var divider=new VisualElement {pickingMode=PickingMode.Ignore};
                    box.Add(divider);
                    divider.style.height=1;
                    divider.style.marginTop=divider.style.marginBottom=4;
                    divider.style.backgroundColor=FineRule;
                    Amount(caption,(double)side["total"],true);
                    var items=(JArray)side["lines"];
                    // The ledger always lists every purchase. Bound the non-scrolling hover.
                    const int limit=8;
                    foreach(var item in items.Take(limit))
                    {
                        string id=(string)item["good"];
                        Amount((string)tables.Find("goods",id)?["name"]??id,(double)item["value"],false,id);
                    }
                    if(items.Count>limit)HintLabel(box,$"{items.Count-limit} more in the ledger",12);
                    Amount("Wages",(double)side["wage"],false);
                }
                Purchases("Government construction",goods["gov"]);
                Purchases("Private construction",goods["priv"]);
                if(goods["chart"]?["values"] is JArray series)
                    ConstructionHistory(box,series.Values<double?>().ToArray(),"Weekly construction spending","construction-spending-history");
                Shortcut("Click for weekly purchases, treasury and reserve");
                return;
            }
            if(anchor is Button && !anchor.ClassListContains("construction-project-title"))
            {
                bool up=text.StartsWith("Up · ",StringComparison.Ordinal);
                Heading(up?"Move Up in Construction Queue":"Move Down in Construction Queue");
                Shortcut(up?"Click to move up one place":"Click to move down one place");
                Shortcut(up?"Ctrl-click or Alt-click to move first":"Ctrl-click or Alt-click to move last");
                return;
            }
            var lines=text.Split('\n');
            if(anchor.ClassListContains("construction-project-title"))
            {
                // The live name can itself contain separators. Use the full caption even when the row splits it.
                string name=anchor.userData as string ?? anchor.Q<Label>()?.text;
                const string action="Click for spending and materials";
                int at=lines[0].LastIndexOf(" · "+action,StringComparison.Ordinal);
                if(string.IsNullOrEmpty(name) || !lines[0].StartsWith(name+" · ",StringComparison.Ordinal) || at<name.Length+3)
                {
                    HintLabel(box,text,14);
                    return;
                }
                Heading(name);
                HintLabel(box,lines[0].Substring(name.Length+3,at-name.Length-3)+lines[0].Substring(at+3+action.Length),14);
                for(int i=1;i<lines.Length;i++)HintLabel(box,lines[i],13);
                Shortcut(action);
                return;
            }
            Heading(lines[0]);
            for(int i=1;i<lines.Length;i++)
            {
                var figure=HintLabel(box,lines[i],i==1?14:13);
                if(lines[i].StartsWith("Change since last week · +",StringComparison.Ordinal))
                    figure.style.color=(Color)new Color32(159,218,137,255);
                else if(lines[i].StartsWith("Change since last week · −",StringComparison.Ordinal))
                    figure.style.color=(Color)new Color32(242,153,122,255);
            }
            if(anchor.userData is double?[] values)ConstructionHistory(box,values,"Investment Pool","construction-pool-history");
        }

        static void ConstructionHistory(VisualElement box,double?[] values,string caption,string chartName)
        {
            var frame=new VisualElement {pickingMode=PickingMode.Ignore};
            box.Add(frame);
            frame.style.backgroundImage=Binding("inset");
            frame.style.marginTop=6;
            frame.style.paddingLeft=frame.style.paddingRight=6;
            frame.style.paddingBottom=5;
            Edge(frame,FineRule);
            var title=HintLabel(frame,caption,14,true);
            title.style.color=BarGold;
            title.style.unityTextAlign=TextAnchor.MiddleCenter;
            var row=new VisualElement {pickingMode=PickingMode.Ignore};
            frame.Add(row);
            row.style.flexDirection=FlexDirection.Row;
            var scale=new VisualElement {pickingMode=PickingMode.Ignore};
            row.Add(scale);
            scale.style.width=58;
            scale.style.justifyContent=Justify.SpaceBetween;
            var chart=new VisualElement {name=chartName,pickingMode=PickingMode.Ignore};
            row.Add(chart);
            chart.style.flexGrow=1;
            chart.style.height=98;
            chart.style.backgroundColor=(Color)new Color32(31,26,24,192);
            Edge(chart,FineRule,1,0);
            bool enough=values.Count(v=>v.HasValue)>=2;
            double high=values.Max()??0,low=values.Min()??0;
            if(enough)
            {
                string top=ConstructionScreen.DisplayMoney(high),bottom=ConstructionScreen.DisplayMoney(low);
                if(high!=low && top==bottom)
                {
                    // Prefer whole pounds, then finer precision while both amounts fit the gutter.
                    for(int digits=0;digits<=4;digits++)
                    {
                        string format="N"+digits;
                        string upper="£"+high.ToString(format),lower="£"+low.ToString(format);
                        if(Math.Max(upper.Length,lower.Length)>10)break;
                        if(upper==lower || Math.Round(high,digits)==Math.Round(low,digits))continue;
                        top=upper;
                        bottom=lower;
                        break;
                    }
                    if(top==bottom)
                    {
                        // A tiny spread on a large balance needs a relative scale, not wider labels.
                        title.text=caption+" · above low";
                        double spread=high-low;
                        top=spread>=.01 && spread<100000?$"+£{spread:N2}":$"+£{spread:0.##E+0}";
                        bottom="£0";
                    }
                }
                int gutter=Math.Max(58,Math.Max(top.Length,bottom.Length)*7+8);
                scale.style.width=gutter;
                scale.style.flexShrink=0;
                HintLabel(scale,top,11).style.color=MutedInk;
                if(high!=low)HintLabel(scale,bottom,11).style.color=MutedInk;
                else scale.style.justifyContent=Justify.Center;
                var dates=new VisualElement {pickingMode=PickingMode.Ignore};
                frame.Add(dates);
                dates.style.marginLeft=gutter;
                dates.style.flexDirection=FlexDirection.Row;
                dates.style.justifyContent=Justify.SpaceBetween;
                HintLabel(dates,values.Length==2?"1 week ago":$"{values.Length-1} weeks ago",11).style.color=MutedInk;
                HintLabel(dates,"Latest",11).style.color=MutedInk;
            }
            else
            {
                chart.style.justifyContent=Justify.Center;
                HintLabel(chart,"No historical data",13).style.unityTextAlign=TextAnchor.MiddleCenter;
            }
            chart.generateVisualContent+=ctx=>{
                float width=chart.contentRect.width-8,height=chart.contentRect.height-8;
                if(width<=0||height<=0)return;
                var pen=ctx.painter2D;
                pen.strokeColor=new Color32(217,196,169,38);
                pen.lineWidth=.7f;
                pen.BeginPath();
                for(int j=0;j<=6;j++){
                    float y=4+height*j/6;
                    pen.MoveTo(new Vector2(4,y));pen.LineTo(new Vector2(width+4,y));
                }
                for(int j=0;j<=16;j++){
                    float x=4+width*j/16;
                    pen.MoveTo(new Vector2(x,4));pen.LineTo(new Vector2(x,height+4));
                }
                pen.Stroke();
                if(!enough)return;
                pen.strokeColor=BarIvory;
                pen.lineWidth=2;
                pen.BeginPath();
                for(int i=0;i<values.Length;i++){
                    if(!(values[i] is double value))continue;
                    var point=new Vector2(4+width*i/(values.Length-1),4+height*(high==low?.5f:(float)((high-value)/(high-low))));
                    if(i>0&&values[i-1].HasValue)pen.LineTo(point);
                    else {
                        pen.MoveTo(point);
                        // Preserve isolated observations without bridging missing weeks.
                        if(i+1==values.Length||!values[i+1].HasValue)pen.LineTo(point+Vector2.right*2);
                    }
                }
                pen.Stroke();
            };
        }

        internal void SyncQueueRoom()=>SyncBuildOrders(session.DisplayDay.Week);

        // Reports contain settled rows. Replay accepted edits on private lists only,
        // including when reopening a panel before the next weekly publication.
        internal void PendingConstruction(List<JObject> sites,List<JObject> queue,string nation)
        {
            foreach(var cmd in session.PendingOrders)
                if((string)cmd["nation"]==nation) ApplyConstructionEdit(sites,queue,cmd);
        }

        internal static void ApplyConstructionEdit(List<JObject> sites,List<JObject> queue,JObject cmd)
        {
            string kind=(string)cmd["kind"];
            if(kind=="state_build" && cmd["args"] is JObject build &&
                build["state"]?.Type==JTokenType.String && build["type"]?.Type==JTokenType.String)
            {
                double size=(double?)build["size"]??1;
                if(!(size>0))return;
                bool front=(string)cmd["src"]!="ai" && (bool?)build["front"]==true;
                var row=new JObject {["state"]=build["state"],["type"]=build["type"],["size"]=size,
                    ["leg"]=build["leg"],["front"]=front};
                if(front)queue.Insert(0,row);
                else if((bool?)build["priority"]==true)
                {
                    int before=queue.FindIndex(x=>(bool?)x["front"]!=true);
                    queue.Insert(before<0?queue.Count:before,row);
                }
                else queue.Add(row);
                return;
            }
            if(kind!="state_site_cancel" && kind!="state_build_cancel" && kind!="state_build_move")return;
            var args=cmd["args"];
            bool Matches(JToken row)=>(string)row["type"]==(string)args["type"] && (string)row["state"]==(string)args["state"];
            if(kind=="state_build_move" && args["site"]!=null)
            {
                int from=sites.FindIndex(row=>row["cancel"] is JObject c && Matches(c) &&
                    (int?)c["site"]==(int?)args["site"] && (int?)c["started"]==(int?)args["started"]);
                if(from<0)return;
                string direction=(string)args["dir"];
                int step=direction=="up" || direction=="top"?-1:1;
                int target=from;
                for(int i=from+step;(uint)i<(uint)sites.Count;i+=step)
                {
                    if(!(sites[i]["cancel"] is JObject))continue;
                    target=i;
                    if(direction=="up" || direction=="down")break;
                }
                if(target==from)return;
                var project=sites[from];
                sites.RemoveAt(from);
                sites.Insert(target,project);
                return;
            }
            if(kind=="state_site_cancel")
            {
                bool Selected(JObject row)=>row["cancel"] is JObject c && Matches(c) &&
                    (int?)c["site"]==(int?)args["site"] && (int?)c["started"]==(int?)args["started"];
                if((bool?)args["all"]==true && sites.Exists(Selected))
                    sites.RemoveAll(row=>row["cancel"] is JObject c && Matches(c));
                else sites.RemoveAll(Selected);
                return;
            }
            if(!((int?)args["index"] is int index) || (uint)index>=(uint)queue.Count || !Matches(queue[index]))return;
            var item=queue[index];
            if(kind=="state_build_cancel"){queue.RemoveAt(index);return;}
            int to=(string)args["dir"] switch {"top"=>0,"bottom"=>queue.Count-1,"up"=>index-1,"down"=>index+1,_=>index};
            if((uint)to>=(uint)queue.Count || to==index)return;
            queue.RemoveAt(index);
            queue.Insert(to,item);
        }

        internal static void QueueArt(VisualElement row,string type,int size=34)
        {
            var icon=Art(row,BuildingPaintingKey(type),size,size);
            if(icon.image==null) icon.image=Painting("ui-ic-crane");
            Edge(icon,Brass,1,3);
        }
        internal static Texture2D QueueLayer(string key,bool large=true) => Painting(key,large);
        static void QueueFrameArt(VisualElement heading,Texture2D frame)
        {
            var upperLeft=QueueLayer("cq-upper-left");
            var upperRight=QueueLayer("cq-upper-right");
            var lowerLeft=QueueLayer("cq-lower-left");
            var lowerRight=QueueLayer("cq-lower-right");
            var crest=QueueLayer("cq-crest");
            var rail=QueueLayer("cq-rail");
            if(!upperLeft || !upperRight || !lowerLeft || !lowerRight || !crest || !rail)
            {
                heading.style.backgroundImage=frame;
                return;
            }
            // Sample the uninterrupted painted field below the directory eagle.
            // Fit the trim independently so the gilded curves keep their native proportions.
            var field=new Image{image=frame,uv=new Rect(.21f,.09f,.58f,.54f),
                scaleMode=ScaleMode.ScaleAndCrop,pickingMode=PickingMode.Ignore};
            PlaceBox(field,0,0,438,80);
            heading.Add(field);
            void Fitting(Texture2D texture,float left,float top,float width)
            {
                var piece=new Image{image=texture,scaleMode=ScaleMode.ScaleToFit,pickingMode=PickingMode.Ignore};
                PlaceBox(piece,left,top,width,width*texture.height/texture.width);
                heading.Add(piece);
            }
            // Exclude the dark end caps, then overlap the inner enamel by one unit.
            for(int i=0;i<7;i++)
            {
                var tile=new Image{image=rail,uv=new Rect(.055f,0,.89f,1),
                    scaleMode=ScaleMode.StretchToFill,pickingMode=PickingMode.Ignore};
                PlaceBox(tile,46+i*49,0,50,50f*rail.height/(.89f*rail.width));
                heading.Add(tile);
            }
            var lowerRule=new VisualElement{pickingMode=PickingMode.Ignore};
            PlaceBox(lowerRule,31,77,373,3);
            lowerRule.style.backgroundColor=(Color)new Color32(117,86,42,255);
            lowerRule.style.borderTopWidth=1;
            lowerRule.style.borderTopColor=Brass;
            heading.Add(lowerRule);
            Fitting(upperLeft,0,0,50);
            Fitting(upperRight,388,0,50);
            Fitting(lowerLeft,0,80-49f*lowerLeft.height/lowerLeft.width,49);
            Fitting(lowerRight,389,80-49f*lowerRight.height/lowerRight.width,49);
            Fitting(crest,192.5f,0,53);
        }

        internal static void QueueStyle(Button button) => Enamel(button);
        static Button ConstructionSeal(VisualElement root,string art,string tip,int diameter,Action action)
        {
            var button=Seal(root,art,tip,diameter,action);
            if(QueueLayer("cq-queue-control-navy-face-01") is Texture2D face &&
                QueueLayer("cq-queue-control-rim-01") is Texture2D rim)
            {
                button.style.backgroundImage=face;
                var ring=new Image {image=rim,pickingMode=PickingMode.Ignore,scaleMode=ScaleMode.StretchToFill};
                ring.style.position=Position.Absolute;
                ring.style.left=ring.style.right=ring.style.top=ring.style.bottom=0;
                button.Add(ring);
            }
            return button;
        }

        internal static Button QueueSeal(VisualElement root,string key,string tip,Action action,string glyph=null)
        {
            if(key is not ("close" or "up-arrow" or "down-arrow"))
            {
                bool spending=key=="coin" && Painting("queue-ui-balance")!=null;
                var ordinary=spending?ConstructionSeal(root,"queue-ui-balance",tip,24,action):
                    Seal(root,"ui-ic-"+key,tip,24,action);
                if(spending && ordinary.Q<Image>() is Image coin)
                    coin.style.width=coin.style.height=21;
                ordinary.AddToClassList("construction-side-hint");
                return ordinary;
            }
            var face=QueueLayer("cq-queue-control-navy-face-01");
            var rim=QueueLayer("cq-queue-control-rim-01");
            var cross=key=="close"?QueueLayer("cq-queue-control-cancel-x-01"):null;
            bool painted=face && rim && (key!="close" || cross!=null);
            if(!painted && key=="close" && Painting("action-close") is Texture2D disc)
            {
                var close=Seal(root,"ui-ic-coin",tip,24,action);
                close.Clear();
                close.text="";
                close.style.backgroundImage=disc;
                close.AddToClassList("construction-side-hint");
                return close;
            }
            var button=Seal(root,painted && key=="close"?"ui-ic-coin":"ui-ic-"+key,tip,24,action);
            button.AddToClassList("construction-side-hint");
            var image=button.Q<Image>();
            if(painted)
            {
                button.style.backgroundImage=face;
                var ring=new Image{image=rim,pickingMode=PickingMode.Ignore,scaleMode=ScaleMode.ScaleToFit};
                PlaceBox(ring,0,0,24,24);
                button.Add(ring);
                if(key=="close")
                {
                    if(image==null)
                    {
                        image=new Image{pickingMode=PickingMode.Ignore,scaleMode=ScaleMode.ScaleToFit};
                        button.Insert(0,image);
                    }
                    image.image=cross;
                    image.style.width=image.style.height=13;
                    button.text="";
                }
            }
            if(key=="close")return button;
            bool up=key=="up-arrow";
            var arrow=glyph is "⇈" or "⇊"?null:Painting(up?"queue-ui-move-up":"queue-ui-move-down");
            if(arrow!=null && image!=null)image.style.width=image.style.height=15;
            arrow??=Painting(up?"action-status-sort-up":"action-status-sort-down");
            if(glyph is "⇈" or "⇊")
            {
                // The queue font lacks double arrows. Mark the destination end of the rail instead.
                if(image==null || (arrow==null && image.image==null))
                {
                    image?.RemoveFromHierarchy();
                    button.text=up?"F":"L";
                    button.style.fontSize=13;
                    return button;
                }
                button.text="";
                if(arrow!=null)image.image=arrow;
                image.style.position=Position.Absolute;
                image.style.width=image.style.height=14;
                image.style.left=5;
                image.style.top=up?7:3;
                var cap=new VisualElement{pickingMode=PickingMode.Ignore};
                cap.style.position=Position.Absolute;
                cap.style.left=cap.style.right=6;
                cap.style.height=2;
                cap.style.top=up?4:18;
                cap.style.backgroundColor=(Color)new Color32(233,194,124,255);
                button.Add(cap);
            }
            else if(image!=null && arrow!=null)
            {
                image.image=arrow;
                button.text="";
            }
            else if(glyph!=null)
            {
                image?.RemoveFromHierarchy();
                button.text=glyph;
                button.style.fontSize=15;
            }
            return button;
        }
        internal void QueueBuild(VisualElement row,string type,string sid) =>
            BuildSeal(row,type,sid,"Order one level for the government",25);

        internal void QueueProject(VisualElement row,string type,string state)
        {
            var button=Control(row,"",()=>OpenBuildingProject(type,state));
            button.tooltip="Open this building";
            button.style.paddingLeft=button.style.paddingRight=0;
            button.style.paddingTop=button.style.paddingBottom=0;
            button.style.marginLeft=button.style.marginRight=0;
            button.style.width=button.style.height=26;
            button.style.marginTop=button.style.marginBottom=0;
            button.style.marginRight=4;
            button.style.flexShrink=0;
            QueueArt(button,type,25);
        }
        internal void QueuePlanner() => Plan(null);

        internal (int week,int orders) EstimateVersion => (session.DisplayDay.Week,session.OrderVersion);

        internal async void FetchReturns((int week,int orders) version,Func<bool> cancelled,Action<JObject> finish)
        {
            var active=session;
            int navigation=navigationVersion;
            bool Stopped()=>cancelled() || active.OrderVersion!=version.orders ||
                System.Threading.Volatile.Read(ref navigationVersion)!=navigation;
            JObject result=null;
            try
            {
                result=await System.Threading.Tasks.Task.Run(()=>active.Estimates(version.week,Stopped));
            }
            catch(OperationCanceledException) when(Stopped()){}
            catch(Exception e){Debug.LogException(e);}
            if(this==null || session!=active || cancelled())return;
            finish(!Stopped() && EstimateVersion==version ? result : null);
        }
        sealed class SectorChoices { public bool? expanded; }

        event Action BuildSubmitted;

        internal void WatchBuilds(VisualElement owner,Action refresh)
        {
            if(owner.panel!=null)BuildSubmitted+=refresh;
            owner.RegisterCallback<AttachToPanelEvent>(_=>BuildSubmitted+=refresh);
            owner.RegisterCallback<DetachFromPanelEvent>(_=>BuildSubmitted-=refresh);
        }

        internal void QueueSector(VisualElement root,JObject q,Func<string,string,double> ordered,ref Action refreshSectors)
        {
            var line=Row(root);
            line.style.flexWrap=Wrap.NoWrap;
            line.style.marginTop=line.style.marginBottom=4;
            var tile=Art(line,"bi-construction",73,73);
            tile.AddToClassList("construction-side-hint");
            tile.style.marginRight=7;
            if(tile.image==null)tile.image=Painting("ui-ic-crane",true);
            Edge(tile,Brass,1,4);
            var levels=Text(tile,q["eff"]["levels"]?.ToString()??"0",14,true);
            levels.pickingMode=PickingMode.Ignore;
            levels.style.position=Position.Absolute;
            levels.style.left=levels.style.bottom=1;
            levels.style.marginLeft=levels.style.marginBottom=0;
            levels.style.paddingLeft=levels.style.paddingRight=5;
            levels.style.backgroundColor=new Color(.06f,.09f,.1f,.94f);
            Edge(levels,Brass,1,2);
            var main=new VisualElement();
            main.style.flexGrow=1;main.style.flexBasis=0;
            line.Add(main);
            var title=Text(main,"Construction Sector",16,true);
            title.AddToClassList("construction-side-hint");
            title.style.minHeight=title.style.height=27;
            title.style.flexShrink=0;
            title.style.unityTextAlign=TextAnchor.MiddleLeft;
            title.style.backgroundImage=Painting("bn-directory-building-title",true)??Lacquer(true);
            title.style.color=Paper;
            title.style.paddingLeft=5;
            title.style.paddingTop=title.style.paddingBottom=3;
            title.style.marginTop=title.style.marginBottom=0;
            var stats=Row(main);
            stats.style.marginBottom=0;
            stats.style.marginTop=5;
            stats.style.alignItems=Align.Center;
            var capacity=Row(stats);
            ConstructionScreen.Inset(capacity);
            capacity.style.alignItems=Align.Center;
            capacity.style.paddingLeft=capacity.style.paddingRight=5;
            Art(capacity,"queue-ui-bricks",18,18);
            var eff=q["eff"];
            var points=Text(capacity,$"{eff["used"]:N1} / {eff["made"]:N1} pts",13);
            points.style.marginTop=points.style.marginBottom=0;
            points.style.paddingTop=points.style.paddingBottom=0;
            double full=(double?)eff["full"]??0,made=(double?)eff["made"]??0;
            points.tooltip=$"{made:N1} of {full:N1} points this week ({(full>0?made/full:1):P1})\nStaffing and open levels {eff["run"]:P1} · input throughput {eff["input"]:P1}\nPaid points advance projects at the end of Day 7.\n"+
                ((double?)eff["made"]==0?"No construction points were produced this week. Check construction sector staffing and inputs.":
                 (bool?)eff["dry"]==true?"All points in use. Build sectors or fix inputs to build faster.":"Spare points can fund more projects.");
            double cost=(double)q["spend"]["gov"]["week"]+(double)q["spend"]["priv"]["week"];
            bool zeroCost=Math.Round(cost,1)==0;
            var expenses=Text(stats,zeroCost?"£0.0 /wk":$"−£{cost:N1} /wk",13,true);
            ConstructionScreen.Inset(expenses);
            expenses.style.paddingLeft=expenses.style.paddingRight=7;
            expenses.style.unityTextAlign=TextAnchor.MiddleCenter;
            expenses.tooltip=$"Government £{q["spend"]["gov"]["week"]:N2} · Private £{q["spend"]["priv"]["week"]:N2}\nOpen Spending for purchases and wages.";
            expenses.style.color=zeroCost?Paper:(Color)new Color32(242,153,122,255);
            ConstructionSeal(stats,"queue-ui-government","Open the budget",28,()=>Open("budget")).style.marginLeft=StyleKeyword.Auto;
            const string buildIcon="queue-ui-add";
            ConstructionSeal(stats,buildIcon,"Build one construction sector first in the queue",28,()=>DirectBuild("construction",null,1,true)).SetEnabled(!session.Ended);
            if(q["eff"]["sectors"] is JArray rows && rows.Count>0)
            {
                var sectors=new VisualElement();
                root.Add(sectors);
                var choices=ReportMemory<SectorChoices>(root);
                bool expanded=choices.expanded ?? (Environment.GetEnvironmentVariable("LEDGER_UI_ROUTE")=="construction-sectors");
                var arrow=Art(title,"queue-ui-expand",13,13);
                arrow.style.position=Position.Absolute;
                arrow.style.left=5;
                arrow.style.top=7;
                if(arrow.image!=null)title.style.paddingLeft=22;
                void Fold()
                {
                    choices.expanded=expanded;
                    sectors.style.display=expanded?DisplayStyle.Flex:DisplayStyle.None;
                    arrow.image=Painting(expanded?"queue-ui-collapse":"queue-ui-expand");
                    if(arrow.image!=null)title.text="Construction Sector";
                    else title.text=(expanded?"▾ ":"▸ ")+"Construction Sector";
                }
                Fold();
                title.tooltip="Show sector levels, production methods and weekly points by state";
                title.AddToClassList(CampaignScreen.PressSurface);
                title.RegisterCallback<ClickEvent>(_=>{expanded=!expanded;Fold();});
                tile.pickingMode=PickingMode.Position;
                tile.tooltip="Construction Sector · "+levels.text+" levels\n"+title.tooltip;
                tile.AddToClassList(CampaignScreen.PressSurface);
                tile.RegisterCallback<ClickEvent>(_=>{expanded=!expanded;Fold();});
                title.focusable=true;
                title.RegisterCallback<NavigationSubmitEvent>(e=>{expanded=!expanded;Fold();e.StopPropagation();});
                string LabelFor(string table,string id)=>(string)setup.Tables.Find(table,id)?["name"]??id;
                string Methods(string ids)=>string.Join(", ",ids.Split('+').Select(id=>
                    (string)(setup.Tables.Find("methods",id)??setup.Tables.Find("methodsteps",id))?["name"]??id));
                var outputTrack=QueueLayer("queue-progress-track");
                var outputFill=QueueLayer("queue-progress-fill");
                foreach(var r in rows)
                {
                    string state=(string)r["state"],name=LabelFor("states",state);
                    var card=new VisualElement();
                    sectors.Add(card);
                    card.style.backgroundImage=Lacquer(true);
                    card.style.unityBackgroundImageTintColor=new Color(.55f,.59f,.62f);
                    Edge(card,new Color32(93,83,65,255),1,3);
                    card.style.paddingLeft=card.style.paddingRight=5;
                    card.style.paddingTop=card.style.paddingBottom=4;
                    card.style.marginBottom=3;
                    var sector=Row(card);
                    sector.style.flexWrap=Wrap.NoWrap;
                    string methods=Methods((string)r["method"]??"");
                    void OpenMethods()=>Navigate("site",(string)r["id"]);
                    var open=Control(sector,"",OpenMethods);
                    string output=$"{r["made"]:0.#}/{r["full"]:0.#} per week";
                    string unit=(double?)r["levels"]==1?"level":"levels";
                    void UpdateLevel()
                    {
                        double added=ordered("construction",state);
                        open.text=$"{name} · {r["levels"]} {unit}"+(added>0?$" +{added:0.#} building":"");
                        open.tooltip=open.text+"\n"+methods+"\n"+output+"\nOpen production methods";
                    }
                    UpdateLevel();
                    refreshSectors+=UpdateLevel;
                    open.style.whiteSpace=WhiteSpace.Normal;
                    open.style.flexGrow=1;
                    open.style.flexBasis=0;
                    open.style.height=StyleKeyword.Auto;
                    open.style.minHeight=27;
                    open.style.paddingLeft=open.style.paddingRight=6;
                    open.style.fontSize=13;
                    Enamel(open);
                    open.style.unityTextAlign=TextAnchor.MiddleLeft;
                    open.AddToClassList("construction-side-hint");
                    ConstructionSeal(sector,buildIcon,"Build one level in "+name+" first in the queue",27,()=>DirectBuild("construction",state,1,true)).SetEnabled(!session.Ended);
                    var details=Row(card);
                    details.style.marginTop=2;
                    details.style.marginBottom=0;
                    details.style.flexWrap=Wrap.Wrap;
                    details.style.alignItems=Align.Center;
                    if(methods.Length>0)
                    {
                        var method=Control(details,"",OpenMethods);
                        Enamel(method);
                        method.style.flexDirection=FlexDirection.Row;
                        method.style.alignItems=Align.Center;
                        method.style.flexBasis=154;
                        method.style.flexGrow=1;
                        method.style.minHeight=30;
                        method.style.height=StyleKeyword.Auto;
                        method.style.marginLeft=method.style.marginTop=method.style.marginBottom=0;
                        method.style.marginRight=4;
                        method.style.paddingLeft=method.style.paddingRight=3;
                        method.tooltip=methods+"\nOpen production methods";
                        method.AddToClassList("construction-side-hint");
                        var key="pm-"+((string)r["method"]).Split('+')[0];
                        var symbol=Art(method,key,24,24);
                        if(symbol.image==null)symbol.image=Painting("action-methods");
                        if(symbol.image==null)symbol.RemoveFromHierarchy();
                        var caption=Text(method,methods,12);
                        caption.style.flexGrow=1;
                        caption.style.flexBasis=0;
                        caption.style.minWidth=0;
                        caption.style.whiteSpace=WhiteSpace.Normal;
                        caption.style.marginTop=caption.style.marginBottom=0;
                        caption.style.marginLeft=4;
                        caption.pickingMode=PickingMode.Ignore;
                    }
                    var meter=new VisualElement();
                    details.Add(meter);
                    ConstructionScreen.ProjectTrack(meter,outputTrack);
                    meter.style.marginRight=0;
                    meter.style.flexBasis=148;
                    meter.style.flexGrow=2;
                    double stateFull=(double?)r["full"]??0;
                    double stateMade=(double?)r["made"]??0;
                    float fraction=stateFull>0?Mathf.Clamp01((float)(stateMade/stateFull)):0;
                    ConstructionScreen.ProjectFill(meter,fraction,outputFill,null,showLip:false);
                    var well=Text(meter,output,13);
                    well.AddToClassList("construction-sector-output");
                    well.style.marginTop=well.style.marginBottom=0;
                    well.style.paddingLeft=well.style.paddingRight=7;
                    well.style.minHeight=23;
                    well.style.whiteSpace=WhiteSpace.Normal;
                    well.style.unityTextAlign=TextAnchor.MiddleRight;
                    well.style.textShadow=new TextShadow{offset=new Vector2(0,1),blurRadius=1.5f,color=Color.black};
                    well.pickingMode=PickingMode.Position;
                    meter.AddToClassList(CampaignScreen.PressSurface);
                    meter.RegisterCallback<ClickEvent>(_=>OpenMethods());
                    if(r["shorts"] is JArray shortages && shortages.Count>0)
                        Text(card,"Short of "+string.Join(", ",shortages.Select(x=>$"{LabelFor("goods",(string)x["good"])} {x["fill"]:P0} supplied")),12,true);
                    if((string)r["to"] is string to)Text(card,$"Switching to {Methods(to)} · {r["got"]:P0} of equipment delivered",12,true);
                }
            }
            double? change=(double?)q["pool"]["change"];
            string delta=change.HasValue?$"{change:+£#,##0.00;−£#,##0.00;£0.00}":"Insufficient history";
            string cash=$"£{(double)q["pool"]["cash"]:N2}";
            string poolTip=$"Investment Pool\nOwners’ cash {cash}\nChange since last week · {delta}\n"+
                $"Private spending this week · £{(double)q["spend"]["priv"]["week"]:N2}\n"+
                (q["pool"]["reinvested"]?.Value<double?>() is double reinvested?$"Dividends reinvested last week · £{reinvested:N2}\n":"")+
                "The pool must cover the full cost before a private project can start.";
            var history=q["pool"]["history"]?.Values<double?>().ToArray()??Array.Empty<double?>();
            void PoolHint(Label label)
            {
                label.tooltip=poolTip;
                label.userData=history;
                label.AddToClassList("construction-detail-hint");
                label.pickingMode=PickingMode.Position;
                label.AddToClassList("construction-side-hint");
            }
            var band=Row(root);
            band.style.backgroundColor=(Color)new Color32(32,68,70,255);
            band.style.backgroundImage=QueueLayer("queue-ui-investment");
            band.style.flexWrap=Wrap.NoWrap;
            band.style.flexShrink=0;
            band.style.marginBottom=0;
            band.style.paddingLeft=band.style.paddingRight=6;
            band.style.paddingTop=band.style.paddingBottom=5;
            // Reserve the right edge for the count. Only the change may wrap below the balance.
            var money=Row(band);
            money.style.flexGrow=1;
            money.style.flexBasis=0;
            money.style.minWidth=0;
            money.style.marginBottom=0;
            var principal=Row(money);
            principal.style.flexWrap=Wrap.NoWrap;
            principal.style.flexShrink=0;
            principal.style.marginBottom=0;
            Label Figure(VisualElement parent,string caption,int size,bool gold=false)
            {
                var label=Text(parent,caption,size,gold);
                label.style.whiteSpace=WhiteSpace.NoWrap;
                label.style.flexShrink=0;
                label.style.marginTop=label.style.marginBottom=0;
                return label;
            }
            // Keep exact large amounts in the shared tooltip.
            string Compact(double amount,string exact)
            {
                if(exact.Length<=11)return exact;
                if(Math.Abs(amount)>=1e13)return $"£{amount:0.##E+0}";
                if(Math.Abs(amount)>=1e9)return $"£{amount/1e9:0.##}B";
                return ConstructionScreen.DisplayMoney(amount);
            }
            var pool=Figure(principal,"Investment Pool",14,true);
            pool.style.marginRight=4;
            var balance=Figure(principal,Compact((double)q["pool"]["cash"],cash),14);
            PoolHint(pool);
            PoolHint(balance);
            balance.style.color=Paper;
            if(change.HasValue)
            {
                string movement=delta.Length<=11?delta:(change>0?"+":"−")+Compact(Math.Abs(change.Value),delta);
                var flow=Figure(money,$"({movement})",13);
                flow.style.marginLeft=4;
                flow.style.color=(Color)(change>0?new Color32(159,218,137,255):
                    change<0?new Color32(242,153,122,255):new Color32(211,205,182,255));
                PoolHint(flow);
            }
            int count=q["sites"].Count(x=>!(bool)x["public"]);
            Figure(band,count==1?"1 private project":$"{count} private projects",13).style.marginLeft=6;
            if(QueueLayer("cq-divider") is Texture2D divider)
            {
                var flourish=new Image{image=divider,pickingMode=PickingMode.Ignore,scaleMode=ScaleMode.ScaleToFit};
                flourish.style.position=Position.Absolute;
                flourish.style.left=Length.Percent(50);
                flourish.style.marginLeft=-16;
                flourish.style.bottom=1;
                flourish.style.width=32;
                flourish.style.height=6;
                band.Add(flourish);
            }
        }
    }

    public static class ConstructionScreen
    {
        static readonly Color Ink = new Color32(22, 35, 46, 255);
        static readonly Color Cream = new Color32(236, 227, 202, 255);
        static readonly Color Gold = new Color32(229, 190, 121, 255);

        static void Tab(Button button,bool selected)
        {
            var s=button.style;
            s.flexBasis=0;s.flexGrow=1;s.minWidth=0;
            s.marginLeft=s.marginRight=1;
            s.marginTop=s.marginBottom=0;
            s.paddingLeft=s.paddingRight=2;
            s.backgroundImage=CampaignScreen.QueueLayer(selected?"bn-directory-sort-selected":"bn-directory-sort-normal")??CampaignScreen.Lacquer(true);
            s.color=selected?Cream:(Color)new Color32(185,176,159,255);
            s.unityFontStyleAndWeight=selected?FontStyle.Bold:FontStyle.Normal;
            CampaignScreen.Edge(button,selected?Gold:new Color32(108,93,72,255),1,5);
            s.borderBottomLeftRadius=s.borderBottomRightRadius=0;
            s.borderBottomWidth=selected?0:1;
            s.backgroundColor=selected?(Color)new Color32(71,65,53,255):Ink;
        }

        static void QueueLine(VisualElement row,int number)
        {
            row.style.flexWrap=Wrap.NoWrap;
            row.style.minHeight=30;
            row.style.marginBottom=1;
            row.style.backgroundImage=CampaignScreen.Lacquer(true);
            CampaignScreen.Edge(row,new Color32(84,76,63,255),1,3);
            row.style.unityBackgroundImageTintColor=new Color(.84f,.83f,.77f);
            var index=Text(row,"#"+number,12);
            index.style.minWidth=26;
            index.style.unityTextAlign=TextAnchor.MiddleCenter;
        }

        internal static void Inset(VisualElement item)
        {
            item.style.backgroundImage=CampaignScreen.Lacquer(true);
            item.style.unityBackgroundImageTintColor=new Color(.58f,.62f,.7f);
            CampaignScreen.Edge(item,new Color32(111,97,77,255),1,4);
            item.style.marginTop=item.style.marginBottom=0;
            item.style.minHeight=23;
            item.style.marginRight=4;
        }

        internal static void ProjectTrack(VisualElement item,Texture2D track)
        {
            if(track==null){Inset(item);return;}
            var style=item.style;
            style.marginTop=style.marginBottom=0;
            style.marginRight=4;
            style.minHeight=23;
            style.backgroundColor=Color.clear;
            style.backgroundImage=track;
            style.unityBackgroundImageTintColor=Color.white;
            CampaignScreen.Edge(item,Color.clear,0,0);
            // Keep the end caps proportional to the row height as the track stretches.
            style.unitySliceLeft=style.unitySliceRight=64;
            style.unitySliceScale=23f/track.height;
        }

        internal static void ProjectFill(VisualElement title,float fraction,Texture2D fill,Texture2D edge,bool stacked=false,bool showLip=true)
        {
            var well=new VisualElement{pickingMode=PickingMode.Ignore};
            well.style.position=Position.Absolute;
            well.style.left=well.style.right=3;
            // Leave space for the painted shadow below the lower rail.
            well.style.top=stacked?2:3;
            well.style.bottom=stacked?2:5;
            // Queue rows retain the grain under a charcoal wash. The sector meter keeps its own palette.
            well.style.backgroundColor=(Color)(showLip?new Color32(43,45,49,169):new Color32(2,6,9,174));
            well.style.overflow=Overflow.Hidden;
            CampaignScreen.Edge(well,Color.clear,0,3);
            title.Add(well);
            if(fraction<=0)return;
            var bar=new VisualElement{pickingMode=PickingMode.Ignore};
            bar.style.position=Position.Absolute;
            bar.style.left=bar.style.top=bar.style.bottom=0;
            bar.style.width=Length.Percent(fraction*100);
            well.Add(bar);
            bar.style.overflow=Overflow.Hidden;
            bar.style.backgroundColor=(Color)new Color32(8,37,44,255);
            if(fill!=null)bar.style.backgroundImage=fill;

            // Lift the dark grain only inside the earned width.
            var glaze=new VisualElement{pickingMode=PickingMode.Ignore};
            glaze.style.position=Position.Absolute;
            glaze.style.left=glaze.style.right=glaze.style.top=glaze.style.bottom=0;
            glaze.style.backgroundColor=(Color)(showLip?new Color32(49,103,130,122):new Color32(30,119,149,125));
            glaze.style.borderTopWidth=glaze.style.borderBottomWidth=1;
            glaze.style.borderTopColor=(Color)new Color32(133,211,222,117);
            glaze.style.borderBottomColor=(Color)new Color32(0,11,16,173);
            bar.Add(glaze);
            if(!showLip || fraction>=1)return;
            var lip=new VisualElement{pickingMode=PickingMode.Ignore};
            lip.style.position=Position.Absolute;
            lip.style.right=lip.style.top=lip.style.bottom=0;
            lip.style.width=2;
            // The painted edge already contains a highlight. Only draw a solid one as a fallback.
            if(edge!=null)lip.style.backgroundImage=edge;
            else lip.style.backgroundColor=(Color)new Color32(103,190,211,228);
            bar.Add(lip);
        }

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

        static string Reason(string why) => why switch {
            "below_hurdle"=>"Below required return", "state_return"=>"Local return too low", "no_staff"=>"Too few workers",
            "mothballed"=>"Idle levels must reopen","low_employment"=>"Understaffed and not hiring","limit"=>"No room to expand",
            "site_limit"=>"Private construction slots full","owners_cash"=>"Insufficient investment pool cash","minimum_size"=>"Below minimum size",
            "forecast"=>"Passes initial checks","different_output_method"=>"Other production method needed","government_only"=>"Government only",
            "not_buildable"=>"Cannot expand","no_build_cost"=>"No construction cost","no_output"=>"No output","restricted"=>"Restricted location",
            "year"=>"Not yet available",_=>why?.StartsWith("locked:")==true?"Requires research":why?.Replace('_',' ')
        };

        // Keep Chrome's compact units while the hover supplies the complete amount.
        internal static string DisplayMoney(double value)
        {
            double a=Math.Abs(value);
            string amount=a>=1e7?$"{a/1e6:N0}M":a>=1e6?$"{a/1e6:N1}M":
                a>=1e4?$"{a/1000:N0}k":a>=1000?$"{a/1000:N1}k":a>=10?$"{a:N0}":$"{a:N2}";
            return (value<0 && a>=.005?"−£":"£")+amount;
        }

        static string Rate(double? value)=>value.HasValue?$"{value*100:0.00}%":"—";
        static double? Raw(JToken x)=>(double?)x["cost"]>0?(double?)x["exp"]/(double)x["cost"]:null;

        static string ReturnTip(JToken x,string title,string reason)
        {
            if(Raw(x)==null)return reason;
            var tip=title+$"\nExpected annual profit £{x["exp"]:N2} ÷ building cost £{x["cost"]:N2} = {Rate(Raw(x))}";
            if(x["funding"] is JObject f)
            {
                tip+=$"\nInvestment pool available £{f["available"]:N2} · contribution £{f["equity"]:N2}";
                if((bool?)f["missing"]==true)tip+="\nThe pool cannot cover the full project cost.";
            }
            tip+=$"\nRequired return {Rate((double?)x["hurdle"])} · construction {(double?)x["T"]??0:0.00} years\nOwner return {Rate((double?)x["ret"])}";
            if(x["priority"] is JObject p)
                tip+=$"\nPrivate priority {p["score"]:0.0} points\nBase 1,000 + profit per worker {p["earnings"]:0.0} + output {p["output"]:0.0}"+
                     $"\nPrice adjustment {p["price"]:0.0} · industrial and military demand {p["industry"]:0.0}"+
                     $"\nShortages ×{p["shortage"]} · investor preference ×{(double?)p["variation"]??1:0.000} ÷ construction cost factor {p["divisor"]:0.000}";
            if((double?)x["prior"] is double prior)tip+="\nBefore earlier projects "+Rate(prior);
            return tip+"\n"+reason;
        }

        sealed class QueueChoices
        {
            public bool filters, spending, automaticPrivate, fetched;
            public bool? returns;
            public int? category;
            public int page, returnPage, sort, filter, projectSort;
            public bool ascending, descendingProjects;
            public string kind, building, good;
            public string group="All";
            public readonly Dictionary<(string state,string type,string to,int? id,int? started,int ordinal),bool> details
                =new Dictionary<(string,string,string,int?,int?,int),bool>();
        }

        static void Returns(QueueChoices choices,VisualElement root,GameTables tables,JObject plan,CampaignScreen desktop,Func<string,string,double> levels)
        {
            string Name(string table,string id)=>(string)tables.Find(table,id)?["name"]??id;
            string Building(string id)=>Name("buildings",id);
            string Good(string id)=>Name("goods",id);
            string State(JToken x)=>Name("states",(string)x["state"]);
            var ranking=plan["ranking"].Children().ToArray();
            var picks=ranking.Where(x=>(bool?)x["selected"]==true).ToArray();
            var all=ranking.Concat(plan["excluded"]).ToArray();
            string[] Goods(JToken x)=>x["goods"] is JArray list?list.Values<string>().ToArray():new[]{(string)x["good"]};
            var types=all.Select(x=>(string)x["type"]).Distinct().OrderBy(Building).ToArray();
            var goods=all.SelectMany(Goods).Where(g=>g!=null).Distinct().OrderBy(Good).ToArray();
            bool ascending=choices.ascending;
            int sort=choices.sort,filter=choices.filter,page=choices.returnPage;
            int building=Array.IndexOf(types,choices.building)+1,good=Array.IndexOf(goods,choices.good)+1;
            void Paint()
            {
                root.Clear();
                bool preview=(bool?)plan["preview"]==true;
                var d=plan["date"];
                var month=System.Globalization.CultureInfo.InvariantCulture.DateTimeFormat.GetMonthName((int)d["month"]+1);
                var title=Text(root,(preview?"Current estimates":"Private investment")+$" · wk {(int)d["weekOfMonth"]+1} {month} {d["year"]}",17,true);
                title.style.backgroundColor=(Color)new Color32(39,65,66,255);
                Text(root,"The investment pool pays the full project cost. Private projects need a positive return. Priority ranks eligible projects. "+
                    ((string)plan["why"]!=null?"Private construction was disabled.":preview?"Local estimates until the next monthly decision. Funding and competing projects can change the result.":
                    picks.Length>0?"Numbers reflect each decision. Earlier starts can change later forecasts.":"Owners started no projects this month."),13);
                var controls=Row(root);
                string Mark(int key)=>sort==key?(ascending?" ↑":" ↓"):"";
                void SetSort(int key){ascending=sort==key?!ascending:key==3||key==4;sort=key;page=0;Paint();}
                Button SortButton(VisualElement parent,string caption,int key)
                {
                    var button=Click(parent,caption+Mark(key),()=>SetSort(key));
                    button.style.whiteSpace=WhiteSpace.NoWrap;
                    button.style.paddingLeft=button.style.paddingRight=2;
                    button.style.marginLeft=button.style.marginRight=1;
                    button.style.minWidth=0;
                    button.style.flexGrow=1;
                    button.style.flexBasis=0;
                    var strip=CampaignScreen.QueueLayer(sort==key?"bn-directory-sort-selected":"bn-directory-sort-normal");
                    if(strip!=null)button.style.backgroundImage=strip;
                    return button;
                }
                SortButton(controls,"Priority",0).style.minWidth=80;
                foreach(var label in new[]{"All projects","Chosen · "+picks.Length,"+75% goods"}){
                    int k=controls.childCount-1;
                    Click(controls,label,()=>{filter=k;page=0;Paint();}).style.opacity=k==filter?1:.68f;
                }
                Choice(root,"Building type",new[]{"All buildings"}.Concat(types.Select(Building)).ToArray(),i=>{building=i;page=0;Paint();},building,true);
                if(filter==2 && goods.Length>0)Choice(root,"Good at the price ceiling",new[]{"All +75% goods"}.Concat(goods.Select(Good)).ToArray(),i=>{good=i;page=0;Paint();},good,true);
                string Score(JToken x)=>x["priority"] is JObject pr?$" {pr["score"]:N0} pts":"";
                if(picks.Length>0)Text(root,"Chosen · "+string.Join(" · ",picks.Select(x=>Building((string)x["type"])+" "+Rate(sort==1?Raw(x):(double?)x["ret"])+Score(x))),13,true);
                double? Rank(JToken x)=>sort==5?(double?)x["exp"]:sort==6?(double?)x["cost"]:sort==1?Raw(x):sort==0 && x["priority"] is JObject pr?(double?)pr["score"]:(double?)x["ret"];
                var matches=(filter==2?all:ranking).Where(x=>building==0 || (string)x["type"]==types[building-1])
                    .Where(x=>filter==0 || (filter==1?(bool?)x["selected"]==true:good==0?Goods(x).Length>0:Goods(x).Contains(goods[good-1])));
                var rows=sort==3||sort==4?
                    (ascending?matches.OrderBy(ProjectName):matches.OrderByDescending(ProjectName)).ToArray():
                    matches.OrderByDescending(x=>ascending?-Rank(x):Rank(x)).ToArray();
                string ProjectName(JToken x)=>sort==3?Building((string)x["type"]):State(x);
                page=Math.Min(page,Math.Max(0,(rows.Length-1)/10));
                choices.returnPage=page;
                choices.sort=sort;
                choices.ascending=ascending;
                choices.filter=filter;
                choices.building=building==0?null:types[building-1];
                choices.good=good==0?null:goods[good-1];
                var header=Row(root);
                header.style.backgroundColor=Ink;
                header.style.flexWrap=Wrap.NoWrap;
                SortButton(header,"Building",3);
                SortButton(header,"State",4);
                SortButton(header,"Profit/yr",5);
                var cashSort=Row(root);
                cashSort.style.backgroundColor=Ink;
                cashSort.style.flexWrap=Wrap.NoWrap;
                SortButton(cashSort,"Build cost",6);
                SortButton(cashSort,"Profit ÷ cost",1);
                SortButton(cashSort,"Owner return",2);
                if(rows.Length==0)Text(root,"No matching projects");
                foreach(var x in rows.Skip(10*page).Take(10))
                {
                    string type=(string)x["type"],sid=(string)x["state"];
                    int pick=Array.IndexOf(picks,x);
                    string reason=pick>=0?"✓ Chosen #"+(pick+1):Reason((string)x["why"]);
                    var strip=new VisualElement();
                    strip.AddToClassList("construction-side-hint");
                    strip.style.backgroundColor=(Color)(pick>=0?new Color32(34,63,43,244):new Color32(35,46,55,255));
                    strip.style.marginBottom=3;
                    root.Add(strip);
                    strip.tooltip=ReturnTip(x,Building(type)+" · "+State(x),reason);
                    if((string)x["why"]=="site_limit" && picks.Length>0)strip.tooltip+="\nChosen this round · "+string.Join(", ",picks.Take(3).Select(y=>Building((string)y["type"])+" in "+State(y)));
                    var line=Row(strip);
                    line.style.flexWrap=Wrap.NoWrap;
                    CampaignScreen.QueueArt(line,type,29);
                    var name=Click(line,Building(type)+"\n"+State(x),()=>desktop.OpenBuildingProject(type,sid));
                    name.style.whiteSpace=WhiteSpace.Normal;
                    name.style.flexGrow=1;name.style.flexBasis=0;
                    name.style.minWidth=0;
                    name.style.paddingLeft=name.style.paddingRight=2;
                    name.style.marginLeft=name.style.marginRight=1;
                    name.style.minHeight=38;
                    string Cash(string key)=>(double?)x[key] is double amount?DisplayMoney(amount):"—";
                    void Figure(string value,int width,bool gold=false)
                    {
                        var figure=Text(line,value,12,gold);
                        figure.style.width=width;
                        figure.style.marginLeft=figure.style.marginRight=0;
                        figure.style.unityTextAlign=TextAnchor.MiddleRight;
                    }
                    Figure(Cash("exp")+"\n"+Cash("cost"),62);
                    Figure(Rate(Raw(x)),56);
                    Figure(Rate((double?)x["ret"])+"\n"+Score(x),67,true);
                    var order=new VisualElement();line.Add(order);order.style.width=29;
                    if((bool?)x["full"]!=true && (int?)x["leg"]==null && (double?)x["cost"]>0)desktop.QueueBuild(order,type,sid);
                    double ordered=levels(type,sid);
                    Text(strip,reason+(Goods(x).Length>0?" · +75% "+string.Join(", ",Goods(x).Select(Good)):"")+(ordered>0?$" · Government orders {ordered:0.#}":""),12,true);
                }
                Pager(root,rows.Length,page,i=>{page=i;Paint();root.GetFirstAncestorOfType<ScrollView>()?.ScrollTo(root);});
            }
            Paint();
        }

        static void Pager(VisualElement root,int count,int page,Action<int> change)
        {
            if(count<=10)return;
            var bar=Row(root);
            bar.style.justifyContent=Justify.Center;
            Click(bar,"‹",()=>change(page-1)).SetEnabled(page>0);
            Text(bar,$"Page {page+1}/{(count+9)/10} · {count} projects",13,true);
            Click(bar,"›",()=>change(page+1)).SetEnabled((page+1)*10<count);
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
            scroll.style.backgroundColor = back?.Target is CampaignScreen ? Color.clear : Ink;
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
            status.style.display=string.IsNullOrEmpty(status.text)?DisplayStyle.None:DisplayStyle.Flex;
            var sites = q["sites"].OfType<JObject>().ToList();
            var queue = q["queue"].OfType<JObject>().ToList();
            desktop?.PendingConstruction(sites,queue,nation);
            var levels=new Dictionary<(string,string),double>();
            double Ordered(string type,string state)=>levels.TryGetValue((type,state),out double n)?n:0;
            void CountLevels()
            {
                levels.Clear();
                void Add(JObject x)
                {
                    string type=(string)x["type"],state=(string)x["state"];
                    levels[(type,state)]=Ordered(type,state)+((double?)x["size"]??1);
                }
                foreach(var x in sites)if((bool?)x["public"]!=false)Add(x);
                foreach(var x in queue)Add(x);
            }
            CountLevels();
            Action refreshSectors=null;
            var choices=CampaignScreen.ReportMemory<QueueChoices>(root);
            VisualElement returns=null;
            JObject estimates=null;
            (int week,int orders) quoted=default;
            bool fetching=false,failed=false;
            int fetchGeneration=0;
            void CancelFetch()
            {
                if(!fetching)return;
                System.Threading.Interlocked.Increment(ref fetchGeneration);
                fetching=false;
            }
            void PaintReturns()
            {
                if(returns==null)return;
                returns.Clear();
                if(choices.returns!=true)return;
                if(estimates!=null && quoted==desktop.EstimateVersion)
                {
                    Returns(choices,returns,tables,estimates,desktop,Ordered);
                    return;
                }
                estimates=null;
                if(fetching){Text(returns,"Loading investment estimates…");return;}
                if(choices.fetched)Text(returns,"Estimates are out of date.");
                if(failed)Text(returns,"Investment estimates unavailable.");
                Text(returns,"Compare the expected returns on private construction projects.",14);
                var fetch=Click(returns,"Fetch estimates",()=>{
                    if(fetching || estimates!=null || choices.returns!=true)return;
                    quoted=desktop.EstimateVersion;
                    fetching=true;
                    PaintReturns();
                    int generation=System.Threading.Interlocked.Increment(ref fetchGeneration);
                    bool Cancelled()=>System.Threading.Volatile.Read(ref fetchGeneration)!=generation;
                    desktop.FetchReturns(quoted,Cancelled,result=>{
                        fetching=false;
                        estimates=result;
                        failed=result==null;
                        if(result!=null)choices.fetched=true;
                        PaintReturns();
                    });
                });
                fetch.name="fetch-estimates";
            }
            var body = new VisualElement();
            if(desktop!=null)
            {
                var sections=Row(scroll);
                sections.style.flexWrap=Wrap.NoWrap;
                sections.style.borderBottomWidth=1;
                sections.style.borderBottomColor=Gold;
                sections.style.marginBottom=5;
                returns=new VisualElement();
                scroll.Add(returns);
                root.RegisterCallback<DetachFromPanelEvent>(_=>CancelFetch());
                root.RegisterCallback<AttachToPanelEvent>(_=>{if(choices.returns==true)PaintReturns();});
                returns.style.display=DisplayStyle.None;
                var national=Click(sections,"National Queue",()=>{});
                var investment=Click(sections,"Returns",()=>{});
                Tab(national,true);Tab(investment,false);
                void Switch(bool showReturns)
                {
                    choices.returns=showReturns;
                    body.style.display=showReturns?DisplayStyle.None:DisplayStyle.Flex;
                    returns.style.display=showReturns?DisplayStyle.Flex:DisplayStyle.None;
                    Tab(national,!showReturns);Tab(investment,showReturns);
                    if(showReturns)PaintReturns();else CancelFetch();
                }
                national.clicked+=()=>Switch(false);
                investment.clicked+=()=>Switch(true);
                if(choices.returns ?? (Environment.GetEnvironmentVariable("LEDGER_UI_ROUTE")=="construction-returns"))Switch(true);
            }
            scroll.Add(body);
            var states = (q["states"] as JArray)?.OfType<JObject>().ToArray() ?? Array.Empty<JObject>();
            Action redraw=null;
            bool Send(string kind, object args)
            {
                status.style.display=DisplayStyle.Flex;
                try
                {
                    var cmd=JObject.FromObject(new { kind, nation, args });
                    issue(cmd);
                    CampaignScreen.ApplyConstructionEdit(sites,queue,cmd);
                    if(kind=="state_build")
                    {
                        status.text="Added to the queue.";
                        redraw?.Invoke();
                    }
                    else status.text = "Order submitted for the next weekly settlement.";
                    return true;
                }
                catch(Exception e){ status.text="Order failed. "+e.Message;scroll.scrollOffset=Vector2.zero;return false; }
            }

            var p = q["points"];
            string eta = (int?)p["weeks"] is int weeks ? $"About {weeks} weeks left" :
                (double)p["queued"] > .05 ? "No construction points available" : "Queue empty";
            desktop?.RememberBuildRoom(q);
            desktop?.QueueSector(body,q,Ordered,ref refreshSectors);
            var summary=Row(body);
            summary.style.backgroundImage=CampaignScreen.Lacquer(true);
            summary.style.unityBackgroundImageTintColor=new Color(.53f,.62f,.64f);
            summary.style.borderBottomWidth=1;
            summary.style.borderBottomColor=(Color)new Color32(131,111,77,255);
            summary.style.justifyContent=Justify.SpaceAround;
            Label Metric(string name,string number)
            {
                var box=new VisualElement();
                box.style.flexGrow=1;
                box.style.alignItems=Align.Center;
                box.style.paddingTop=box.style.paddingBottom=3;
                if(summary.childCount>0)
                {
                    box.style.borderLeftWidth=1;
                    box.style.borderLeftColor=(Color)new Color32(82,85,75,255);
                }
                summary.Add(box);
                var value=Text(box,number,17,true);
                value.style.marginBottom=0;
                Text(box,name,12).style.marginTop=0;
                return value;
            }
            var pointsLeft=Metric("Points needed",$"{(double)p["queued"]:N1}");
            pointsLeft.name="queue-points-needed";
            Metric("Points used",$"{(double)q["eff"]["used"]:N1}");
            Metric("Produced /wk",$"{(double)p["made"]:N1}");
            var funding=Row(body);
            funding.style.flexWrap=Wrap.NoWrap;
            funding.style.backgroundImage=CampaignScreen.QueueLayer("queue-ui-queue-header")??CampaignScreen.Lacquer();
            CampaignScreen.Edge(funding,Gold,1,0);
            funding.style.paddingLeft=funding.style.paddingRight=5;
            funding.style.minHeight=29;
            funding.style.marginBottom=1;
            var heading=Text(funding,"Construction Queue",16,true);
            heading.style.flexGrow=1;
            var ledger=new VisualElement();
            void Spending()
            {
                choices.spending=ledger.style.display.value==DisplayStyle.None;
                ledger.style.display=choices.spending?DisplayStyle.Flex:DisplayStyle.None;
            }
            if(desktop!=null)
            {
                var coin=CampaignScreen.QueueSeal(funding,"coin","Spending · Weekly purchases, treasury and reserve",Spending);
                if(q["goods"] is JObject purchases && purchases["gov"]!=null && purchases["priv"]!=null)
                {
                    coin.userData=(purchases,tables);
                    coin.AddToClassList("construction-detail-hint");
                    coin.AddToClassList("construction-spending-hint");
                }
            }
            else Click(funding,"Spending",Spending);
            var fundingLabel=Text(funding,eta,14);
            fundingLabel.name="queue-duration";
            fundingLabel.style.marginLeft=6;
            fundingLabel.style.flexShrink=1;
            fundingLabel.style.unityFontStyleAndWeight=FontStyle.Bold;
            ledger.style.display=desktop==null || choices.spending?DisplayStyle.Flex:DisplayStyle.None;
            body.Add(ledger);
            Text(ledger, $"Weekly spending · Government £{(double)q["spend"]["gov"]["week"]:N2} · Private £{(double)q["spend"]["priv"]["week"]:N2}",14);
            Text(ledger, $"Treasury £{view["treasury"]:N2} · Above reserve £{q["budgetRoom"]:N2}");
            foreach(string side in new[]{"gov","priv"})
            {
                if(!(q["goods"]?[side] is JObject goods))continue;
                Text(ledger,side=="gov"?"Government purchases":"Private purchases",14,true);
                foreach(var item in goods["lines"])Text(ledger,$"{Good(item["good"])}   £{item["value"]:N2}",13);
                Text(ledger,$"Wages   £{goods["wage"]:N2}",13);
            }
            var shortages = q["eff"]["shorts"].Select(x => $"{Good(x["good"])} {x["fill"]:P0} supplied").ToArray();
            if (shortages.Length != 0) Text(body, "Construction sector shortages · " + string.Join(" · ", shortages), 16, true);
            bool paused = (bool)q["paused"], auto = (bool)q["autoPause"];
            if ((bool)q["forced"]) Text(body, "Government construction is restricted by forced spending cuts.", 16, true);
            bool cashHold=(bool)q["cashHold"];
            const string automaticResume="Government construction resumes automatically when the treasury has funds again.";
            if(cashHold)Text(body,automaticResume,16,true).name="construction-cash-hold";
            var pointsNotice=Text(body,"",13,true);
            RouteUnits routes=null;
            // Mirror QueueView on the projected lists. Active site left already includes rail scale.
            double? ProjectedPoints()
            {
                double total=0;
                foreach(var site in sites)
                {
                    if(!((double?)site["left"] is double left))return null;
                    total+=left;
                }
                foreach(var order in queue)
                {
                    var definition=tables.Find("buildings",(string)order["type"]);
                    if(definition==null || !((double?)order["size"] is double size))return null;
                    double? crew=definition["output"]?.Type==JTokenType.String
                        ?(double?)definition["buildLabourWeeks"]:(double?)definition["build"]?["crewWeeks"];
                    if(!crew.HasValue)return null;
                    double scale=1;
                    if((int?)order["leg"] is int leg && leg>=0)
                    {
                        if(!tables.Has("legs") || leg>=tables["legs"].Count)return null;
                        routes??=new RouteUnits(tables);
                        var edge=routes.GetLeg(leg);
                        double factor=edge.Rail;
                        // A barred leg can only be ordered after a pass opens it. If both
                        // factors are viable, the report lacks passBuilt to distinguish them.
                        if((bool?)tables["legs"][leg]["needsPass"]==true)
                        {
                            if(factor>0 && factor!=3.5)return null;
                            factor=3.5;
                        }
                        if(!(factor>0))return null;
                        scale=factor*edge.Length;
                    }
                    total+=crew.Value*size*scale;
                }
                return total;
            }
            void UpdateQueueSummary()
            {
                bool edited=sites.Count!=((JArray)q["sites"]).Count || queue.Count!=((JArray)q["queue"]).Count ||
                    queue.Any(order=>order.Parent==null);
                double? needed=edited?ProjectedPoints():(double)p["queued"];
                pointsLeft.text=needed.HasValue?$"{needed.Value:N1}":"—";
                pointsLeft.tooltip=needed.HasValue?"":"The current report lacks the work estimate for a queued project.";
                double made=(double)p["made"];
                fundingLabel.text=!edited?eta:!needed.HasValue?"Estimate unavailable":
                    needed.Value<=.05?"Queue empty":made<=.05?"No construction points available":
                    $"About {Math.Ceiling(needed.Value/made):0} weeks left";
                int waitingForPoints=0,governmentWaiting=0;
                foreach(var site in sites)
                {
                    if((bool?)site["waiting"]!=true && (bool?)site["noPoints"]!=true)continue;
                    waitingForPoints++;
                    if((bool)site["public"])governmentWaiting++;
                }
                string payer=governmentWaiting==0?"private ":governmentWaiting==waitingForPoints?"government ":"";
                string project=waitingForPoints==1?"project":"projects";
                pointsNotice.style.display=waitingForPoints>0?DisplayStyle.Flex:DisplayStyle.None;
                pointsNotice.text=waitingForPoints>0?$"{waitingForPoints} {payer}{project} waiting for construction points":"";
                heading.tooltip=waitingForPoints==0 && !paused && queue.Count==0
                    ? sites.Count==0?"Nothing under construction":
                        sites.All(s=>(double?)s["got"]>0)?"Every project has its construction points":"" : "";
            }
            UpdateQueueSummary();
            var controls = Row(body);
            controls.style.justifyContent=Justify.Center;
            controls.style.alignItems=Align.Center;
            controls.style.marginBottom=2;
            controls.style.marginTop=1;
            controls.style.flexWrap=Wrap.NoWrap;
            Button Policy(string icon,bool active,string label,string tooltip,string kind,object args)
            {
                var button=desktop==null?Click(controls,label,()=>{}):
                    CampaignScreen.QueueSeal(controls,icon,label+" · "+tooltip,()=>{});
                button.style.marginLeft=button.style.marginRight=2;
                if(active)CampaignScreen.Edge(button,Gold,2,14);
                button.tooltip=label+" · "+tooltip;
                if(desktop?.HasPendingPolicy(kind,nation)==true)
                {
                    button.tooltip="Queued";
                    button.SetEnabled(false);
                    return button;
                }
                if(kind=="set_works_pause" && cashHold)button.SetEnabled(false);
                button.clicked+=()=>{
                    if(Send(kind,args)){button.tooltip="Queued";if(desktop==null)button.text="Queued";button.SetEnabled(false);}
                };
                return button;
            }
            Policy(paused?"play":"pause",paused,paused?"Resume works":"Pause works",
                cashHold?"Unavailable while the treasury is empty. "+automaticResume:"Pause or resume government construction.",
                "set_works_pause",new {paused=!paused});
            Policy("reserve",auto,auto?"Stop auto-pause":"Auto-pause","Pause government construction when the treasury is empty.",
                "set_works_autopause",new {on=!auto});
            bool automatic=(bool?)q["autoBuild"]==true;
            Policy("gear-run",automatic,automatic?"Stop auto-build":"Auto-build","Automatically queue government projects after existing orders, subject to cash, room and labour.",
                "set_auto_build",new {on=!automatic});
            if(desktop!=null) Click(controls,"Order construction",desktop.QueuePlanner).style.marginLeft=12;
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

            var filterBar=Click(body,"",()=>{});
            filterBar.name="queue-filters";
            filterBar.AddToClassList("construction-side-hint");
            filterBar.style.backgroundImage=CampaignScreen.QueueLayer("queue-ui-filters-header")??CampaignScreen.Lacquer(true);
            filterBar.style.flexDirection=FlexDirection.Row;
            filterBar.style.alignItems=Align.Center;
            filterBar.style.paddingTop=filterBar.style.paddingBottom=0;
            filterBar.style.marginLeft=filterBar.style.marginRight=0;
            var arrow=CampaignScreen.Art(filterBar,"queue-ui-expand",13,13);
            var disclosure=Text(filterBar,"Filters",14);
            disclosure.pickingMode=PickingMode.Ignore;
            var activeHeader=Text(filterBar,"",14,true);
            activeHeader.name="queue-filter-summary";
            activeHeader.pickingMode=PickingMode.Ignore;
            activeHeader.style.minWidth=0;
            activeHeader.style.flexBasis=0;
            activeHeader.style.flexGrow=1;
            activeHeader.style.unityTextAlign=TextAnchor.MiddleRight;
            activeHeader.style.color=(Color)new Color32(238,172,111,255);
            var filters=new VisualElement();
            body.Add(filters);
            filters.style.display=choices.filters?DisplayStyle.Flex:DisplayStyle.None;
            void FilterArrow(bool open)
            {
                arrow.image=CampaignScreen.QueueLayer(open?"queue-ui-collapse":"queue-ui-expand",false);
                if(arrow.image!=null)disclosure.text="Filters";
                else disclosure.text=open?"▾  Filters":"▸  Filters";
            }
            FilterArrow(choices.filters);
            filterBar.clicked+=()=>{
                bool open=choices.filters=!choices.filters;
                filters.style.display=open?DisplayStyle.Flex:DisplayStyle.None;
                FilterArrow(open);
            };
            VisualElement FilterField(string caption)
            {
                var field=Row(filters);
                field.style.flexWrap=Wrap.NoWrap;
                field.style.marginBottom=3;
                var label=Text(field,caption,13);
                label.style.width=72;
                label.style.flexShrink=0;
                label.style.unityTextAlign=TextAnchor.MiddleLeft;
                var values=Row(field);
                values.style.flexBasis=0;
                values.style.flexGrow=1;
                values.style.minWidth=0;
                return values;
            }
            // Keep these overrides in step with BuildingDirectory.Group.
            var groupByType=new Dictionary<string,string>(StringComparer.Ordinal);
            string BuildingGroup(string id)
            {
                if(groupByType.TryGetValue(id,out string known))return known;
                string sector=(string)tables.Find("buildings",id)?["group"]??"";
                return groupByType[id]=id switch {
                    "wagonyard" or "stock_exchange" or "tenements"=>"Urban",
                    "powerstation" or "construction"=>"Development",
                    _ when sector.StartsWith("Land") || sector.StartsWith("Mines")=>"Rural",
                    _ when sector.StartsWith("Public") || sector=="Transport"=>"Development",
                    _=>"Urban"
                };
            }
            var groups=FilterField("Group");
            groups.style.flexWrap=Wrap.NoWrap;
            var tabs=FilterField("Funding");
            tabs.style.flexWrap=Wrap.NoWrap;
            var track=CampaignScreen.QueueLayer("queue-progress-track");
            var fill=CampaignScreen.QueueLayer("queue-progress-fill");
            var leadingEdge=CampaignScreen.QueueLayer("queue-progress-leading-edge");
            if(fill==null || leadingEdge==null)track=null;
            var waiting=new VisualElement();
            var typeFilters=FilterField("Building");
            var ordering=FilterField("Sort by");
            int projectSort=choices.projectSort;
            bool descendingProjects=choices.descendingProjects;
            var waitingHeader=Row(waiting);
            var waitingCount=Text(waitingHeader,"",16,true);
            waitingCount.style.flexGrow=1;
            var commands=new VisualElement();
            waiting.Add(commands);
            Button clearQueue=null;
            // Intercept the second press before the replacement button's Clickable can arm.
            // Its target may have changed from Clear filtered to Clear queue between presses.
            void GuardClear(EventBase e,int clicks)
            {
                if(clicks>1 && clearQueue!=null && e.target==clearQueue)e.StopImmediatePropagation();
            }
            waitingHeader.RegisterCallback<PointerDownEvent>(e=>GuardClear(e,e.clickCount),TrickleDown.TrickleDown);
            waitingHeader.RegisterCallback<MouseDownEvent>(e=>GuardClear(e,e.clickCount),TrickleDown.TrickleDown);
            void BindClear(string group,string type,int[] indices)
            {
                clearQueue?.RemoveFromHierarchy();
                clearQueue=null;
                int matches=indices.Length;
                waitingCount.text=$"Waiting orders · {matches}";
                if(matches==0 || commands.childCount==0)return;

                // Bind a fresh button to this view. A detached callback must never clear a new scope.
                bool scoped=group!="All" || type!=null;
                string scope=group=="All" ? (type==null?"":Building(type)) :
                    group+(type==null?"":" / "+Building(type));
                var button=Click(waitingHeader,scoped?$"Clear filtered ({matches})":"Clear queue",null);
                button.name="queue-clear";
                clearQueue=button;
                button.AddToClassList("construction-side-hint");
                button.tooltip=!scoped?"Remove all waiting government orders. Active projects continue.":
                    (matches==1?"Remove 1 waiting government order":$"Remove all {matches} waiting government orders")+
                    $" for {scope} across all pages. Other building types and active projects continue.";
                button.clicked+=()=>{
                    if(button!=clearQueue || button.panel==null || !button.enabledInHierarchy ||
                        choices.category==2 || choices.returns==true || choices.group!=group || choices.kind!=type)return;
                    button.SetEnabled(false);
                    int sent=0;
                    // Send removes each accepted row locally. Descend through the original queue,
                    // independent of display sorting, page boundaries and later filter changes.
                    for(int i=indices.Length-1;i>=0;i--)
                    {
                        int index=indices[i];
                        var item=queue[index];
                        if(!Send("state_build_cancel",new {index,state=(string)item["state"],type=(string)item["type"]}))break;
                        sent++;
                    }
                    status.text=sent==matches
                        ? $"{sent} {(sent==1?"cancellation":"cancellations")} submitted for settlement."
                        : $"{sent} cancellations submitted. "+status.text;
                    redraw();
                };
            }
            // A Button's default primary-click activator excludes modified clicks.
            void EnablePriorityClick(Button button)
            {
                button.clickable.activators.Add(new ManipulatorActivationFilter {
                    button=MouseButton.LeftMouse, modifiers=EventModifiers.Control
                });
                button.clickable.activators.Add(new ManipulatorActivationFilter {
                    button=MouseButton.LeftMouse, modifiers=EventModifiers.Alt
                });
            }
            void WaitingRow(int index,int governmentCount)
            {
                var item = queue[index];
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
                QueueLine(line,governmentCount+index+1);
                if(desktop!=null)desktop.QueueProject(line,type,state);
                var caption=Row(line);
                ProjectTrack(caption,track);
                caption.style.flexWrap=Wrap.NoWrap;
                caption.style.paddingLeft=caption.style.paddingRight=8;
                caption.style.minWidth=0;
                caption.style.flexBasis=0;caption.style.flexGrow=1;
                bool ordinary=why=="Waiting to start";
                if(ordinary)caption.style.paddingTop=caption.style.paddingBottom=3;
                var identity=Text(caption,ordinary?name:name+" · "+why,12);
                identity.pickingMode=PickingMode.Ignore;
                identity.style.flexGrow=1;
                identity.style.flexShrink=1;
                identity.style.minWidth=0;
                identity.style.marginTop=identity.style.marginBottom=ordinary?0:6;
                identity.style.unityTextAlign=TextAnchor.MiddleLeft;
                if(ordinary)
                {
                    var tag=Text(caption,"Queued",11);
                    tag.pickingMode=PickingMode.Ignore;
                    tag.style.flexShrink=0;
                    tag.style.marginLeft=5;
                    tag.style.marginTop=tag.style.marginBottom=0;
                    tag.style.color=(Color)new Color32(207,196,166,255);
                }
                var actions = Row(line);
                void SubmitQueue(string kind,object args)
                {
                    if(line.panel==null || (uint)index>=(uint)queue.Count || queue[index]!=item)return;
                    if(Send(kind,args))redraw();
                }
                void Move(string label,string dir,bool enabled)
                {
                    bool jump=false;
                    void Act()
                    {
                        string direction=jump && dir=="up"?"top":jump && dir=="down"?"bottom":dir;
                        jump=false;
                        SubmitQueue("state_build_move",new {index,state,type,dir=direction});
                    }
                    var control=desktop==null?Click(actions,label,Act):CampaignScreen.QueueSeal(actions,
                        dir=="top" || dir=="up"?"up-arrow":"down-arrow",label,Act,
                        dir=="top"?"⇈":dir=="bottom"?"⇊":dir=="up"?"↑":"↓");
                    if(dir=="up" || dir=="down")
                    {
                        control.tooltip=label+(dir=="up"?" · Ctrl to move first":" · Ctrl to move last")+" · Alt also works";
                        control.AddToClassList("construction-detail-hint");
                        EnablePriorityClick(control);
                        control.RegisterCallback<PointerDownEvent>(e=>jump=e.ctrlKey||e.altKey,TrickleDown.TrickleDown);
                        control.RegisterCallback<KeyDownEvent>(e=>jump=e.ctrlKey||e.altKey,TrickleDown.TrickleDown);
                    }
                    control.SetEnabled(enabled);
                    if(!enabled)control.style.opacity=.45f;
                }
                Move("First","top",index>0);
                Move("Up","up",index>0);
                Move("Down","down",index<queue.Count-1);
                Move("Last","bottom",index<queue.Count-1);
                void Remove()=>SubmitQueue("state_build_cancel",new {index,state,type});
                if(desktop==null)Click(actions,"Cancel order",Remove);
                else CampaignScreen.QueueSeal(actions,"close","Cancel order",Remove);
                caption.tooltip=name+" · "+why;
            }

            var projects = new VisualElement();
            var debug=new VisualElement();
            bool privateTab=false;
            bool banned=(bool?)q["privateBan"]==true;
            var ban=Click(debug,banned?"Debug · Allow private construction (all nations)":"Debug · Ban private construction (all nations)",()=>{});
            ban.tooltip="Private investors start no new construction in any nation while the ban is on. Existing projects finish.";
            bool CanShowBan()=>privateTab && desktop?.OrderDebugEnabled==true;
            void SyncBan()=>debug.style.display=CanShowBan()?DisplayStyle.Flex:DisplayStyle.None;
            // Cached visits reattach without rebuilding the queue. Listen only while mounted.
            if(desktop!=null)
            {
                ban.RegisterCallback<AttachToPanelEvent>(_=>{
                    desktop.OrderDebugChanged+=SyncBan;
                    SyncBan();
                });
                ban.RegisterCallback<DetachFromPanelEvent>(_=>desktop.OrderDebugChanged-=SyncBan);
            }
            ban.clicked+=()=>{
                if(!CanShowBan() || choices.returns==true || ban.panel==null || !ban.enabledInHierarchy)return;
                if(!Send("set_private_ban",new {on=!banned}))return;
                ban.text=banned?"Private construction allowed next week":"Private construction banned next week";
                ban.SetEnabled(false);
            };
            var pager=new VisualElement();
            var normalPlate=CampaignScreen.QueueLayer("queue-ui-normal");
            var selectedPlate=CampaignScreen.QueueLayer("queue-ui-selected");
            Action paintGroups=null;
            foreach(string value in new[]{"All","Development","Rural","Urban"})
            {
                var chip=Click(groups,"",()=>{
                    if(choices.group==value)return;
                    choices.group=value;
                    ShowProjects(choices.category??0);
                });
                chip.name="queue-group-"+value;
                chip.tooltip=value;
                chip.AddToClassList("construction-side-hint");
                var style=chip.style;
                style.flexGrow=1;
                style.flexBasis=style.minWidth=0;
                style.marginTop=style.marginBottom=0;
                style.marginLeft=style.marginRight=2;
                style.paddingTop=style.paddingBottom=style.paddingLeft=style.paddingRight=0;
                style.justifyContent=Justify.Center;
                style.alignItems=Align.Center;
                string symbol=value switch {
                    "Development"=>"queue-ui-administration","Rural"=>"queue-ui-agriculture",
                    "Urban"=>"queue-ui-industry",_=>"queue-ui-all"
                };
                var icon=CampaignScreen.Art(chip,symbol,18,18);
                if(icon.image==null)
                {
                    icon.RemoveFromHierarchy();
                    chip.text=value;
                    style.fontSize=11;
                    style.whiteSpace=WhiteSpace.Normal;
                }
                bool hovered=false;
                void Paint()
                {
                    bool selected=choices.group==value;
                    chip.EnableInClassList("queue-group-selected",selected);
                    var plate=selected?selectedPlate:normalPlate;
                    if(plate!=null)
                    {
                        style.backgroundImage=plate;
                        int bevel=Mathf.RoundToInt(plate.height*.16f);
                        style.unitySliceLeft=style.unitySliceRight=style.unitySliceTop=style.unitySliceBottom=bevel;
                        style.unitySliceScale=27f/plate.height;
                    }
                    style.backgroundColor=(Color)new Color32(92,98,123,255);
                    style.unityBackgroundImageTintColor=new Color(1,1,1,hovered ? .43f : .73f);
                    Color rim=selected?new Color32(234,203,143,255):hovered?new Color32(161,143,109,255):new Color32(58,54,49,255);
                    CampaignScreen.Edge(chip,rim,1,3);
                    icon.tintColor=selected || hovered?Color.white:(Color)new Color32(224,215,197,255);
                }
                chip.RegisterCallback<PointerEnterEvent>(_=>{hovered=true;Paint();});
                chip.RegisterCallback<PointerLeaveEvent>(_=>{hovered=false;Paint();});
                paintGroups+=Paint;
            }
            void ShowProjects(int category,string kind=null,int page=0)
            {
                string group=choices.group;
                bool InGroup(string id)=>group=="All" || BuildingGroup(id)==group;
                bool Matches(JToken item)
                {
                    string id=(string)item["type"];
                    return (kind==null || id==kind) && InGroup(id);
                }
                paintGroups();
                projects.Clear();
                privateTab=category==2;
                SyncBan();
                typeFilters.Clear();
                pager.Clear();
                for(int k=0;k<tabs.childCount;k++)Tab((Button)tabs[k],k==category);
                var filtered = sites.Where(s => category == 0 || (bool)s["public"] == (category == 1)).ToArray();
                var available=filtered.Concat(queue.Where(_=>category!=2)).Select(x=>(string)x["type"]).Where(InGroup);
                // Keep a depleted selection visible so the player can explicitly remove it.
                var types=(kind==null?available:available.Append(kind)).Distinct().ToArray();
                bool showTypes=types.Length>1 || kind!=null;
                typeFilters.parent.style.display=showTypes?DisplayStyle.Flex:DisplayStyle.None;
                if(showTypes)
                    foreach(var id in types)
                    {
                        var chip=Click(typeFilters,"",()=>ShowProjects(category,kind==id?null:id));
                        chip.tooltip=(kind==id?"Show every project":"Show only "+Building(id));
                        chip.style.width=chip.style.height=29;
                        chip.style.paddingLeft=chip.style.paddingRight=1;
                        chip.style.paddingTop=chip.style.paddingBottom=1;
                        chip.style.opacity=kind==null||kind==id?1:.5f;
                        CampaignScreen.QueueArt(chip,id,24);
                    }
                ordering.Clear();
                foreach(var label in new[]{"Queue order","Building","State","Size"})
                {
                    int key=ordering.childCount;
                    var sortButton=Click(ordering,label+(key==projectSort?(descendingProjects?" ↓":" ↑"):""),()=>{
                        descendingProjects=key==projectSort&&!descendingProjects;
                        projectSort=key;
                        ShowProjects(category,kind);
                    });
                    sortButton.tooltip="Display order within active and waiting projects. Queue priority stays unchanged.";
                    sortButton.style.flexBasis=Length.Percent(48);
                    sortButton.style.flexGrow=1;
                    sortButton.style.marginLeft=sortButton.style.marginRight=1;
                    sortButton.style.marginTop=sortButton.style.marginBottom=1;
                    sortButton.style.backgroundImage=CampaignScreen.QueueLayer(key==projectSort?"bn-directory-sort-selected":"bn-directory-sort-normal")??CampaignScreen.Lacquer(true);
                }
                IEnumerable<int> DisplayOrder(IEnumerable<int> indices,Func<int,JToken> item)
                {
                    IEnumerable<int> ordered=projectSort switch {
                        1=>indices.OrderBy(i=>Building(item(i)["type"])),
                        2=>indices.OrderBy(i=>State(item(i)["state"])),
                        3=>indices.OrderBy(i=>(double?)item(i)["size"]??1),
                        _=>indices
                    };
                    return descendingProjects?ordered.Reverse():ordered;
                }
                var active=DisplayOrder(Enumerable.Range(0,filtered.Length).Where(i=>Matches(filtered[i])),i=>filtered[i]).Select(i=>filtered[i]).ToArray();
                int count=active.Length;
                commands.Clear();
                int governmentCount=sites.Count(s=>(bool)s["public"]);
                // Share one snapshot across the counter, all pages and the cancellation callback.
                // Only presentation order changes when sorting.
                var waitingIndices=category==2?Array.Empty<int>():Enumerable.Range(0,queue.Count).Where(i=>Matches(queue[i])).ToArray();
                foreach(int i in DisplayOrder(waitingIndices,j=>queue[j]))
                {
                    if(count/10==page)WaitingRow(i,governmentCount);
                    count++;
                }
                if(group=="All" && kind!=null && count==0){ShowProjects(category);return;}
                if(page>0 && count<=page*10){ShowProjects(category,kind,(count-1)/10);return;}
                choices.projectSort=projectSort;
                choices.descendingProjects=descendingProjects;
                choices.category=category;
                choices.kind=kind;
                choices.page=page;
                redraw=()=>{
                    desktop?.SyncQueueRoom();
                    CountLevels();
                    UpdateQueueSummary();
                    refreshSectors?.Invoke();
                    PaintReturns();
                    if(choices.automaticPrivate && queue.Count>0 && group=="All" && kind==null)
                    {
                        choices.automaticPrivate=false;
                        ShowProjects(1);
                    }
                    else ShowProjects(category,kind,page);
                };
                BindClear(group,kind,waitingIndices);
                waiting.style.display=commands.childCount>0?DisplayStyle.Flex:DisplayStyle.None;
                Pager(pager,count,page,i=>{ShowProjects(category,kind,i);scroll.ScrollTo(filterBar);});
                string source=category==0?"All Projects":category==1?"Government Construction":"Private Construction";
                activeHeader.text=source+(group=="All"?"":" · "+group)+(kind==null?"":" · "+Building(kind))+" · "+count;
                filterBar.tooltip=$"Filters · Group, funding source and building type · {active.Length} under construction · {count-active.Length} waiting";
                if(count==0)
                {
                    // Only a funding-only vacancy can attribute every hidden row to the other payer.
                    int otherCount=group=="All"?sites.Count+queue.Count:0;
                    string message=group!="All"?"No <color=#EEAC6F>matching projects</color>":otherCount==0?"Nothing is <color=#EEAC6F>under construction</color>":
                        category==1?"No <color=#EEAC6F>government projects</color>":"No <color=#EEAC6F>private projects</color>";
                    var vacancy=Text(projects,message,19);
                    vacancy.name="queue-empty-title";
                    vacancy.enableRichText=true;
                    vacancy.style.unityTextAlign=TextAnchor.MiddleCenter;
                    vacancy.style.color=(Color)new Color32(190,180,163,255);
                    vacancy.style.marginTop=20;
                    vacancy.style.marginBottom=otherCount==0?24:2;
                    if(otherCount>0)
                    {
                        string sourceName=category==1?"private":"government";
                        var other=Text(projects,$"{otherCount} {sourceName} "+(otherCount==1?"project":"projects"),13);
                        other.name="queue-empty-other";
                        other.style.unityTextAlign=TextAnchor.MiddleCenter;
                        other.style.color=(Color)new Color32(167,161,147,255);
                        other.style.marginTop=0;
                        other.style.marginBottom=18;
                    }
                }
                var firstProject=sites.Find(s=>s["cancel"] is JObject);
                var lastProject=sites.FindLast(s=>s["cancel"] is JObject);
                // Private sites expose no order ID. Distinguish identical routes
                // by their position among matching projects, independent of filters.
                var repeats=new Dictionary<(string,string,string),int>();
                int positionInList=0;
                foreach (var site in active)
                {
                    if(positionInList>=page*10+10)break;
                    var route=((string)site["state"],(string)site["type"],(string)site["to"]);
                    int ordinal=0;
                    var identity=site["cancel"] as JObject;
                    if(identity==null)
                    {
                        repeats.TryGetValue(route,out ordinal);
                        repeats[route]=ordinal+1;
                    }
                    if(positionInList++<page*10)continue;
                    var detailKey=(route.Item1,route.Item2,route.Item3,(int?)identity?["site"],(int?)identity?["started"],ordinal);
                    string buildingName=Building(site["type"]);
                    string location=State(site["state"]);
                    if(route.Item3!=null)location+=" to "+State(site["to"]);
                    string name=buildingName+" · "+location;
                    var siteRow=Row(projects);
                    siteRow.AddToClassList("construction-project-row");
                    QueueLine(siteRow,Array.IndexOf(filtered,site)+1);
                    siteRow.style.height=30;
                    if(desktop!=null)desktop.QueueProject(siteRow,(string)site["type"],(string)site["state"]);
                    var cost = site["cost"];
                    var samples = site["weeklyWork"] as JArray;
                    double? weeksLeft = ProjectForecast((double?)site["workLeft"] ?? (double?)site["left"] ?? 0,
                        (double?)site["got"] ?? 0, samples);
                    bool firstAllocation=(bool?)site["firstAllocation"]==true;
                    bool noPoints=(bool?)site["noPoints"]==true;
                    string pace = firstAllocation ? "Waiting for the first weekly allocation of construction points" :
                        noPoints ? "Waiting for construction points" : weeksLeft.HasValue ? $"{weeksLeft:0} weeks at the recent pace ({samples?.Count ?? 1} wk)" :
                        (bool)site["waiting"] ? "Waiting for points" : "No completion estimate";
                    var details=new VisualElement();
                    if(!choices.details.TryGetValue(detailKey,out bool expanded))
                        expanded=(bool)site["stalled"];
                    details.style.display=expanded?DisplayStyle.Flex:DisplayStyle.None;
                    projects.Add(details);
                    var main=new VisualElement();
                    main.style.flexGrow=1;main.style.flexBasis=0;siteRow.Add(main);
                    var title=new Button(()=>{
                        expanded=!expanded;
                        choices.details[detailKey]=expanded;
                        details.style.display=expanded?DisplayStyle.Flex:DisplayStyle.None;
                    }){text=""};
                    main.Add(title);
                    title.AddToClassList("construction-project-title");
                    title.AddToClassList("construction-detail-hint");
                    if(track==null)CampaignScreen.QueueStyle(title);
                    ProjectTrack(title,track);
                    title.style.height=23;
                    title.style.paddingTop=title.style.paddingBottom=0;
                    title.style.flexDirection=FlexDirection.Row;
                    title.style.alignItems=Align.Center;
                    title.style.marginTop=title.style.marginBottom=0;
                    title.style.paddingLeft=title.style.paddingRight=0;
                    bool stacked=track!=null && name.Length>26;
                    title.style.overflow=stacked?Overflow.Visible:Overflow.Hidden;
                    VisualElement surface=title;
                    if(stacked)
                    {
                        // Extend only the artwork into the row gutters, keeping the button at 23.
                        title.style.backgroundImage=StyleKeyword.None;
                        surface=new VisualElement{pickingMode=PickingMode.Ignore};
                        surface.style.position=Position.Absolute;
                        surface.style.left=surface.style.right=0;
                        surface.style.top=surface.style.bottom=-2.5f;
                        surface.style.overflow=Overflow.Hidden;
                        title.Add(surface);
                        var frame=new VisualElement{pickingMode=PickingMode.Ignore};
                        ProjectTrack(frame,track);
                        frame.style.position=Position.Absolute;
                        frame.style.marginRight=0;
                        frame.style.left=frame.style.right=0;
                        frame.style.top=-3;
                        frame.style.bottom=-4;
                        surface.Add(frame);
                    }
                    if(track==null)
                    {
                        title.style.backgroundColor=(Color)new Color32(17,29,33,255);
                        title.style.unityBackgroundImageTintColor=new Color(.45f,.48f,.52f);
                    }
                    title.tooltip=name+" · "+((bool)site["public"]?"Government":"Private")+" · "+pace+" · Click for spending and materials";
                    if ((double?)site["work"] is double progress) {
                        float fraction=Mathf.Clamp01((float)progress);
                        ProjectFill(surface,fraction,track==null?null:fill,leadingEdge,stacked);
                        title.tooltip+=$" · {progress:P1} complete";
                    }
                    else ProjectFill(surface,0,null,null,stacked);
                    var shadow=new TextShadow{offset=new Vector2(0,1),blurRadius=1.5f,color=Color.black};
                    title.userData=name;
                    var captionBox=stacked?new VisualElement{pickingMode=PickingMode.Ignore}:null;
                    if(stacked)
                    {
                        captionBox.style.height=22;
                        captionBox.style.alignSelf=Align.Center;
                        title.Add(captionBox);
                    }
                    for(int line=0;line<(stacked?2:1);line++)
                    {
                        var label=Text(captionBox??title,stacked?(line==0?buildingName:location):name,stacked?10:13);
                        if(stacked)
                        {
                            label.style.height=label.style.minHeight=label.style.maxHeight=11;
                            label.style.marginLeft=label.style.marginRight=0;
                            label.style.paddingLeft=label.style.paddingRight=0;
                        }
                        var column=captionBox??label;
                        if(line==0)
                        {
                            column.style.flexBasis=0;
                            column.style.flexGrow=1;
                            column.style.minWidth=0;
                            column.style.marginLeft=7;
                            column.style.marginRight=3;
                        }
                        label.style.whiteSpace=WhiteSpace.NoWrap;
                        label.style.overflow=Overflow.Hidden;
                        label.style.textOverflow=TextOverflow.Ellipsis;
                        label.style.paddingTop=label.style.paddingBottom=0;
                        label.style.marginTop=label.style.marginBottom=0;
                        label.style.alignSelf=Align.Stretch;
                        label.style.unityTextAlign=TextAnchor.MiddleLeft;
                        label.style.textShadow=shadow;
                        label.style.color=(Color)new Color32(255,238,158,255);
                        label.pickingMode=PickingMode.Ignore;
                    }
                    var needs = site["needs"].Concat(site["shortages"]).Select(Good).Distinct().ToArray();
                    bool waitingOnPoints=noPoints || (bool)site["waiting"],government=(bool)site["public"],stalled=(bool)site["stalled"];
                    bool held=government && paused && stalled && !waitingOnPoints && needs.Length==0;
                    var cp=site["cp"] as JObject;
                    double got=(double?)cp?["got"]??0;
                    double rate=(double?)cp?["rate"]??0;
                    double ahead=(double?)cp?["ahead"]??0;
                    if(!firstAllocation && !held && !waitingOnPoints && needs.Length==0 && !stalled)
                    {
                        var allocation=Text(title,$"{got:N1} pts",12,true);
                        allocation.style.textShadow=shadow;
                        allocation.style.color=(Color)new Color32(214,208,198,255);
                        allocation.pickingMode=PickingMode.Ignore;
                        allocation.style.marginTop=allocation.style.marginBottom=0;
                        allocation.style.flexShrink=0;
                    }
                    string progressText=firstAllocation?"First allocation pending":held?"Paused":noPoints?"No points":waitingOnPoints?"Queued":needs.Length>0?"Materials":stalled?"Stalled":
                        weeksLeft.HasValue?$"~{weeksLeft:0}w":"—";
                    var timing=Text(title,progressText,12);
                    timing.style.textShadow=shadow;
                    timing.style.color=(Color)(progressText=="Queued"?new Color32(174,170,163,255):new Color32(226,218,205,255));
                    timing.pickingMode=PickingMode.Ignore;
                    timing.style.minWidth=progressText=="—"?14:43;
                    timing.style.whiteSpace=WhiteSpace.NoWrap;
                    timing.style.unityTextAlign=TextAnchor.MiddleRight;
                    timing.style.marginRight=5;
                    timing.style.marginTop=timing.style.marginBottom=0;
                    timing.style.flexShrink=0;
                    string payer=(string)cost["payer"] switch {
                        "treasury"=>"Government treasury","owners"=>"Private owners","bank"=>"Bank",
                        _=>government?"Government":"Private"
                    };
                    string delay=held?"Government payments are paused.":noPoints?"No points were produced this week. Check construction sector staffing and inputs.":
                        waitingOnPoints && ahead<.05?"No construction points remained for this project.":waitingOnPoints?
                        $"Earlier {(government?"government":"private")} projects used {ahead:N1} points. More construction sector levels can help.":
                        needs.Length>0?"Waiting for "+string.Join(", ",needs)+". Unused points pass to the next project.":
                        stalled?"Not enough funding to pay for this week’s points.":got>=rate-.05?"Building at full pace.":
                        ahead>=.05?$"Earlier projects used {ahead:N1} points.":"Building below full pace.";
                    string points=firstAllocation?$"\n{site["left"]:N1} points left · No weekly allocation yet":cp==null?"":$"\n{got:N1} of {rate:N1} points this week · {site["left"]:N1} points left\n"+delay;
                    if(site["track"]?.Type==JTokenType.Float || site["track"]?.Type==JTokenType.Integer)points+=$"\n{site["track"]:N2} of a track level";
                    string bill=$"About £{(double)cost["paid"]+(double)cost["left"]:N2} in total · paid £{cost["paid"]:N2}\nRemaining estimate £{cost["left"]:N2} · £{cost["week"]:N2} this week\nPaid by {payer}";
                    title.tooltip+=points+"\n"+bill;
                    timing.tooltip=title.tooltip;
                    Text(details,pace+points,13,true);
                    Text(details,bill,14);
                    if (needs.Length > 0) Text(details, "Materials needed · " + string.Join(", ", needs), 16);
                    if ((bool)site["stalled"]) Text(details, $"Stalled for {site["stuck"]} weeks", 16, true);
                    if (!(site["cancel"] is JObject order)) continue;
                    var actions = Row(details);
                    void MoveProject(bool up)
                    {
                        bool jump=false;
                        void Act()
                        {
                            string dir=up?(jump?"top":"up"):(jump?"bottom":"down");
                            jump=false;
                            if(Send("state_build_move",new {site=(int)order["site"],started=(int)order["started"],
                                state=(string)order["state"],type=(string)order["type"],dir}))redraw();
                        }
                        string tip=(up?"Up · Ctrl to move first":"Down · Ctrl to move last")+" · Alt also works";
                        var button=desktop==null?Click(actions,up?"Up":"Down",Act):
                            CampaignScreen.QueueSeal(siteRow,up?"up-arrow":"down-arrow",tip,Act);
                        button.tooltip=tip;
                        button.AddToClassList("construction-detail-hint");
                        EnablePriorityClick(button);
                        button.RegisterCallback<PointerDownEvent>(e=>jump=e.ctrlKey||e.altKey,TrickleDown.TrickleDown);
                        button.RegisterCallback<KeyDownEvent>(e=>jump=e.ctrlKey||e.altKey,TrickleDown.TrickleDown);
                        button.SetEnabled(site!=(up?firstProject:lastProject));
                        if(!button.enabledSelf)button.style.opacity=.45f;
                    }
                    MoveProject(true);
                    MoveProject(false);
                    void Cancel(bool all)
                    {
                        if(Send("state_site_cancel", new { site = (int)order["site"], started = (int)order["started"],
                            state = (string)order["state"], type = (string)order["type"], all }))redraw();
                    }
                    const string loss="Work and materials spent are lost. Only unspent cash returns to the treasury.";
                    if(desktop!=null) CampaignScreen.QueueSeal(siteRow,"close","Cancel project · "+loss,()=>Cancel(false));
                    else Click(actions, "Cancel project", () => Cancel(false)).tooltip=loss;
                    if ((int?)order["levels"] > 1)
                    {
                        int remaining=sites.Count(x=>x["cancel"] is JObject &&
                            (string)x["type"]==(string)order["type"] && (string)x["state"]==(string)order["state"]);
                        if(remaining>1)Click(actions,$"Cancel all {remaining} levels",()=>Cancel(true)).tooltip=loss;
                    }
                }
            }
            foreach(var option in new[]{"All projects","Government","Private"})
            {
                int category=tabs.childCount;
                var tab=Click(tabs,option,()=>{choices.automaticPrivate=false;ShowProjects(category);});
                tab.style.fontSize=12;
                tab.style.whiteSpace=WhiteSpace.Normal;
            }
            body.Add(projects);
            body.Add(waiting);
            body.Add(pager);
            body.Add(debug);
            Text(body,"Construction points go to projects from the top, each at full pace, until they run out. The Economic system law sets the government share. Unused points pass to the other side.",13);
            desktop?.WatchBuilds(body,()=>{
                sites.Clear();
                sites.AddRange(q["sites"].OfType<JObject>());
                queue.Clear();
                queue.AddRange(q["queue"].OfType<JObject>());
                desktop.PendingConstruction(sites,queue,nation);
                redraw();
            });
            if(choices.category==null)choices.automaticPrivate=queue.Count==0 && sites.Count>0 && sites.All(s=>!(bool)s["public"]);
            if(choices.automaticPrivate && queue.Count>0 && choices.group=="All" && choices.kind==null)
            {
                choices.automaticPrivate=false;
                choices.category=1;
                choices.page=0;
            }
            ShowProjects(choices.category ?? (choices.automaticPrivate?2:1),choices.kind,choices.page);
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

        static void Choice(VisualElement parent, string label, string[] options, Action<int> choose, int initial = 0, bool returnsPicker=false)
        {
            Text(parent, label, 15, true);
            var select = new DropdownField(options.ToList(), initial);
            select.style.color = Ink;
            select.style.fontSize = 16;
            select.style.height = 32;
            if(returnsPicker && select.Q<VisualElement>(className:"unity-base-field__input") is VisualElement input)
            {
                select.style.color=Cream;
                input.style.backgroundColor=Ink;
                input.style.backgroundImage=CampaignScreen.Lacquer(true);
                input.style.unityBackgroundImageTintColor=new Color(.6f,.65f,.7f);
                input.style.paddingLeft=6;
                CampaignScreen.Edge(input,new Color32(125,105,74,255),1,3);
                input.Query<TextElement>().ForEach(text=>{
                    text.style.color=Cream;
                    text.style.fontSize=14;
                    text.style.unityTextAlign=TextAnchor.MiddleLeft;
                });
                var arrow=input.Q<VisualElement>(className:"unity-base-popup-field__arrow");
                if(arrow!=null)arrow.style.unityBackgroundImageTintColor=Gold;
            }
            select.RegisterValueChangedCallback(_ => choose(select.index));
            parent.Add(select);
        }
    }
}
