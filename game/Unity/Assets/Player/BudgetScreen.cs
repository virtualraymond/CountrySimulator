using System;
using System.Linq;
using Newtonsoft.Json.Linq;
using UnityEngine;
using UnityEngine.UIElements;

namespace Ledger.Player
{
    public sealed partial class CampaignScreen
    {
        static void ReportTrend(VisualElement parent,double[] values,double lo,double hi,string caption,bool fraction=false)
        {
            if(values.Length<2)return;
            var chart=new VisualElement();
            parent.Add(chart);
            chart.style.height=fraction?64:96;
            chart.style.marginTop=6;
            chart.style.backgroundImage=Binding("inset");
            Edge(chart,FineRule,.7f,3);
            bool band=hi>lo;
            double bottom=fraction?0:Math.Min(0,values.Min());
            double top=fraction?1:Math.Max(Math.Max(0,values.Max()),band?hi:0);
            double span=top-bottom<1e-9?1:top-bottom;
            chart.tooltip=fraction?caption:$"Treasury · {ReportMoney(values[0])} to {ReportMoney(values.Last())}"+
                (band?$"\nCash band · {ReportMoney(lo)} to {ReportMoney(hi)}":"");
            chart.generateVisualContent+=ctx=>{
                float w=chart.contentRect.width-12,h=chart.contentRect.height-12;
                if(w<=0||h<=0)return;
                float Y(double v)=>6+h*(1-Mathf.Clamp01((float)((v-bottom)/span)));
                var p=ctx.painter2D;
                if(band){
                    p.fillColor=new Color(.45f,.79f,.57f,.17f);
                    p.BeginPath();p.MoveTo(new Vector2(6,Y(lo)));p.LineTo(new Vector2(w+6,Y(lo)));
                    p.LineTo(new Vector2(w+6,Y(hi)));p.LineTo(new Vector2(6,Y(hi)));p.ClosePath();p.Fill();
                }
                if(bottom<0&&top>0){
                    p.strokeColor=BarRed;p.lineWidth=1;p.BeginPath();
                    for(float x=6;x<w+6;x+=7){p.MoveTo(new Vector2(x,Y(0)));p.LineTo(new Vector2(x+3,Y(0)));}
                    p.Stroke();
                }
                p.lineWidth=1.7f;p.strokeColor=BarGold;p.BeginPath();
                p.MoveTo(new Vector2(6,Y(values[0])));
                for(int i=1;i<values.Length;i++)p.LineTo(new Vector2(6+w*i/(values.Length-1),Y(values[i])));
                p.Stroke();
            };
            ReportCopy(parent,caption,12).style.color=MutedInk;
        }

