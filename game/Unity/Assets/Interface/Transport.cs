using FreightLink = Ledger.Simulation.TransportViews.FreightLink;
using System;
using System.Linq;
using System.Collections.Generic;
using Newtonsoft.Json.Linq;
using UnityEngine;
using UnityEngine.UIElements;

namespace Ledger.Player
{
    public sealed partial class CampaignScreen
    {
        static readonly Color ShippingMuted=new Color32(188,177,151,255);

        // Keep directional metrics independent of the dynamic symbol atlas. Only the
        // number participates in text layout. The row retains the full formatted value.
        static void DirectionalMetric(VisualElement parent,string caption,int size,Color tone,int width=0)
        {
            bool up=caption[0]=='▲';
            var row=BarBox(parent,width,0);
            row.pickingMode=PickingMode.Ignore;
            row.userData=caption;
            if(width>0)
            {
                row.style.justifyContent=Justify.FlexEnd;
                row.style.paddingRight=1;
            }
            else row.style.marginLeft=3;
            float side=size*.72f;
            var mark=new VisualElement {name=up?"metric-up":"metric-down",pickingMode=PickingMode.Ignore};
            mark.style.width=mark.style.height=side;
            mark.style.marginRight=size*.45f;
            mark.style.flexShrink=0;
            mark.generateVisualContent+=context=>{
                var pen=context.painter2D;
                float tip=up?0:side;
                pen.fillColor=tone;
                pen.BeginPath();
                pen.MoveTo(new Vector2(0,side-tip));
                pen.LineTo(new Vector2(side,side-tip));
                pen.LineTo(new Vector2(side*.5f,tip));
                pen.ClosePath();
                pen.Fill();
            };
            row.Add(mark);
            var number=BarText(row,caption.Substring(2),size,tone);
            if(width>0)
            {
                number.style.minWidth=0;
                number.style.flexShrink=1;
                number.style.overflow=Overflow.Hidden;
                number.style.textOverflow=TextOverflow.Ellipsis;
                number.style.unityTextAlign=TextAnchor.MiddleRight;
            }
        }

        static Label ShippingText(VisualElement root,string caption,int width,int size=13,bool right=false,Color? tone=null)
        {
            var label=BarText(root,caption,size,tone??Paper);
            label.style.width=width;
            label.style.paddingRight=1;
            label.style.overflow=Overflow.Hidden;
            label.style.textOverflow=TextOverflow.Ellipsis;
            if(right)label.style.unityTextAlign=TextAnchor.MiddleRight;
            return label;
        }

        static VisualElement ShippingStateLabel(VisualElement line,string name,int width,int height,Color tone,bool wrap)
        {
            var link=BarBox(line,width,wrap?0:height);
            var label=ShippingText(link,name,width,13,false,tone);
            if(wrap)
            {
                // Let the state grow vertically without borrowing space from the quantity column.
                line.style.height=StyleKeyword.Auto;
                line.style.minHeight=31;
                link.style.minHeight=height;
                label.style.whiteSpace=WhiteSpace.Normal;
                label.style.textOverflow=TextOverflow.Clip;
                label.style.paddingRight=6;
                label.style.paddingTop=label.style.paddingBottom=2;
            }
            return link;
        }

        static void ShippingHead(VisualElement panel,string icon,string total,string label,string tip)
        {
            var head=BarBox(panel,422,57);
            head.style.marginTop=5;head.style.marginBottom=6;
            head.style.paddingLeft=10;
            head.style.backgroundImage=Lacquer();
            head.tooltip=tip;
            Edge(head,Slate);
            Art(head,icon,29,29);
            var figures=BarBox(head,0,48,false);
            figures.style.marginLeft=10;
            BarText(figures,total,21,Paper);
            BarText(figures,label,14,ShippingMuted);
        }

        static void ShippingTile(VisualElement parent,int count,string icon,string total,string title)
        {
            int width=422/count-5;
            var tile=BarBox(parent,width,62,false);
            tile.style.backgroundColor=(Color)new Color32(42,46,46,204);
            tile.style.alignItems=Align.Center;
            tile.style.justifyContent=Justify.Center;
            tile.style.marginRight=5;tile.style.borderLeftWidth=3;tile.style.borderLeftColor=Brass;
            tile.tooltip=title switch{
                "regions"=>"Overseas regions you can trade with",
                "live routes"=>"Live trade routes to and from overseas regions",
                "blocked"=>"Routes blocked this week",
                "left this year"=>"People who emigrated from your states so far this year",
                _=>title
            };
            Art(tile,icon,19,19);
            BarText(tile,total,15,Paper);
            BarText(tile,title,12,ShippingMuted);
        }

        sealed class ShippingSelection { public int? tab; }

        void ShippingTabs(VisualElement parent,string[] labels,Action<VisualElement,int> render,int start=0)
        {
            var selection=ReportMemory<ShippingSelection>(parent);
            start=selection.tab??start;
            var strip=BarBox(parent,422,34);
            strip.style.marginTop=6;strip.style.marginBottom=6;
            var pages=BarBox(parent,422,0,false);
            var buttons=new Button[labels.Length];
            var bodies=new VisualElement[labels.Length];
            void Select(int index)
            {
                selection.tab=index;
                for(int j=0;j<buttons.Length;j++)
                {
                    MarketTab(buttons[j],j==index);
                    if(bodies[j]!=null)bodies[j].style.display=j==index?DisplayStyle.Flex:DisplayStyle.None;
                }
                if(bodies[index]!=null)return;
                bodies[index]=BarBox(pages,422,0,false);
                render(bodies[index],index);
                Decorate(bodies[index]);
            }
            for(int j=0;j<buttons.Length;j++)
            {
                int k=j;
                var tab=new Button(()=>Select(k)){text=labels[j]};
                Enamel(tab);
                tab.style.width=(labels.Length==3 && labels[1]=="Transport Network" ? (j==1?184:j==0?134:104) : 422/labels.Length)-3;
                tab.style.height=30;tab.style.fontSize=14;
                tab.style.marginLeft=0;tab.style.marginRight=3;
                buttons[j]=tab;
                strip.Add(tab);
            }
            Select(Mathf.Clamp(start,0,labels.Length-1));
        }

