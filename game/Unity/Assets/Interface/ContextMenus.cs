using System;
using System.Linq;
using System.Runtime.CompilerServices;
using System.Threading.Tasks;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;
using UnityEngine;
using UnityEngine.UIElements;

namespace Ledger.Player
{
    public sealed partial class CampaignScreen
    {
        // Link metadata stays on the hit target. Never replace a screen's userData.
        static readonly ConditionalWeakTable<VisualElement,JObject> ContextTargets=new();

        internal static void ContextLink(VisualElement target,string route,string id=null,string state=null,string explain=null)
        {
            var args=new JObject();
            if(state!=null)args["state"]=state;
            var key=route switch {
                "good"=>"good","site"=>"building","type"=>"type","state"=>"state",
                "diplomacy"=>"nation","workforce"=>"prof","research"=>"tech","laws"=>"group",_=>null
            };
            if(id!=null && key!=null)args[key]=id;
            var screen=route switch {
                "buildings" or "type" or "site"=>"building","budget"=>"money","research"=>"techtree",
                "construction"=>"works","markets"=>"market","drawer"=>null,_=>route
            };
            var hit=new JObject {["open"]=screen,["args"]=args};
            if(explain!=null) { hit["explain"]=explain; ExplainHint(target,explain); }
            ContextTargets.Remove(target);
            ContextTargets.Add(target,hit);
        }

        void BindContextMenus(VisualElement root,string route)
        {
            VisualElement box=null;
            void Close()
            {
                box?.RemoveFromHierarchy();
                box=null;
            }
            root.RegisterCallback<PointerDownEvent>(ev=>{
                var target=ev.target as VisualElement;
                if(target==null || box?.Contains(target)==true || target==box)return;
                Close();
            },TrickleDown.TrickleDown);
            root.RegisterCallback<KeyDownEvent>(ev=>{
                if(box==null || ev.keyCode!=KeyCode.Escape)return;
                ev.StopPropagation();
                Close();
            },TrickleDown.TrickleDown);
            root.RegisterCallback<PointerDownEvent>(async ev=>{
                if(ev.button!=1 || busy)return;
                JObject hit=null;
                string explain=null;
                for(var el=ev.target as VisualElement;el!=null && el!=root;el=el.parent)
                {
                    if(el==box || el is TextField)return;
                    if(hit==null && ContextTargets.TryGetValue(el,out var info))hit=(JObject)info.DeepClone();
                    explain??=HintId(el);
                }
                if(hit==null && explain==null && route=="desk")return;
                ev.StopPropagation();
                hit??=new JObject();
                if(explain!=null)hit["explain"]=explain;
                hit["inPanel"]=route!="desk";
                hit["canBack"]=visits.Count>0;
                hit["pins"]=Pins;
                var point=root.WorldToLocal(ev.position);
                var menuRoot=box=new VisualElement {name="context-menu"};
                root.Add(menuRoot);
                BindBack(menuRoot,Close);
                var style=menuRoot.style;
                style.position=Position.Absolute;
                style.backgroundColor=(Color)new Color32(41,37,32,255);
                style.paddingBottom=style.paddingTop=style.paddingLeft=style.paddingRight=5;
                style.maxHeight=root.layout.height-12;
                style.width=390;
                Edge(menuRoot,Brass,1,5);
                menuRoot.RegisterCallback<GeometryChangedEvent>(e=>{
                    style.left=Mathf.Clamp(point.x,5,Mathf.Max(5,root.layout.width-e.newRect.width-5));
                    style.top=Mathf.Clamp(point.y,5,Mathf.Max(5,root.layout.height-e.newRect.height-5));
                });
                Inscription(menuRoot,"Reading the ledger…",14);
                var active=session;
                try
                {
                    var request="ui/context/"+hit.ToString(Formatting.None);
                    var data=await Task.Run(()=>active.Inspect(request));
                    if(this==null || active!=session || box!=menuRoot || root.panel==null)return;
                    menuRoot.Clear();
                    RenderContext(menuRoot,data["menu"],Close);
                }
                catch(Exception error)
                {
                    if(box!=menuRoot)return;
                    menuRoot.Clear();
                    Inscription(menuRoot,"Could not read this menu.",14).tooltip=error.Message;
                    Debug.LogException(error);
                }
            });
        }

