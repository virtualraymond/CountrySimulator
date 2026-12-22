using System;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;
using UnityEngine;
using UnityEngine.UIElements;
using CensusPurchases=Ledger.Simulation.PopulationViews.CensusPurchases;

namespace Ledger.Player
{
    public sealed partial class CampaignScreen
    {
        sealed class WorkforceVisit
        {
            public readonly ListSort.State detailOrder=new ListSort.State();
            public readonly ListSort.State employerOrder=new ListSort.State();
            public readonly ListSort.State needsOrder=new ListSort.State();
            public readonly ListSort.State goodsOrder=new ListSort.State();
            public readonly HashSet<string> Folded=new(), Expanded=new();
            public readonly string[] Sort=new string[2];
            public readonly bool[] Descending=new bool[2];
            public readonly HashSet<string> AllPurchases=new();
            public string State, ReadingProfession, ReadingField;
        }
        readonly System.Runtime.CompilerServices.ConditionalWeakTable<CampaignSession,WorkforceVisit> workforceVisits=new();
        sealed class WorkforceDetails
        {
            public readonly HashSet<string> Consumption=new();
        }

        void Workforce(JObject view,int tab=0)
        {
            var panel=Panel();
            var consumption=ReportMemory<WorkforceDetails>(panel).Consumption;
            var data=view["workforce"];
            var rows=data["rows"].Children<JObject>().ToArray();
            string[] colours={"#c9a27a","#a8d27a","#8fae5a","#8fb0cc","#6fb6de","#c8735a","#d8b45a","#b994e0","#e08fa6","#b3ab9a","#e2c27c","#d9d2b0","#c7b6e8","#a9524a"};
            var states=data["states"].Children<JObject>().ToArray();
            var stateNames=ReportStateNames(states.Select(s=>(string)s["id"]));
            string LocalName(int i)=>stateNames[(string)states[i]["id"]];
            var pool=data["pool"];
            var visit=session==null?new WorkforceVisit():workforceVisits.GetValue(session,_=>new WorkforceVisit());
            visit.State=(string)view["selectedState"]??visit.State;
            int at=Array.FindIndex(states,x=>(string)x["id"]==visit.State);
            if(at<0)at=(int?)data["initial"]??0;
            var folded=visit.Folded;
            var expanded=visit.Expanded;
            string focus=(string)view["selectedProfession"];
            if(focus!=null){expanded.Add(focus);folded.Remove("Professions");tab=0;}
            var sort=visit.Sort;
            var descending=visit.Descending;
            double? Total(string field)
            {
                var observed=rows.Select(row=>(double?)row[field]).Where(x=>x.HasValue).ToArray();
                return observed.Length>0?observed.Sum():null;
            }
            var hero=ReportLine(panel,48);
            hero.style.backgroundImage=Binding("summary");
            hero.style.paddingLeft=9;
            hero.tooltip="Workers without a job. People working a subsistence plot count as employed.";
            Art(hero,"ui-ic-worker",30,30);
            ReportCopy(hero,ReportHeads(Total("jobless")),25,true).style.color=BarGold;
            var jobLabel=ReportCopy(hero,"jobless",15);
            jobLabel.style.color=MutedInk;jobLabel.style.marginLeft=9;
            var metrics=ReportLine(panel,62);
            void Metric(string icon,string number,string title)
            {
                var tile=new VisualElement();
                metrics.Add(tile);
                tile.tooltip=title=="vacancies"?"Unfilled jobs across your states.":title=="average wage"?"Weekly wage averaged over all wage earners in your states.":"Peasant workers remaining on subsistence plots. One staff unit is 1,000 workers.";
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
            Metric("ui-rail-building",ReportHeads(Total("open")),"vacancies");
            Metric("ui-ic-plot",ReportHeads((double?)pool?["nation"]?["peasants"]??(double?)rows.FirstOrDefault(r=>(string)r["id"]=="cottagers")?["onPlot"]??Total("onPlot")),"peasants on the land");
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
                var row=ReportStrip(body,(folded.Contains(title)?"›   ":"˅   ")+title,icon);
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
            static JToken Reading(JToken row,int index,string field)
            {
                var local=row["byState"][index];
                if(field=="living"||field=="wage")
                {
                    if(!((double?)local["heads"]>=.05))return null;
                    if(field=="wage"&&(bool)row["owner"]&&!((double?)local["wage"]>0))return null;
                }
                return local[field];
            }
            static string RealWage(JToken local)
            {
                // A positive wage with no price index has a zero placeholder in the report.
                if((double?)local["wage"]==null||((double?)local["wage"]>0&&(double?)local["real"]==0))return "—";
                return ReportMoney(local["real"]);
            }
            // Chrome sorts missing readings last in both directions.
            IEnumerable<T> Ordered<T>(IEnumerable<T> source,Func<T,JToken> get)
            {
                var present=source.OrderBy(item=>get(item) is not JToken value||value.Type==JTokenType.Null);
                return descending[tab]?present.ThenByDescending(get):present.ThenBy(get);
            }
            void Heading(VisualElement parent,int width,string icon,string key,string title)
            {
                var cell=Cell(parent,width,icon,key=="name");
                ReportCopy(cell,title+(sort[tab]==key?descending[tab]?" ↓":" ↑":""),11).style.color=BarGold;
                cell.name="workforce-sort-"+key;
                bool numeric=key!="name";
                string hint=key=="gap"?"Laborer wage minus the leave threshold":key=="crowd"?"Peasants over plot land":title;
                void SortBy()
                {
                    if(sort[tab]!=key){sort[tab]=key;descending[tab]=numeric;}
                    else if(descending[tab]==numeric)descending[tab]=!numeric;
                    else sort[tab]=null;
                    Draw();
                }
                BarAction(cell,hint+" · "+(sort[tab]!=key?"Sort":descending[tab]==numeric?"Reverse order":"Restore original order"),SortBy);
                cell.focusable=true;
                cell.RegisterCallback<NavigationSubmitEvent>(e=>{SortBy();e.StopPropagation();});
            }
            VisualElement Band(string key,string title,string icon,int width,int size)
            {
                var line=ReportLine(body);line.style.minHeight=size>16?39:32;
                line.style.marginBottom=2;
                line.style.backgroundImage=expanded.Contains(key)?Binding("tab"):Lacquer();
                line.style.borderBottomWidth=.7f;line.style.borderBottomColor=FineRule;
                line.style.borderTopWidth=.45f;line.style.borderTopColor=FineRule;
                var cell=Cell(line,width,null,true);
                ReportCopy(cell,expanded.Contains(key)?" ˅ ":" › ",15,true).style.color=BarGold;
                var medal=ReportLine(cell,size+3);
                medal.style.width=size+3;medal.style.marginRight=4;
                medal.style.justifyContent=Justify.Center;
                medal.style.backgroundImage=Medallion(false);
                medal.style.overflow=Overflow.Hidden;
                Edge(medal,Brass,.6f,size);
                Art(medal,Painting(icon)!=null?icon:"ui-ic-worker",size,size);
                var name=ReportCopy(cell,title,13,true);
                name.style.flexShrink=1;
                BarAction(line,title,()=>Toggle(expanded,key));
                return line;
            }
            VisualElement Gauge(double ratio,params double[] ticks)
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
                return track;
            }
            void Trend(VisualElement cell,JToken token,string description)
            {
                if(!((double?)token is double delta)||Math.Abs(delta)<.005)return;
                cell.style.flexWrap=Wrap.Wrap;
                cell.style.justifyContent=Justify.FlexEnd;
                var badge=ReportCopy(cell,(delta>0?"▲ ":"▼ ")+ReportRate(Math.Abs(delta)),11,true);
                badge.style.color=delta>0?BarGreen:BarRed;
                badge.style.width=Length.Percent(100);
                badge.style.unityTextAlign=TextAnchor.MiddleRight;
                badge.pickingMode=PickingMode.Position;
                badge.tooltip=description+" · change over the last "+data["weeks"]+" weeks";
            }
            void LawLink()
            {
                var link=ReportLink(body,"Laws that move these numbers",()=>Open("laws"));
                link.tooltip="Education System, Welfare, Labor Rights, Trade Unions";
                ContextLink(link,"laws");
            }
            if(refreshVisit?.content?.userData is int priorTab)tab=priorTab;
            var detailOrder=new ListSort(visit.detailOrder);
            var employerOrder=new ListSort(visit.employerOrder);
            var needsOrder=new ListSort(visit.needsOrder);
            var goodsOrder=new ListSort(visit.goodsOrder);
            void Draw()
            {
                panel.userData=tab;
                tabs.Clear();body.Clear();
                foreach(int i in new[]{0,1})
                {
                    var button=ReportLink(tabs,i==0?"Professions":"Peasant pool",()=>{tab=i;Draw();});
                    button.style.width=Length.Percent(49);ReportTab(button,tab==i);
                }
                if(tab==1){Pool();return;}
                if(rows.Length==0){
                    if(Fold("Professions","ui-ic-worker","0"))ReportCopy(body,"Professions: not yet (the labour system is not running).");
                    LawLink();
                    return;
                }
                if((data["short"].HasValues||data["covered"].HasValues)&&Fold("Short of workers","ui-ic-warning"))
                {
                    foreach(var x in data["short"]){
                        var near=x["near"];
                        string where=near is JObject?$"{ReportHeads(near["jobless"])} jobless in {near["name"]}, {near["hops"]} land connections away":"None reachable by land";
                        var warning=WelcomeLine(body,"ui-ic-warning",17);
                        var message=ReportCopy(warning,$"Short of {x["name"]} · {ReportHeads(x["open"])} vacancies, {ReportHeads(x["jobless"])} available"+((double?)x["peasants"]>0?" (peasants included)":"")+$" · {x["atName"]}.",13);
                        message.style.flexShrink=1;message.style.color=BarGold;
                        message.style.unityTextAlign=TextAnchor.MiddleLeft;
                        warning.tooltip=where;
                    }
                    foreach(var x in data["covered"])ReportCopy(body,$"{ReportHeads(x["open"])} jobs open for {x["name"]}. Peasants can fill them.");
                }
                if(Fold("Professions","ui-ic-worker",rows.Length.ToString()))
                {
                    var picker=ReportLine(body);picker.style.flexWrap=Wrap.Wrap;
                    picker.tooltip="Wage, living standard, food coverage and Consumption use the selected state.";
                    Art(picker,"ui-nav-state",14,14);
                    ReportCopy(picker," Wages in  ");
                    void PickState(int index){
                        if(index==at||index<0||index>=states.Length)return;
                        at=index;
                        visit.State=(string)states[at]["id"];
                        Draw();
                    }
                    if(states.Length>5){
                        // A large country otherwise pushes the wage table below
                        // several dozen buttons before the first profession.
                        picker.style.flexWrap=Wrap.NoWrap;
                        picker.style.height=34;
                        var previous=ReportLink(picker,"‹",()=>PickState((at+states.Length-1)%states.Length));
                        var choice=new DropdownField(Enumerable.Range(0,states.Length).Select(LocalName).ToList(),at)
                            {name="workforce-state"};
                        choice.style.flexGrow=1;choice.style.flexBasis=0;choice.style.minWidth=0;
                        choice.tooltip=picker.tooltip;
                        picker.Add(choice);StyleReportPicker(choice);
                        choice.RegisterValueChangedCallback(_=>PickState(choice.index));
                        var next=ReportLink(picker,"›",()=>PickState((at+1)%states.Length));
                        previous.style.width=next.style.width=32;
                        previous.style.fontSize=next.style.fontSize=18;
                        PopulationArrow(previous,"bn-pop-previous");PopulationArrow(next,"bn-pop-next");
                        previous.tooltip="Previous state";
                        next.tooltip="Next state";
                    }
                    else for(int i=0;i<states.Length;i++){
                        int here=i;
                        var button=ReportLink(picker,LocalName(i),()=>PickState(here));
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
                    JToken Value(JToken x)=>key=="living"||key=="wage"?Reading(x,at,key):x[key];
                    var ordered=rows.AsEnumerable();
                    if(key!=null)ordered=Ordered(rows,Value);
                    foreach(var r in ordered)
                    {
                        string id=(string)r["id"];
                        var line=Band(id,(string)r["name"],"pf-"+id,32,29);
                        line.name="workforce-band-"+id;
                        if(id==focus){
                            focus=null;
                            line.schedule.Execute(()=>{if(line.panel!=null)panel.ScrollTo(line);});
                        }
                        var profession=r["qualification"]?.ToString()??(string)r["education"]??"";
                        if(id=="cottagers")profession+="\nPeasants work a subsistence plot in each state. The plot sells grain on the market and keeps unsold grain in stock. Farm investments appear in each state's Buildings list.";
                        if(id=="servants"){
                            profession+="\nServants work for Aristocrats, Capitalists and well-off households.";
                            var hands=rows.FirstOrDefault(x=>(string)x["id"]=="hands");
                            if((double?)r["byState"][at]["wage"]!=null)profession+=" Weekly wage "+ReportMoney(r["byState"][at]["wage"]);
                            if(hands!=null&&(double?)hands["byState"][at]["wage"]!=null)profession+=" against Laborers "+ReportMoney(hands["byState"][at]["wage"]);
                        }
                        line.tooltip=r["name"]+"\n"+profession;
                        if(ColorUtility.TryParseHtmlString(colours[(int)r["p"]%colours.Length],out var shade)){
                            line.style.borderLeftWidth=2;line.style.borderLeftColor=shade;
                        }
                        var local=r["byState"][at];
                        string sid=(string)states[at]["id"];
                        ContextLink(line,"workforce",id,sid);
                        var population=Cell(line,18,"ui-ic-people");
                        ReportCopy(population,ReportHeads(r["heads"]),12);
                        Trend(population,r["headChange"],"People in this profession across your states");
                        var jobless=Cell(line,17,"ui-ic-worker");
                        ReportCopy(jobless,ReportHeads(r["jobless"]),12);
                        if(!((double?)local["heads"]>=.05)){
                            var absent=Cell(line,32,"ui-ic-info");
                            absent.tooltip="Unfold the row for each state.";
                            ReportCopy(absent,"none in "+LocalName(at),11).style.flexShrink=1;
                        }
                        else{
                            bool owner=(bool)r["owner"]&&!((double?)local["wage"]>0);
                            var pay=Cell(line,17,owner?"ui-ic-info":"ui-ic-coin");
                            if(owner)pay.tooltip="No wage. "+r["name"]+" live on "+(((string)r["education"]).Contains("land")?"rent from their land.":"dividends from what they own.");
                            bool Selected(string field)=>visit.ReadingProfession==id&&visit.ReadingField==field;
                            void Link(VisualElement cell,string field,string caption,string title)
                            {
                                var label=ReportCopy(cell,caption,12,true);
                                cell.name="workforce-"+field+"-"+id;
                                label.style.color=Selected(field)?BarGold:BarBlue;
                                void Choose()
                                {
                                    visit.ReadingField=Selected(field)?null:field;
                                    visit.ReadingProfession=id;
                                    Draw();
                                }
                                BarAction(cell,title+" in "+LocalName(at),Choose);
                                cell.focusable=true;
                                cell.RegisterCallback<NavigationSubmitEvent>(e=>{e.StopPropagation();Choose();});
                            }
                            var wage=Reading(r,at,"wage");
                            if(owner)ReportCopy(pay,((string)r["education"]).Contains("land")?"rent":"dividends",12);
                            else if((double?)wage==null)ReportCopy(pay,"—",12);
                            else{
                                Link(pay,"wage",ReportMoney(wage),"Weekly wage");
                                Trend(pay,local["wageChange"],"Wage in "+LocalName(at));
                            }
                            var living=Cell(line,15);
                            double? level=(double?)Reading(r,at,"living");
                            bool decimalValue=(bool?)data["levels"]==false||(level<10&&level%1!=0);
                            string amount=level?.ToString(decimalValue?"0.00":"0");
                            if(amount==null)ReportCopy(living,"—",12);
                            else Link(living,"living",amount,"Standard of living");
                            if((Selected("wage")&&(double?)wage!=null)||(Selected("living")&&level.HasValue))
                            {
                                var note=ReportLine(body);
                                note.name="workforce-reading-"+id;
                                note.style.backgroundImage=Binding("summary");
                                note.style.minHeight=44;
                                note.style.paddingLeft=6;
                                string detail=Selected("wage")
                                    ?$"Weekly wage {ReportMoney(wage)} per worker · Real wage {RealWage(local)} adjusted for local prices"
                                    :$"Living standard {amount} · Staple needs met {ReportRate(local["fed"])} · Literacy {ReportRate(local["literacy"])}";
                                var copy=ReportCopy(note,r["name"]+" in "+LocalName(at)+"\n"+detail,12);
                                copy.style.flexGrow=copy.style.flexShrink=1;
                                copy.style.whiteSpace=WhiteSpace.Normal;
                                var close=ReportLink(note,"×",()=>{visit.ReadingField=null;Draw();});
                                close.name="workforce-close-"+id;
                                close.tooltip="Close breakdown";
                                close.style.width=26;
                            }
                        }
                        if(expanded.Contains(id))Details(r,local);
                    }
                }
                if((double?)data["farmShare"] is double share&&Fold("Leaving the land","g-grain")){
                    Gauge(share,.3,.6);
                    var summary=ReportCopy(body,ReportRate(share)+" of the workforce works the land · "+(share<.3?"leader: under 30%":share>.6?"laggard: over 60%":"between 30% and 60%"));
                    summary.style.color=share<.3?BarGreen:share>.6?BarRed:BarGold;
                    summary.pickingMode=PickingMode.Position;
                    summary.tooltip="Farms, plantations, timber camps, fisheries and subsistence plots.";
                    if(data["landYears"] is JArray years&&years.Count>1){
                        var values=years.Select(x=>(double)x["v"]).ToArray();
                        var label=$"{years.First["year"]}   {ReportRate(values[0])}     ·     {years.Last["year"]}   {ReportRate(values.Last())}";
                        ReportTrend(body,values,.3,.6,label,true);
                    }
                }
                LawLink();
            }
            void LocalGoods(JToken r,JToken local,string profession)
            {
                var goods=local.Annotation<CensusPurchases>();
                var prices=local.Annotation<Ledger.Simulation.PopulationViews.WorkforcePrices>();
                var region=new VisualElement{name="workforce-local-"+profession};
                body.Add(region);
                string sid=(string)states[at]["id"];
                var culture=System.Globalization.CultureInfo.InvariantCulture;
                string Amount(double? value)=>value is double cost?
                    cost>0&&cost<.01?"<£0.01":"£"+cost.ToString("N2",culture):"—";
                var title=ReportStrip(region,r["name"]+" · "+LocalName(at),"ui-ic-basket");
                title.style.height=StyleKeyword.Auto;title.style.minHeight=29;
                title[1].style.flexShrink=1;title[1].style.minWidth=0;
                title[1].style.color=BarGold;
                var summary=ReportLine(region,27);
                summary.style.backgroundImage=Binding("summary");
                ReportCopy(summary,"Weekly goods purchases",12).style.flexGrow=1;
                var total=ReportCopy(summary,Amount(goods?.Total),14,true);
                total.name="workforce-local-total-"+profession;total.style.color=BarGold;
                total.style.marginRight=6;
                if(goods==null||goods.Count==0)
                {
                    var status=ReportCopy(region,goods==null?"Weekly goods purchases unavailable":"No goods purchased",13);
                    status.name="workforce-local-status-"+profession;
                    return;
                }
                var header=ReportLine(region,25);
                header.style.backgroundImage=Lacquer();
                var order=new ListSort(ReportOrder(panel,"workforce-local-"+profession));
                foreach(var (label,width) in new[]{("Good",38),("Local price",24),("Paid",20),("Share",18)})
                {
                    var heading=ReportCopy(Cell(header,width,null,label=="Good"),label,12,true);
                    heading.style.color=BarGold;
                    order.Bind(heading,label,label!="Good",Draw);
                }
                header.tooltip="Prices are compared with the local base price. Share is the fraction of weekly goods spending.";
                int stripe=0;
                foreach(int i in order.Apply(Enumerable.Range(0,goods.Count),(index,key)=>goods[index].Name,
                    (index,key)=>key=="Local price" ? prices.For(goods[index]).Price??
                        (order.Descending?double.NegativeInfinity:double.PositiveInfinity) :
                        key=="Share"?goods[index].Value/goods.Total:goods[index].Value))
                {
                    var item=goods[i];
                    string id=item.Good;
                    var row=ReportLine(region);
                    row.name="workforce-local-good-"+profession+"-"+id;
                    row.style.backgroundImage=Binding(stripe++%2==0?"census":"stratum");
                    row.style.minHeight=39;row.style.marginBottom=1;
                    var good=Cell(row,38,null,true);
                    good.style.backgroundImage=Binding("purchase");
                    good.style.minHeight=37;
                    GoodsPicture(good,id,26);
                    var name=ReportCopy(good,item.Name,13,true);
                    name.style.color=BarGold;name.style.flexShrink=1;name.style.minWidth=0;
                    var price=Cell(row,24);
                    price.style.flexDirection=FlexDirection.Column;price.style.alignItems=Align.FlexEnd;
                    var quote=prices.For(item);
                    ReportCopy(price,Amount(quote.Price),12);
                    double? difference=(quote.Price/quote.BasePrice-1)*100;
                    string change=difference is double delta?delta.ToString("+0.0;-0.0;0.0",culture)+"%":"—";
                    ReportCopy(price,change,11).style.color=difference>0?BarRed:difference<0?BarGreen:MutedInk;
                    ReportCopy(Cell(row,20),Amount(item.Value),12,true);
                    ReportCopy(Cell(row,18),ReportShare(item.Value/goods.Total),12);
                    string tip=item.Name+" · "+LocalName(at)+"\nLocal price "+Amount(quote.Price)+" · base "+Amount(quote.BasePrice)+
                        " ("+change+")\nPaid "+Amount(item.Value)+" in week "+goods.Week;
                    void OpenGood()=>Navigate("good",id+"|"+sid);
                    ContextLink(row,"good",id,sid);
                    BarAction(row,tip,OpenGood);
                    row.focusable=true;
                    row.RegisterCallback<NavigationSubmitEvent>(evt=>{
                        if(evt.target!=row)return;
                        evt.StopPropagation();OpenGood();
                    });
                }
            }
            void Details(JToken r,JToken local)
            {
                string professionId=(string)r["id"];
                bool showGoods=consumption.Contains(professionId);
                var modes=ReportLine(body,30);
                void Mode(bool goods)
                {
                    string key=(goods?"workforce-consumption-":"workforce-overview-")+professionId;
                    var button=ReportLink(modes,goods?"Consumption":"Overview",()=>{
                        if(goods==showGoods)return;
                        Toggle(consumption,professionId);
                        body.Q<Button>(key)?.Focus();
                    });
                    button.name=key;button.style.width=Length.Percent(49);
                    ReportTab(button,goods==showGoods);
                    if(goods==showGoods)button.style.color=BarGold;
                }
                Mode(false);Mode(true);
                if(showGoods){LocalGoods(r,local,professionId);return;}
                var facts=ReportLine(body);facts.style.flexWrap=Wrap.Wrap;
                facts.style.backgroundImage=Binding("summary");
                facts.style.marginBottom=5;
                void Fact(string icon,string label,string text,string why=null,Color? colour=null,string tip=null){
                    var cell=ReportLine(facts);cell.style.minHeight=28;
                    cell.style.width=Length.Percent(label=="In subsistence farming"?55:label=="Vacancies"?45:33.33f);
                    cell.style.paddingLeft=cell.style.paddingRight=4;
                    cell.style.borderBottomWidth=.5f;cell.style.borderBottomColor=FineRule;
                    Art(cell,icon,15,15);
                    var key=ReportCopy(cell,label,12);key.style.flexGrow=key.style.flexShrink=1;
                    var value=ReportCopy(cell,text,12,true);value.style.color=colour??(why==null?Paper:BarBlue);
                    if(tip!=null)cell.tooltip=tip;
                }
                string where=states[at]["id"]+":"+r["p"];
                Fact("ui-rail-building","Vacancies",ReportHeads(r["open"]));
                Fact("ui-ic-plot","In subsistence farming",ReportHeads(r["onPlot"]),"plots:"+view["nation"]);
                if((double?)local["heads"]>=.05){
                    bool owner=(bool)r["owner"]&&!((double?)local["wage"]>0);
                    double? fed=(double?)local["fed"];
                    Fact("ui-ic-coin","Real wage",owner?"—":RealWage(local),owner?null:"realwage:"+where);
                    Fact("g-grain","Fed",ReportRate(local["fed"])+(fed<.8?" hungry":fed<.95?" short":""),null,
                        fed<.8?BarRed:fed<.95?BarGold:fed.HasValue?BarGreen:MutedInk,"Staple needs met by subsistence food and purchases this week.");
                    Fact("ui-ic-book","Literacy",ReportRate(local["literacy"]),"literacy:"+where);
                }
                if((double?)r["open"]>.05){
                    double idleCount=(double?)r["jobless"]??0;
                    double ratio=idleCount>.05?(double)r["open"]/idleCount:double.PositiveInfinity;
                    ReportCopy(body,idleCount>.05?ratio.ToString(ratio<10?"0.0":"0")+" vacancies per unemployed worker":"Vacancies but no unemployed workers",12,true).style.color=ratio>1?BarGold:MutedInk;
                }
                if((string)r["qualification"] is string note){
                    var qualification=WelcomeLine(body,"ui-ic-book",16);
                    var copy=ReportCopy(qualification,note,12);
                    copy.style.flexShrink=1;copy.style.color=MutedInk;
                    copy.style.unityTextAlign=TextAnchor.MiddleLeft;
                    qualification.style.marginBottom=5;
                }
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
                            ContextLink(ReportLink(links,LocalName(i)+" "+ReportHeads(r["byState"][i][key]),()=>Navigate("state",sid,2)),"state",sid);
                        }
                    }
                    if(openings.Length>0&&idle.Length>0&&openings[0]!=idle[0])
                    {
                        var apart=ReportCopy(body,"Vacancies and unemployed workers are in different states.",12,true);
                        apart.style.color=BarGold;
                        apart.pickingMode=PickingMode.Position;
                        apart.tooltip="Workers can migrate. See Population or build where they live.";
                    }
                }
                var d=r["detail"];
                ReportStrip(body,"Works in","ui-rail-building");
                if(!d["employers"].HasValues)ReportCopy(body,"no buildings employ them");
                if(d["employers"].HasValues){
                    employerOrder.Strip(body,Draw,("type","Building",false),("employed","Workers",true),("full","Capacity",true));
                    var employers=ReportLine(body);employers.style.flexWrap=Wrap.Wrap;
                    foreach(var e in employerOrder.Apply(d["employers"],(x,k)=>(string)setup.Tables.Find("buildings",(string)x[k])?["name"]??(string)x[k],(x,k)=>(double)x[k]).Take(6)){
                        string type=(string)e["type"];
                        string name=(string)setup.Tables.Find("buildings",type)?["name"]??type;
                        string full=(double)e["full"]>(double)e["employed"]*1.1?" / "+ReportHeads(e["full"]):"";
                        var employer=ReportLink(employers,name+"  "+ReportHeads(e["employed"])+full,()=>Plan(type));
                        ContextLink(employer,"type",type);
                        employer.tooltip=$"{e["sites"]} sites · {ReportHeads(e["employed"])} of {ReportHeads(e["full"])} workers at full capacity";
                    }
                }
                string Good(JToken g)=>(string)setup.Tables.Find("goods",(string)g["good"])?["name"]??(string)g["good"];
                if(d["needs"]?.HasValues==true){
                    needsOrder.Strip(body,Draw,("name","Need",false),("fill","Met",true));
                    var needs=ReportLine(body);needs.style.flexWrap=Wrap.Wrap;
                    var title=Cell(needs,25,null,true);
                    ReportCopy(title,"Needs met\nAll states",13,true);
                    foreach(var x in needsOrder.Apply(d["needs"], (x,k)=>(string)x[k], (x,k)=>(double?)x[k]??double.NaN)){
                        var first=x["goods"]?.First;
                        string text=x["name"]+" "+ReportRate(x["fill"]);
                        if(first!=null)text+="  "+Good(first)+" "+ReportRate(first["share"]);
                        var dear=x["prices"]?.Where(p=>(double?)p["ratio"]>=1.3).OrderByDescending(p=>(double)p["ratio"]).FirstOrDefault();
                        if(dear!=null){
                            var other=x["prices"].Where(p=>(string)p["good"]!=(string)dear["good"]&&(double?)p["share"]>.05).OrderByDescending(p=>(double)p["share"]).FirstOrDefault();
                            if(other==null&&(double?)dear["share"]>0)text+=$" ({Good(dear)} {(double)dear["ratio"]:0.0}× normal)";
                            if(other!=null)text+=$" ({Good(dear)} {(double)dear["ratio"]:0.0}× normal: {ReportRate(other["share"])} on {Good(other)})";
                        }
                        var chip=ReportCopy(needs,text,12);
                        chip.style.maxWidth=Length.Percent(100);
                        chip.style.marginRight=6;chip.style.marginBottom=3;
                        chip.style.backgroundColor=Slate;
                        chip.pickingMode=PickingMode.Position;
                        chip.tooltip=x["goods"]?.HasValues==true?string.Join(", ",x["goods"].Select(g=>Good(g)+" "+ReportRate(g["share"]))):"Nothing bought";
                        chip.style.paddingLeft=chip.style.paddingRight=4;
                        if((double?)x["fill"]<.9)chip.style.color=BarGold;
                    }
                }
                var buys=ReportStrip(body,"Buys · All states","ui-ic-basket");
                buys.name="workforce-buys-"+professionId;
                bool measured=(int?)d["week"]!=null;
                if(measured)buys.tooltip=r["name"]+" across all states · "+ReportMoney(d["value"])+" last week\nEstimated from quantities bought at local prices.";
                if(!measured)ReportCopy(body,"Purchase report unavailable");
                else if(d["rows"]?.HasValues!=true)ReportCopy(body,"nothing bought last week");
                else{
                    goodsOrder.Strip(body,Draw,("good","Good",false),("share","Share",true));
                    var goods=ReportLine(body);goods.style.flexWrap=Wrap.Wrap;
                    goods.name="workforce-purchases-"+professionId;
                    bool all=visit.AllPurchases.Contains(professionId);
                    var purchases=goodsOrder.Apply(d["rows"],(x,k)=>Good(x),(x,k)=>(double)x[k]);
                    foreach(var item in all?purchases:purchases.Take(6)){
                        string id=(string)item["good"];
                        var good=ReportLine(goods);good.style.width=Length.Percent(32.5f);
                        good.style.marginRight=2;good.style.marginBottom=2;good.style.minHeight=39;
                        good.style.backgroundImage=Lacquer();
                        Edge(good,FineRule,.7f,3);
                        Art(good,"g-"+id,29,29);
                        var caption=ReportCopy(good,Good(item)+"\n"+ReportRate(item["share"]),12,true);
                        caption.style.flexShrink=caption.style.flexGrow=1;
                        ContextLink(good,"good",id,(string)states[at]["id"]);
                        BarAction(good,(string)setup.Tables.Find("goods",id)?["name"]??id,()=>Navigate("good",id));
                    }
                    if(d["rows"].Count()>6){
                        var more=ReportLink(body,all?"Show less":"Show more",()=>Toggle(visit.AllPurchases,professionId));
                        more.name="workforce-more-"+professionId;
                    }
                }
                var head=ReportLine(body,23);
                foreach(var (field,title) in new[]{("name","By state"),("heads","People"),("jobless","Jobless"),("wage","Wage")})
                    detailOrder.Bind(ReportCopy(Cell(head,25,null,field=="name"),title,12,true),field,field!="name",Draw);
                var order=Enumerable.Range(0,states.Length);
                if(sort[0]!=null&&sort[0]!="name"){
                    order=Ordered(order,i=>Reading(r,i,sort[0]));
                }
                foreach(int i in detailOrder.Apply(order,(index,k)=>LocalName(index),
                    (index,k)=>(double?)Reading(r,index,k)??(detailOrder.Descending?double.NegativeInfinity:double.PositiveInfinity))){
                    var state=r["byState"][i];
                    var line=ReportLine(body);line.style.minHeight=31;
                    line.style.backgroundImage=Binding("row");line.style.marginBottom=1;
                    string id=(string)states[i]["id"];
                    var stateLink=ReportLink(Cell(line,25,null,true),LocalName(i),()=>Navigate("state",id,2));
                    ContextLink(stateLink,"state",id);
                    stateLink.style.flexShrink=1;
                    ReportCopy(Cell(line,25),ReportHeads(state["heads"]));
                    var count=Cell(line,25);
                    ReportCopy(count,ReportHeads(state["jobless"]));
                    var wage=Cell(line,25);
                    if(!((double?)state["heads"]>=.05))ReportCopy(wage,"none here");
                    else if((bool)r["owner"]&&!((double?)state["wage"]>0))
                        ReportCopy(wage,((string)r["education"]).Contains("land")?"rent":"dividends");
                    else{
                        ReportCopy(wage,ReportMoney(state["wage"]));
                    }
                }
            }