        void ShippingFold(VisualElement parent,string icon,string title,string value,bool visible,Action<VisualElement> render,string key=null)
        {
            var folds=ReportMemory<Dictionary<string,bool>>(parent);
            key??=title;
            if(folds.TryGetValue(key,out var saved))visible=saved;
            var tab=BarBox(parent,422,30);
            MarketFold(tab);
            tab.style.marginBottom=3;
            var arrow=BarText(tab,visible?"  ▼  ":"  ▶  ",11,BarGold);
            Art(tab,icon,19,19).style.marginLeft=5;
            ShippingText(tab,title,243,15).style.marginLeft=5;
            ShippingText(tab,value,114,13,true,ShippingMuted);
            var body=BarBox(parent,422,0,false);
            body.style.marginBottom=8;
            bool ready=false;
            void Toggle()
            {
                arrow.text=visible?"  ▼  ":"  ▶  ";
                body.style.display=visible?DisplayStyle.Flex:DisplayStyle.None;
                if(!visible || ready)return;
                render(body);ready=true;
                Decorate(body);
            }
            BarAction(tab,title,()=>{visible=!visible;folds[key]=visible;Toggle();});
            Toggle();
        }

        sealed class ShippingOrders : Dictionary<string,(int key,int dir)> { }

        // Keep expanded details with their rows when changing column order.
        void ShippingTable<T>(VisualElement body,string table,IEnumerable<T> source,Action<VisualElement,T> draw,
            params (string title,int width,bool numeric,string hint,Func<T,object> value)[] columns)
        {
            var header=BarBox(body,422,24);
            var list=BarBox(body,422,0,false);
            var rows=source.Select(item=>{
                var root=BarBox(list,422,0,false);
                draw(root,item);
                return (item,root);
            }).ToList();
            var orders=ReportMemory<ShippingOrders>(body);
            int key=-1,dir=0;
            var labels=new Label[columns.Length];
            for(int i=0;i<columns.Length;i++)
            {
                int index=i;
                var column=columns[i];
                var hit=BarBox(header,column.width,24);
                labels[i]=ShippingText(hit,column.title,column.width,12,column.numeric,ShippingMuted);
                if(table=="needs" && column.title=="Type")
                {
                    labels[i].style.unityTextAlign=TextAnchor.MiddleCenter;
                    labels[i].style.paddingRight=0;
                }
                BarAction(hit,column.hint+" · Sort, reverse, restore",()=>{
                    int first=column.numeric?-1:1;
                    dir=key!=index?first:dir==first?-first:0;
                    key=dir==0?-1:index;
                    orders[table]=(key,dir);
                    Reorder();
                });
            }
            if(orders.TryGetValue(table,out var saved) && saved.key>=0 && saved.key<columns.Length)
            {
                key=saved.key;dir=saved.dir;
                Reorder();
            }
            void Reorder()
            {
                for(int j=0;j<labels.Length;j++)
                {
                    labels[j].text=columns[j].title+(key==j?(dir>0?" ▲":" ▼"):"");
                    labels[j].style.color=key==j?BarGold:ShippingMuted;
                }
                var order=rows.AsEnumerable();
                if(key>=0)
                {
                    var column=columns[key];
                    var ranked=rows.OrderBy(x=>column.value(x.item)==null);
                    order=dir>0?ranked.ThenBy(x=>column.value(x.item)):ranked.ThenByDescending(x=>column.value(x.item));
                }
                foreach(var row in order)row.root.BringToFront();
            }
        }

        void ShippingRow(VisualElement parent,string key,string tip,Action<VisualElement> cells,Action<VisualElement> more)
        {
            var line=BarBox(parent,422,31);
            MarketSurface(line);
            var arrow=ShippingText(line,"  ▶",22,11,false,BarGold);
            cells(line);
            var detail=BarBox(parent,422,0,false);
            detail.style.display=DisplayStyle.None;
            var rows=ReportMemory<HashSet<string>>(parent);
            bool expanded=false;
            void Toggle(){
                expanded=!expanded;
                if(expanded)rows.Add(key);else rows.Remove(key);
                arrow.text=expanded?"  ▼":"  ▶";
                detail.style.display=expanded?DisplayStyle.Flex:DisplayStyle.None;
                if(detail.childCount!=0)return;
                more(detail);
                Decorate(detail);
            }
            BarAction(line,tip,Toggle);
            if(rows.Contains(key))Toggle();
        }

        void Transport(string route,JObject view)
        {
            var panel=Panel();
            var body=BarBox(panel,422,0,false);
            bool freight=route=="freight";
            if(freight)FreightPanel(body,view);
            else OverseasPanel(body,view);
        }

        bool? shippingPendingFree,shippingPendingOff;
        CampaignSession shippingSession;

        static void ShippingClear(VisualElement parent,string message)
        {
            var clear=BarBox(parent,422,34);
            Art(clear,"ui-ic-check",17,17).style.marginRight=5;
            BarText(clear,message,13,ShippingMuted);
        }

        sealed class FreightSelection
        {
            public string query="",selected;
            public int mode,page,sort=1;
            public bool descending=true;
        }