        void Budget(JObject view,Action<JObject> issue,int tab=0)
        {
            if((string)view["budgetTab"]=="assets")tab=2;
            var panel=Panel();
            if(!(view["fiscal"] is JObject f)||!(view["books"] is JObject books)){
                Text(panel,"The budget is unavailable for this nation.");return;
            }
            string nation=(string)view["nation"];
            var history=books["history"] as JObject;
            VisualElement revenueAnchor=null,spendingAnchor=null;
            bool Flag(JToken x)=>x!=null&&x.Type!=JTokenType.Null&&(bool)x;
            double tax=f["taxWeek"].Values<double>().Sum()+(double)books["levy"]+(double)books["mint"];
            double expenses=f["spendWeek"].Values<double>().Sum();
            var balance=ReportLine(panel,76);
            balance.style.justifyContent=Justify.Center;
            balance.style.backgroundImage=Painting("bg-market",true);
            balance.style.backgroundSize=new BackgroundSize(BackgroundSizeType.Cover);
            balance.style.unityBackgroundImageTintColor=new Color(.42f,.45f,.5f,1);
            Edge(balance,FineRule,1,4);
            BarAction(balance,"Weekly balance · Taxes, duties, fees and minting less spending. Click for the full breakdown.",()=>Navigate("drawer","balance:"+nation));
            var tabs=ReportLine(panel,42);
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
            var net=Amount(balance,tax-expenses,1,32);
            net.style.unityFontStyleAndWeight=FontStyle.Bold;
            net.style.textShadow=new TextShadow{offset=new Vector2(0,1.5f),blurRadius=2,color=Color.black};
            if(Math.Abs(tax-expenses)<.005)net.style.color=Paper;
            if((double?)history?["mean4"] is double mean){
                balance.style.flexDirection=FlexDirection.Column;
                var average=ReportLine(balance,21);average.style.justifyContent=Justify.Center;
                ReportCopy(average,"4-week average   ",12).style.color=MutedInk;
                Amount(average,mean,1,13);
            }
            void Heading(string name,double? value=null,int dir=0)
            {
                var line=ReportLine(body,32);
                if(name=="National Revenue")revenueAnchor=line;
                if(name=="National Expenses")spendingAnchor=line;
                line.style.marginTop=8;line.style.paddingLeft=line.style.paddingRight=10;
                line.style.backgroundImage=Lacquer();
                line.style.borderBottomWidth=1;line.style.borderBottomColor=Brass;
                line.style.borderTopWidth=.7f;line.style.borderTopColor=FineRule;
                var caption=ReportCopy(line,name,16,true);
                caption.style.flexGrow=1;
                if(value.HasValue)caption.style.unityTextAlign=TextAnchor.MiddleLeft;
                if(value.HasValue)Amount(line,value.Value,dir);
            }
            // The title unfolds fine controls independently of the five rate buttons.
            VisualElement Item(string name,string sub,double? amount,int dir,Action<VisualElement> draw=null,string explain=null)
            {
                var line=ReportLine(body);
                line.style.minHeight=string.IsNullOrEmpty(sub)?32:46;
                if(tab>=2){
                    line.style.backgroundImage=Binding(name=="Principal"?"inset":"row");
                    line.style.marginTop=3;Edge(line,FineRule,.7f,3);
                }
                line.style.paddingLeft=9;line.style.paddingRight=5;
                line.style.borderBottomWidth=1;line.style.borderBottomColor=new Color(.9f,.84f,.7f,.13f);
                var title=new VisualElement();line.Add(title);
                title.style.flexGrow=1;title.style.flexBasis=0;title.style.minWidth=0;
                title.style.paddingTop=title.style.paddingBottom=6;
                var label=ReportCopy(title,(draw==null?"":"›  ")+name,15);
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
                    extra.style.backgroundImage=Binding("summary");
                    BarAction(title,"Show or hide "+name+" details",()=>{
                        if(extra.childCount>0){extra.Clear();label.text="›  "+name;}
                        else{draw(extra);label.text="⌄  "+name;}
                    });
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
            void Advice()
            {
                if(history==null)return;
                double weekly=(double)history["balance"];
                if((double?)history["loss"] is double loss&&loss>0){
                    var warning=WelcomeLine(body,"ui-ic-warning",20);
                    var detail=ReportCopy(warning,$"Bank failure · Treasury deposits lost {ReportMoney(loss)} outside spending. Weekly budget after this loss {ReportMoney(weekly-loss)}.",13,true);
                    detail.style.flexShrink=1;detail.style.color=BarRed;
                }
                if(!(history["advice"] is JObject advice))return;
                var card=new VisualElement();body.Add(card);
                card.style.backgroundImage=Binding("upper");
                card.style.paddingLeft=card.style.paddingRight=8;
                card.style.paddingTop=card.style.paddingBottom=6;
                Edge(card,Brass,.7f,3);
                ReportCopy(card,"Deficit of "+ReportMoney(-weekly)+" a week",16,true).style.color=BarRed;
                if((double?)history["weeks"] is double weeks){
                    double lower=(double)history["lo"];
                    ReportCopy(card,weeks<0?"The treasury is already overdrawn.":$"Reserves cover {Span(weeks)} of spending."+(weeks<lower?$" Below the {lower:0}-week band.":""));
                }
                foreach(var x in advice["changes"]){
                    bool taxLine=(string)x["side"]=="tax";
                    double delta=(double)x["d"];
                    var line=ReportLine(card);line.style.minHeight=21;
                    line.tooltip=$"{ReportMoney(x["first"])} to {ReportMoney(x["last"])} over {advice["elapsed"]} weeks.";
                    Art(line,taxLine?"ui-ic-tax":"ui-ic-coin",14,14);
                    var name=ReportCopy(line,(string)x["label"],12,true);
                    name.style.flexGrow=name.style.flexShrink=1;
                    name.style.unityTextAlign=TextAnchor.MiddleLeft;
                    var value=ReportCopy(line,ReportMoney(Math.Abs(delta))+(delta>0?" more":" less")+" per week",12);
                    value.style.color=(delta>0)==taxLine?BarGreen:BarRed;
                }
                if(!advice["changes"].Any())ReportCopy(card,"No change recorded yet.",12);
                if(advice["costs"].Any())ReportCopy(card,"Largest costs · "+string.Join(", ",advice["costs"].Select(x=>x["label"]+" "+ReportRate(x["share"]))),12);
                var off=advice["off"].Values<string>().ToList();
                if(off.Count>0)ReportCopy(card,"Not collected · "+string.Join(", ",off),12);
                else if(!Flag(advice["raisable"])&&advice["atMax"].Any())
                    ReportCopy(card,"At maximum · "+string.Join(", ",advice["atMax"].Values<string>()),12);
                if(advice["suggestion"] is JObject sug){
                    string key=(string)sug["key"];
                    double rate=(double)sug["to"];
                    string price=key=="profit"?ReportRate(rate):ReportMoney(rate);
                    ReportLink(card,$"Raise {sug["label"]} to {price} (+{ReportMoney(sug["gain"])} a week)",
                        ()=>Submit("set_tax",new{tax=key,rate})).tooltip=Flag(sug["covers"])?"Estimated to close the deficit.":"The maximum rate still leaves a deficit.";
                }
                var links=ReportLine(card);links.style.flexWrap=Wrap.Wrap;
                if(off.Count>0||Flag(advice["raisable"]))ReportLink(links,off.Count>0?"Switch on "+off[0]:"Set another rate",()=>panel.ScrollTo(revenueAnchor));
                if(Flag(advice["cuttable"]))ReportLink(links,"Cut a spending line",()=>panel.ScrollTo(spendingAnchor));
                else ReportCopy(links,"No spending lines left to cut.",12);
                ReportLink(links,Flag(books["finance"]?["spell"])?"Assets · no bonds sell in default":"Assets · issue bonds",()=>{tab=2;Draw();});
                if(Flag(f["works"]))ReportLink(links,"Stop the works programme",()=>Submit("set_works",new{on=false}));
                ReportLink(links,"Open Laws to add taxes",()=>Open("laws","laws"));
            }
            string Span(double weeks)=>weeks>=520?"over 10 years":weeks>=104?$"{Math.Floor(weeks/52+.5)} years":$"{Math.Floor(weeks+.5)} weeks";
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
                            if(g>=0&&(double)f["duty"][g]>0){
                                var stamp=Art(mid,"g-"+good,19,19);
                                stamp.pickingMode=PickingMode.Position;
                                stamp.tooltip=setup.Tables["goods"][g]["name"]+" · "+ReportRate(f["duty"][g]);
                            }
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
                if(!ledger["rows"].Any()){if(!waste)ReportCopy(body,"This nation holds no states.");return;}
                var rows=ledger["rows"].Where(x=>!waste||Lost(x)>.005)
                    .OrderByDescending(x=>waste?Lost(x):(double)x["tax"]).ThenByDescending(x=>waste?0:(double)x["spend"]).ToArray();
                if(waste)Heading("Unrealized Taxes",rows.Sum(Lost),-1);
                var head=ReportLine(body,34);
                head.style.backgroundImage=Binding("tab");
                head.style.marginBottom=3;
                void Title(string title,int width)=>ReportCopy(head,title,13,true).style.width=Length.Percent(width);
                Title("State",waste?40:33);
                Title(waste?"Tax Waste":"Collection",waste?30:23);
                if(!waste)Title("Expenses",22);
                Title(waste?"Uncollected":"Taxes",waste?30:22);
                if(waste&&rows.Length==0)ReportCopy(body,"No state lost taxes this week.");
                foreach(var r in rows){
                    var line=ReportLine(body);line.style.minHeight=35;
                    line.style.backgroundImage=Lacquer();line.style.marginBottom=2;
                    Edge(line,FineRule,.6f,3);
                    string id=(string)r["id"];
                    var cell=ReportLine(line);
                    cell.style.width=Length.Percent(waste?40:33);
                    var marker=ReportCopy(cell," › ",16,true);marker.style.color=BarGold;
                    var state=ReportCopy(cell,(string)r["name"],13,true);
                    state.style.flexShrink=1;state.style.unityTextAlign=TextAnchor.MiddleLeft;
                    state.pickingMode=PickingMode.Position;
                    BarAction(state,"Open "+r["name"],()=>Navigate("state",id));
                    bool full=!((double?)r["need"]>0)||(double?)r["cap"]>=(double?)r["need"]-1e-9;
                    if(waste)Amount(line,(double)r["waste"],-1,14).style.width=Length.Percent(30);
                    else{
                        var collection=ReportLine(line);
                        collection.style.width=Length.Percent(23);collection.style.justifyContent=Justify.Center;
                        ReportCopy(collection,ReportRate(r["collect"]),13,true);
                        if((double?)r["collect"]!=null)Art(collection,full?"ui-ic-check":"ui-ic-warning",14,14);
                        Amount(line,(double)r["spend"],-1,14).style.width=Length.Percent(22);
                    }
                    var sum=Amount(line,(double)r[waste?"owed":"tax"],waste?-1:1,14);
                    sum.style.width=Length.Percent(waste?30:22);
                    if(waste&&(double)r["owed"]>.005){
                        double due=(double)r["tax"]+Lost(r);
                        if(due>0)sum.text+=$" (−{100*(double)r["owed"]/due:0.0}%)";
                    }
                    var details=new VisualElement();body.Add(details);
                    details.style.backgroundImage=Binding("row");
                    BarAction(line,(string)r["note"],()=>{
                        if(details.childCount>0){details.Clear();marker.text=" › ";return;}
                        marker.text=" ⌄ ";
                        var note=ReportCopy(details,(string)r["note"]);
                        note.style.marginTop=note.style.marginBottom=5;
                        var totals=ReportLine(details,25);totals.style.justifyContent=Justify.SpaceAround;
                        ReportCopy(totals,"Tax waste   "+ReportMoney(r["waste"]));
                        ReportCopy(totals,"Uncollected   "+ReportMoney(r["owed"]));
                        totals.tooltip="Tax waste is due but never requested. Uncollected taxes were requested but could not be paid.";
                        var actions=ReportLine(details,36);actions.style.justifyContent=Justify.Center;
                        if(!full)ReportLink(actions,"Build tax offices here",()=>Plan("tax_offices",id));
                        ReportLink(actions,"Open state",()=>Navigate("state",id));
                    });
                }
                if(waste)return;
                var rest=ReportLine(body,36);
                rest.style.backgroundImage=Binding("summary");
                rest.tooltip="National receipts and spending, including tariffs, bond payments and bank rescues.";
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
                        ReportCopy(body,$"Credit limit {ReportMoney(limit)}: room for {ReportMoney(Math.Max(0,limit-(double)finance["debt"]))} more of bonds. Unsold at the limit opens a default spell.");
                    Heading("Treasury");
                    string Change(string key)=>(double?)history?[key] is double d?"Change   "+(d>0?"+":"")+ReportMoney(d):"";
                    var reserve=Item("Reserves",Change("cashChange"),(double)view["treasury"],0);
                    if((double?)history?["weeks"] is double covered){
                        var track=ReportLine(reserve,9);track.style.width=85;track.style.backgroundColor=Dark;
                        var fill=new VisualElement();track.Add(fill);fill.style.height=7;
                        fill.style.width=Length.Percent(100*Mathf.Clamp01((float)(covered/(double)history["hi"])));
                        fill.style.backgroundColor=covered<0?BarRed:BarGold;
                        track.tooltip="The bar fills when reserves reach the top of the cash band.";
                    }
                    var cash=ReportLine(body,29);cash.style.justifyContent=Justify.Center;
                    string band="Cash band · no spending yet";
                    if((double?)history?["weeks"] is double weeks){
                        double lo=(double)history["lo"],hi=(double)history["hi"];
                        band=weeks<0?"Overdrawn · the treasury owes money":$"{Span(weeks)} of spending · Band {lo:0}–{hi:0} weeks"+(weeks<lo?" · below":weeks>hi?" · above":"");
                    }else if(expenses>0)band=Span((double)view["treasury"]/expenses)+" of spending";
                    ReportCopy(cash,band).style.color=BarBlue;
                    BarAction(cash,"Explain the cash band",()=>Navigate("drawer","cashband:"+nation));
                    var forecast=books["forecast"];
                    if((string)forecast?["kind"]=="cash")Item("If nothing changes","in 5 years",(double?)forecast["in5"],0);
                    else if((string)forecast?["kind"]=="runs-out")ReportCopy(body,"If nothing changes, reserves run out in "+forecast["weeks"]+" weeks ("+forecast["when"]+")");
                    if(history?["treasury"] is JArray series&&series.Count>=3){
                        var values=series.Values<double>().ToArray();
                        double lo=(double)history["lowCash"],hi=(double)history["highCash"];
                        string caption=$"Treasury · last {values.Length} weeks"+(hi>lo?" · shaded cash band":"")+(values.Min()<0&&Math.Max(hi,values.Max())>0?" · dashed £0":"");
                        ReportTrend(body,values,lo,hi,caption);
                    }
                    Heading("Investment Pool");
                    Item("Investment Pool",Change("poolChange"),(double?)books["pool"],0,null,"pool:"+nation);
                    Heading("Loans");
                    if(Flag(finance["spell"]))ReportCopy(body,"In default",14,true).style.color=BarRed;
                    Item("Principal","Interest Rate: "+ReportRate(finance["rate"]),(double)finance["debt"],0);
                    if((double?)finance["limit"] is double credit){
                        double left=Math.Max(0,credit-(double)finance["debt"]);
                        Item("Remaining Credit","of "+ReportMoney(credit),left,0);
                        var track=ReportLine(body,7);track.style.backgroundColor=Color.black;
                        var fill=new VisualElement();track.Add(fill);
                        fill.style.width=Length.Percent(credit>0?Mathf.Clamp01((float)(left/credit))*100:0);
                        fill.style.height=5;fill.style.backgroundColor=BarGold;
                        track.tooltip="Credit limit less outstanding bonds. The bar shows the share still available.";
                    }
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
                        string place=(int?)held["state"] is int s?" in "+setup.Tables["states"][s]["name"]:"";
                        var reason=(string)types.FirstOrDefault(t=>(string)t["type"]==type)?["reason"]??((string)held["why"])?.Replace('_',' ');
                        ReportLink(body,"Held back · "+Name(type)+place+" · See why",()=>Plan(type));
                        if(!string.IsNullOrEmpty(reason))ReportCopy(body,reason,13).style.color=BarGold;
                    }else ReportCopy(body,"Held back    none: investors are not holding back");
                    ReportCopy(body,"Owners pay a new building from the pool as far as it reaches. Only the shortfall is borrowed from the banks.");
                    void Fold(string label,Action<VisualElement> draw){
                        var button=ReportLink(body,"›   "+label,()=>{});
                        button.style.backgroundImage=Lacquer();
                        button.style.marginTop=5;button.style.minHeight=31;
                        button.style.unityTextAlign=TextAnchor.MiddleLeft;
                        button.style.paddingLeft=9;
                        button.style.fontSize=14;
                        Edge(button,FineRule,.7f,3);
                        var more=new VisualElement();body.Add(more);
                        button.clicked+=()=>{
                            if(more.childCount==0){button.text="⌄   "+label;draw(more);}
                            else{button.text="›   "+label;more.Clear();}
                        };
                    }
                    string Name(string type)=>(string)setup.Tables.Find("buildings",type)?["name"]??type;
                    Fold("Being built, by good",parent=>{
                        if(!books["coming"].HasValues)ReportCopy(parent,sites.Count==0?"Nothing being built.":"No site under way makes a traded good.");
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
                            var card=new VisualElement();parent.Add(card);
                            card.style.backgroundImage=Binding("row");
                            card.style.marginTop=4;
                            card.style.paddingLeft=card.style.paddingRight=4;
                            card.style.paddingBottom=4;
                            Edge(card,FineRule,.6f,3);
                            var row=ReportLine(card);row.style.minHeight=39;
                            Art(row,"b-"+type,32,32);
                            var project=ReportLink(row,Name(type)+" × "+site["size"],()=>Plan(type));
                            project.style.flexGrow=project.style.flexShrink=1;
                            var place=ReportLink(row,(string)state["name"],()=>Navigate("state",(string)state["id"]));
                            place.style.flexShrink=1;
                            ReportCopy(row,ReportRate(site["frac"]),13,true).style.width=46;
                            var track=ReportLine(card,5);track.style.backgroundColor=Color.black;
                            var bar=new VisualElement();track.Add(bar);
                            bar.style.width=Length.Percent(Mathf.Clamp01((float)site["frac"])*100);
                            bar.style.height=3;bar.style.backgroundColor=BarGold;
                            string status=(int?)site["stall"]>0?$"stalled {site["stall"]} wk":
                                (int?)site["stuck"]>=2?$"idle {site["stuck"]} wk"+
                                    ((double?)site["crew"]<.01?" · no construction workers":Flag(site["pub"])?" · government construction funding":""):"working";
                            var entry=ReportLink(card,$"Build time {site["weeks"]} weeks · Age {site["age"]} · "+status,()=>Navigate("drawer","project:"+site["id"]));
                            if(status!="working")entry.style.color=BarGold;
                            var waiting=ReportLine(card);waiting.style.flexWrap=Wrap.Wrap;
                            if(Flag(site["priority"]))ReportCopy(waiting,"Priority    ",12,true).style.color=BarGold;
                            ReportCopy(waiting,"Waiting for   ",12).style.color=MutedInk;
                            var required=(site["want"] as JObject)?.Properties().Where(x=>(double)x.Value>0).Take(3).ToArray();
                            if(required==null||required.Length==0)ReportCopy(waiting,"nothing",12);
                            else foreach(var good in required){
                                var item=ReportLine(waiting,25);
                                Art(item,"g-"+good.Name,20,20);
                                string name=(string)setup.Tables.Find("goods",good.Name)?["name"]??good.Name;
                                ReportCopy(item,$"{name} · {(double)good.Value:0.##}    ",12).style.color=BarBlue;
                                BarAction(item,"Open "+name,()=>Navigate("good",good.Name));
                            }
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
                    button.style.width=Length.Percent(24.4f);button.style.height=31;
                    button.style.fontSize=14;
                    ReportTab(button,tab==i);
                }
                if(tab==0){
                    Advice();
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