        void RenderContext(VisualElement box,JToken menu,Action close)
        {
            Seal(box,"ui-ic-back","Back",28,close);
            var title=(string)menu["title"];
            if(!String.IsNullOrEmpty(title))
            {
                var heading=Band(box,38);
                heading.style.backgroundImage=Lacquer();
                var icon=(string)menu["icon"];
                if(icon!=null)Art(heading,icon.StartsWith("g-")?icon:"ui-ic-"+icon,28,28);
                var caption=Inscription(heading,title,15,true);
                caption.style.whiteSpace=WhiteSpace.Normal;
                caption.style.flexShrink=1;
            }
            var scroll=new ScrollView(ScrollViewMode.Vertical);
            box.Add(scroll);
            scroll.style.flexShrink=1;
            var note=Inscription(box,"",13);
            note.style.whiteSpace=WhiteSpace.Normal;
            note.style.display=DisplayStyle.None;
            void Notify(string text)
            {
                note.style.display=DisplayStyle.Flex;
                note.text=text;
            }
            bool Issue(JObject command,string message)
            {
                if(busy)return false;
                try
                {
                    command["nation"]=nation;
                    session.Issue(command);
                    pending=message+" It applies when the next week runs.";
                    Notify(pending);
                    return true;
                }
                catch(Exception e) { Notify(e.Message); return false; }
            }
            Button ActionRow(VisualElement parent,string label,string icon,string tip=null)
            {
                var b=new Button {tooltip=tip};
                parent.Add(b);
                Enamel(b);
                b.style.flexDirection=FlexDirection.Row;
                b.style.alignItems=Align.Center;
                b.style.justifyContent=Justify.FlexStart;
                b.style.minHeight=29;
                b.style.height=StyleKeyword.Auto;
                b.style.marginLeft=b.style.marginRight=1;
                b.style.paddingLeft=b.style.paddingRight=4;
                b.style.flexShrink=1;
                b.style.minWidth=0;
                if(icon!=null)Art(b,"ui-ic-"+icon,19,19).pickingMode=PickingMode.Ignore;
                var text=Inscription(b,label,13);
                text.style.whiteSpace=WhiteSpace.Normal;
                text.style.flexShrink=1;
                text.pickingMode=PickingMode.Ignore;
                return b;
            }

            foreach(var item in menu["items"])
            {
                if((bool?)item["sep"]==true)
                {
                    var section=Inscription(scroll,(string)item["title"]??"",13,true);
                    section.style.color=Brass;
                    section.style.borderTopWidth=1;
                    section.style.borderTopColor=Brass;
                    section.style.marginTop=3;
                    if(item["title"]?.Type!=JTokenType.String)section.style.height=2;
                    continue;
                }
                if((string)item["tariff"] is string direction)
                {
                    var strip=Band(scroll,34);
                    Inscription(strip,direction=="import"?"Imports":"Exports",13).style.width=58;
                    foreach(var step in item["steps"])
                    {
                        int level=(int)step["level"];
                        var button=ActionRow(strip,level==0?"":Math.Abs(level).ToString(),(string)step["icon"],(string)step["tip"]);
                        button.style.width=39;
                        button.style.paddingLeft=button.style.paddingRight=0;
                        bool pressed=(bool)step["pressed"];
                        if(pressed)Edge(button,Brass,2);
                        if(!pressed && step["off"]?.Type==JTokenType.String)button.SetEnabled(false);
                        button.clicked+=()=>{
                            if(pressed)return;
                            Issue(new JObject { ["kind"]="setTariffLevel",["args"]=new JObject {
                                ["good"]=item["good"],["dir"]=direction,["level"]=level
                            }},"Submitted: "+direction+"s to "+step["name"]+".");
                        };
                    }
                    string detail=(item["lock"]+" "+item["flow"]).Trim();
                    if(detail.Length>0)Inscription(scroll,detail,12);
                    continue;
                }
                var line=Band(scroll,33);
                line.style.height=StyleKeyword.Auto;
                line.style.minHeight=33;
                string reason=(string)item["off"];
                var action=item["act"];
                var buttonMain=ActionRow(line,(string)item["label"],(string)item["icon"],reason??(string)item["tip"]);
                buttonMain.style.flexGrow=1;
                if(reason!=null)
                {
                    buttonMain.SetEnabled(false);
                    var why=Inscription(buttonMain,reason,12);
                    why.style.flexShrink=1;
                    why.style.whiteSpace=WhiteSpace.Normal;
                }
                if((bool?)item["dim"]==true)buttonMain.style.opacity=.65f;
                if(item["countAct"]!=null)
                {
                    var count=ActionRow(line,(string)item["count"],null,(string)item["countTip"]);
                    count.style.minWidth=52;
                    count.clicked+=()=>{ close(); OpenContextTarget(item["countAct"]["open"]); };
                }
                if(action?.Type!=JTokenType.Object)continue;
                buttonMain.clicked+=()=>{
                    var watch=action["watch"]??action["unwatch"];
                    if(watch!=null)
                    {
                        string target=(string)watch["kind"] switch { "price"=>"good","building"=>"site",var other=>other };
                        string id=(string)(watch["good"]??watch["building"])??nation;
                        string state=(string)watch["state"];
                        bool added=!IsPinned(target,id,state);
                        if(added || action["unwatch"]!=null)ToggleWatch(target,id,title??(string)item["label"],state);
                        if(target=="good")
                        {
                            bool pinned=IsPinned(target,id,state);
                            ((JObject)action).RemoveAll();
                            action[pinned?"unwatch":"watch"]=watch;
                            buttonMain.Q<Label>().text=pinned?"Unpin from Outliner":"Pin to Outliner";
                        }
                        Notify(IsPinned(target,id,state)?"Pinned to Outliner":"Removed from Outliner");
                        return;
                    }
                    if(action["duty"] is JObject duty)
                    {
                        if(Issue(new JObject {["kind"]="set_duty",["args"]=duty},"Consumption tax order submitted."))
                            buttonMain.SetEnabled(false);
                        return;
                    }
                    if(action["send"] is JObject cmd) { if(Issue(cmd,"Order submitted."))buttonMain.SetEnabled(false); return; }
                    close();
                    if(action["back"]!=null)Previous();
                    else if(action["close"]!=null)Desk();
                    else if(action["pin"]!=null)Navigate("drawer",(string)action["pin"]);
                    else if(action["why"]!=null)Navigate("drawer",(string)action["why"]);
                    else if(action["open"]!=null)OpenContextTarget(action["open"]);
                };
            }
            scroll.Q<Button>()?.Focus();
        }