        void FreightNetwork(VisualElement body,JObject view)
        {
            var links=view.Annotation<List<FreightLink>>();
            if(links==null || links.Count==0)
            {
                Text(body,links==null?"Route report unavailable.":"No active freight routes for your nation.",14);
                return;
            }
            const int pageSize=6;
            var memory=ReportMemory<FreightSelection>(body);
            string[] modes={"All","Road","River","Canal","Rail","Coast","Sea"};
            string ModeText(int mask)=>mask==0?"Mode unavailable":
                string.Join(" / ",modes.Skip(1).Where((_,i)=>(mask&(1<<i))!=0));
            string Moved(double? q)=>!q.HasValue?"—":q>0 && q<.005?"<0.01":MarketQty(q.Value);
            string Cost(double? q)=>!q.HasValue?"—":q>0 && q<.005?"<£0.01":MarketMoney(q.Value);
            Button Key(VisualElement root,string key,string caption,int width,Action click)
            {
                var b=new Button(click){name="freight-"+key,text=caption};
                Enamel(b);
                b.style.width=width-2;b.style.height=26;
                b.style.marginLeft=0;b.style.marginRight=2;
                b.style.paddingLeft=b.style.paddingRight=1;
                b.style.fontSize=12;
                root.Add(b);
                return b;
            }
            var tools=BarBox(body,422,34);
            Art(tools,"ui-ic-search",18,18);
            var search=new TextField{name="freight-search",value=memory.query};
            search.textEdition.placeholder="Find a place or cargo";
            search.style.width=318;search.style.fontSize=13;
            search.style.height=30;
            search.style.marginTop=search.style.marginBottom=0;
            search.style.paddingTop=search.style.paddingBottom=0;
            var field=search.Q<VisualElement>(className:TextField.inputUssClassName);
            if(field!=null)
            {
                field.style.backgroundColor=(Color)new Color32(21,29,34,248);
                field.style.color=Paper;
                field.style.unityTextAlign=TextAnchor.MiddleCenter;
                field.style.paddingTop=field.style.paddingBottom=0;
                Edge(field,Slate,1,3);
            }
            tools.Add(search);
            var filters=BarBox(body,422,31);
            var count=ShippingText(body,"",422,12,false,ShippingMuted);
            var headings=BarBox(body,422,30);
            var rows=BarBox(body,422,0,false);
            var paging=BarBox(body,422,30);
            var detail=BarBox(body,422,0,false);
            detail.name="freight-detail";
            var choices=new Button[modes.Length];
            var sorts=new Button[3];
            string[] columns={"Route / cargo","Moved","Freight"};
            var matches=new List<int>();
            Button previous=null,next=null;
            Label position=null;
            previous=Key(paging,"prev","Previous",90,()=>{memory.page--;memory.selected=null;Draw();});
            position=ShippingText(paging,"",242,12);
            position.style.unityTextAlign=TextAnchor.MiddleCenter;
            next=Key(paging,"next","Next",90,()=>{memory.page++;memory.selected=null;Draw();});
            void Filter(bool reset)
            {
                if(reset){memory.page=0;memory.selected=null;}
                matches.Clear();
                var term=memory.query.Trim();
                bool Found(string text)=>text.IndexOf(term,StringComparison.OrdinalIgnoreCase)>=0;
                for(int i=0;i<links.Count;i++)
                {
                    var r=links[i];
                    if(memory.mode!=0 && (r.ModeMask&(1<<(memory.mode-1)))==0)continue;
                    if(term.Length==0 || Found(r.From) || Found(r.To) || Found(r.Cargo))matches.Add(i);
                }
                int Compare(int i,int j)
                {
                    var a=links[i];var b=links[j];
                    int sign;
                    if(memory.sort==0)
                    {
                        sign=StringComparer.OrdinalIgnoreCase.Compare(a.From,b.From);
                        if(sign==0)sign=StringComparer.OrdinalIgnoreCase.Compare(a.To,b.To);
                    }
                    else
                    {
                        var x=memory.sort==1?a.Shipped:a.Cost;
                        var y=memory.sort==1?b.Shipped:b.Cost;
                        if(x.HasValue!=y.HasValue)return x.HasValue?-1:1;
                        sign=Nullable.Compare(x,y);
                    }
                    return sign==0?i.CompareTo(j):memory.descending?-sign:sign;
                }
                matches.Sort(Compare);
                if(!reset && memory.selected!=null)
                {
                    int index=matches.FindIndex(i=>links[i].Key==memory.selected);
                    if(index>=0)memory.page=index/pageSize;
                }
                Draw();
            }
            Key(tools,"clear","Reset",74,()=>{
                search.SetValueWithoutNotify("");memory.query="";memory.mode=0;
                memory.sort=1;memory.descending=true;Filter(true);
            });
            for(int i=0;i<modes.Length;i++)
            {
                int k=i;
                choices[i]=Key(filters,"mode-"+modes[i].ToLowerInvariant(),modes[i],60,()=>{memory.mode=k;Filter(true);});
            }
            string[] keys={"route","moved","freight"};
            for(int i=0;i<3;i++)
            {
                int k=i;
                sorts[i]=Key(headings,"sort-"+keys[i],columns[i],i==0?250:86,()=>{
                    memory.descending=memory.sort==k?!memory.descending:k!=0;
                    memory.sort=k;Filter(true);
                });
            }
            sorts[1].tooltip="Estimated weekly shipments, smoothed over time. A dash means no estimate.";
            sorts[2].tooltip="Freight per unit in your currency, excluding tariffs. A dash means no quote.";
            search.RegisterValueChangedCallback(e=>{memory.query=e.newValue??"";Filter(true);});
            void Draw()
            {
                rows.Clear();detail.Clear();
                int pages=(matches.Count+pageSize-1)/pageSize;
                memory.page=Mathf.Clamp(memory.page,0,Math.Max(0,pages-1));
                int start=memory.page*pageSize,end=Math.Min(start+pageSize,matches.Count);
                previous.SetEnabled(start>0);next.SetEnabled(end<matches.Count);
                paging.style.display=pages>1?DisplayStyle.Flex:DisplayStyle.None;
                position.text=$"Page {memory.page+1:N0} of {pages:N0}";
                count.text=$"{matches.Count:N0} of {links.Count:N0} routes   ·   Weekly average   ·   Freight per unit";
                for(int i=0;i<choices.Length;i++)MarketTab(choices[i],memory.mode==i);
                for(int i=0;i<3;i++)
                {
                    sorts[i].text=columns[i]+(memory.sort==i?(memory.descending?" ↓":" ↑"):"");
                    MarketTab(sorts[i],memory.sort==i);
                }
                if(matches.Count==0)
                {
                    Text(rows,"No matching routes. Reset to show all routes.",14);return;
                }
                int selected=start;
                for(int i=start;i<end;i++)if(links[matches[i]].Key==memory.selected)selected=i;
                var picked=links[matches[selected]];
                memory.selected=picked.Key;
                for(int i=start;i<end;i++)
                {
                    var r=links[matches[i]];
                    var line=BarBox(rows,422,0);
                    line.style.minHeight=42;
                    line.name="freight-route-"+(i-start);
                    MarketSurface(line);
                    if(i==selected){line.style.backgroundImage=Lacquer();Edge(line,Brass,1,2);}
                    GoodsPicture(line,r.Good,25);
                    var route=BarBox(line,225,0,false);
                    route.style.paddingTop=2;
                    route.style.paddingBottom=4;
                    string places=r.From+" → "+r.To;
                    string cargo=r.Cargo+" · "+ModeText(r.ModeMask);
                    var endpoints=ShippingText(route,places,222,13,false,BarIvory);
                    endpoints.style.whiteSpace=WhiteSpace.Normal;
                    endpoints.style.textOverflow=TextOverflow.Clip;
                    var description=ShippingText(route,cargo,222,11,false,ShippingMuted);
                    description.style.whiteSpace=WhiteSpace.Normal;
                    description.style.textOverflow=TextOverflow.Clip;
                    ShippingText(line,Moved(r.Shipped),83,13,true);
                    ShippingText(line,Cost(r.Cost),83,13,true,BarGold);
                    BarAction(line,places+"\n"+cargo+"\nTrader · "+r.Trader,()=>{memory.selected=r.Key;Draw();});
                }
                detail.style.marginTop=5;
                detail.style.backgroundColor=(Color)new Color32(26,33,37,245);
                Edge(detail,Brass,1,3);
                detail.style.paddingLeft=detail.style.paddingRight=7;
                var title=ShippingText(detail,picked.From+" → "+picked.To,401,15,false,BarGold);
                title.style.whiteSpace=WhiteSpace.Normal;
                var summary=ShippingText(detail,picked.Cargo+" · "+ModeText(picked.ModeMask)+" · "+picked.Trader,401,13);
                summary.style.whiteSpace=WhiteSpace.Normal;
                Text(detail,$"{Moved(picked.Shipped)} moved per week   ·   {Cost(picked.Cost)} freight per unit",13);
                Key(detail,"good","Open "+picked.Cargo,401,()=>Navigate("good",picked.Good));
                Decorate(rows);Decorate(detail);
            }
            Filter(false);
        }