            void Pool()
            {
                var places=pool?["states"]?.Children<JObject>().ToArray()??Array.Empty<JObject>();
                if(places.Length==0){ReportCopy(body,"Reading the land…");return;}
                if(Fold("Peasant pool","ui-ic-plot","who is left on the land")){
                    var head=ReportLine(body,28);
                    Heading(head,33,"ui-nav-state","name","State");
                    Heading(head,22,"ui-ic-plot","peasants","Peasants");
                    Heading(head,23,"ui-ic-people","crowd","Crowding");
                    Heading(head,21,"ui-ic-worker","gap","Gap");
                    var list=places.AsEnumerable();
                    string key=sort[1];
                    if(key!=null)list=Ordered(places,x=>key=="crowd"&&!((double?)x["P0"]>0)?null:x[key]);
                    foreach(var place in list.Prepend((JObject)pool["nation"])){
                        bool nation=place==pool["nation"];
                        string id="pool:"+place["id"];
                        var line=Band(id,nation?"Nation":stateNames.TryGetValue((string)place["id"],out string localName)?localName:(string)place["name"],nation?"ui-ic-flag":"ui-nav-state",33,14);
                        if(!nation)ContextLink(line,"state",(string)place["id"]);
                        double peasants=(double)place["peasants"],capacity=(double)place["P0"];
                        double wage=(double)place["wage"],threshold=(double)place["threshold"],gap=wage-threshold;
                        var population=Cell(line,22);
                        ReportCopy(population,peasants.ToString("N1"));
                        population.tooltip=$"Peasant workers on plots, including wage workers parked there. One unit is 1,000 workers. Plot land {capacity:N1}.";
                        var crowd=Cell(line,23);
                        crowd.tooltip="Peasants divided by plot land. Above 1, overcrowding reduces earnings. Below 1, each peasant earns the full product.";
                        ReportCopy(crowd,capacity>0?(peasants/capacity).ToString("N2")+(peasants>capacity?" ▲":""):"—");
                        var difference=Cell(line,21,gap>=0?"ui-ic-check":"ui-ic-lock");
                        difference.tooltip=gap>=0?"Laborer wages reach the threshold. Peasants can leave for wage jobs.":"Laborer wages are below the threshold. Peasants stay on the land.";
                        var value=ReportCopy(difference,(gap>=0?"▲ +":"▼ −")+ReportMoney(Math.Abs(gap)),12);
                        if(gap>=0)value.style.color=(Color)new Color32(151,216,152,255);
                        if(!expanded.Contains(id))continue;
                        var facts=ReportLine(body);
                        facts.style.backgroundImage=Binding("inset");
                        facts.style.minHeight=42;
                        var income=Cell(facts,43,"ui-ic-coin");
                        income.tooltip="Weekly plot product at the 13-week staple price after dues, plus cottage cash.";
                        ReportCopy(income,"Peasant income  "+ReportMoney(place["income"]),12,true);
                        var leave=Cell(facts,54,"ui-ic-worker");
                        leave.tooltip="A wage job must pay at least 1.1 times peasant income.";
                        ReportCopy(leave,$"Leave at  {ReportMoney(threshold)}  vs  {ReportMoney(wage)}",12,true);
                        double top=Math.Max(1e-9,Math.Max(wage,threshold))*1.15;
                        Gauge(wage/top,threshold/top).tooltip=$"Gold bar · Laborer wage {ReportMoney(wage)}. White tick · Leave threshold {ReportMoney(threshold)}. Peasants can leave when the bar reaches the tick.";
                    }
                }
                if(Fold("Turning point","ui-ic-trend")){
                    var channels=places.SelectMany(x=>x["channels"]).GroupBy(x=>(string)x["id"]).Select(g=>g.First()).OrderByDescending(x=>(double?)x["value"]).ToArray();
                    if(!channels.Any()){
                        var steady=WelcomeLine(body,"ui-ic-info",18);
                        ReportCopy(steady,"Steady");
                        steady.tooltip="Nothing is lifting the leave threshold yet. Crowding, the staple price and the size of the pool are all steady.";
                    }
                    foreach(var c in channels){
                        var icon=(string)c["id"] switch {"food"=>"g-grain","crowding"=>"ui-ic-people",_=>"ui-ic-plot"};
                        var row=WelcomeLine(body,icon,18);
                        bool leading=c==channels.First();
                        ReportCopy(row,(leading?"▲ ":"· ")+(string)c["label"],13,true).style.color=leading?BarGreen:BarBlue;
                        row.tooltip=(string)c["note"];
                    }
                    if(places.Any(x=>(bool?)x["quota"]==true)){
                        var quota=WelcomeLine(body,"ui-ic-lock",18);
                        ReportCopy(quota,"Quota holds some back");
                        quota.tooltip="Serfdom limits how many peasants may leave each week.";
                    }
                }
            }
            Draw();
        }

        void CensusCharts(VisualElement parent,List<CensusEntry> rows,double? strength,Action<string> professionAction,Action<string> stateAction)
        {
            if(rows.Count==0)return;
            var professions=new Dictionary<string,(string label,double heads)>(StringComparer.Ordinal);
            var political=new Dictionary<string,(string label,double heads)>(StringComparer.Ordinal);
            var states=new Dictionary<string,(string label,double heads)>(StringComparer.Ordinal);
            double total=0;
            foreach(var entry in rows)
            {
                if(!(entry.Heads>0)||double.IsInfinity(entry.Heads))continue;
                professions.TryGetValue(entry.Profession,out var job);
                states.TryGetValue(entry.State,out var place);
                professions[entry.Profession]=(entry.ProfessionName,job.heads+entry.Heads);
                if(strength>0&&entry.Strength is double weight&&weight>0)
                {
                    political.TryGetValue(entry.Profession,out var prior);
                    political[entry.Profession]=(entry.ProfessionName,prior.heads+weight);
                }
                states[entry.State]=(entry.StateName,place.heads+entry.Heads);
                total+=entry.Heads;
            }
            if(total<=0||double.IsInfinity(total))return;
            var pair=ReportLine(parent,212);
            pair.name="census-chart-pair";
            pair.style.flexShrink=0;
            pair.style.justifyContent=Justify.Center;
            Card("profession","Population",professions,professionAction,true);
            Card("strength","Political Strength",political,professionAction,true);
            Card("state","State",states,stateAction,false);

            void Card(string field,string title,Dictionary<string,(string label,double heads)> groups,Action<string> action,bool jobs)
            {
                string prefix="census-chart-"+field;
                var card=new VisualElement{name=prefix};
                pair.Add(card);
                card.style.flexGrow=1;card.style.flexBasis=0;card.style.minWidth=0;
                card.style.marginLeft=card.style.marginRight=3;card.style.height=208;
                card.style.backgroundImage=Binding("inset");
                Edge(card,new Color32(104,92,70,255),1,6);
                card.style.borderTopColor=(Color)new Color32(56,48,38,255);
                card.style.borderBottomColor=(Color)new Color32(154,129,87,255);
                var heading=ReportCopy(card,title,13,true);
                heading.style.height=22;heading.style.color=(Color)new Color32(235,187,129,255);
                bool isStrength=field=="strength";
                var surround=new VisualElement{pickingMode=PickingMode.Ignore};
                card.Add(surround);
                surround.style.alignSelf=Align.Center;
                surround.style.width=surround.style.height=98;surround.style.maxWidth=Length.Percent(90);
                surround.style.marginTop=surround.style.marginBottom=6;
                PopulationFrame(surround);
                var map=new VisualElement{name=prefix+"-map"};
                surround.Add(map);
                map.style.width=map.style.height=Length.Percent(100);map.style.overflow=Overflow.Hidden;
                map.style.backgroundColor=(Color)new Color32(22,22,20,255);
                Edge(map,new Color32(148,118,76,255),1,4);
                map.style.borderTopColor=(Color)new Color32(71,57,40,255);
                map.style.borderBottomColor=(Color)new Color32(202,170,115,255);
                if(isStrength&&groups.Count==0)
                {
                    var status=ReportCopy(map,strength.HasValue?"0":"Unavailable",12,true);
                    status.name=prefix+"-status";status.style.flexGrow=1;
                    ReportCopy(card,strength.HasValue?"No political strength recorded":"Available after the next political update.",12);
                    return;
                }
                PopulationTreemap(map,prefix+"-tile-",jobs,groups,(start,id,label,heads,tile,keyboardTile)=>{
                    var tint=tile.style.backgroundColor;
                    string amount=isStrength?PoliticalAmount(heads):ReportHeads(heads);
                    string tip=label+" · "+amount+" · "+ReportShare(heads/(isStrength?strength.Value:total))+
                        (isStrength?" of filtered political strength at the last political update":"");
                    void Select()=>action(id);
                    void Link(VisualElement target,bool keyboard=true)
                    {
                        BarAction(target,tip,Select);
                        if(!keyboard)return;
                        target.focusable=true;
                        target.RegisterCallback<NavigationSubmitEvent>(e=>{e.StopPropagation();Select();});
                    }
                    Link(tile,keyboardTile);
                    if(start>=4)return;
                    var line=ReportLine(card,18);
                    line.name=prefix+"-legend-"+id;
                    line.style.width=Length.Percent(94);line.style.maxWidth=300;line.style.alignSelf=Align.Center;
                    var key=new VisualElement();line.Add(key);
                    key.style.width=key.style.height=11;key.style.marginRight=4;key.style.backgroundColor=tint;
                    Edge(key,FineRule,.6f,2);
                    if(jobs&&Painting(PopulationSymbol(id))!=null)Art(line,PopulationSymbol(id),14,14).style.marginRight=3;
                    var caption=ReportCopy(line,label,12);
                    caption.style.color=BarGold;caption.style.flexGrow=1;caption.style.flexBasis=0;caption.style.minWidth=0;
                    caption.style.unityTextAlign=TextAnchor.MiddleLeft;
                    caption.style.whiteSpace=WhiteSpace.NoWrap;
                    caption.style.overflow=Overflow.Hidden;caption.style.textOverflow=TextOverflow.Ellipsis;
                    var number=ReportCopy(line,amount,12,true);
                    number.style.color=BarIvory;number.style.flexShrink=0;
                    Link(line);
                });
            }
        }

        void PopulationTreemap(VisualElement map,string tilePrefix,bool jobs,
            Dictionary<string,(string label,double heads)> groups,
            Action<int,string,string,double,VisualElement,bool> bind)
        {
            if(groups.Count==0)return;
            var ranked=groups.OrderByDescending(x=>x.Value.heads).ThenBy(x=>x.Key,StringComparer.Ordinal).ToArray();
            // Accumulate from the smallest group so narrow leaves retain precision beside a dominant group.
            var suffix=new double[ranked.Length+1];
            for(int k=ranked.Length-1;k>=0;k--)suffix[k]=suffix[k+1]+ranked[k].Value.heads;
            Partition(0,ranked.Length,0,0,100,100);
            void Partition(int start,int end,float left,float top,float width,float height)
            {
                if(end-start>1)
                {
                    double weight=suffix[start]-suffix[end];
                    double midpoint=weight*.5;
                    int cut=start+1;
                    while(cut<end-1&&suffix[start]-suffix[cut+1]<=midpoint)cut++;
                    double first=suffix[start]-suffix[cut];
                    if(cut<end-1&&Math.Abs(first+ranked[cut].Value.heads-midpoint)<Math.Abs(first-midpoint))
                        first+=ranked[cut++].Value.heads;
                    float fraction=weight>0?Mathf.Clamp01((float)(first/weight)):.5f;
                    if(width>=height)
                    {
                        float split=width*fraction;
                        Partition(start,cut,left,top,split,height);
                        Partition(cut,end,left+split,top,width-split,height);
                    }
                    else
                    {
                        float split=height*fraction;
                        Partition(start,cut,left,top,width,split);
                        Partition(cut,end,left,top+split,width,height-split);
                    }
                    return;
                }
                string id=ranked[start].Key;
                string label=ranked[start].Value.label??id;
                double heads=ranked[start].Value.heads;
                // Stable identity colours across filtering and rank changes, independent of the runtime string hash.
                uint seed=2166136261u;
                foreach(char c in id)seed=unchecked((seed^c)*16777619u);
                float hue=jobs?(seed%360)/360f:(204+(seed%43))/360f;
                float saturation=(jobs ? .31f : .48f)+((seed>>12)%17)*.01f;
                float value=(jobs ? .49f : .39f)+((seed>>20)%19)*.01f;
                Color tint=Color.HSVToRGB(hue,saturation,value);
                var tile=new VisualElement{name=tilePrefix+id};
                map.Add(tile);
                tile.style.position=Position.Absolute;
                tile.style.left=Length.Percent(left);tile.style.top=Length.Percent(top);
                tile.style.width=Length.Percent(width);tile.style.height=Length.Percent(height);
                tile.style.backgroundColor=tint;
                if(Math.Min(width,height)>=2)
                {
                    Edge(tile,new Color(0,0,0,.45f),.6f,0);
                    tile.style.borderTopColor=tile.style.borderLeftColor=new Color(1,.94f,.8f,.19f);
                }
                bind(start,id,label,heads,tile,Math.Min(width,height)>=6);
            }
        }
    }
}
