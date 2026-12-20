using System;
using System.Linq;
using System.Threading.Tasks;
using Newtonsoft.Json.Linq;
using UnityEngine;
using UnityEngine.UIElements;

namespace Ledger.Player
{
    public sealed partial class CampaignScreen
    {
        async void FoodScope(string country,string state=null)
        {
            var active=session;
            var loading=Panel();
            Text(loading,"Reading household purchases…");
            try
            {
                var view=await Task.Run(()=>active.Inspect("population|"+country+"|"+state));
                if(this==null||active!=session||loading.parent==null)return;
                Population(view,3);
                Frame("population");
            }
            catch(Exception e){if(this!=null)Failed(loading,e);}
        }

        void Population(JObject view,int tab=0)
        {
            var panel=Panel();
            var report=view["report"];
            var totals=report["totals"];
            var food=report["food"];
            var ids=view["states"].Values<string>().ToArray();
            string expanded=(string)view["selectedState"];
            if(expanded!=null)tab=2;
            string sort=null;
            bool desc=false;
            var opened=new System.Collections.Generic.HashSet<string>();
            var folded=new System.Collections.Generic.HashSet<string>();
            if(expanded!=null)opened.Add(expanded);
            string N(JToken x,string format="N1",double scale=1) => (double?)x is double d ? (d*scale).ToString(format) : "—";
            string Heads(JToken x)
            {
                if(!((double?)x is double d))return "—";
                double a=Math.Abs(d);
                if(a>=1000)return (d/1000).ToString(a>=10000?"0.0":"0.00")+"M";
                return a>=1?d.ToString(a<10?"0.0":"0")+"k":(d*1000).ToString("0");
            }
            string Money(JToken x)
            {
                if(!((double?)x is double d))return "—";
                double a=Math.Abs(d);
                if(a>=1000)return "£"+(d/(a>=1e6?1e6:1000)).ToString(a>=1e6?a<1e7?"0.0":"0":a<1e4?"0.0":"0")+(a>=1e6?"M":"k");
                return "£"+d.ToString(a<10?"0.00":"0");
            }
            string Rate(JToken x)=> (double?)x is double d ? d==0?"0%":(d*100).ToString(Math.Abs(d)<.1?"0.0":"0")+"%":"—";
            string Share(double d)=>double.IsNaN(d)?"—":(d<0?"−":"")+(Math.Abs(d)>0&&Math.Abs(d)<.0005?"<0.1":(Math.Abs(d)*100).ToString("0.0"))+"%";
            Label Copy(VisualElement parent,string value,int size=13,bool bold=false)
            {
                var label=Inscription(parent,value,size,bold);
                label.style.marginLeft=label.style.marginRight=label.style.marginTop=label.style.marginBottom=0;
                label.style.whiteSpace=WhiteSpace.Normal;
                label.style.unityTextAlign=TextAnchor.MiddleCenter;
                label.pickingMode=PickingMode.Ignore;
                return label;
            }
            Button Link(VisualElement parent,string label,Action click)
            {
                var b=new Button(click){text=label};
                parent.Add(b);Enamel(b);
                b.style.minHeight=26;b.style.fontSize=13;
                b.style.whiteSpace=WhiteSpace.Normal;
                b.style.paddingLeft=b.style.paddingRight=3;
                b.style.marginLeft=b.style.marginRight=1;
                return b;
            }
            VisualElement Line(VisualElement parent,int height=0)
            {
                var row=WelcomeLine(parent,null);
                if(height>0)row.style.height=height;
                row.style.alignItems=Align.Center;
                return row;
            }
            VisualElement Strip(VisualElement parent,string heading,string icon)
            {
                var line=Line(parent,29);
                line.style.marginTop=6;line.style.paddingLeft=6;
                line.style.backgroundImage=Lacquer();
                Art(line,icon,17,17).style.marginRight=6;
                Copy(line,heading,14,true);
                return line;
            }
            bool Fold(VisualElement parent,string heading,string icon,string sub="")
            {
                var row=Strip(parent,(folded.Contains(heading)?"›  ":"⌄  ")+heading,icon);
                var note=Copy(row,sub,11);
                note.style.flexGrow=1;note.style.unityTextAlign=TextAnchor.MiddleRight;
                note.style.marginRight=6;
                row.RegisterCallback<ClickEvent>(_=>{if(!folded.Add(heading))folded.Remove(heading);Draw();});
                return !folded.Contains(heading);
            }
            var banner=Line(panel);
            banner.style.flexWrap=Wrap.Wrap;
            void Metric(string icon,string title,string value,string tip)
            {
                var cell=Line(banner,40);
                cell.style.width=Length.Percent(49);
                cell.style.marginRight=Length.Percent(1);
                cell.style.marginBottom=6;
                cell.style.justifyContent=Justify.Center;
                cell.style.backgroundImage=Lacquer();
                Edge(cell,Slate,2);
                cell.tooltip=tip;
                Art(cell,icon,22,22).style.marginRight=5;
                Copy(cell,title,15).style.marginRight=5;
                Copy(cell,value,16,true);
            }
            int famines=(int)food["ownFamine"];
            Metric("ui-ic-people","Population",Heads(totals["people"]),"Everyone living in your states");
            Metric("ui-ic-level",(string)report["standard"],"("+N(report["living"])+")","Standard of living, weighted by population");
            Metric("ui-ic-worker","Jobless",Heads(totals["jobless"]),"People without work. People working family plots count as working.");
            Metric("g-"+report["staple"],famines==0?"Fed":"Fed, "+famines+" in famine",Rate(totals["fed"]),"Share of food needs met");
            Metric("ui-ic-book","Literacy",Rate(totals["lit"]),"Share of people who can read");
            Metric("ui-rail-building","In cities",Rate(totals["city"]),"Share of people living in cities");
            var tabs=Line(panel,32);
            var response=Text(panel,"",14,true);
            response.style.display=DisplayStyle.None;
            var body=new VisualElement();panel.Add(body);body.style.marginTop=7;
            void Order(string kind,JObject args,string notice)
            {
                response.style.display=DisplayStyle.Flex;
                try{
                    session.Issue(new JObject{["kind"]=kind,["nation"]=view["nation"],["args"]=args});
                    response.text=notice+" queued for settlement.";
                    panel.scrollOffset=Vector2.zero;
                }catch(Exception e){response.text=e.Message;}
            }
            void Relief(VisualElement parent,string id)
            {
                if(!ids.Contains(id))return;
                if((double?)report["rows"].First(x=>(string)x["id"]==id)["famine"]["share"]>0 && (string)report["staple"]!=null)
                    Link(parent,"Guarantee "+report["staple"],()=>Order("override",new JObject{["kind"]="guarantee",["state"]=id,["good"]=report["staple"]},"Supply guarantee"));
                Link(parent,"Quarantine ports",()=>Order("quarantine",new JObject{["on"]=true},"Port quarantine"));
                Link(parent,"Lift quarantine",()=>Order("quarantine",new JObject{["on"]=false},"End of quarantine"));
                Link(parent,"Build tenements",()=>Plan("tenements"));
                Link(parent,"Health system",()=>Open("laws"));
            }
            void Overview()
            {
                var strata=report["strata"] as JArray;
                if(strata==null){Text(body,"People by profession: not yet");return;}
                var cards=Line(body);
                cards.style.alignItems=Align.Stretch;
                foreach(var group in strata)
                {
                    string id=(string)group["id"];
                    var card=new VisualElement();
                    cards.Add(card);
                    card.style.flexGrow=1;card.style.flexBasis=0;card.style.minWidth=0;
                    card.style.paddingLeft=card.style.paddingRight=4;
                    card.style.paddingBottom=7;
                    card.style.marginRight=3;
                    card.style.backgroundImage=Lacquer();
                    Edge(card,opened.Contains(id)?BarGold:Brass,1.5f);
                    card.focusable=true;
                    card.tooltip=group["name"]+" strata · click to show or hide professions";
                    void Toggle(){if(!opened.Add(id))opened.Remove(id);Draw();}
                    card.RegisterCallback<ClickEvent>(e=>{
                        for(var target=e.target as VisualElement;target!=null&&target!=card;target=target.parent)
                            if(target is Button||target.ClassListContains("tax-link"))return;
                        Toggle();
                    });
                    card.RegisterCallback<NavigationSubmitEvent>(e=>{if(e.target==card)Toggle();});
                    var line=Line(card,35);line.style.justifyContent=Justify.Center;
                    Art(line,id=="middle"?"ui-ic-book":"ui-ic-"+group["icon"],19,19);
                    Copy(line," "+group["name"]+" Strata",13).style.color=BarGold;
                    Copy(card,Heads(group["people"]),21,true).style.height=29;
                    var portrait=new VisualElement();
                    card.Add(portrait);portrait.style.height=152;portrait.style.overflow=Overflow.Hidden;
                    var face=Art(portrait,id=="lower"?"pt-grange":id=="middle"?"pt-reform_clubs":"pt-squires",125,152);
                    face.style.width=Length.Percent(100);
                    face.scaleMode=ScaleMode.ScaleAndCrop;
                    var living=Line(portrait,25);living.style.position=Position.Absolute;
                    living.style.bottom=living.style.left=living.style.right=0;
                    living.style.backgroundColor=new Color(0,0,0,.72f);
                    living.style.justifyContent=Justify.Center;
                    living.tooltip="Food needs met "+Rate(group["fed"]);
                    Art(living,"ui-ic-level",15,15);
                    Copy(living," "+group["standard"]+" ("+N(group["living"])+")",12);
                    if(!(group["books"] is JObject books)){Copy(card,"Income and spending: after the first week");continue;}
                    var income=Line(card,39);income.style.justifyContent=Justify.Center;
                    Art(income,"ui-ic-coin",23,23);
                    Copy(income,Money(books["income"]),15,true);
                    Copy(income," Income",13);
                    double amount=(double)books["income"],tax=0;
                    income.tooltip="Weekly income · "+Money(amount*52/Math.Max(.001,(double)group["people"]*1000))+" per person a year";
                    var taxes=new VisualElement();card.Add(taxes);taxes.AddToClassList("tax-link");
                    taxes.RegisterCallback<ClickEvent>(e=>{e.StopPropagation();Open("budget");});
                    taxes.tooltip="Open the budget to change taxes";
                    foreach(var (key,name) in new[]{("income","Income Taxes"),("head","Poll Taxes"),("land","Land Taxes"),("duty","Consumption Taxes")})
                    {
                        double paid=(double?)books["tax"][key]??0;
                        if(paid<=0)continue;
                        tax+=paid;
                        var row=Line(taxes);
                        var t=Copy(row,name,12);t.style.color=BarRed;t.style.flexGrow=1;t.style.flexShrink=1;t.style.unityTextAlign=TextAnchor.MiddleLeft;
                        Copy(row,Share(paid/Math.Max(1e-9,amount)),12,true);
                    }
                    if(tax==0)Copy(taxes,"No Taxes",13).style.color=BarRed;
                    double spend=(double)books["spend"];
                    double excess=amount>0?(amount-spend-tax)/amount:double.NaN;
                    Copy(card,Share(amount>0?spend/amount:double.NaN)+" Needs",13).style.marginTop=8;
                    var extra=Copy(card,(excess>=0?"+":"")+Share(excess)+" Excess",13);
                    extra.style.color=excess<0?BarRed:BarGreen;
                    extra.style.marginBottom=8;
                    if(!books["goods"].Any())Copy(card,"Bought nothing this week");
                    foreach(var item in books["goods"])
                    {
                        string key=(string)item["id"];
                        bool good=(string)item["kind"]=="good";
                        var purchase=good?(VisualElement)Link(card,"",()=>Navigate("good",key)):Line(card);
                        purchase.style.flexDirection=FlexDirection.Row;
                        purchase.style.alignItems=Align.Center;purchase.style.height=31;
                        purchase.style.marginBottom=3;
                        purchase.style.paddingLeft=purchase.style.paddingRight=2;
                        Art(purchase,good?"g-"+key:"ui-ic-wagon",24,24);
                        double? price=(double?)item["px"];
                        double diff=Math.Floor(((price??1)-1)*100+.5);
                        var change=Copy(purchase,!price.HasValue?"—":diff==0?"-0%":diff.ToString("+0;-0")+"%",12,true);
                        change.style.color=diff>0?BarRed:diff<0?BarBlue:Paper;
                        change.style.flexGrow=1;
                        var share=Share(amount>0?(double)item["cost"]/amount:double.NaN);
                        Copy(purchase,share,12);
                        purchase.tooltip=item["name"]+" · "+Money(item["cost"])+" a week, "+share+" of income";
                    }
                }
                foreach(var group in strata.Where(x=>opened.Contains((string)x["id"])))
                {
                    Strip(body,(string)group["name"],"ui-ic-"+group["icon"]);
                    foreach(var p in group["profs"])
                    {
                        var row=Line(body,28);
                        Link(row,(string)p["name"],()=>Open("workforce","profession:"+p["id"])).style.flexGrow=1;
                        Copy(row,Heads(p["heads"])).style.width=100;
                        Copy(row,Money(p["wage"])).style.width=100;
                    }
                }
                var census=Link(body,"Census Data",()=>{tab=2;Draw();panel.scrollOffset=Vector2.zero;});
                census.style.height=43;census.style.fontSize=18;census.style.marginTop=7;
            }
            void Charts()
            {
                if(Fold(body,"Births and deaths","ui-population","per 1,000 a year"))
                {
                    var nat=report["nat"] as JObject;
                    bool empty=nat==null||((double?)nat["births"]==0&&(double?)nat["deaths"]==0);
                    var metrics=Line(body);metrics.style.flexWrap=Wrap.Wrap;
                    foreach(var (key,title,ic) in new[]{("natural","Growth","people"),("births","Births","people"),("deaths","Deaths","cross"),("net","Movement","migration")})
                    {
                        var cell=Line(metrics,25);cell.style.width=Length.Percent(50);
                        Art(cell,"ui-ic-"+ic,15,15);
                        Copy(cell,title).style.flexGrow=1;
                        Copy(cell,empty?"—":N(nat[key],key=="natural"||key=="net"?"+0.0;-0.0;0.0":"0.0")+"‰",13,true);
                        if(!empty&&key=="natural")BarAction(cell,"Explain growth",()=>Navigate("drawer","vital:"+report["nid"]+":natural"));
                    }
                }
                foreach(var (field,title,icon) in new[]{("byProfession","People by profession","ui-ic-worker"),("byState","People by state","ui-nav-state")})
                {
                    if(!Fold(body,title,icon))continue;
                    Copy(body,title+"   "+Heads(totals["people"]),14,true).style.unityTextAlign=TextAnchor.MiddleLeft;
                    var chart=new VisualElement();body.Add(chart);
                    chart.style.height=170;chart.style.marginTop=5;
                    foreach(var r in report[field].OrderBy(x=>x["id"]==null))
                    {
                        string id=(string)r["id"];
                        var tile=new VisualElement();chart.Add(tile);
                        tile.style.position=Position.Absolute;
                        tile.style.left=Length.Percent((float)r["x"]/4);
                        tile.style.top=(float)r["y"];
                        tile.style.width=Length.Percent(Math.Max(0,(float)r["w"]-1.5f)/4);
                        tile.style.height=Math.Max(0,(float)r["h"]-1.5f);
                        ColorUtility.TryParseHtmlString((string)r["color"],out var tint);
                        tile.style.backgroundColor=tint;tile.style.overflow=Overflow.Hidden;
                        var share=Rate((double)r["value"]/(double)totals["people"]);
                        tile.tooltip=r["label"]+" · "+Heads(r["value"])+" · "+share;
                        if((double)r["w"]>54&&(double)r["h"]>30)
                        {
                            var txt=BarText(tile," "+r["label"]+"\n "+share,12,Dark);
                            txt.style.whiteSpace=WhiteSpace.Normal;
                        }
                        var legend=Line(body,20);
                        var swatch=new VisualElement();legend.Add(swatch);
                        swatch.style.width=swatch.style.height=11;swatch.style.backgroundColor=tint;
                        if(id!=null)Art(legend,icon,15,15);
                        var label=Copy(legend,(string)r["label"]);
                        label.style.unityTextAlign=TextAnchor.MiddleLeft;label.style.flexGrow=1;
                        if(id!=null)
                        {
                            label.style.color=BarBlue;
                            BarAction(legend,(string)r["label"],()=>{if(field=="byState")Navigate("state",id);else Open("workforce","profession:"+id);});
                        }
                        Copy(legend,share,12,true).style.width=55;
                        Copy(legend,Heads(r["value"])).style.width=66;
                    }
                }
                Link(body,"Laws: housing and migration",()=>Open("laws"));
            }
            void States()
            {
                if(!Fold(body,"Your states","ui-nav-state",report["rows"].Count()+" states"))return;
                var fields=new[]{("name","State"),("people","People"),("living","Living"),("fed","Fed"),("jobless","Jobless")};
                var headings=Line(body,28);
                foreach(var (key,title) in fields)
                {
                    var slot=Line(headings);slot.style.justifyContent=Justify.Center;
                    slot.style.width=Length.Percent(key=="name"?30:17.5f);
                    Art(slot,key switch{"name"=>"ui-nav-state","people"=>"ui-ic-people","living"=>"ui-ic-level","fed"=>"g-grain",_=>"ui-ic-worker"},13,13);
                    var col=Copy(slot,title+(sort==key?(desc?" −":" +"):""),12);
                    col.pickingMode=PickingMode.Position;
                    BarAction(slot,"Sort by "+title,()=>{desc=sort==key?!desc:key!="name";sort=key;Draw();});
                }
                var sorted=report["rows"].AsEnumerable();
                if(sort!=null)sorted=desc?sorted.OrderByDescending(x=>x[sort]):sorted.OrderBy(x=>x[sort]);
                foreach(var row in sorted)
                {
                    string id=(string)row["id"];
                    var line=Line(body);
                    line.style.minHeight=31;line.style.marginBottom=2;
                    line.style.backgroundImage=Lacquer();
                    var name=Line(line);name.style.width=Length.Percent(30);
                    Copy(name,opened.Contains(id)?" − ":" › ",15,true).style.color=BarGold;
                    Art(name,"ui-nav-state",16,16);
                    var state=Copy(name,(string)row["name"],13,true);
                    state.style.flexShrink=1;
                    state.pickingMode=PickingMode.Position;
                    BarAction(state,"Open "+row["name"],()=>Navigate("state",id,2));
                    foreach(var (key,title) in fields.Skip(1))
                    {
                        string value=key=="living"?N(row[key]):key=="people"||key=="jobless"?Heads(row[key]):Rate(row[key]);
                        var cell=Copy(line,value,13);
                        cell.style.width=Length.Percent(17.5f);
                        if(key=="fed"&&(double?)row["famine"]["share"]>0)cell.style.color=BarRed;
                        if(key=="living"||key=="jobless"){
                            cell.pickingMode=PickingMode.Position;
                            BarAction(cell,"Explain "+title,()=>Navigate("drawer",(key=="living"?"needs:":"jobless:")+id));
                        }
                    }
                    line.RegisterCallback<ClickEvent>(_=>{if(!opened.Add(id))opened.Remove(id);Draw();});
                    if(!opened.Contains(id))continue;
                    var facts=Line(body);facts.style.flexWrap=Wrap.Wrap;
                    foreach(var (key,title) in new[]{("literacy","Literacy"),("city","In cities"),("disease","Disease"),("fed","Fed")})
                    {
                        var fact=Copy(facts,title+"   "+Rate(row[key]));
                        fact.style.width=Length.Percent(50);
                        if(key!="city"){fact.pickingMode=PickingMode.Position;BarAction(fact,"Explain "+title,()=>Navigate("drawer",key+":"+id));}
                    }
                    var stack=Line(body,12);
                    foreach(var prof in row["profs"] as JArray??new JArray())
                    {
                        if((double)prof["heads"]<=0)continue;
                        var bit=new VisualElement();stack.Add(bit);
                        bit.style.width=Length.Percent(100*(float)prof["heads"]/(float)row["people"]);
                        bit.style.height=9;
                        ColorUtility.TryParseHtmlString((string)report["palette"][(int)prof["p"]],out var tint);
                        bit.style.backgroundColor=tint;
                        bit.tooltip=prof["name"]+" "+Heads(prof["heads"]);
                    }
                    Copy(body,string.Join("   ",row["profs"].Where(p=>(double)p["heads"]>0).OrderByDescending(p=>(double)p["heads"]).Take(4).Select(p=>p["name"]+" "+Heads(p["heads"]))));
                    Copy(body,$"On plots {Heads(row["onPlot"])}    Housing {Heads(row["housing"])}    Rent {Money(row["rent"])}");
                    Copy(body,$"Births a month {Heads(row["births"])}    Deaths a month {Heads(row["deaths"])}");
                    Copy(body,$"Moved in {Heads(row["migIn"])}    Moved out {Heads(row["migOut"])}"+((bool?)row["outCapped"]==true?" capped":""));
                    var links=Row(body);
                    Link(links,"See workers",()=>Open("workforce",id));
                    if((double?)row["famine"]["share"]>0||(bool?)row["famine"]["famine"]==true)
                        Link(links,"Food Security: causes and relief",()=>{tab=3;Draw();});
                    Relief(links,id);
                }
            }
            void Food()
            {
                var filter=food["filter"];
                var nations=food["nations"].Where(x=>(int)x["n"]!=(int)food["me"]).ToArray();
                var scopes=new[]{"own","all"}.Concat(nations.Select(x=>x["n"].ToString())).ToList();
                string scope=(string)filter["country"];
                string Qty(double a)=>a<.05?a==0?"0":"<0.1":a<10?a.ToString("0.0"):a<10000?a.ToString("N0"):a<1e6?(a/1000).ToString(a<1e5?"0.0":"0")+"k":(a/1e6).ToString(a<1e7?"0.0":"0")+"M";
                bool famine=food["famineNames"].Any();
                var notice=WelcomeLine(body,famine?"ui-ic-warning":"ui-ic-check",26);
                notice.style.minHeight=54;notice.style.marginTop=7;
                notice.style.paddingLeft=12;notice.style.backgroundImage=Lacquer(true);
                notice.style.borderLeftWidth=4;notice.style.borderLeftColor=famine?BarRed:BarGold;
                var title=Copy(notice,famine?"Famine in "+string.Join(", ",food["famineNames"].Values<string>()):"No Ongoing Famines",21,true);
                title.style.flexShrink=1;title.style.flexGrow=1;
                Art(notice,"ui-ic-info",16,16);
                notice.tooltip="A famine is declared when at least 35% of people in a state are starving and at least 15% are severely starving.";
                Strip(body,"STAPLE FOOD POP NEED","g-"+report["staple"]);
                var tools=Line(body,36);
                var own=(string)food["nations"].FirstOrDefault(x=>(int)x["n"]==(int)food["me"])?["name"]??"Your nation";
                Art(tools,"ui-population",15,15);
                var country=new DropdownField(new[]{own,"All Countries"}.Concat(nations.Select(x=>(string)x["name"])).ToList(),Math.Max(0,scopes.IndexOf(scope)));
                country.style.width=Length.Percent(51);tools.Add(country);
                country.RegisterValueChangedCallback(_=>FoodScope(scopes[country.index]));
                var places=food["pool"].ToArray();
                Art(tools,"ui-nav-state",15,15);
                var state=new DropdownField(new[]{"All States"}.Concat(places.Select(x=>(string)x["name"])).ToList(),1+Array.FindIndex(places,x=>(string)x["id"]==(string)filter["state"]));
                tools.Add(state);state.style.width=Length.Percent(37);
                foreach(var pick in new[]{country,state}){pick.style.fontSize=13;pick.style.height=32;pick.style.paddingTop=pick.style.paddingBottom=0;}
                state.RegisterValueChangedCallback(_=>FoodScope(scope,state.index==0?null:(string)places[state.index-1]["id"]));
                Copy(body,"Staple Food consists of the following substitutable goods",12).style.unityTextAlign=TextAnchor.MiddleLeft;
                var head=Line(body,27);
                float[] widths={23,18,19,16,12,12};
                int c=0;
                foreach(string name in new[]{"Good","Avg price","Shortage","Balance","Sell","Buy"})
                    Copy(head,name,11,true).style.width=Length.Percent(widths[c++]);
                double peak=Math.Max(.00001,food["rows"].Select(g=>Math.Abs((double)g["balance"])).DefaultIfEmpty().Max());
                foreach(var good in food["rows"])
                {
                    string id=(string)good["id"];
                    var line=Line(body);line.style.minHeight=36;
                    line.style.backgroundImage=Lacquer();line.style.marginBottom=1;
                    var label=Line(line);label.style.width=Length.Percent(widths[0]);
                    Art(label,"g-"+id,19,19);
                    Copy(label,(string)good["name"],12,true).style.flexShrink=1;
                    BarAction(line,"Open "+good["name"],()=>Navigate("good",id));
                    Copy(line,Money(good["price"]),13).style.width=Length.Percent(widths[1]);
                    var shortage=Copy(line,(bool)good["short"]?"Shortage":(bool)good["priced"]?"Priced out":"No Shortage");
                    shortage.style.width=Length.Percent(widths[2]);
                    if((bool)good["short"])shortage.style.color=BarRed;
                    double balance=(double)good["balance"];
                    var meter=new VisualElement();line.Add(meter);meter.style.width=Length.Percent(widths[3]);
                    var colour=balance<0?BarRed:BarGreen;
                    Copy(meter,(balance<0?"▼ ":balance>0?"▲ ":"")+Qty(Math.Abs(balance)),12).style.color=balance==0?Paper:colour;
                    var rail=new VisualElement();meter.Add(rail);rail.style.height=4;rail.style.backgroundColor=Dark;
                    var fill=new VisualElement();rail.Add(fill);
                    float width=(float)(Math.Abs(balance)*50/peak);
                    fill.style.marginLeft=Length.Percent(balance>=0?50:50-width);fill.style.width=Length.Percent(width);
                    fill.style.height=4;fill.style.backgroundColor=colour;
                    Copy(line,Qty((double)good["sell"]),12).style.width=Length.Percent(widths[4]);
                    Copy(line,Qty((double)good["buy"]),12).style.width=Length.Percent(widths[5]);
                }
                Copy(body,"Goods contribution to the Staple Food need",14,true).style.marginTop=11;
                var mix=Line(body,35);
                if(!(bool)food["haveBought"])Copy(mix,"Nothing bought yet.");
                foreach(var item in food["contribution"].Where(x=>(double)x["share"]>0))
                {
                    var part=Line(mix,34);part.style.justifyContent=Justify.Center;
                    part.style.flexBasis=0;part.style.minWidth=22;part.style.flexGrow=(float)item["share"]*100;
                    part.style.backgroundImage=Lacquer();part.style.overflow=Overflow.Hidden;
                    Edge(part,Dark,.5f);
                    Art(part,"g-"+item["id"],20,20);
                    part.tooltip=item["name"]+" · "+Rate(item["share"])+" of the staple need · "+Qty((double)item["qty"])+" bought last week";
                }
                var pair=Line(body);pair.style.alignItems=Align.FlexStart;
                var harvest=new VisualElement();pair.Add(harvest);harvest.style.width=Length.Percent(49);
                Copy(harvest,"Harvest Conditions",14,true).style.marginTop=10;
                if(!food["harvest"].Any())Copy(harvest,"None");
                foreach(var h in food["harvest"])
                {
                    var item=WelcomeLine(harvest,"ui-ic-"+h["icon"],16);
                    item.style.backgroundImage=Lacquer();
                    item.tooltip=h["states"]+" states";
                    Copy(item,(string)h["name"]).style.flexGrow=1;
                    var down=(double)h["intensity"]<0;
                    Copy(item,(down?"▼ ":"▲ ")+Math.Abs((double)h["intensity"]).ToString("0")+"%").style.color=down?BarRed:BarGreen;
                }
                var hunger=new VisualElement();pair.Add(hunger);hunger.style.width=Length.Percent(51);
                Copy(hunger,"Starvation",14,true).style.marginTop=10;
                var ring=new VisualElement();hunger.Add(ring);
                ring.style.width=ring.style.height=94;ring.style.alignSelf=Align.Center;
                var d=food["donut"];
                var segments=new[]{("none","No starvation",BarGreen),("mild","Mild starvation",BarGold),("severe","Severe starvation",BarRed)};
                ring.generateVisualContent+=ctx=>{
                    var pen=ctx.painter2D;pen.lineWidth=14;float start=-90;
                    foreach(var (key,_,color) in segments)
                    {
                        if((double)d[key]<=0)continue;
                        var end=start+360*(float)d[key]/(float)d["people"];
                        pen.BeginPath();pen.strokeColor=color;
                        pen.Arc(new Vector2(47,47),38,Angle.Degrees(start),Angle.Degrees(end));pen.Stroke();start=end;
                    }
                };
                foreach(var (key,name,color) in segments)
                {
                    var entry=Line(hunger);
                    Copy(entry,name,11).style.color=color;
                    Copy(entry,Heads(d[key]),11,true).style.flexGrow=1;
                    Copy(entry,(double)d["people"]>0?Rate((double)d[key]/(double)d["people"]):"—",11);
                }
                foreach(var x in food["starving"])
                {
                    string id=(string)x["id"];
                    Link(body,$"{x["name"]}    {Rate(x["starve"])} starving    {Rate(x["severe"])} severely"+((int)x["famine"]>0?"    Famine":""),()=>FoodScope(scope,id));
                }
                if(food["targetTriage"] is JObject triage)
                {
                    Strip(body,"What you can do in "+triage["name"],"ui-ic-crane");
                    Text(body,(string)triage["text"],14);
                    foreach(var action in new[]{triage["best"]}.Concat(triage["also"] as JArray??new JArray()).OfType<JObject>())
                    {
                        var label=(string)action["label"]??(string)action["kind"];
                        if(action["cmd"] is JObject cmd && cmd["args"] is JObject args)
                            Link(body,label,()=>Order((string)cmd["kind"],args,label));
                        else Text(body,label,14,true);
                        Text(body,$"{action["note"]}    {action["cost"]}    {action["time"]}    {action["side"]}",14);
                    }
                    foreach(var note in triage["notes"] as JArray??new JArray()) Text(body,(string)note,13);
                    Link(body,"Why?",()=>Navigate("drawer","fed:"+triage["state"]));
                }
                else
                {
                    Strip(body,"What you can do","ui-ic-check");
                    Copy(body,(string)food["target"]!=null?"Nothing to do: this state is not short of food that an order of yours can fix.":"Nothing to do: none of your states is starving.");
                }
            }
            void Draw()
            {
                tabs.Clear();body.Clear();
                var labels=new[]{"Overview","Charts","States","Food Security"+((int)food["ownFamine"]>0?" "+food["ownFamine"]:"")};
                for(int i=0;i<labels.Length;i++)
                {
                    int index=i;
                    var button=Link(tabs,labels[i],()=>{tab=index;Draw();panel.scrollOffset=Vector2.zero;});
                    button.style.flexGrow=1;button.style.flexBasis=0;
                    button.style.height=31;button.style.fontSize=13;
                    if(i==tab){Edge(button,BarGold,1);button.style.unityFontStyleAndWeight=FontStyle.Bold;}
                }
                switch(tab){case 0:Overview();break;case 1:Charts();break;case 2:States();break;case 3:Food();break;}
                Decorate(body);
            }
            Draw();
        }
    }
}