        // Isolated layout check only. Send an actual secondary press to the
        // price cell, then verify the resulting enabled and locked controls.
        async Task CaptureMarketContext()
        {
            for(int i=0;i<6;i++)await Task.Yield();
            var line=page.Query<VisualElement>().ToList().First(el=>
                ContextTargets.TryGetValue(el,out var hit) &&
                (string)hit["args"]?["good"]=="grain" && el.worldBound.width>0 && el.worldBound.height>0);
            var price=line.Query<VisualElement>().ToList().FirstOrDefault(el=>HintId(el)?.StartsWith("price:")==true);
            var point=(price??line).worldBound.center;
            var target=line.panel.Pick(point);
            if(target==null || (target!=line && !line.Contains(target)))
                throw new InvalidOperationException("Grain row obscured at "+point);
            var right=new Event {type=EventType.MouseDown,button=1,mousePosition=point};
            using(var press=PointerDownEvent.GetPooled(right))
            {
                press.target=target;
                target.SendEvent(press);
            }
            var box=page.Q("context-menu");
            for(int i=0;i<600 && box?.Q<Button>()==null;i++)await Task.Yield();
            if(box?.Q<Button>()==null)throw new InvalidOperationException("Grain context menu did not open");
            for(int i=0;i<6;i++)await Task.Yield();
            var labels=box.Query<Label>().ToList();
            foreach(string name in new[]{"Information","Imports","Exports","Produced in","Consumed in","Close the panel"})
                if(!labels.Any(l=>l.text.StartsWith(name)))throw new InvalidOperationException("Missing menu item "+name);
            if(!labels.Any(l=>l.text=="not dutiable" && !l.enabledInHierarchy))
                throw new InvalidOperationException("Missing disabled grain duty");
            if(box.worldBound.xMin<0 || box.worldBound.yMin<0 || box.worldBound.xMax>page.worldBound.xMax+1 || box.worldBound.yMax>page.worldBound.yMax+1)
                throw new InvalidOperationException("Off-screen grain context menu: "+box.worldBound);
            Debug.Log("Grain context links, tariff controls, duty lock and bounds checked");
        }

        void OpenContextTarget(JToken link)
        {
            var args=link[1];
            string state=(string)args["state"],type=(string)args["type"];
            switch((string)link[0])
            {
                case "planner": Plan(type,state);break;
                case "building":
                    if(args["building"]!=null)Navigate("site",(string)args["building"]);
                    else if(type!=null)OpenBuildingType(type);
                    else Open("buildings");
                    break;
                case "good":Navigate("good",(string)args["good"]+(state==null?"":"|"+state));break;
                case "state":Navigate("state",state,(string)args["tab"] switch {"buildings"=>1,"population"=>2,"prices"=>3,_=>0});break;
                case "trade":Open("trade",args["good"]==null?null:((string)args["tab"]=="routes"?"routes:":"orders:")+args["good"]);break;
                case "workforce":Open("workforce",args["prof"]==null?null:"profession:"+args["prof"]);break;
                case "techtree":Open("research",(string)args["tech"]);break;
                case "laws":Open("laws",args["group"]==null?null:"group:"+args["group"]);break;
                case "diplomacy":Open("diplomacy",(string)args["nation"]);break;
                case "money":Open("budget");break;
                case "market":Open("markets");break;
                case "works":Open("construction");break;
                default:Go((string)link[0]);break;
            }
        }
    }
}