        void FreightPanel(VisualElement panel,JObject view)
        {
            string Icon(string kind)=>kind switch{"haulage"=>"ui-ic-wagon","railfreight"=>"ui-ic-rail",_=>"ui-ic-ship"};
            var needs=view["needs"];
            double refused=needs.Sum(x=>(double)x["goods"]);
            string[] order={"port","haulage","railfreight","shipping"};
            string Help(string kind)=>kind switch {
                "port"=>"Port full · Each level can handle 40 goods a week.",
                "shipping"=>"Not enough shipping for sale where the sea legs start.",
                "haulage"=>"Not enough haulage for sale where road, river or canal legs start.",
                _=>"Not enough rail freight for sale on railways serving this state."
            };
            var kinds=needs.GroupBy(x=>(string)x["kind"]).Where(g=>g.Sum(x=>(double)x["goods"])>=.5)
                .OrderBy(g=>Array.IndexOf(order,g.Key)).ToList();
            ShippingHead(panel,refused<.5?"ui-ic-check":Icon((string)needs.First()["kind"]),refused.ToString("N0"),
                refused<.5?"nothing turned away for lack of freight":
                "goods turned away a week"+(kinds.Count==1?" · "+needs.First()["word"]:""),
                $"Recent weekly average in your states. Build orders appear under Coming next week. Other nations turned away {(double?)view["other"]??0:N0} goods.");
            if(kinds.Count>1)
            {
                var tiles=BarBox(panel,422,64);
                foreach(var group in kinds)
                {
                    ShippingTile(tiles,kinds.Count,Icon(group.Key),group.Sum(x=>(double)x["goods"]).ToString("N0"),(string)group.First()["word"]);
                    tiles[tiles.childCount-1].tooltip=Help(group.Key);
                }
            }
            void StateLink(VisualElement line,string name,string id,int width,bool wrap=false)
            {
                var link=ShippingStateLabel(line,name,width,26,BarIvory,wrap);
                BarAction(link,"Open "+name,()=>Navigate("state",id));
            }
            void Queue(VisualElement row,string caption,string type,string state,int size,string tip)
            {
                bool ten=false,front=false;
                var button=Control(row,caption,()=>{
                    if(!session.Ended)DirectBuild(type,state,ten?10:size,front);
                    ten=front=false;
                });
                button.RegisterCallback<PointerDownEvent>(e=>{ten=e.ctrlKey;front=e.altKey;},TrickleDown.TrickleDown);
                button.RegisterCallback<KeyDownEvent>(_=>{ten=front=false;});
                button.tooltip=tip+" · Ctrl for ten levels · Alt for first in queue";
                button.style.height=24;
                button.style.fontSize=13;
                button.SetEnabled(!session.Ended);
                button.RegisterCallback<ClickEvent>(e=>e.StopPropagation());
            }
            ShippingTabs(panel,new[]{"Overview","Transport Network","Debug"},(body,tab)=>{
                if(tab==0)
                {
                    if(!needs.Any())
                    {
                        ShippingClear(body,"None of your states turns goods away for lack of freight.");
                        return;
                    }
                    var ranked=needs.GroupBy(x=>(string)x["state"]).Select(g=>g.Sum(x=>(double)x["goods"]))
                        .OrderByDescending(q=>q).Take(6).ToList();
                    var summary=BarBox(body,422,32);
                    summary.name="freight-needs";
                    MarketFold(summary);
                    ShippingText(summary,$"  Top {ranked.Count} {(ranked.Count==1?"state":"states")} · {ranked.Sum()/refused:P1}",217,14,false,BarIvory);
                    int count=view["detours"].Count();
                    ShippingText(summary,count==0?"No road diversions":"See road diversions in Network",200,12,true,ShippingMuted);
                    summary.tooltip="Local freight shortages can stop goods even when no traffic is diverted to roads.";
                    BarText(body,"Local bottlenecks",15,BarGold).style.marginTop=4;
                    int number=0;
                    ShippingTable(body,"needs",needs,(root,x)=>{
                        string kind=(string)x["kind"],name=(string)x["name"],state=(string)x["state"],type=(string)x["build"];
                        int levels=(int)x["levels"],blocked=(int)x["blocked"];
                        ShippingRow(root,"need:"+kind+":"+state+":"+name,name+" · "+x["word"],line=>{
                            line.name="freight-need-"+number++;
                            StateLink(line,name,state,135,wrap:true);
                            double share=(double)x["goods"]/refused;
                            var track=BarBox(line,42,6);
                            track.style.backgroundColor=Dark;
                            var fill=BarBox(track,0,6);
                            fill.style.width=(float)(42*share);
                            fill.style.backgroundColor=BarGold;
                            ShippingText(line,share.ToString("P1"),56,12,true,BarGold);
                            ShippingText(line,$"{(double)x["goods"]:N0}",65,14,true);
                            var cause=BarBox(line,38,28);
                            cause.style.justifyContent=Justify.Center;
                            cause.tooltip=Help(kind);
                            Art(cause,Icon(kind),21,21);
                            if(levels>0)Queue(line,"+"+levels,type,state,levels,$"Queue {levels} × {x["buildName"]} in {name}");
                            else {
                                var mark=BarBox(line,65,24);
                                mark.tooltip=blocked>0?"At the level limit":"Enough levels are coming";
                                Art(mark,blocked>0?"ui-ic-lock":"ui-ic-check",18,18);
                            }
                        },card=>{
                            card.style.paddingLeft=card.style.paddingRight=6;
                            card.style.backgroundColor=(Color)new Color32(26,33,37,245);
                            Edge(card,Brass,1,3);
                            var banner=BarBox(card,404,0);
                            banner.style.minHeight=48;
                            Art(banner,BuildingPaintingKey(type),42,42).style.marginRight=7;
                            var title=ShippingText(banner,name+" · "+x["word"],351,15,false,BarGold);
                            title.style.whiteSpace=WhiteSpace.Normal;
                            Text(card,Help(kind),13);
                            if(kind!="port" && (double)x["short"]>=.5)
                            {
                                string service=kind=="haulage"?"Haulage":kind=="shipping"?"Shipping":"Rail freight";
                                Text(card,$"{service} needed · {(double)x["short"]:N0} extra per week (service units)",14);
                            }
                            Text(card,$"To build   ·   {levels} × {x["buildName"]}",14);
                            Text(card,$"Coming   ·   {x["coming"]}      Room   ·   {((int?)x["room"])?.ToString("N0")??"no limit"}",14)
                                .tooltip="Coming includes levels under construction and in the queue. Room is the remaining level allowance.";
                            if(blocked>0)Text(card,$"No room for {blocked} more levels.",14,true);
                            else if(levels==0)Text(card,"Enough levels are coming.",14,true);
                            if((int)x["idle"]>0)Text(card,$"{x["idle"]} idle · Staff these levels first",14,true);
                            if(levels>1)Queue(card,"Build 1 only",type,state,1,$"Queue one {x["buildName"]} level in {name}");
                        });
                    },("     State",157,false,"State",x=>(string)x["name"]),("Share",98,true,"Share of all goods turned away in your states",x=>(double)x["goods"]),
                      ("Goods",65,true,"Goods turned away per week",x=>(double)x["goods"]),
                      ("Type",38,false,"Freight constraint",x=>Array.IndexOf(order,(string)x["kind"])),("Build",64,true,"Levels to build",x=>(int)x["levels"]));
                }
                else if(tab==1)
                {
                    FreightNetwork(body,view);
                    if(!view["detours"].Any()){ShippingClear(body,"No recorded diversions onto roads.");return;}
                    Text(body,"Largest road diversions",15,true);
                    ShippingTable(body,"detours",view["detours"],(root,x)=>{
                        ShippingRow(root,"road:"+x["fromId"]+":"+x["toId"],"Over capacity · The rest goes by road at a higher cost",line=>{
                            Art(line,"ui-ic-rail",20,20);
                            StateLink(line,(string)x["from"],(string)x["fromId"],124);
                            ShippingText(line,"–",16);
                            StateLink(line,(string)x["to"],(string)x["toId"],124);
                            ShippingText(line,$"{(double)x["used"]:N0}",105,14,true);
                        },card=>{
                            Text(card,$"{x["modes"]} full · {(double)x["used"]:N0} a week sent by road instead",14);
                            Queue(card,((string)x["modes"]).Contains("rail")?"More track":"Build railway","railway",(string)x["fromId"],1,"Queue one railway level from "+x["from"]);
                        });
                    },("     Route",306,false,"Route",x=>$"{x["from"]} {x["to"]}"),("By road",105,true,"Goods sent by road each week",x=>(double)x["used"]));
                }
                else
                {
                    if(shippingSession!=session){shippingSession=session;shippingPendingFree=shippingPendingOff=null;}
                    if(shippingPendingFree==(bool?)view["freeFreight"])shippingPendingFree=null;
                    if(shippingPendingOff==(bool?)view["eventsOff"])shippingPendingOff=null;
                    void Switch(bool events,bool current,string caption,string tip)
                    {
                        bool? sent=events?shippingPendingOff:shippingPendingFree;
                        var row=BarBox(body,422,39);
                        row.style.marginBottom=5;
                        row.style.paddingLeft=5;
                        MarketSurface(row);
                        row.tooltip=tip;
                        Art(row,"ui-ic-warning",18,18);
                        var label=ShippingText(row," "+caption,264,12);
                        var box=new Toggle {value=sent??current};
                        row.Add(box);
                        var check=box.Q<VisualElement>(className:"unity-toggle__checkmark");
                        if(check!=null)
                        {
                            check.style.width=check.style.height=17;
                            check.style.backgroundColor=Dark;
                            check.style.unityBackgroundImageTintColor=BarGold;
                            Edge(check,Brass,1,3);
                        }
                        label.pickingMode=PickingMode.Position;
                        BarAction(label,tip,()=>box.value=!box.value);
                        var receipt=ShippingText(row,"",100,12,true,BarGold);
                        receipt.style.whiteSpace=WhiteSpace.Normal;
                        void Status()=>receipt.text=box.value==current?(events?(current?"Events OFF":"Events on"):(current?"ON":"Off"))
                            :"Turns "+((events!=box.value)?"on":"off")+" next week";
                        Status();
                        box.SetEnabled(!session.Ended);
                        box.RegisterValueChangedCallback(e=>{
                            if(session.Ended){box.SetValueWithoutNotify(e.previousValue);return;}
                            try {
                                session.Issue(new JObject{["kind"]=events?"debug_political_events":"debug_free_freight",
                                    ["nation"]=nation,["args"]=new JObject{[events?"off":"on"]=e.newValue}});
                                if(events)shippingPendingOff=e.newValue;else shippingPendingFree=e.newValue;
                                Status();
                            } catch(Exception error){box.SetValueWithoutNotify(e.previousValue);receipt.text="Order failed · "+error.Message;}
                        });
                    }
                    Switch(false,(bool)view["freeFreight"],"Debug · Free transport, unlimited capacity",
                        "All routes ship without freight cost or capacity limits at ports, rivers, canals and railways. Paths and travel times stay the same.");
                    if((bool?)view["eventsOff"] is bool off)Switch(true,off,"Debug · Political events off",
                        "All nations · Ends strikes and event effects. Suppresses political and money events, tariff-war and harvest cards, defiance and revolutions. Weather, tariff wars, unrest, moods, laws, campaigns, defaults and diplomatic offers continue.");
                }
            },(int?)view["initialTab"]??0);
        }
        static void OverseasTrend(VisualElement body, JToken values)
        {
            double[] data = values.Values<double>().ToArray();
            if (data.Length < 2) return;
            var row = BarBox(body,422,0,false);
            double low = data.Min(), high = data.Max(), first = data[0], last = data[data.Length-1];
            int weeks=data.Length-1;
            double change=first>0?last/first-1:0;
            string arrow=change>.005?"▲":change<-.005?"▼":"■";
            string delta=first>0?arrow+Math.Abs(change*100).ToString(Math.Abs(change)<.1?"0.0":"0")+"%":"No baseline";
            Text(row,$"{MarketMoney(first)} to {MarketMoney(last)}   ·   {delta} in {weeks} {(weeks==1?"week":"weeks")}",14);
            var chart = new VisualElement { tooltip = $"Low £{low:N2}   ·   High £{high:N2}" };
            chart.style.width = 390;
            chart.style.height = 32;
            chart.style.marginLeft = 12;
            chart.generateVisualContent += context =>
            {
                var pen = context.painter2D;
                pen.strokeColor = new UnityEngine.Color32(122, 210, 196, 255);
                pen.lineWidth = 2;
                pen.BeginPath();
                for (int i = 0; i < data.Length; i++)
                {
                    float y = high > low ? 29 - 26 * (float)((data[i]-low)/(high-low)) : 16;
                    var point = new UnityEngine.Vector2(i * chart.contentRect.width / (data.Length-1), y);
                    if (i == 0) pen.MoveTo(point);
                    else pen.LineTo(point);
                }
                pen.Stroke();
            };
            row.Add(chart);
        }


