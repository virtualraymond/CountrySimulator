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
            string sort="people",stratum=null;
            bool desc=true;
            string N(JToken x,string format="N1",double scale=1) => (double?)x is double d ? (d*scale).ToString(format) : "—";
            string Heads(JToken x)=>N(x,"N0",1000);
            string Rate(JToken x)=>N(x,"P1");
            Button Link(VisualElement parent,string label,Action click)
            {
                var b=Control(parent,label,click);
                Enamel(b);
                b.style.height=27;b.style.fontSize=14;
                b.style.paddingLeft=b.style.paddingRight=9;
                return b;
            }
            VisualElement Strip(VisualElement parent,string heading,string icon)
            {
                var line=WelcomeLine(parent,icon,21);
                line.style.marginTop=7;
                line.style.paddingLeft=6;
                line.style.height=32;
                line.style.backgroundImage=Lacquer();
                Edge(line,Brass);
                BarText(line,heading,16,Paper).style.flexGrow=1;
                return line;
            }
            void Measure(VisualElement parent,string name,string amount,double value,Color colour)
            {
                var row=WelcomeLine(parent,null);
                row.style.height=26;
                BarText(row,name,13,Paper).style.width=163;
                var rail=new VisualElement();
                rail.style.flexGrow=1;rail.style.height=9;
                rail.style.backgroundColor=Slate;
                row.Add(rail);
                var fill=new VisualElement();
                fill.style.width=Length.Percent(Mathf.Clamp01((float)value)*100);
                fill.style.height=9;fill.style.backgroundColor=colour;rail.Add(fill);
                BarText(row,"   "+amount,14,Paper).style.width=118;
            }
            var banner=WelcomeLine(panel,null);
            void Metric(string icon,string title,string value)
            {
                var cell=WelcomeLine(banner,icon,32);
                cell.style.flexGrow=1;cell.style.paddingLeft=10;
                cell.style.backgroundImage=Lacquer(true);
                Edge(cell,Brass);
                var words=new VisualElement();cell.Add(words);
                BarText(words,title,13,Paper);
                BarText(words,value,20,BarGold);
            }
            Metric("ui-population","Population",Heads(totals["people"]));
            Metric("ui-ic-coin","Standard of living",N(report["living"]));
            Metric("ui-literacy","Literacy",Rate(totals["lit"]));
            Metric("g-"+report["staple"],"Food needs met",Rate(totals["fed"]));
            Metric("ui-ic-worker","Unemployment",Rate(view["unemployment"]));
            var tabs=Row(panel);
            var response=Text(panel,"",14,true);
            response.style.display=DisplayStyle.None;
            var body=new VisualElement();panel.Add(body);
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
                if(strata==null){Text(body,"No household records yet.");return;}
                var title=Strip(body,"Standard of living by stratum","ui-ic-coin");
                Link(title,"Workforce",()=>Open("workforce"));
                var cards=WelcomeLine(body,null);
                cards.style.alignItems=Align.Stretch;
                foreach(var group in strata)
                {
                    string id=(string)group["id"];
                    var card=new VisualElement();
                    cards.Add(card);
                    card.style.flexGrow=1;card.style.flexBasis=0;
                    card.style.paddingLeft=card.style.paddingRight=10;
                    card.style.paddingBottom=10;
                    card.style.backgroundImage=Lacquer(true);
                    Edge(card,stratum==id?BarGold:Brass);
                    var line=WelcomeLine(card,id=="lower"?"pt-grange":id=="middle"?"pt-reform_clubs":"pt-squires",72);
                    var words=new VisualElement();line.Add(words);
                    BarText(words,group["name"]+" strata",18,BarGold);
                    BarText(words,Heads(group["people"])+" people",14,Paper);
                    BarText(words,N(group["living"])+"   "+group["standard"],15,Paper);
                    Measure(card,"Food needs met",Rate(group["fed"]),(double?)group["fed"]??0,BarGreen);
                    foreach(var profession in group["profs"])
                    {
                        var row=WelcomeLine(card,"pf-"+profession["id"],17);
                        BarText(row,(string)profession["name"],13,Paper).style.flexGrow=1;
                        BarText(row,Heads(profession["heads"]),13,BarGold);
                    }
                    Link(card,stratum==id?"Close accounts":"Household accounts",()=>{stratum=stratum==id?null:id;Draw();});
                }
                foreach(var group in strata.Where(x=>(string)x["id"]==stratum))
                {
                    var books=group["books"];
                    if(!(books is JObject)){Text(body,"Accounts are available after the first weekly report.");continue;}
                    Strip(body,$"{group["name"]} strata    ·    Income £{N(books["income"])}    ·    Spending £{N(books["spend"])}","ui-ic-coin");
                    var taxes=books["tax"];
                    Text(body,$"Head tax £{N(taxes["head"])}    Land £{N(taxes["land"])}    Duty £{N(taxes["duty"])}    Income tax £{N(taxes["income"])}",14);
                    foreach(var good in books["goods"])
                    {
                        var row=WelcomeLine(body,"g-"+good["id"],20);
                        BarText(row,(string)good["name"],14,Paper).style.width=180;
                        BarText(row,"£"+N(good["cost"])+"    ·    Price £"+N(good["px"],"N2"),14,BarGold);
                    }
                }
                Strip(body,"Population by profession","ui-ic-worker");
                foreach(var prof in strata.SelectMany(x=>x["profs"]).OrderByDescending(x=>(double)x["heads"]))
                    Measure(body,(string)prof["name"],Heads(prof["heads"]),(double)prof["heads"]/Math.Max(.00001,(double?)totals["people"]??0),BarBlue);
            }
            void Charts()
            {
                Strip(body,"Births and deaths   ·   per 1,000 people a year","ui-ic-calendar");
                var nat=report["nat"];
                if(!(nat is JObject)){Text(body,"No population changes recorded yet.");return;}
                var metrics=new[]{("births","Births"),("deaths","Deaths"),("natural","Natural growth"),("net","Net migration")};
                double peak=Math.Max(1,metrics.Max(x=>Math.Abs((double?)nat[x.Item1]??0)));
                foreach(var (field,label) in metrics)
                {
                    double value=(double?)nat[field]??0;
                    Measure(body,label,N(nat[field]),Math.Abs(value)/peak,field=="deaths"||value<0?BarRed:BarGreen);
                }
                Strip(body,"Age and settlement","ui-population");
                if(nat["ages"] is JArray ages)
                    for(int i=0;i<3;i++)Measure(body,new[]{"Children","Working age","Elderly"}[i],Rate(ages[i]),(double)ages[i],BarBlue);
                Measure(body,"Urban population",Rate(nat["city"]),(double?)nat["city"]??0,BarGold);
                Measure(body,"Slum share of cities",Rate(nat["slum"]),(double?)nat["slum"]??0,BarRed);
                Strip(body,"Literacy by state","ui-literacy");
                foreach(var row in report["rows"].OrderByDescending(x=>(double?)x["literacy"]))
                    Measure(body,(string)row["name"],Rate(row["literacy"]),(double?)row["literacy"]??0,BarBlue);
            }
            void States()
            {
                var fields=new[]{("name","State"),("people","Population"),("living","Living"),("fed","Fed"),("literacy","Literacy"),("jobless","Jobless"),("unrest","Unrest")};
                var headings=WelcomeLine(body,null);
                foreach(var (key,title) in fields)
                {
                    var button=Link(headings,title+(sort==key?(desc?" −":" +"):""),()=>{
                        desc=sort==key?!desc:key!="name";sort=key;Draw();
                    });
                    button.style.width=key=="name"?240:130;
                }
                var sorted=report["rows"].OrderBy(x=>x[sort]);
                foreach(var row in desc?sorted.Reverse():sorted.AsEnumerable())
                {
                    string id=(string)row["id"];
                    var line=WelcomeLine(body,null);
                    line.style.backgroundImage=Lacquer(true);
                    var name=Link(line,(expanded==id?"− ":"+ ")+row["name"],()=>{expanded=expanded==id?null:id;Draw();});
                    name.style.width=240;
                    foreach(var (key,title) in fields.Skip(1))
                    {
                        string value=key=="living"?N(row[key]):key=="people"||key=="jobless"?Heads(row[key]):Rate(row[key]);
                        var cell=BarText(line,value,14,key=="fed"&&(double?)row["famine"]["share"]>0?BarRed:Paper);
                        cell.style.width=136;cell.style.unityTextAlign=TextAnchor.MiddleCenter;
                    }
                    if(expanded!=id)continue;
                    var links=Row(body);
                    Link(links,"State",()=>Navigate("state",id));
                    Link(links,"Workers",()=>Open("workforce",id));
                    Link(links,"Local markets",()=>Open("markets",id));
                    Link(links,"Local buildings",()=>Open("buildings",id));
                    Link(links,"Construction",()=>Open("construction",id));
                    Link(links,"Food security",()=>FoodScope("own",id));
                    Text(body,$"Urban {Rate(row["city"])}    Housing {Heads(row["housing"])}    Rent £{N(row["rent"],"N2")}    Disease {Rate(row["disease"])}    On plots {Heads(row["onPlot"])}",14);
                    Text(body,$"Births {Heads(row["births"])}    Deaths {Heads(row["deaths"])}    Arrivals {Heads(row["migIn"])}    Departures {Heads(row["migOut"])}",14);
                    Relief(Row(body),id);
                    foreach(var prof in row["profs"] as JArray??new JArray())
                    {
                        var h=view["households"][Array.IndexOf(ids,id)][(int)prof["p"]];
                        if((double)h["heads"]==0&&(double)h["vacancies"]==0)continue;
                        var band=Strip(body,prof["name"]+"    ·    "+Heads(h["heads"])+" people","pf-"+prof["id"]);
                        BarText(band,$"Weekly wage £{N(h["wage"],"N2")}    Living {N(h["living"])}    Fed {Rate(h["food"])}    Cash £{N(h["cash"],"N2")}    ",14,BarGold);
                        Text(body,$"Employed {Heads(h["employed"])}    On plots {Heads(h["plots"])}    Jobless {Heads(h["unemployed"])}    Open jobs {Heads(h["vacancies"])}    Literacy {Rate(h["literacy"])}",14);
                    }
                }
            }
            void Food()
            {
                var filter=food["filter"];
                var nations=food["nations"].Where(x=>(int)x["n"]!=(int)food["me"]).ToArray();
                var scopes=new[]{"own","all"}.Concat(nations.Select(x=>x["n"].ToString())).ToList();
                string scope=(string)filter["country"];
                var tools=WelcomeLine(body,null);
                var country=new DropdownField(new[]{"My country","All countries"}.Concat(nations.Select(x=>(string)x["name"])).ToList(),Math.Max(0,scopes.IndexOf(scope)));
                country.style.width=320;tools.Add(country);
                country.RegisterValueChangedCallback(_=>FoodScope(scopes[country.index]));
                var places=food["pool"].ToArray();
                var state=new DropdownField(new[]{"All states"}.Concat(places.Select(x=>(string)x["name"])).ToList(),1+Array.FindIndex(places,x=>(string)x["id"]==(string)filter["state"]));
                tools.Add(state);state.style.width=300;
                state.RegisterValueChangedCallback(_=>FoodScope(scope,state.index==0?null:(string)places[state.index-1]["id"]));
                Link(tools,"Food markets",()=>Open("markets"));
                Link(tools,"Trade",()=>Open("trade"));
                var d=food["donut"];
                Strip(body,"Food security   ·   "+food["scopeName"],"g-"+report["staple"]);
                foreach(var (key,title,colour) in new[]{("none","Not starving",BarGreen),("mild","Starving",BarGold),("severe","Severe starvation",BarRed)})
                    Measure(body,title,Heads(d[key]),(double)d[key]/Math.Max(.00001,(double)d["people"]),colour);
                Strip(body,"Staple foods   ·   Weekly supply, demand and household purchases","ui-nav-market");
                foreach(var good in food["rows"])
                {
                    string id=(string)good["id"];
                    var line=WelcomeLine(body,"g-"+id,26);
                    var share=food["contribution"].First(x=>(string)x["id"]==id);
                    Link(line,(string)good["name"],()=>Navigate("good",id)).style.width=200;
                    BarText(line,$"£{N(good["price"],"N2")}    Sell {N(good["sell"])}    Buy {N(good["buy"])}    Balance {N(good["balance"])}    Purchased {N(share["qty"])}",14,(bool)good["short"]?BarRed:Paper);
                }
                Strip(body,"Harvest conditions","g-grain");
                if(!food["harvest"].Any())Text(body,"No active harvest conditions.",14);
                foreach(var h in food["harvest"])Text(body,$"{h["name"]}    ·    {h["states"]} states    ·    Yield {N(h["intensity"])}%",14);
                Strip(body,"States facing hunger","ui-ic-warning");
                if(!food["starving"].Any())Text(body,"No starvation recorded in these states.",14);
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
                if((string)food["target"] is string target)Relief(Row(body),target);
            }
            void Draw()
            {
                tabs.Clear();body.Clear();
                var labels=new[]{"Overview","Charts","States","Food Security"+((int)food["ownFamine"]>0?"   ·   Famine in "+food["ownFamine"]:"")};
                for(int i=0;i<labels.Length;i++)
                {
                    int index=i;
                    var button=Link(tabs,labels[i],()=>{tab=index;Draw();panel.scrollOffset=Vector2.zero;});
                    button.style.flexGrow=1;
                    if(i==tab)Edge(button,BarGold,2);
                }
                switch(tab){case 0:Overview();break;case 1:Charts();break;case 2:States();break;case 3:Food();break;}
                Decorate(body);
            }
            Draw();
        }
    }
}
