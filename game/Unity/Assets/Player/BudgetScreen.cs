using System;
using System.Linq;
using Newtonsoft.Json.Linq;
using UnityEngine;
using UnityEngine.UIElements;

namespace Ledger.Player
{
    public sealed partial class CampaignScreen
    {
        void Budget(JObject view,Action<JObject> issue,int tab=0)
        {
            var panel=Panel();
            if(!(view["fiscal"] is JObject f)||!(view["books"] is JObject books)){
                Text(panel,"The budget is unavailable for this nation.");return;
            }
            string nation=(string)view["nation"];
            bool Flag(JToken x)=>x!=null&&x.Type!=JTokenType.Null&&(bool)x;
            double tax=f["taxWeek"].Values<double>().Sum()+(double)books["levy"]+(double)books["mint"];
            double expenses=f["spendWeek"].Values<double>().Sum();
            var balance=ReportLine(panel,94);
            balance.style.justifyContent=Justify.Center;
            balance.style.backgroundImage=Painting("bg-market",true);
            balance.style.backgroundSize=new BackgroundSize(BackgroundSizeType.Cover);
            balance.style.unityBackgroundImageTintColor=new Color(.42f,.45f,.5f,1);
            Edge(balance,FineRule,1,4);
            BarAction(balance,"Weekly balance",()=>Navigate("drawer","balance:"+nation));
            var tabs=ReportLine(panel,56);
            var feedback=ReportCopy(panel,"",13,true);
            feedback.style.display=DisplayStyle.None;
            var body=new VisualElement();panel.Add(body);
            void Submit(string kind,object args)
            {
                feedback.style.display=DisplayStyle.Flex;
                try{
                    issue(new JObject{["kind"]=kind,["nation"]=nation,["args"]=JObject.FromObject(args)});
                    feedback.text="Orders queued for the next weekly settlement.";
                }catch(Exception e){feedback.text=e.Message;}
                panel.scrollOffset=Vector2.zero;
            }
            Label Amount(VisualElement parent,double amount,int dir,int size=15)
            {
                bool zero=Math.Abs(amount)<.005;
                string sign=zero?"":amount<0||dir<0?"−":dir>0?"+":"";
                var label=ReportCopy(parent,ReportMoney(Math.Abs(amount)).Replace("£","£"+sign),size);
                label.style.color=zero?(Color)new Color32(174,174,166,255):
                    sign=="−"?(Color)new Color32(251,146,123,255):sign=="+"?(Color)new Color32(152,219,152,255):BarIvory;
                return label;
            }
            Amount(balance,tax-expenses,1,39).style.color=Paper;
            void Heading(string name,double? value=null,int dir=0)
            {
                var line=ReportLine(body,39);
                line.style.marginTop=12;line.style.paddingLeft=line.style.paddingRight=10;
                line.style.backgroundImage=Lacquer();
                line.style.borderBottomWidth=2;line.style.borderBottomColor=BarGold;
                ReportCopy(line,name,18).style.flexGrow=1;
                line.ElementAt(0).style.unityTextAlign=TextAnchor.MiddleLeft;
                if(value.HasValue)Amount(line,value.Value,dir);
            }
            // The title unfolds fine controls independently of the five rate buttons.
            VisualElement Item(string name,string sub,double? amount,int dir,Action<VisualElement> draw=null,string explain=null)
            {
                var line=ReportLine(body);
                line.style.minHeight=string.IsNullOrEmpty(sub)?40:55;
                line.style.paddingLeft=9;line.style.paddingRight=5;
                line.style.borderBottomWidth=1;line.style.borderBottomColor=new Color(.9f,.84f,.7f,.13f);
                var title=new VisualElement();line.Add(title);
                title.style.flexGrow=1;title.style.flexBasis=0;title.style.minWidth=0;
                title.style.paddingTop=title.style.paddingBottom=6;
                var label=ReportCopy(title,name,16);
                label.style.color=(Color)new Color32(229,174,104,255);
                label.style.unityTextAlign=TextAnchor.MiddleLeft;
                if(!string.IsNullOrEmpty(sub)){
                    var note=ReportCopy(title,sub,12);
                    note.style.unityTextAlign=TextAnchor.MiddleLeft;
                    note.style.marginTop=2;
                }
                var mid=ReportLine(line);
                if(amount.HasValue){
                    var cell=ReportLine(line,30);
                    cell.style.width=76;cell.style.justifyContent=Justify.FlexEnd;
                    Amount(cell,amount.Value,dir,14);
                    if(explain!=null)BarAction(cell,"Explain "+name,()=>Navigate("drawer",explain));
                }
                if(draw!=null){
                    var extra=new VisualElement();body.Add(extra);
                    extra.style.backgroundColor=Slate;
                    BarAction(title,name,()=>{if(extra.childCount>0)extra.Clear();else draw(extra);});
                }
                return mid;
            }
            void Coins(VisualElement parent,double current,double max,bool locked,Action<double> set,bool spending=false)
            {
                var values=spending?new[]{.25,.5,.75,1,1.5}:new[]{.2,.4,.6,.8,1}.Select(x=>Math.Round(x*max,4)).ToArray();
                int nearest=Enumerable.Range(0,5).OrderBy(i=>Math.Abs(values[i]-current)).First();
                parent.style.backgroundColor=new Color(.035f,.045f,.055f,.95f);
                Edge(parent,Color.black,1,15);
                for(int i=0;i<5;i++){
                    double value=values[i];
                    var coin=new Button(()=>set(value));parent.Add(coin);
                    coin.style.width=coin.style.height=27;
                    coin.style.marginTop=coin.style.marginBottom=coin.style.marginLeft=coin.style.marginRight=1;
                    coin.style.paddingLeft=coin.style.paddingRight=coin.style.paddingTop=coin.style.paddingBottom=0;
                    coin.RegisterCallback<PointerEnterEvent>(_=>coin.style.backgroundColor=new Color(1,.82f,.47f,.2f));
                    coin.RegisterCallback<PointerLeaveEvent>(_=>coin.style.backgroundColor=Color.clear);
                    coin.style.backgroundImage=StyleKeyword.None;coin.style.backgroundColor=Color.clear;
                    coin.style.alignItems=Align.Center;coin.style.justifyContent=Justify.Center;
                    Edge(coin,!locked&&i==nearest?BarGold:Color.clear,2,4);
                    var image=new Image{image=RateCoin(i),pickingMode=PickingMode.Ignore};
                    image.style.width=image.style.height=24;coin.Add(image);
                    coin.tooltip=locked?"Locked":spending?ReportRate(value)+" of need":max>=1?ReportMoney(value):ReportRate(value);
                    if(locked||value>max){coin.SetEnabled(false);coin.style.opacity=.26f;}
                }
            }
            void Exact(VisualElement parent,string label,double value,double min,double max,double step,bool percent,Action<double> set)
            {
                var line=ReportLine(parent,35);
                ReportCopy(line,label,13).style.flexGrow=1;
                double scale=percent?100:1;
                var field=new DoubleField{value=Math.Round(value*scale,5)};
                field.style.width=76;field.style.fontSize=14;
                ReportLink(line,"−",()=>set(Math.Max(min,Math.Round(value-step,4)))).SetEnabled(value>min);
                line.Add(field);
                if(percent)ReportCopy(line,"%");
                ReportLink(line,"+",()=>set(Math.Min(max,Math.Round(value+step,4)))).SetEnabled(value<max);
                var apply=ReportLink(line,"Set",()=>set(field.value/scale));
                apply.tooltip=$"{min*scale:0.##} to {max*scale:0.##}";
                field.RegisterValueChangedCallback(evt=>apply.SetEnabled(evt.newValue>=min*scale&&evt.newValue<=max*scale));
            }
            void Revenue()
            {
                Heading("National Revenue",tax,1);
                string[] ids={"head","land","duty","profit","income"};
                string[] names={"Head tax","Land tax","Duties","Profit tax","Income tax"};
                for(int i=0;i<ids.Length;i++){
                    string key=ids[i];
                    bool enabled=Flag(f["on"][i]),locked=!enabled&&!Flag(f["open"][i]);
                    double rate=(double)f["rate"][i],max=i==0?1.5:i==3?.2:1;
                    string tech=new[]{"S-AD1","S-AD1","T-28","T-36","T-42"}[i];
                    void Set(double value)=>Submit("set_tax",new{tax=key,rate=value});
                    void Switch()=>Submit("set_tax_on",new{tax=key,on=!enabled});
                    string sub=!enabled?locked?"Locked":"Not collected":key switch{
                        "head"=>ReportMoney(rate)+" a head","land"=>ReportMoney(rate)+" per worker",
                        "profit"=>ReportRate(rate)+" of profits","income"=>"by band: "+string.Join(" / ",f["band"].Select(ReportRate)),_=>""
                    };
                    var mid=Item(names[i],sub,(double)f["taxWeek"][i],1,extra=>{
                        if(locked){ReportCopy(extra,"Requires "+(setup.Tables.Find("techs",tech)?["name"]??tech));return;}
                        if(enabled){
                            if(key=="income"){
                                int j=0;
                                foreach(var x in books["bands"]){
                                    string band=(string)x["band"];
                                    Exact(extra,band+" incomes",(double)f["band"][j++],(double)x["min"],(double)x["max"],.005,true,
                                        v=>Submit("set_tax",new{tax=key,band,rate=v}));
                                }
                            }else if(key=="duty"){
                                foreach(var x in books["duties"]){
                                    string good=(string)x["good"];
                                    int g=setup.Tables["goods"].IndexOf(good);
                                    if(g>=0)Exact(extra,(string)setup.Tables["goods"][g]["name"],(double)f["duty"][g],(double)x["min"],(double)x["max"],.005,true,
                                        v=>Submit("set_duty",new{good,rate=v}));
                                }
                            }else Exact(extra,"Exact rate",rate,0,max,key=="profit"?.005:.05,key=="profit",Set);
                        }
                        ReportLink(extra,enabled?"Switch off":"Switch on",Switch);
                    },$"taxrate:{nation}:{key}");
                    if(!enabled&&!locked)ReportLink(mid,"Switch on",Switch).style.width=124;
                    else if(locked||key!="duty"&&key!="income")Coins(mid,rate,max,locked,Set);
                    else if(key=="duty"){
                        foreach(var duty in books["duties"]){
                            string good=(string)duty["good"];
                            int g=setup.Tables["goods"].IndexOf(good);
                            if(g>=0&&(double)f["duty"][g]>0)Art(mid,"g-"+good,19,19).tooltip=ReportRate(f["duty"][g]);
                        }
                    }
                }
                Item("Tariffs","",(double)f["taxWeek"][5],1,e=>ReportLink(e,"Set tariffs in Trade",()=>Open("trade")));
                Item("Stamp duties and licence fees","",(double)books["levy"],1);
                Item("Minting","",(double)books["mint"],1,null,"mint:"+nation);
                if((bool?)books["levies"]?["on"]!=true)return;
                foreach(var x in books["levies"]["stamp"]){
                    string kind=(string)x["kind"];
                    bool locked=!(bool)x["open"];
                    double rate=(double)x["rate"],max=(double)x["max"];
                    void Set(double value)=>Submit("set_stamp",new{kind,rate=value});
                    string sub=locked?"Locked: needs "+((string)setup.Tables.Find("techs",(string)x["tech"])?["name"]??(string)x["tech"]).Split('[')[0]:
                        $"{rate*100:0.0}%, {ReportMoney(x["collected"])} so far";
                    var mid=Item(kind=="shares"?"Share duty":"Building duty",sub,null,1,e=>{
                        if(!locked)Exact(e,"Exact rate",rate,0,max,.005,true,Set);
                        ReportCopy(e,"Allowed  0 to "+ReportRate(max));
                    });
                    Coins(mid,rate,max,locked,Set);
                }
            }
            void Spending()
            {
                Heading("National Expenses",expenses,-1);
                ReportLink(body,"Institutions · Bureaucracy",()=>Open("laws","institutions"));
                double cap=Flag(f["forced"])?.8:(double)f["cap"];
                foreach(int i in new[]{6}.Concat(Enumerable.Range(0,books["lines"].Count()).Where(i=>i!=6))){
                    var line=books["lines"][i];
                    string name=(string)line["label"],key=(string)line["key"];
                    double paid=(double)f["spendWeek"][i],level=(double)f["level"][i];
                    string why=$"spend:{nation}:{key}";
                    if(i==6){
                        bool auto=Flag(f["worksAutoPause"]);
                        var mid=Item(name,"",paid,-1,e=>{
                            ReportLink(e,"Pause when the treasury is empty · "+(auto?"On":"Off"),()=>Submit("set_works_autopause",new{on=!auto}));
                            ReportLink(e,"Construction queue",()=>Open("construction"));
                        },why);
                        mid.style.flexDirection=FlexDirection.Column;
                        ReportLink(mid,"Pause All",()=>Submit("set_works_pause",new{paused=true}));
                        ReportLink(mid,"Resume All",()=>Submit("set_works_pause",new{paused=false}));
                    }else if(i==0||i==1||i==5||i==7){
                        void Set(double value)=>Submit("set_spending",new{line=key,level=value});
                        var mid=Item(name,ReportRate(level)+": "+line["effect"],paid,-1,
                            e=>Exact(e,"Level",level,0,cap,.1,true,Set),why);
                        Coins(mid,level,cap,false,Set,true);
                    }else if(i==8){
                        bool works=Flag(f["works"]);
                        var mid=Item(name,works?"On":"Off",paid,-1,null,why);
                        ReportLink(mid,works?"Stop programme":"Start programme",()=>Submit("set_works",new{on=!works})).SetEnabled(works||!Flag(f["forced"]));
                    }else if(i==4){
                        Item(name,"The whole weekly loss of each subsidised building",paid,-1,extra=>{
                            var levies=books["levies"];
                            if(levies?["subsidyTypes"]?.HasValues!=true){ReportCopy(extra,"No subsidised buildings.");return;}
                            foreach(var group in levies["subsidyTypes"]){
                                string type=(string)group["type"],buildingName=(string)group["typeName"];
                                var entries=levies["subsidised"].Where(x=>(string)x["type"]==type).OrderByDescending(x=>(double)x["paid"]);
                                var row=ReportLine(extra);
                                ReportCopy(row,buildingName+"   "+ReportMoney(entries.Sum(x=>(double)x["paid"])),13,true);
                                ReportLink(row,"Stop subsidy",()=>Submit("nudge",new{kind="subsidy",type,on=false,buildingName}))
                                    .tooltip="Stopping it makes them cut wages or lay off when they lose money.";
                                foreach(var b in entries){
                                    var entry=ReportLine(extra);
                                    ReportLink(entry,(string)b["stateName"],()=>Open("buildings","site:"+b["id"]));
                                    ReportCopy(entry,b["level"]+" levels   "+ReportMoney(b["paid"]));
                                }
                            }
                        },why);
                    }else if(paid>.005)Item(name,"",paid,-1,null,why);
                }
                if((double?)view["treasury"]<0)ReportCopy(body,"Overdrawn: a raise lasts only until the month end.");
                States(true);
                Heading("Treasury Desk");
                bool automatic=Flag(f["autoBudget"]);
                var control=Item("Auto-budget",automatic?"On":"Off: you set every tax and line",null,0);
                ReportLink(control,automatic?"Take control":"Hand it over",()=>Submit("set_auto_budget",new{on=!automatic}));
            }
            void States(bool waste)
            {
                if(!(books["states"] is JObject ledger)){ReportCopy(body,"State accounts unavailable.");return;}
                double Lost(JToken x)=>(double)x["waste"]+(double)x["owed"];
                var rows=ledger["rows"].Where(x=>!waste||Lost(x)>.005).OrderByDescending(x=>waste?Lost(x):0).ToArray();
                if(waste)Heading("Unrealized Taxes",rows.Sum(Lost),-1);
                var head=ReportLine(body,34);
                void Title(string title,int width)=>ReportCopy(head,title,14,true).style.width=Length.Percent(width);
                Title("State",waste?40:33);
                Title(waste?"Tax Waste":"Collection",waste?30:23);
                if(!waste)Title("Expenses",22);
                Title(waste?"Uncollected":"Taxes",waste?30:22);
                if(waste&&rows.Length==0)ReportCopy(body,"No state lost taxes this week.");
                foreach(var r in rows){
                    var line=ReportLine(body,37);
                    string id=(string)r["id"];
                    var state=ReportLink(line,(string)r["name"],()=>Navigate("state",id));
                    state.style.width=Length.Percent(waste?39:32);
                    bool full=!((double?)r["need"]>0)||(double?)r["cap"]>=(double?)r["need"]-1e-9;
                    var collection=waste?Amount(line,(double)r["waste"],-1):ReportCopy(line,ReportRate(r["collect"])+(full?" ✓":" ×"),14);
                    collection.style.width=Length.Percent(waste?30:23);
                    line.tooltip=(string)r["note"];
                    if(waste){
                        var details=new VisualElement();body.Add(details);
                        BarAction(line,(string)r["note"],()=>{
                            if(details.childCount>0){details.Clear();return;}
                            ReportCopy(details,(string)r["note"]);
                            if(!full)ReportLink(details,"Build tax offices here",()=>Plan("tax_offices",id));
                            ReportLink(details,"Open state",()=>Navigate("state",id));
                        });
                    }
                    if(!waste)Amount(line,(double)r["spend"],-1).style.width=Length.Percent(22);
                    Amount(line,(double)r[waste?"owed":"tax"],waste?-1:1).style.width=Length.Percent(waste?30:22);
                }
                if(waste)return;
                var rest=ReportLine(body,36);
                ReportCopy(rest,"Nation-wide").style.width=Length.Percent(56);
                Amount(rest,(double)ledger["rest"]["spend"],-1).style.width=Length.Percent(22);
                Amount(rest,(double)ledger["rest"]["tax"],1).style.width=Length.Percent(22);
                ReportCopy(body,"This week. Land tax is collected weekly. Profit tax arrives at month end.");
            }
            void Finance()
            {
                if(!(books["finance"] is JObject finance)){ReportCopy(body,"This map does not run the banking system.");return;}
                if(tab==2){
                    if((double?)finance["limit"] is double limit)
                        ReportCopy(body,$"Credit limit {ReportMoney(limit)}: room for {ReportMoney(limit-(double)finance["debt"])} more of bonds. Unsold at the limit opens a default spell.");
                    Heading("Treasury");
                    Item("Reserves","",(double)view["treasury"],0);
                    ReportCopy(body,expenses==0?"Cash band: — no spending yet":$"Reserves cover {(double)view["treasury"]/expenses:0.0} weeks of spending");
                    var forecast=books["forecast"];
                    if((string)forecast?["kind"]=="cash")Item("If nothing changes","in 5 years",(double?)forecast["in5"],0);
                    else if((string)forecast?["kind"]=="runs-out")ReportCopy(body,"If nothing changes, reserves run out in "+forecast["when"]);
                    Heading("Investment Pool");
                    Item("Investment Pool","",(double?)books["pool"],0);
                    Heading("Loans");
                    if((double?)finance["limit"] is double credit)Item("Remaining Credit","of "+ReportMoney(credit),Math.Max(0,credit-(double)finance["debt"]),0);
                    Item("Principal","Interest Rate: "+ReportRate(finance["rate"]),(double)finance["debt"],0);
                }else{
                    var types=books["types"].Children<JObject>().ToList();
                    var sites=books["sites"].Children<JObject>().ToList();
                    ReportCopy(body,$"Investors are building {types.Count(x=>x["hold"]==null||x["hold"].Type==JTokenType.Null)} types, {sites.Count} sites already under way",15,true);
                    var links=ReportLine(body);
                    ReportLink(links,"See buildings",()=>Open("buildings"));
                    ReportLink(links,"See workforce",()=>Open("workforce"));
                    Heading("Investors");
                    Item("Investment pool","",(double?)books["pool"],0,null,"pool:"+nation);
                    if(books["held"] is JObject held){
                        string type=(string)held["type"];
                        ReportLink(body,"Held back · "+Name(type)+" · See why",()=>Plan(type));
                    }else ReportCopy(body,"Held back    none: investors are not holding back");
                    ReportCopy(body,"Owners pay a new building from the pool as far as it reaches. Only the shortfall is borrowed from the banks.");
                    void Fold(string label,Action<VisualElement> draw){
                        var button=ReportLink(body,"›   "+label,()=>{});
                        var more=new VisualElement();body.Add(more);
                        button.clicked+=()=>{
                            if(more.childCount==0){button.text="⌄   "+label;draw(more);}
                            else{button.text="›   "+label;more.Clear();}
                        };
                    }
                    string Name(string type)=>(string)setup.Tables.Find("buildings",type)?["name"]??type;
                    Fold("Being built, by good",parent=>{
                        if(!books["coming"].HasValues)ReportCopy(parent,"No new production under construction.");
                        foreach(var x in books["coming"]){
                            string id=(string)x["id"];
                            var row=ReportLine(parent,33);
                            Art(row,"g-"+id,25,25);
                            ReportLink(row,(string)setup.Tables.Find("goods",id)?["name"]??id,()=>Navigate("good",id));
                            ReportCopy(row,(double)x["value"]==-1?"new good":"+"+ReportRate(x["value"])+" coming");
                            BarAction(row,"Explain construction",()=>Navigate("drawer",$"coming:{nation}:{id}"));
                        }
                    });
                    Fold("Investor returns by building type",parent=>{
                        foreach(var type in types.OrderByDescending(x=>(double?)x["gap"])){
                            string id=(string)type["type"];
                            ReportLink(parent,Name(id),()=>Plan(id));
                            var info=ReportLine(parent);
                            ReportCopy(info,$"Return {ReportRate(type["ret"])}   Hurdle {ReportRate(type["hurdle"])}");
                            BarAction(info,"Explain return",()=>Navigate("drawer",$"typeret:{nation}:{id}"));
                            ReportCopy(parent,(string)type["reason"]??$"builds in {type["places"]} states");
                        }
                    });
                    Fold("Your incentives",parent=>{
                        var active=books["levies"]?["nudges"];
                        if(active?.HasValues!=true){ReportCopy(parent,"No incentives running.");return;}
                        foreach(var x in active)ReportLink(parent,$"{x["kind"]} · {x["type"]??x["building"]} · Stop",()=>Submit("nudge",new{cancel=x["id"]}));
                    });
                    Fold("Building sites",parent=>{
                        if(sites.Count==0)ReportCopy(parent,"No sites being built");
                        foreach(var site in sites.Take(60)){
                            string type=(string)site["type"];
                            var state=setup.Tables["states"][(int)site["state"]];
                            var row=ReportLine(parent);
                            ReportLink(row,Name(type)+" × "+site["size"],()=>Plan(type));
                            ReportLink(row,(string)state["name"],()=>Navigate("state",(string)state["id"]));
                            ReportCopy(row,ReportRate(site["frac"]));
                            ReportLink(parent,$"Build time {site["weeks"]} weeks · Age {site["age"]} · "+((int?)site["stuck"]>0?"stalled":"working"),()=>Navigate("drawer","project:"+site["id"]));
                            if(site["want"] is JObject want)
                                foreach(var good in want.Properties().Where(x=>(double)x.Value>0).Take(3))
                                    ReportLink(parent,$"{good.Name} · {(double)good.Value:0.##}",()=>Navigate("good",good.Name));
                        }
                    });
                }
                Debt(view,body,tab);
            }
            void Draw()
            {
                body.Clear();tabs.Clear();
                panel.scrollOffset=Vector2.zero;
                foreach(int i in new[]{0,1,2,3}){
                    var button=ReportLink(tabs,new[]{"Overview","States","Assets","Capital"}[i],()=>{tab=i;Draw();});
                    button.style.width=Length.Percent(24.4f);button.style.height=39;
                    button.style.fontSize=16;
                    ReportTab(button,tab==i);
                }
                if(tab==0){
                    if(books["pressure"]!=null){
                        var line=ReportLine(body,37);
                        ReportCopy(line,$"Tax pressure · {books["pressure"]} · {(int)books["effect"]:+0;-0;0} legitimacy   ",14);
                        ReportLink(line,$"Government · {books["legitimacy"]}/100",()=>Navigate("interests"));
                    }
                    Revenue();Spending();
                }else if(tab==1)States(false);
                else Finance();
            }
            Draw();
        }
    }
}
