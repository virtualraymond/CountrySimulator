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
        void Workforce(JObject view,int tab=0)
        {
            var panel=Panel();
            var data=view["workforce"];
            var rows=data["rows"].Children<JObject>().ToArray();
            if(rows.Length==0){ Text(panel,"Professions: not yet (the labour system is not running).");return; }
            var states=data["states"].Children<JObject>().ToArray();
            var pool=data["pool"];
            int at=Array.FindIndex(states,x=>(string)x["id"]==(string)view["selectedState"]);
            if(at<0)at=(int)data["initial"];
            var folded=new HashSet<string>();
            var expanded=new HashSet<string>();
            if((string)view["selectedProfession"] is string selected)expanded.Add(selected);
            var sort=new string[2];
            var descending=new bool[2];
            var hero=ReportLine(panel,48);
            hero.style.backgroundImage=Binding("summary");
            hero.style.paddingLeft=9;
            Art(hero,"ui-ic-worker",30,30);
            ReportCopy(hero,ReportHeads(rows.Sum(x=>(double?)x["jobless"])),25,true).style.color=BarGold;
            var jobLabel=ReportCopy(hero,"jobless",15);
            jobLabel.style.color=MutedInk;jobLabel.style.marginLeft=9;
            var metrics=ReportLine(panel,62);
            void Metric(string icon,string number,string title)
            {
                var tile=new VisualElement();
                metrics.Add(tile);
                tile.style.width=Length.Percent(32);
                tile.style.height=52;
                tile.style.justifyContent=Justify.Center;
                tile.style.backgroundImage=Binding("inset");
                Edge(tile,FineRule,.6f,2);
                var top=ReportLine(tile,22);
                top.style.justifyContent=Justify.Center;
                Art(top,icon,16,16);
                ReportCopy(top,number,15,true);
                ReportCopy(tile,title,12).style.color=MutedInk;
            }
            metrics.style.justifyContent=Justify.SpaceBetween;
            Metric("ui-rail-building",ReportHeads(rows.Sum(x=>(double?)x["open"])),"vacancies");
            Metric("ui-ic-plot",ReportHeads(pool["nation"]["peasants"]),"peasants on the land");
            Metric("ui-ic-coin",ReportMoney(data["wage"]),"average wage");
            var tabs=ReportLine(panel,30);
            var body=new VisualElement();panel.Add(body);

            void Toggle(HashSet<string> set,string key)
            {
                if(!set.Add(key))set.Remove(key);
                Draw();
            }
            bool Fold(string title,string icon,string note="")
            {
                var row=ReportStrip(body,(folded.Contains(title)?"›   ":"⌄   ")+title,icon);
                var label=ReportCopy(row,note,12);
                label.style.flexGrow=1;label.style.unityTextAlign=TextAnchor.MiddleRight;label.style.marginRight=6;
                BarAction(row,title,()=>Toggle(folded,title));
                return !folded.Contains(title);
            }
            VisualElement Cell(VisualElement line,int width,string icon=null,bool left=false)
            {
                var cell=ReportLine(line);
                cell.style.width=Length.Percent(width);
                cell.style.justifyContent=left?Justify.FlexStart:Justify.FlexEnd;
                if(icon!=null)Art(cell,icon,14,14).style.marginRight=2;
                return cell;
            }
            void Heading(VisualElement parent,int width,string icon,string key,string title)
            {
                var cell=Cell(parent,width,icon,key=="name");
                ReportCopy(cell,title+(sort[tab]==key?descending[tab]?" ↓":" ↑":""),11).style.color=BarGold;
                BarAction(cell,"Sort by "+title,()=>{
                    descending[tab]=sort[tab]==key?!descending[tab]:key!="name";
                    sort[tab]=key;Draw();
                });
            }
            VisualElement Band(string key,string title,string icon,int width,int size)
            {
                var line=ReportLine(body,32);
                line.style.marginBottom=2;
                line.style.backgroundImage=Binding(expanded.Contains(key)?"tab":"row");
                line.style.borderBottomWidth=.7f;line.style.borderBottomColor=FineRule;
                line.style.borderTopWidth=.45f;line.style.borderTopColor=FineRule;
                var cell=Cell(line,width,null,true);
                ReportCopy(cell,expanded.Contains(key)?" ⌄ ":" › ",15,true).style.color=BarGold;
                var medal=ReportLine(cell,size+3);
                medal.style.width=size+3;medal.style.marginRight=4;
                medal.style.justifyContent=Justify.Center;
                medal.style.backgroundImage=Medallion(false);
                medal.style.overflow=Overflow.Hidden;
                Edge(medal,Brass,.6f,size);
                Art(medal,icon,size,size);
                var name=ReportCopy(cell,title,13,true);
                name.style.flexShrink=1;
                BarAction(line,title,()=>Toggle(expanded,key));
                return line;
            }
            void Gauge(double ratio,params double[] ticks)
            {
                var track=ReportLine(body,8);
                track.style.backgroundColor=Color.black;
                track.style.marginTop=track.style.marginBottom=6;
                var fill=new VisualElement();track.Add(fill);
                fill.style.width=Length.Percent(100*Mathf.Clamp01((float)ratio));
                fill.style.height=6;fill.style.backgroundColor=BarGold;
                foreach(double v in ticks){
                    var tick=new VisualElement();track.Add(tick);tick.style.position=Position.Absolute;
                    tick.style.left=Length.Percent((float)(v*100));tick.style.width=2;tick.style.height=10;
                    tick.style.backgroundColor=Color.white;
                }
            }
            void Draw()
            {
                tabs.Clear();body.Clear();
                foreach(int i in new[]{0,1})
                {
                    var button=ReportLink(tabs,i==0?"Professions":"Peasant pool",()=>{tab=i;Draw();});
                    button.style.width=Length.Percent(49);ReportTab(button,tab==i);
                }
                if(tab==1){Pool();return;}
                if((data["short"].HasValues||data["covered"].HasValues)&&Fold("Short of workers","ui-ic-warning"))
                {
                    foreach(var x in data["short"]){
                        var near=x["near"];
                        string where=near is JObject?$"{ReportHeads(near["jobless"])} jobless in {near["name"]}, {near["hops"]} land connections away":"None reachable by land";
                        ReportCopy(body,$"{x["name"]} · {ReportHeads(x["open"])} vacancies, {ReportHeads(x["jobless"])} available. Most openings in {x["atName"]}. {where}.");
                    }
                    foreach(var x in data["covered"])ReportCopy(body,$"Peasants can cover the shortage of {x["name"]} if wages are high enough.");
                }
                if(Fold("Professions","ui-ic-worker",rows.Length.ToString()))
                {
                    var picker=ReportLine(body);picker.style.flexWrap=Wrap.Wrap;
                    Art(picker,"ui-nav-state",14,14);
                    ReportCopy(picker," Wages in  ");
                    for(int i=0;i<states.Length;i++){
                        int here=i;
                        var button=ReportLink(picker,(string)states[i]["name"],()=>{at=here;Draw();});
                        button.style.paddingLeft=button.style.paddingRight=7;
                        button.style.height=26;
                        if(i==at){
                            button.style.color=Paper;
                            button.style.backgroundImage=Binding("tab");
                            Edge(button,Brass,1,3);
                        }
                    }
                    var head=ReportLine(body,28);
                    Heading(head,32,"ui-ic-worker","name","Profession");
                    Heading(head,18,"ui-ic-people","heads","People");
                    Heading(head,17,"ui-ic-worker","jobless","Jobless");
                    Heading(head,17,"ui-ic-coin","wage","Wage");
                    Heading(head,15,"ui-ic-level","living","Living");
                    var key=sort[0];
                    JToken Value(JToken x)=>key=="living"||key=="wage"?x["byState"][at][key]:x[key];
                    var ordered=rows.AsEnumerable();
                    if(key!=null)ordered=descending[0]?rows.OrderByDescending(Value):rows.OrderBy(Value);
                    foreach(var r in ordered)
                    {
                        string id=(string)r["id"];
                        var line=Band(id,(string)r["name"],"pf-"+id,32,24);
                        var local=r["byState"][at];
                        string sid=(string)states[at]["id"];
                        ReportCopy(Cell(line,18,"ui-ic-people"),ReportHeads(r["heads"]),12);
                        var jobless=Cell(line,17,"ui-ic-worker");
                        ReportCopy(jobless,ReportHeads(r["jobless"]),12);
                        BarAction(jobless,"Explain unemployment",()=>Navigate("drawer","jobless:"+sid));
                        if((double?)local["heads"]<.05)ReportCopy(Cell(line,32),"none in "+states[at]["name"],11);
                        else{
                            bool owner=(bool)r["owner"]&&!((double?)local["wage"]>0);
                            var pay=Cell(line,17,owner?null:"ui-ic-coin");
                            ReportCopy(pay,owner?((string)r["education"]).Contains("land")?"rent":"dividends":ReportMoney(local["wage"]),12);
                            if(!owner)BarAction(pay,"Explain wage",()=>Navigate("drawer",$"wage:{sid}:{r["p"]}"));
                            var living=Cell(line,15);
                            ReportCopy(living,((double?)local["living"])?.ToString("0")??"—",12);
                            BarAction(living,"Explain living standard",()=>Navigate("drawer",$"needs:{sid}:{r["p"]}"));
                        }
                        if(expanded.Contains(id))Details(r,local);
                    }
                }
                if((double?)data["farmShare"] is double share&&Fold("Leaving the land","g-grain")){
                    Gauge(share,.3,.6);
                    ReportCopy(body,ReportRate(share)+" on the land · "+(share<.3?"leader: under 30%":share>.6?"laggard: over 60%":"between 30% and 60%"));
                }
                ReportLink(body,"Laws that move these numbers",()=>Open("laws"));
            }
            void Details(JToken r,JToken local)
            {
                ReportCopy(body,$"Vacancies  {ReportHeads(r["open"])}      In subsistence farming  {ReportHeads(r["onPlot"])}");
                if((double?)local["heads"]>=.05)
                    ReportCopy(body,$"Real wage  {ReportMoney(local["real"])}     Fed  {ReportRate(local["fed"])}     Literacy  {ReportRate(local["literacy"])}");
                if((string)r["qualification"] is string note)ReportCopy(body,note,12);
                var jobs=Enumerable.Range(0,states.Length);
                int[] Top(string key)=>jobs.Where(i=>(double?)r["byState"][i][key]>.5)
                    .OrderByDescending(i=>(double)r["byState"][i][key]).Take(3).ToArray();
                var openings=Top("open");
                var idle=Top("jobless");
                if(openings.Length+idle.Length>0){
                    foreach(var (title,key,indices) in new[]{("Jobs open","open",openings),("Unemployed","jobless",idle)}){
                        var links=ReportLine(body);links.style.flexWrap=Wrap.Wrap;
                        ReportCopy(links,title,13,true);
                        if(indices.Length==0)ReportCopy(links," none");
                        foreach(int i in indices){
                            string sid=(string)states[i]["id"];
                            ReportLink(links,states[i]["name"]+" "+ReportHeads(r["byState"][i][key]),()=>Navigate("state",sid,2));
                        }
                    }
                    if(openings.Length>0&&idle.Length>0&&openings[0]!=idle[0])
                        ReportCopy(body,"apart").tooltip="Vacancies and unemployed are in different states.";
                }
                var d=r["detail"];
                ReportCopy(body,"Works in",13,true);
                if(!d["employers"].HasValues)ReportCopy(body,"no buildings employ them");
                if(d["employers"].HasValues){
                    var employers=ReportLine(body);employers.style.flexWrap=Wrap.Wrap;
                    foreach(var e in d["employers"].Take(6)){
                        string type=(string)e["type"];
                        string name=(string)setup.Tables.Find("buildings",type)?["name"]??type;
                        string full=(double)e["full"]>(double)e["employed"]*1.1?" / "+ReportHeads(e["full"]):"";
                        ReportLink(employers,name+"  "+ReportHeads(e["employed"])+full,()=>Plan(type)).tooltip=e["sites"]+" sites";
                    }
                }
                string Good(JToken g)=>(string)setup.Tables.Find("goods",(string)g["good"])?["name"]??(string)g["good"];
                if(d["needs"]?.HasValues==true){
                    var needs=ReportLine(body);needs.style.flexWrap=Wrap.Wrap;
                    var title=Cell(needs,25,null,true);
                    ReportCopy(title,"Needs met",13,true);
                    BarAction(title,"Explain purchases",()=>Navigate("drawer","mix:"+states[at]["id"]));
                    foreach(var x in d["needs"]){
                        var first=x["goods"]?.First;
                        string text=x["name"]+" "+ReportRate(x["fill"]);
                        if(first!=null)text+="  "+Good(first)+" "+ReportRate(first["share"]);
                        var dear=x["prices"]?.Where(p=>(double?)p["ratio"]>=1.3).OrderByDescending(p=>(double)p["ratio"]).FirstOrDefault();
                        if(dear!=null){
                            var other=x["prices"].Where(p=>(string)p["good"]!=(string)dear["good"]&&(double?)p["share"]>.05).OrderByDescending(p=>(double)p["share"]).FirstOrDefault();
                            if(other!=null)text+=$" ({Good(dear)} {(double)dear["ratio"]:0.0}× normal: {ReportRate(other["share"])} on {Good(other)})";
                        }
                        var chip=ReportCopy(needs,text,12);
                        chip.style.marginRight=6;chip.style.marginBottom=3;
                        chip.style.backgroundColor=Slate;
                        chip.style.paddingLeft=chip.style.paddingRight=4;
                        if((double?)x["fill"]<.9)chip.style.color=BarGold;
                    }
                }
                ReportCopy(body,"Buys",13,true).tooltip=ReportMoney(d["value"])+" last week";
                if(d["rows"]?.HasValues!=true)ReportCopy(body,"nothing bought last week");
                else{
                    var goods=ReportLine(body);goods.style.flexWrap=Wrap.Wrap;
                    foreach(var item in d["rows"].Take(6)){
                        string id=(string)item["good"];
                        var good=ReportLine(goods,27);
                        Art(good,"g-"+id,21,21);
                        ReportCopy(good,Good(item)+" "+ReportRate(item["share"])+"  ");
                        BarAction(good,(string)setup.Tables.Find("goods",id)?["name"]??id,()=>Navigate("good",id));
                    }
                }
                var head=ReportLine(body,23);
                foreach(var title in new[]{"By state","People","Jobless","Wage"})
                    ReportCopy(Cell(head,25,null,title=="By state"),title,12,true);
                var order=Enumerable.Range(0,states.Length);
                if(sort[0]!=null&&sort[0]!="name"){
                    double? Key(int i)=>(double?)r["byState"][i][sort[0]];
                    order=descending[0]?order.OrderByDescending(Key):order.OrderBy(Key);
                }
                foreach(int i in order){
                    var state=r["byState"][i];
                    var line=ReportLine(body,28);
                    string id=(string)states[i]["id"];
                    ReportLink(Cell(line,25,null,true),(string)states[i]["name"],()=>Navigate("state",id,2));
                    ReportCopy(Cell(line,25),ReportHeads(state["heads"]));
                    var count=Cell(line,25);
                    ReportCopy(count,ReportHeads(state["jobless"]));
                    BarAction(count,"Explain unemployment",()=>Navigate("drawer","jobless:"+id));
                    var wage=Cell(line,25);
                    if((double?)state["heads"]<.05)ReportCopy(wage,"none here");
                    else if((bool)r["owner"]&&!((double?)state["wage"]>0))
                        ReportCopy(wage,((string)r["education"]).Contains("land")?"rent":"dividends");
                    else{
                        ReportCopy(wage,ReportMoney(state["wage"]));
                        BarAction(wage,"Explain wage",()=>Navigate("drawer",$"wage:{id}:{r["p"]}"));
                    }
                }
            }

            void Pool()
            {
                var places=pool["states"].Children<JObject>().ToArray();
                if(places.Length==0){ReportCopy(body,"Reading the land…");return;}
                if(Fold("Peasant pool","ui-ic-plot","who is left on the land")){
                    var head=ReportLine(body,28);
                    Heading(head,33,"ui-nav-state","name","State");
                    Heading(head,22,"ui-ic-plot","peasants","Peasants");
                    Heading(head,23,"ui-ic-people","crowd","Crowding");
                    Heading(head,21,"ui-ic-worker","gap","Gap");
                    var list=places.AsEnumerable();
                    string key=sort[1];
                    if(key!=null)list=descending[1]?places.OrderByDescending(x=>x[key]):places.OrderBy(x=>x[key]);
                    foreach(var place in list.Prepend((JObject)pool["nation"])){
                        bool nation=place==pool["nation"];
                        string id="pool:"+place["id"];
                        var line=Band(id,nation?"Nation":(string)place["name"],nation?"ui-ic-flag":"ui-nav-state",33,14);
                        double peasants=(double)place["peasants"],capacity=(double)place["P0"];
                        double wage=(double)place["wage"],threshold=(double)place["threshold"],gap=wage-threshold;
                        ReportCopy(Cell(line,22),peasants.ToString("N1"));
                        ReportCopy(Cell(line,23),capacity>0?(peasants/capacity).ToString("N2")+(peasants>capacity?" ▲":""):"—");
                        var value=ReportCopy(Cell(line,21),(gap>=0?"▲ +":"▼ −")+ReportMoney(Math.Abs(gap)),12);
                        if(gap>=0)value.style.color=(Color)new Color32(151,216,152,255);
                        if(!expanded.Contains(id))continue;
                        ReportCopy(body,$"Peasant income  {ReportMoney(place["income"])}     Leave at  {ReportMoney(threshold)}  vs  {ReportMoney(wage)}");
                        double top=Math.Max(1e-9,Math.Max(wage,threshold))*1.15;
                        Gauge(wage/top,threshold/top);
                    }
                }
                if(Fold("Turning point","ui-ic-trend")){
                    var channels=places.SelectMany(x=>x["channels"]).GroupBy(x=>(string)x["id"]).Select(g=>g.First());
                    if(!channels.Any())ReportCopy(body,"steady").tooltip="Crowding, the staple price and the size of the pool are all steady.";
                    foreach(var c in channels.OrderByDescending(x=>(double?)x["value"]))
                        ReportCopy(body,(string)c["label"]).tooltip=(string)c["note"];
                    if(places.Any(x=>(bool?)x["quota"]==true))ReportCopy(body,"quota holds some back");
                }
            }
            Draw();
        }
    }
}