        void OverseasPanel(VisualElement panel,JObject view)
        {
            string Name(string table,JToken id)=>(string)setup.Tables.Find(table,(string)id)?["name"]??(string)id;
            var regions=view["regions"];
            // Chrome still lists the regional catalogue when no live market exists.
            var catalogue=setup.Tables.Rows("overseas_regions")
                .Where(entry=>!regions.Any(r=>(string)r["id"]==(string)entry["id"])).ToArray();
            int regionCount=regions.Count()+catalogue.Length;
            var migration=view["migration"];
            var routes=regions.SelectMany(r=>r["routes"]).ToList();
            var live=routes.Where(x=>!(bool)x["blocked"]).ToList();
            bool emigration=(bool)migration["on"];
            ShippingHead(panel,"ui-rail-overseas",live.Sum(x=>(double)x["flow"]).ToString("N0"),
                "goods a week overseas","All live routes to and from overseas regions");
            var tiles=BarBox(panel,422,64);
            int count=2+(routes.Count>live.Count?1:0)+(emigration?1:0);
            ShippingTile(tiles,count,"ui-rail-overseas",regionCount.ToString(),"regions");
            ShippingTile(tiles,count,"ui-ic-scales",live.Count.ToString(),"live routes");
            if(routes.Count>live.Count)ShippingTile(tiles,count,"ui-ic-barred-gate",(routes.Count-live.Count).ToString(),"blocked");
            if(emigration)ShippingTile(tiles,count,"ui-ic-migration",$"▼ {migration["states"].Sum(x=>(double)x["year"]["out"])*1000:N0}","left this year");

            void Catalogue(VisualElement body,JObject entry)
            {
                foreach(string side in new[]{"buys","sells"})
                {
                    bool buys=side=="buys";
                    var line=BarBox(body,422,0);
                    Art(line,buys?"ui-ic-basket":"ui-ic-crate",18,18);
                    var sideLabel=ShippingText(line,buys?" Buys":" Sells",58,13,false,BarGold);
                    var goods=BarBox(line,344,0);
                    goods.style.flexWrap=Wrap.Wrap;
                    var chipOrder=MarketOrder(body,"trade:"+entry["id"]+":"+side);
                    var chips=new List<(string title,VisualElement chip)>();
                    void OrderChips()
                    {
                        foreach(var entryChip in chipOrder.Apply(chips,(x,key)=>x.title,null))entryChip.chip.BringToFront();
                    }
                    foreach(var item in (entry["trade"] as JArray??new JArray()).Where(t=>(string)t["side"]==side))
                    {
                        string id=(string)item["good"],title=Name("goods",item["good"]);
                        var chip=BarBox(goods,0,24);
                        chips.Add((title,chip));
                        chip.style.marginRight=4;chip.style.marginBottom=3;
                        chip.style.paddingLeft=3;chip.style.paddingRight=5;
                        chip.style.backgroundColor=(Color)new Color32(28,28,24,205);
                        Edge(chip,new Color32(89,79,57,240),1,10);
                        GoodsPicture(chip,id,18);
                        BarText(chip,title,13,Paper).style.marginLeft=3;
                        BarAction(chip,"Open "+title,()=>Navigate("good",id));
                        ContextLink(chip,"good",id);
                    }
                    if(chips.Count>1)chipOrder.Bind(sideLabel,"name",false,OrderChips);
                    if(chipOrder.Key!=null)OrderChips();
                    if(goods.childCount==0)BarText(goods,"None",13,ShippingMuted);
                }
                BarText(body,"— Not yet: overseas market",13,ShippingMuted).style.marginBottom=5;
                ShippingFold(body,"ui-ic-scales","Live routes","0",false,list=>Text(list,"No live routes.",14));
            }

            void Region(VisualElement body,JToken r)
            {
                double purse=(double)r["purse"],normal=(double)r["normalPurse"];
                string mood=normal<=0?"":purse>=normal*1.5?"boom":purse<=normal*.5?"bust":"steady";
                var chips=BarBox(body,422,28);
                chips.tooltip="Spending power · What the region can pay for goods"+(normal>0?$" · {purse/normal:P0} of the usual {MarketMoney(normal)}":"");
                Art(chips,"ui-ic-coin",18,18);
                BarText(chips,MarketMoney(purse),14,Paper).style.marginRight=13;
                if(mood.Length>0)
                {
                    Art(chips,"ui-ic-scales",17,17);
                    BarText(chips,mood,14,mood=="boom"?BarGreen:mood=="bust"?BarRed:ShippingMuted).style.marginRight=13;
                }
                double? appetite=(double?)r["appetite"];
                var demand=BarBox(chips,0,24);
                demand.style.marginRight=12;
                bool sagging=appetite>1;
                demand.tooltip=appetite==null?"It buys nothing from Aurelith yet":$"Demand · {appetite:P0} of normal trade"+(sagging?" · Prices are sagging":"");
                Art(demand,sagging?"ui-ic-warning":"ui-ic-basket",18,18);
                BarText(demand,sagging?"sagging":appetite?.ToString("P0")??"—",14,sagging?BarGold:Paper);
                Art(chips,"ui-ic-ship",17,17);
                var sailLabel=BarText(chips,(int)r["sail"]<0?" no route":$" {r["sail"]} wk",14,Paper);
                sailLabel.pickingMode=PickingMode.Position;
                sailLabel.tooltip=(int)r["sail"]<0?"No sea route from your ports":"Weeks by sea from your nearest port";
                OverseasTrend(body,r["quarter"]);
                var portOrder=MarketOrder(body,"ports:"+r["id"]);
                var portChips=new List<(JToken port,VisualElement chip)>();
                void OrderPorts()
                {
                    foreach(var entry in portOrder.Apply(portChips,(x,key)=>key=="port"?Name("states",x.port["state"]):
                        (bool)x.port["steam"]?"Steam":"Sail",(x,key)=>(double?)x.port[key]??double.NaN))
                        entry.chip.BringToFront();
                }
                if(r["ports"].Count()>1)portOrder.Strip(body,OrderPorts,("port","Port",false),("sailWeeks","Weeks",true),
                    ("mode","Mode",false),("freight","Freight",true));
                var ports=Row(body);
                ports.style.flexWrap=Wrap.Wrap;ports.style.width=422;ports.style.marginBottom=2;
                Art(ports,"ui-ic-ship",17,17);
                BarText(ports,"From your ports",13,Paper).style.marginRight=6;
                if(!r["ports"].Any())BarText(ports,"No connection",13,ShippingMuted);
                foreach(var port in r["ports"])
                {
                    string cost=(double?)port["freight"] is double f?MarketMoney(f):"—";
                    var chip=BarBox(ports,0,24);
                    portChips.Add((port,chip));
                    chip.style.marginRight=4;
                    chip.style.marginBottom=3;
                    BarRim(chip,ShippingMuted,3);
                    Art(chip,"ui-ic-ship",15,15);
                    BarText(chip,$" {Name("states",port["state"])} {port["sailWeeks"]} wk{((bool)port["steam"]?" steam":"")} · {cost} ",12,ShippingMuted);
                    BarAction(chip,((bool)port["steam"]?"Steam":"Sail")+" · Freight per unit of grain",
                        ()=>Navigate("state",(string)port["state"]));
                }
                if(portOrder.Key!=null)OrderPorts();
                if(!r["goods"].Any())Text(body,"It trades nothing with you.",14);
                else ShippingTable(body,"goods:"+r["id"],r["goods"],(root,g)=>{
                    string id=(string)g["good"];
                    bool buys=(string)g["side"]=="buys";
                    double price=(double)g["price"],basis=(double)g["normal"];
                    double delta=basis>0?price/basis-1:0;
                    bool changes=Math.Abs(delta)>=.01;
                    var tint=(delta>0)==buys?BarGreen:BarRed;
                    string direction=buys?"It buys this from you":"It sells this to you";
                    ShippingRow(root,"goods:"+r["id"]+":"+id,direction+(changes?$" · {Math.Abs(delta):P0} {(delta>0?"above":"below")} normal":""),line=>{
                        var link=BarBox(line,163,25);
                        GoodsPicture(link,id,21);
                        ShippingText(link,Name("goods",g["good"]),136,14).style.marginLeft=4;
                        BarAction(link,"Open "+Name("goods",g["good"]),()=>Navigate("good",id));
                        Art(line,buys?"ui-ic-ship":"ui-ic-crate",16,16);
                        ShippingText(line,buys?" buys":" sells",50);
                        ShippingText(line,MarketMoney(price),65,13,true);
                        ShippingText(line,changes?(delta>0?"▲":"▼"):"",23,13,true,tint);
                        ShippingText(line,MarketMoney(basis),76,13,true,BarIvory);
                    },detail=>{
                        var cost=BarBox(detail,422,29);
                        BarText(cost,"Price  "+MarketMoney(price),14,BarGold);
                        if(changes)BarText(cost,$"   {(delta>0?"▲":"▼")} {Math.Abs(delta):P0} vs normal",13,tint);
                        switch((string)g["status"]){
                            case "glut": Text(detail,"Glut · Shipments exceed normal purchases.",13,true);break;
                            case "thin": Text(detail,"Short of gold · Below half its usual purse, it bids less.",13,true);break;
                            case "barter": Text(detail,"Barter · Nearly out of gold, it stops buying for gold.",13,true);break;
                        }
                        Text(detail,g["history"].Count()<2?"Over a year · Gathering prices":"Over a year",13);
                        OverseasTrend(detail,g["history"]);
                        if((double?)g["share"] is double share)Text(detail,$"Trade vs normal   ·   {share:P1}",14,true)
                            .tooltip="Shipments or purchases over 52 weeks against normal annual trade. Above 100% its buying price sags.";
                    });
                },("      Good",185,false,"Good",x=>Name("goods",x["good"])),("Trade",66,false,"Buys from you or sells to you",x=>(string)x["side"]),
                    ("Price",88,true,"Current price",x=>(double)x["price"]),("Normal",76,true,"Normal price",x=>(double)x["normal"]));
                ShippingFold(body,"ui-ic-scales","Live routes",r["routes"].Count().ToString(),false,list=>{
                    if(!r["routes"].Any()){Text(list,"No live routes.",14);return;}
                    var groups=r["routes"].GroupBy(x=>((string)x["goodId"],(bool)x["outgoing"])).Select(group=>new{
                        good=group.Key.Item1,outgoing=group.Key.Item2,
                        total=group.Sum(x=>(bool)x["blocked"]?0:(double)x["flow"]),
                        traders=group.Select(x=>(string)x["nation"]??(string)x["key"]).Distinct().Count(),
                        routes=group.Take(8)
                    }).OrderByDescending(x=>x.total);
                    ShippingTable(list,"routes:"+r["id"],groups,(root,group)=>{
                        ShippingRow(root,"route:"+r["id"]+":"+group.good+":"+group.outgoing,group.outgoing?"Sold there":"Bought there",line=>{
                            GoodsPicture(line,group.good,21);
                            ShippingText(line," "+Name("goods",group.good),151);
                            ShippingText(line,group.outgoing?"▶":"◀",20,12,false,BarGold);
                            ShippingText(line,group.total.ToString("N0"),105,14,true);
                            ShippingText(line,group.traders.ToString(),89,14,true);
                        },detail=>{
                            ShippingTable(detail,"traders:"+r["id"]+":"+group.good+":"+group.outgoing,group.routes,(parent,x)=>
                            {
                                var band=BarBox(parent,422,29);
                                Art(band,"ui-ic-flag",17,17);
                                string trader=(string)x["trader"]??"Trader";
                                ShippingText(band," "+trader,151);
                                Art(band,"ui-rail-state",17,17);
                                ShippingText(band," "+x["state"],117);
                                bool blocked=(bool)x["blocked"];
                                ShippingText(band,blocked?"Blocked":$"{(double)x["flow"]:N1} /wk",105,13,true,blocked?BarRed:BarGold);
                                band.tooltip=trader+" · "+x["state"];
                            },("   Trader",168,false,"Trader",x=>(string)x["trader"]??"Trader"),
                                ("   State",134,false,"State",x=>(string)x["state"]),
                                ("A week",105,true,"Weekly flow",x=>(bool)x["blocked"]?(double?)null:(double)x["flow"]));
                        });
                    },("      Good",214,false,"Good",x=>Name("goods",x.good)),("A week",105,true,"Goods a week on live routes",x=>x.total),("Traders",89,true,"Distinct traders",x=>x.traders));
                },"live:"+r["id"]);
            }

            ShippingTabs(panel,new[]{"Regions","Emigration"},(body,index)=>{
                if(index==0)
                {
                    if(regionCount==0)Text(body,"This map has no overseas markets.",15);
                    if(regionCount==0)return;
                    var entries=regions.Select(r=>(region:r,live:true)).Concat(catalogue.Select(r=>(region:(JToken)r,live:false)));
                    ShippingTable(body,"regions",entries,(parent,item)=>{
                        var r=item.region;
                        if(!item.live)
                            ShippingFold(parent,"ui-rail-overseas",(string)r["name"]??(string)r["id"],"—",true,group=>Catalogue(group,(JObject)r));
                        else ShippingFold(parent,"ui-rail-overseas",(string)r["name"],MarketMoney((double)r["purse"]),true,group=>Region(group,r));
                    },("      Region",270,false,"Region",x=>(string)x.region["name"]??(string)x.region["id"]),
                        ("Purse",130,true,"Purse",x=>x.live?(double?)x.region["purse"]:null));
                    return;
                }
                if(!emigration){Text(body,"Nobody emigrates · Population is off on this map.",15);return;}
                var states=migration["states"];
                string People(double value)=>Math.Floor(value*1000+.5).ToString("N0");
                string Summary(string period)
                {
                    string Count(string field)=>People(states.Sum(s=>(double)s[period][field]));
                    return $"▼ {Count("out")} left · ▲ {Count("in")} arrived · {Count("back")} came back";
                }
                var summary=BarBox(body,422,0);
                summary.style.flexWrap=Wrap.Wrap;
                summary.style.marginTop=summary.style.marginBottom=6;
                summary.tooltip="This year so far · Last year "+Summary("last");
                Art(summary,"ui-ic-calendar",17,17);
                string Total(string field)=>People(states.Sum(x=>(double)x["year"][field]));
                BarText(summary,"  ▼ "+Total("out"),13,BarRed);
                BarText(summary,"left  ·  ",13,Paper).style.marginLeft=4;
                BarText(summary,"▲ "+Total("in"),13,BarGreen);
                BarText(summary,"arrived  ·  "+Total("back")+" came back",13,Paper).style.marginLeft=4;
                ShippingFold(body,"ui-rail-state","Your states","",true,list=>{
                    if(!states.Any()){ShippingClear(list,"Nobody has left or arrived yet.");return;}
                    // A namesake may have no migration this year. Compare the full domestic catalogue.
                    bool Coastal(JObject state)=>!string.IsNullOrEmpty((string)state["coast"]);
                    var inland=new HashSet<string>(StringComparer.Ordinal);
                    var coastal=new HashSet<string>(StringComparer.Ordinal);
                    foreach(var state in setup.Tables.Rows("states"))
                        if((string)state["nation"]==nation && (string)state["name"] is string title)
                            (Coastal(state)?coastal:inland).Add(title);
                    coastal.IntersectWith(inland);
                    ShippingTable(list,"migration-states",states,(root,x)=>{
                        var year=x["year"];
                        var last=x["last"];
                        ShippingRow(root,"state:"+x["state"],"Compare with last year",line=>{
                            var state=setup.Tables.Find("states",(string)x["state"]);
                            string name=(string)state?["name"]??(string)x["state"];
                            bool qualify=(string)state?["nation"]==nation && coastal.Contains(name);
                            if(qualify)name+=Coastal(state)?" (coastal)":" (inland)";
                            var link=ShippingStateLabel(line,name,133,25,Paper,qualify);
                            BarAction(link,name+" · Population",()=>Navigate("state",(string)x["state"],2));
                            DirectionalMetric(line,"▼ "+People((double)year["out"]),13,BarRed,87);
                            DirectionalMetric(line,"▲ "+People((double)year["in"]),13,BarGreen,87);
                            ShippingText(line,People((double)year["back"]),85,13,true);
                        },detail=>Text(detail,$"Last year · ▼ {People((double)last["out"])} left · ▲ {People((double)last["in"])} arrived · {People((double)last["back"])} came back",13));
                    },("     State",155,false,"State",x=>Name("states",x["state"])),("Left",87,true,"Departures",x=>(double)x["year"]["out"]),
                        ("Arrived",87,true,"Arrivals",x=>(double)x["year"]["in"]),("Back",85,true,"Came back",x=>(double)x["year"]["back"]));
                });
                double home=(double?)migration["homeMonth"]??0;
                ShippingFold(body,"ui-rail-overseas","Pay abroad",home>0?$"Home £{home:N2}":"",true,list=>{
                    double? Pay(JToken x)=>(double)x["there"]>0?(double?)x["there"]:null;
                    double? Ratio(JToken x)=>home>0?Pay(x)/home:null;
                    ShippingTable(list,"migration-regions",migration["regions"],(root,x)=>{
                        var pay=Pay(x);
                        var ratio=Ratio(x);
                        var sail=(int)x["sail"];
                        ShippingRow(root,"pay:"+x["name"],(string)x["name"]+(sail<0?" · No sea route from your ports":""),line=>{
                            Art(line,"ui-rail-overseas",19,19);
                            ShippingText(line," "+x["name"],134);
                            var wage=BarBox(line,78,26);
                            wage.style.justifyContent=Justify.FlexEnd;
                            if(!pay.HasValue)
                            {
                                Art(wage,"ui-ic-timer",14,14);
                                wage.tooltip="Wages are known from the first month end";
                            }
                            BarText(wage,pay.HasValue?$"£{pay:N2}":" soon",13,Paper);
                            ShippingText(line,ratio.HasValue?(ratio>1.15?"▲ ":"· ")+ratio.Value.ToString("P0"):"—",85,13,true,ratio>1.15?BarGold:Paper);
                            var journey=BarBox(line,75,26);
                            journey.style.justifyContent=Justify.FlexEnd;
                            if(sail>=0)Art(journey,"ui-ic-ship",15,15);
                            BarText(journey,sail<0?"—":$" {sail} wk",13,Paper);
                        },detail=>{
                            Text(detail,pay.HasValue?$"A hand earns about £{pay:N2} a month there.":"Wages there are known from the first month end.",14);
                            if((double)x["push"]>1)Text(detail,$"Hard times push people out (×{(double)x["push"]:N1})",14,true);
                        });
                    },("     Region",175,false,"Region",x=>(string)x["name"]),("Pay",78,true,"Monthly pay for a hand",x=>Pay(x)),
                        ("vs yours",85,true,"Their pay against yours",x=>Ratio(x)),("Sail",75,true,"Weeks by sea from your nearest port",x=>(int)x["sail"]<0?null:(int?)x["sail"]));
                });
                var actions=Row(body);
                actions.style.width=422;
                actions.style.flexWrap=Wrap.Wrap;
                WelcomeAction(actions,"ui-rail-laws","Movement law",()=>Open("laws","group:land_reform")).tooltip="Land reform governs peasant movement";
                WelcomeAction(actions,"ui-rail-laws","Migration law",()=>Open("laws","group:immigration"));
                WelcomeAction(actions,"ui-ic-ship","Build a port",()=>Plan("port"));
                WelcomeAction(actions,"ui-ic-worker","See wages",()=>Open("workforce"));
                foreach(var action in actions.Children())
                {
                    action.style.width=197;
                    action.style.marginBottom=4;
                    action.style.fontSize=14;
                }
            },(int?)view["initialTab"]??0);
        }
    }
}
