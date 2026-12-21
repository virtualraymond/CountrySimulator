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
        string WatchKey => "ledger.watch." + setup.Map + "." + nation;
        JArray testPins;
        JArray Pins => testPins??JArray.Parse(PlayerPrefs.GetString(WatchKey,"[]"));
        bool IsPinned(string route,string id,string state=null) => Pins.Any(x =>
            (string)x["route"]==route && (string)x["id"]==id &&
            (route!="good" || state==null || ((string)x["state"]??(string)session.View["watch"]?["stateId"])==state));
        readonly HashSet<string> triggeredWatches = new HashSet<string>();
        bool addingWatch;
        string editingWatch;

        void StorePins(JArray pins)
        {
            if(testPins!=null){testPins=pins;lastOutline=null;return;}
            PlayerPrefs.SetString(WatchKey,pins.ToString(Newtonsoft.Json.Formatting.None));
            PlayerPrefs.Save();
            lastOutline=null;
        }

        void AddWatch(string route,string id,string label,string state=null)
        {
            var pins=Pins;
            if(IsPinned(route,id,state))return;
            var group=pins.Where(x=>((string)x["route"]=="good")==(route=="good")).ToList();
            if(group.Count >= (route=="good"?24:8))group.First().Remove();
            var item=new JObject { ["route"]=route, ["id"]=id, ["label"]=label };
            if(route is "treasury" or "conf" or "site"){
                item["limit"]=route=="conf"?40:0;
                item["above"]=false;
            }
            if(route=="good" && state!=null)item["state"]=state;
            pins.Add(item);
            StorePins(pins);
        }

        void ToggleWatch(string route,string id,string label,string state=null)
        {
            if(route!="good")state=null;
            var pins=Pins;
            var found=pins.Where(x=>(string)x["route"]==route && (string)x["id"]==id &&
                (state==null || ((string)x["state"]??(string)session.View["watch"]?["stateId"])==state)).ToList();
            if(found.Count==0)AddWatch(route,id,label,state);
            else{
                foreach(var item in found)item.Remove();
                StorePins(pins);
            }
            RedrawOutline();
        }

        void Pin(string route,string id,string label)
        {
            AddWatch(route,id,label);
            Navigate("watch");
        }

        double? WatchValue(JObject v,JToken pin)
        {
            string id=(string)pin["id"];
            switch((string)pin["route"]){
                case "treasury":return (double?)v["treasury"];
                case "conf":return (double?)v["outliner"]?["confidence"];
                case "site":
                    if(v["outliner"]?.Annotation<Dictionary<string,double?>>() is {} sites)
                        return sites.TryGetValue(id,out var profit)?profit:null;
                    return (double?)v["outliner"]?["profits"]?[id];
                case "good":
                    if((string)pin["state"] is string state)
                    {
                        var outline=v["outliner"];
                        if(outline?.Annotation<Dictionary<string,double[]>>() is {} rows)
                            return rows.TryGetValue(state,out var row) && outline.Annotation<Dictionary<string,int>>().TryGetValue(id,out int i)?row[i]:null;
                        return (double?)outline?["statePrices"]?[state]?[id];
                    }
                    return (double?)v["watch"]?["prices"]?[id];
                case "state":
                    int at=v["states"].Values<string>().ToList().IndexOf(id);
                    return at<0?(double?)null:(double)v["population"][at]*1000;
                default:return null;
            }
        }

        static string WatchAmount(string route,double? value) => !value.HasValue?"—":
            route=="state"?$"{value:N0} people":route=="conf"?$"{value:N0}":$"£{value:N2}";
        static bool WatchHit(JToken p,double? amount) => amount.HasValue && p["limit"]!=null &&
            ((bool?)p["above"]==true ? amount.Value>(double)p["limit"] : amount.Value<(double)p["limit"]);

        string WatchWarnings(JObject view)
        {
            var messages=new List<string>();
            var current=new HashSet<string>();
            foreach(var p in Pins){
                double? value=WatchValue(view,p);
                if(!WatchHit(p,value))continue;
                string route=(string)p["route"],key=WatchKey+":"+route+":"+p["id"]+":"+p["state"];
                current.Add(key);
                if(!triggeredWatches.Contains(key)){
                    string op=(bool?)p["above"]==true?"above":"below";
                    messages.Add($"{p["label"]}: {WatchAmount(route,value)}, {op} your alert at {WatchAmount(route,(double?)p["limit"])}");
                }
            }
            triggeredWatches.Clear();
            triggeredWatches.UnionWith(current);
            return string.Join("\n",messages);
        }

        static Button WatchButton(VisualElement parent,string caption,Action click,string tip=null)
        {
            var b=new Button(click){ text=caption,tooltip=tip??caption };
            parent.Add(b);
            Enamel(b);
            b.style.fontSize=13;
            b.style.height=26;
            b.style.minWidth=0;
            b.style.paddingLeft=b.style.paddingRight=5;
            b.style.whiteSpace=WhiteSpace.NoWrap;
            b.style.overflow=Overflow.Hidden;
            b.style.textOverflow=TextOverflow.Ellipsis;
            return b;
        }

        void WatchMenu(VisualElement box,Action redraw)
        {
            var buttons=BarBox(box,0,30);
            void Choice(string route,string label){
                var button=WatchButton(buttons,label,()=>{
                    AddWatch(route,nation,label);
                    addingWatch=false;
                    redraw();
                });
                button.SetEnabled(!IsPinned(route,nation));
            }
            Choice("treasury","Treasury");
            Choice("conf","Credit confidence");
        }

        void WatchLine(VisualElement parent,JObject v,JArray pins,JObject p,bool compact,Action redraw)
        {
            string route=(string)p["route"],id=(string)p["id"],label=(string)p["label"];
            string state=(string)p["state"]??(string)v["watch"]?["stateId"];
            string key=route+":"+id+":"+state;
            var amount=WatchValue(v,p);
            bool hit=WatchHit(p,amount);
            string value=WatchAmount(route,amount);
            string trail=route switch {
                "site"=>"bprofit:"+id,"treasury"=>"balance:"+nation,"conf"=>"conf:"+nation,
                "good"=>"price:"+state+":"+id,_=>null
            };
            void OpenPin(){
                if(route=="treasury")Open("budget");
                else if(route=="conf")Open("debt");
                else Navigate(route,id);
            }
            var row=BarBox(parent,0,30);
            row.style.alignSelf=Align.Stretch;
            if(hit)row.style.backgroundColor=(Color)new Color32(92,43,35,255);
            string note=route=="site"?" · profit a week":route=="good"?" · "+((string)setup.Tables.Find("states",state)?["name"]??state):"";
            string tip=label+note+" · "+value;
            var title=WatchButton(row,label,OpenPin,tip);
            ContextLink(title,route,id,route=="good"?state:null,trail);
            title.style.flexGrow=1;
            title.SetEnabled(amount.HasValue);
            if(trail!=null && amount.HasValue){
                var number=Readout(row,value);
                number.style.color=hit?BarRed:BarGold;
                number.style.maxWidth=compact?94:155;
            }else BarText(row,value,12,BarIvory);
            if(route!="state"){
                string status=p["limit"]==null?"Set alert":((bool?)p["above"]==true?"Above ":"Below ")+WatchAmount(route,(double?)p["limit"]);
                Seal(row,"ui-ic-alert",status,23,()=>{editingWatch=editingWatch==key?null:key;redraw();},p["limit"]!=null);
            }
            Seal(row,"ui-ic-pin","Unpin "+label,23,()=>{p.Remove();StorePins(pins);editingWatch=null;redraw();},true);
            if(editingWatch!=key)return;
            var edit=BarBox(parent,0,30);
            var op=new DropdownField(new List<string>{"No alert","Above","Below"},p["limit"]==null?0:(bool?)p["above"]==true?1:2);
            var limit=new DoubleField { value=(double?)p["limit"]??amount??0 };
            edit.Add(op);op.style.width=84;
            edit.Add(limit);limit.style.width=compact?75:120;
            WatchButton(edit,"Set",()=>{
                if(op.index==0)p.Remove("limit");
                else{
                    if(double.IsNaN(limit.value)||double.IsInfinity(limit.value))return;
                    p["limit"]=limit.value;
                    p["above"]=op.index==1;
                }
                StorePins(pins);editingWatch=null;redraw();
            });
        }

        void Outliner(JObject view)
        {
            var panel=Panel();
            var links=BarBox(panel,0,32);
            WatchButton(links,"Markets",()=>Navigate("olmarket"));
            WatchButton(links,"Pinned goods",()=>Navigate("olgoods"));
            WatchButton(links,"Interest groups",()=>Navigate("oligs"));
            var choices=BarBox(panel,0,32);
            WatchButton(choices,"Add good",()=>Navigate("good"));
            WatchButton(choices,"Add state",()=>Navigate("state"));
            WatchButton(choices,"Add building",()=>Open("buildings"));
            Text(panel,$"Treasury   £{(double)view["treasury"]:N2}     ·     Debt   £{(double)view["debt"]:N2}",15,true);
            void Redraw()=>Navigate("watch");
            WatchMenu(panel,Redraw);
            var pins=Pins;
            if(!pins.Any())Text(panel,"Pin a price or a building to follow it in the Outliner.",14);
            WatchRows(panel,session.View,pins,pins.OfType<JObject>().ToArray(),false,Redraw);
        }

        void WatchRows(VisualElement parent,JObject view,JArray pins,JObject[] entries,bool compact,Action redraw)
        {
            var order=new SortRows<JObject>((p,k)=>(string)p[k],(p,k)=>k=="limit"?(double?)p[k]??double.NaN:WatchValue(view,p)??double.NaN,compact?outlineMetrics:ReportOrder(parent,"watches"));
            if(entries.Length>1)order.Strip(parent,("label","Name",false),("value","Value",true),("limit","Alert",true));
            foreach(var p in entries){
                int index=parent.contentContainer.childCount;
                WatchLine(parent,view,pins,p,compact,redraw);
                var host=parent.contentContainer;
                order.Add(p,host[index],host.childCount>index+1?host[index+1]:null);
            }
            order.Restore();
        }
        void WatchDetails(VisualElement parent,JObject view,bool beforeMarkets)
        {
            if(beforeMarkets){
                if(view["outliner"]?["enactment"] is JObject e)EnactmentWatch(parent,e);
                var groups=ActiveAlerts().ToList();
                if(groups.Count==0)return;
                var alerts=OutlineHeader(parent,"Current Situation","ui-ic-alert",()=>Go("alerts"),groups.Count.ToString());
                alerts.style.marginTop=5;
                alerts.style.borderTopColor=BarGold;
                alerts.style.backgroundImage=Lacquer();
                foreach(var group in groups.Take(3)){
                    var a=group.Last();
                    string title=group.Key=="command-rejected"?Subject(a):(string)a["info"]?["text"]??group.Key;
                    string count=group.Count()>1?$" ×{group.Count()}":"";
                    var button=WatchButton(parent,title+count,()=>Go("alerts"),title+count+" · Open Alerts");
                    button.style.alignSelf=Align.Stretch;
                    button.style.color=(string)a["info"]?["sev"] switch { "red"=>BarRed,"amber"=>BarGold,_=>BarIvory };
                    button.style.unityTextAlign=TextAnchor.MiddleLeft;
                }
                return;
            }
            var pins=Pins;
            var metrics=pins.OfType<JObject>().Where(x=>(string)x["route"]!="good").ToList();
            var head=BarBox(parent,0,30);
            head.style.alignSelf=Align.Stretch;
            head.style.marginTop=4;
            head.style.backgroundImage=Lacquer();
            var link=OutlineHeader(head,"Outliner","ui-ic-pin",()=>Navigate("watch"),metrics.Count==0?"":metrics.Count.ToString());
            link.style.flexGrow=1;
            link.style.minWidth=0;
            var menu=WatchButton(head,"+ Pin to Outliner",()=>{addingWatch=!addingWatch;RedrawOutline();},"Watch the treasury or credit");
            menu.style.flexShrink=0;
            if(addingWatch)WatchMenu(parent,RedrawOutline);
            WatchRows(parent,view,pins,metrics.ToArray(),true,RedrawOutline);
            if(metrics.Count==0 && !addingWatch){
                var hint=Inscription(parent,"Pin Treasury or Credit confidence here.",12);
                hint.style.whiteSpace=WhiteSpace.Normal;
                hint.style.color=BarGold;
                hint.style.marginLeft=6;
                hint.style.flexShrink=0;
            }
        }

        void EnactmentWatch(VisualElement parent,JObject e)
        {
            string group=(string)e["group"],law=(string)e["law"];
            void Review()=>Open("laws",group==null?"overview":"group:"+group);
            string P(string key)=>((double)e[key]).ToString("P0");
            string odds=$"Passes {P("pass")}, advances {P("adv")}, debated {P("debate")}, setback {P("stall")}. Eventual passage {P("win")}.";
            foreach(var mod in e["mods"]){
                double speed=(double?)mod["speed"]??0;
                odds+=$"\n{mod["name"]}";
                if((double?)mod["success"] is double bonus && bonus!=0)odds+=$"  success {bonus:+0%;-0%}";
                if(speed!=0)odds+=speed>0?"  faster checkpoints":"  slower checkpoints";
            }
            int phase=(int)e["phase"],next=(int)e["next"],interval=(int)e["interval"];
            string time=(bool)e["halted"]?"Halted · treasury cannot pay":$"Checkpoint in {next} paid week{(next==1?"":"s")}";
            var body=BarBox(parent,0,0,false);
            body.style.alignSelf=Align.Stretch;
            body.style.backgroundImage=Lacquer();
            body.style.paddingLeft=body.style.paddingRight=4;
            body.style.paddingTop=body.style.paddingBottom=3;
            Edge(body,Brass);
            var title=BarBox(body,0,0);
            title.style.alignSelf=Align.Stretch;
            Seal(title,law==null?"ui-nav-laws":"law-"+law.Replace('.','-'),"Review law",36,Review);
            var caption=Inscription(title,"Enacting "+e["name"],14,true);
            caption.style.whiteSpace=WhiteSpace.Normal;
            caption.style.flexShrink=1;
            BarAction(title,e["name"]+"\n"+odds+"\n"+time,Review);
            var chances=BarBox(body,0,30);
            Readout(chances,"Success "+P("success")).style.color=BarGreen;
            Readout(chances,"Stall "+P("stall")).style.color=BarRed;
            string[] names={"Introduction","Consideration","Adoption"};
            for(int i=0;i<(int)e["phases"];i++){
                string label=i<names.Length?names[i]:"Phase "+(i+1);
                BarText(body,(i<phase?"✓  ":i==phase?"›  ":"    ")+label,12,i<phase?BarGreen:i==phase?BarGold:BarIvory);
            }
            var track=BarBox(body,0,5);
            track.style.alignSelf=Align.Stretch;
            track.style.backgroundColor=Color.black;
            var fill=BarBox(track,0,4);
            fill.style.width=Length.Percent(interval<=0?0:Mathf.Clamp01(1-next/(float)interval)*100);
            fill.style.backgroundColor=BarGold;
            BarText(body,time,12,(bool)e["halted"]?BarRed:BarIvory);
            var foot=BarBox(body,0,30);
            int open=(int)e["open"],max=(int)e["max"],lost=(int)e["setbacks"];
            WatchButton(foot,open>0?"Negotiate "+open:"Negotiate",Review,
                open>0?$"{open} opposing groups open to a concession or patronage":"No opposing groups left to win over");
            BarText(foot,"Setbacks ",12,BarIvory);
            var marks=BarBox(foot,0,16);
            marks.tooltip=$"{lost} of {max} setbacks. {max} fail the enactment.";
            for(int i=0;i<max;i++){
                var dot=BarBox(marks,9,9);
                dot.style.marginRight=2;
                dot.style.backgroundColor=i<lost?BarRed:Color.black;
                BarRim(dot,BarGold,5);
            }
        }
    }
}
