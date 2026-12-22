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

        sealed class TreasuryPosition
        {
            public bool follow;
        }
        int lastBudgetTab;
        readonly System.Collections.Generic.HashSet<string> closedBudgetSections=new();
        readonly System.Collections.Generic.HashSet<string> openBudgetLines=new();
        void Budget(JObject view,Action<JObject> issue,int tab=-1,ReportChoices choices=null)
        {
            tab=((string)view["budgetTab"]??(string)view["selectedState"]) switch{
                "overview" or "budget"=>0,"states"=>1,"assets" or "debt"=>2,
                "capital" or "central" or "banks" or "credit" or "currency" or "invest"=>3,_=>tab<0?lastBudgetTab:tab
            };
            var panel=Panel(choices);
            if(!(view["fiscal"] is JObject f)||!(view["books"] is JObject books)){
                Text(panel,"The budget is unavailable for this nation.");return;
            }
            string nation=(string)view["nation"];
            var history=books["history"] as JObject;
            VisualElement revenueAnchor=null,spendingAnchor=null;
            bool Flag(JToken x)=>x!=null&&x.Type!=JTokenType.Null&&(bool)x;
            double tax=f["taxWeek"].Values<double>().Sum()+(double)books["levy"]+(double)books["mint"];
            double expenses=f["spendWeek"].Values<double>().Sum();
            var balance=ReportLine(panel,86);
            balance.style.justifyContent=Justify.Center;
            balance.style.backgroundColor=(Color)new Color32(79,81,69,255);
            balance.style.backgroundImage=Binding("middle");
            balance.style.unityBackgroundImageTintColor=new Color(.9f,.93f,.82f,.28f);
            ReportPainting(balance,"bn-bank",.31f);
            balance.style.borderBottomWidth=.7f;balance.style.borderBottomColor=Brass;
            var tabs=ReportLine(panel,42);
            var feedback=ReportCopy(panel,"",13,true);
            feedback.style.display=DisplayStyle.None;
            var page=new VisualElement();panel.Add(page);
            var body=page;
            JObject Choice(string kind,string field=null,string key=null) =>
                session.PendingOrders.LastOrDefault(c=>(string)c["nation"]==nation && (string)c["kind"]==kind &&
                    (field==null || (string)c["args"]?[field]==key))?["args"] as JObject;
            var treasuryPosition=ReportMemory<TreasuryPosition>(panel);
            bool restoreTreasury=tab==0 && refreshVisit!=null && treasuryPosition.follow;
            VisualElement treasuryRow=null;
            // Follow the final row across redraws until the player scrolls or chooses another control.
            panel.RegisterCallback<WheelEvent>(_=>treasuryPosition.follow=false,TrickleDown.TrickleDown);
            panel.RegisterCallback<PointerDownEvent>(_=>treasuryPosition.follow=false,TrickleDown.TrickleDown);
            panel.RegisterCallback<KeyDownEvent>(_=>treasuryPosition.follow=false,TrickleDown.TrickleDown);
            void KeepTreasuryVisible(VisualElement row,bool refresh)
            {
                int version=navigationVersion;
                treasuryPosition.follow=true;
                void Reveal()
                {
                    if(!treasuryPosition.follow || version!=navigationVersion || opening!=null ||
                        activeVisit?.content!=panel || row.panel==null || row!=treasuryRow ||
                        tab!=0 || row.worldBound.height<=0)return;
                    if(refresh)panel.verticalScroller.value=panel.verticalScroller.highValue;
                    else if(row.worldBound.yMax>panel.contentViewport.worldBound.yMax)panel.ScrollTo(row);
                }
                void LaidOut(GeometryChangedEvent evt)
                {
                    row.UnregisterCallback<GeometryChangedEvent>(LaidOut);
                    // Frame restores an absolute offset on refresh. Follow it with the new bottom limit.
                    if(refresh)row.schedule.Execute(Reveal);
                    else Reveal();
                }
                row.RegisterCallback<GeometryChangedEvent>(LaidOut);
            }
            const string queued=" · Pending";
            void Submit(string kind,object args)
            {
                feedback.style.display=DisplayStyle.Flex;
                try{
                    issue(new JObject{["kind"]=kind,["nation"]=nation,["args"]=JObject.FromObject(args)});
                    feedback.text="Orders queued for weekly settlement.";
                    Draw(true);
                    if(kind=="set_auto_budget" && treasuryRow!=null)
                        KeepTreasuryVisible(treasuryRow,false);
                    // This visit already reflects the order. A new week still refreshes the report.
                    if(activeVisit?.route=="budget")activeVisit.orders=session.OrderVersion;
                }catch(Exception e){feedback.text=e.Message;}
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
            string balanceStatus=tax-expenses>.005?"Surplus":tax-expenses<-.005?"Deficit":"Balanced";
            balance.tooltip=balanceStatus+" · Taxes, duties, fees and minting less spending this week.";
            var net=Amount(balance,tax-expenses,1,32);
            net.style.unityFontDefinition=FontDefinition.FromFont(displayFace);
            net.style.unityFontStyleAndWeight=FontStyle.Bold;
            net.style.textShadow=new TextShadow{offset=new Vector2(0,1.5f),blurRadius=2,color=Color.black};
            if(Math.Abs(tax-expenses)<.005)net.style.color=Paper;
            if((double?)history?["mean4"] is double mean){
                balance.tooltip+="\n4-week average "+ReportMoney(mean);
                balance.style.flexDirection=FlexDirection.Column;
                var average=ReportLine(balance,21);average.style.justifyContent=Justify.Center;
                ReportCopy(average,"4-week average   ",12).style.color=MutedInk;
                Amount(average,mean,1,13);
            }
            void JumpTo(VisualElement heading){
                closedBudgetSections.Remove(heading.name);
                var rows=heading.parent;
                rows.ElementAt(rows.IndexOf(heading)+1).style.display=DisplayStyle.Flex;
                heading.Q<Label>().text="˅   "+heading.name;
                panel.schedule.Execute(()=>panel.ScrollTo(heading));
            }
            void LedgerRule(VisualElement row)
            {
                row.style.borderBottomWidth=.6f;
                row.style.borderBottomColor=new Color(.73f,.59f,.35f,.39f);
            }
            void BudgetStrip(VisualElement strip)
            {
                strip.style.backgroundColor=(Color)new Color32(53,57,54,255);
                strip.style.backgroundImage=Lacquer();
                strip.style.unityBackgroundImageTintColor=new Color(.86f,.87f,.81f,.55f);
                strip.style.borderTopWidth=strip.style.borderBottomWidth=.7f;
                strip.style.borderTopColor=Brass;strip.style.borderBottomColor=FineRule;
            }
            void Heading(string name,double? value=null,int dir=0)
            {
                var line=ReportLine(page,27);line.name=name;
                if(name=="National Revenue")revenueAnchor=line;
                if(name=="National Expenses")spendingAnchor=line;
                line.style.marginTop=4;line.style.paddingLeft=line.style.paddingRight=10;
                BudgetStrip(line);
                var section=new VisualElement();page.Add(section);body=section;
                section.style.backgroundColor=(Color)new Color32(43,43,37,255);
                section.style.backgroundImage=Binding("inset");
                section.style.unityBackgroundImageTintColor=new Color(1,1,1,.23f);
                var caption=ReportCopy(line,"",16,true);
                void Show(bool visible){
                    section.style.display=visible?DisplayStyle.Flex:DisplayStyle.None;
                    caption.text=(visible?"˅   ":"›   ")+name;
                    if(visible)closedBudgetSections.Remove(name);else closedBudgetSections.Add(name);
                }
                Show(!closedBudgetSections.Contains(name));
                BarAction(line,"Show or hide "+name,()=>Show(closedBudgetSections.Contains(name)));
                caption.style.flexGrow=1;
                if(value.HasValue)caption.style.unityTextAlign=TextAnchor.MiddleLeft;
                if(value.HasValue){
                    Amount(line,value.Value,dir);
                }
            }
            // The title unfolds fine controls independently of the five rate buttons.
            VisualElement Item(string name,string sub,double? amount,int dir,Action<VisualElement> draw=null,string explain=null,string tip=null)
            {
                var line=ReportLine(body);
                line.style.minHeight=string.IsNullOrEmpty(sub)?25:33;
                if(tab>=2&&name=="Principal")line.style.backgroundColor=new Color(0,0,0,.16f);
                line.style.paddingLeft=9;line.style.paddingRight=tab>=2?9:5;
                LedgerRule(line);
                var title=new VisualElement();line.Add(title);
                title.style.flexGrow=1;title.style.flexBasis=0;title.style.minWidth=0;
                title.style.paddingTop=title.style.paddingBottom=1;
                var label=ReportCopy(title,(draw==null?"":"›  ")+name,15);
                label.style.color=(Color)new Color32(222,203,164,255);
                label.style.unityTextAlign=TextAnchor.MiddleLeft;
                if(!string.IsNullOrEmpty(sub)){
                    var note=ReportCopy(title,sub,12);
                    note.style.unityTextAlign=TextAnchor.MiddleLeft;
                    note.style.marginTop=0;
                }
                var mid=ReportLine(line);
                if(amount.HasValue){
                    var cell=ReportLine(line,25);
                    cell.style.width=tab>=2?105:76;cell.style.justifyContent=Justify.FlexEnd;
                    Amount(cell,amount.Value,dir,14);
                }
                if(draw!=null){
                    var extra=new VisualElement();body.Add(extra);
                    extra.style.backgroundColor=Slate;
                    extra.style.backgroundImage=Binding("summary");
                    void Toggle(){
                        if(extra.childCount>0){extra.Clear();label.text="›  "+name;openBudgetLines.Remove(name);}
                        else{draw(extra);label.text="˅  "+name;openBudgetLines.Add(name);}
                    }
                    BarAction(title,tip??"Show or hide "+name+" details",Toggle);
                    if(openBudgetLines.Contains(name))Toggle();
                    if(name=="Duties"&&((bool?)Choice("set_tax_on","tax","duty")?["on"]??Flag(f["on"][2]))){
                        mid.style.flexWrap=Wrap.Wrap;mid.style.maxWidth=155;
                        var add=ReportLink(mid,"+",Toggle);
                        add.tooltip="Tax another good · Open the line";
                        add.style.width=27;
                    }
                }
                if(tip!=null)line.tooltip=tip;
                return mid;
            }
            void Coins(VisualElement parent,double current,double max,bool locked,Action<double> set,bool spending=false,string taxKey=null,string lockTip=null,bool pendingRate=false)
            {
                var values=taxKey=="land"?new[]{.4,.55,.7,.85,1}:spending?new[]{.25,.5,.75,1,1.5}:new[]{.2,.4,.6,.8,1}.Select(x=>Math.Round(x*max,4)).ToArray();
                int nearest=0;
                for(int i=1;i<5;i++)
                    if(Math.Abs(values[i]-current)<Math.Abs(values[nearest]-current)-1e-12)nearest=i;
                parent.style.backgroundColor=(Color)new Color32(33,32,27,255);
                Edge(parent,Color.black,1,5);
                parent.style.borderBottomColor=Brass;parent.style.borderRightColor=FineRule;
                for(int i=0;i<5;i++){
                    double value=values[i];
                    var coin=new Button(()=>set(value));parent.Add(coin);
                    coin.style.width=coin.style.height=25;
                    coin.style.marginTop=coin.style.marginBottom=coin.style.marginLeft=coin.style.marginRight=1;
                    coin.style.paddingLeft=coin.style.paddingRight=coin.style.paddingTop=coin.style.paddingBottom=0;
                    bool over=value>max+1e-9;
                    bool selected=!locked&&!over&&i==nearest;
                    coin.style.backgroundImage=StyleKeyword.None;
                    coin.style.backgroundColor=selected?new Color(.19f,.24f,.27f):Color.clear;
                    coin.style.alignItems=Align.Center;coin.style.justifyContent=Justify.Center;
                    Edge(coin,selected?BarGold:Color.clear,1,3);
                    if(selected){
                        coin.style.borderBottomColor=coin.style.borderRightColor=Paper;
                        coin.style.borderTopColor=Brass;
                    }else if(!locked&&!over){
                        coin.RegisterCallback<PointerEnterEvent>(_=>coin.style.backgroundColor=new Color(1,.82f,.47f,.2f));
                        coin.RegisterCallback<PointerLeaveEvent>(_=>coin.style.backgroundColor=Color.clear);
                    }
                    var image=new Image{image=RateCoin(i),pickingMode=PickingMode.Ignore};
                    image.style.width=image.style.height=22;coin.Add(image);
                    string price=taxKey switch{
                        "head"=>ReportMoney(value)+" a head a year",
                        "land"=>ReportMoney(value)+" per worker a year",
                        _=>$"{value*100:0.#}%"+(spending?" of need":"")
                    };
                    coin.tooltip=locked?lockTip??"Locked":price+(i==nearest?
                        Math.Abs(value-current)>1e-9?" · Nearest preset. Expand for the exact rate.":pendingRate?queued:" · In force":
                        over?" · Above what your laws allow":"");
                    if(locked||over||i==nearest)coin.SetEnabled(false);
                    if(locked||over)coin.style.opacity=.26f;
                    else if(selected){
                        coin.style.opacity=1;image.style.opacity=1;image.tintColor=Color.white;
                    }
                }
            }
            void Exact(VisualElement parent,string label,double value,double min,double max,double step,bool percent,Action<double> set)
            {
                var line=ReportLine(parent,35);
                ReportCopy(line,label,13).style.flexGrow=1;
                double scale=percent?100:1;
                var field=new DoubleField{value=Math.Round(value*scale,5)};
                field.style.width=76;field.style.fontSize=14;
                ReportLink(line,"−",()=>set(Math.Clamp(Math.Round(value-step,4),min,max))).SetEnabled(value>min);
                line.Add(field);
                if(percent)ReportCopy(line,"%");
                ReportLink(line,"+",()=>set(Math.Min(max,Math.Round(value+step,4)))).SetEnabled(value<max);
                var apply=ReportLink(line,"Set",()=>{
                    if(Math.Abs(field.value/scale-value)<1e-9){
                        feedback.text="That is the rate now. Nothing to change.";
                        feedback.style.display=DisplayStyle.Flex;
                        panel.scrollOffset=Vector2.zero;
                        return;
                    }
                    set(field.value/scale);
                });
                apply.tooltip=$"{min*scale:0.##} to {max*scale:0.##}";
                apply.SetEnabled(value>=min&&value<=max);
                field.tooltip=apply.tooltip;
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
                card.style.paddingTop=card.style.paddingBottom=3;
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
                    string price=key=="profit"?$"{rate*100:0.#}%":ReportMoney(rate);
                    string basis=key=="profit"?" of profits":key=="land"?" per worker per year":" per head per year";
                    ReportCopy(card,$"{sug["label"]} at {price}{basis} would bring in about {ReportMoney(sug["gain"])} more per week."+
                        (Flag(sug["covers"])?" That would cover the deficit.":" The maximum rate would still leave a deficit."),13);
                    ReportLink(card,$"Raise {sug["label"]} to {price} (+{ReportMoney(sug["gain"])} a week)",
                        ()=>Submit("set_tax",new{tax=key,rate})).tooltip=Flag(sug["covers"])?"Estimated to close the deficit.":"The maximum rate still leaves a deficit.";
                }
                var links=ReportLine(card);links.style.flexWrap=Wrap.Wrap;
                if(off.Count>0||Flag(advice["raisable"]))ReportLink(links,off.Count>0?"Switch on "+off[0]:"Set another rate",()=>JumpTo(revenueAnchor));
                if(Flag(advice["cuttable"]))ReportLink(links,"Cut a spending line",()=>JumpTo(spendingAnchor));
                else ReportCopy(links,"No spending lines left to cut.",12);
                ReportLink(links,Flag(books["finance"]?["spell"])?"Assets · no bonds sell in default":"Assets · issue bonds",()=>SelectBudgetTab(2));
                if((bool?)Choice("set_works")?["on"]??Flag(f["works"]))ReportLink(links,"Stop the works programme",()=>Submit("set_works",new{on=false}));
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
                    var toggle=Choice("set_tax_on","tax",key);
                    var change=Choice("set_tax","tax",key);
                    bool enabled=(bool?)toggle?["on"]??Flag(f["on"][i]),locked=!enabled&&!Flag(f["open"][i]);
                    double rate=(double?)change?["rate"]??(double)f["rate"][i],max=i==0?1.5:i==3?.2:1;
                    string tech=new[]{"S-AD1","S-AD1","T-28","T-36","T-42"}[i];
                    string lockTip="Requires "+((string)setup.Tables.Find("techs",tech)?["name"]??tech).Split('[')[0].Trim();
                    const string firstTax="The first time may need a budget act in parliament.";
                    void Set(double value)=>Submit("set_tax",new{tax=key,rate=value});
                    void Switch()=>Submit("set_tax_on",new{tax=key,on=!enabled});
                    JToken Band(string band,int index)=>Choice("set_tax","band",band)?["rate"]??f["band"][index];
                    JToken Duty(string good,int index)=>Choice("set_duty","good",good)?["rate"]??f["duty"][index];
                    string sub=!enabled?locked?"Locked":"Not collected":key switch{
                        "head"=>ReportMoney(rate)+" a head","land"=>ReportMoney(rate)+" per worker",
                        "profit"=>ReportRate(rate)+" of profits","income"=>"by band: "+string.Join(" / ",books["bands"].Select((b,j)=>ReportRate(Band((string)b["band"],j)))),_=>""
                    };
                    if(toggle!=null||change!=null||key=="duty"&&Choice("set_duty")!=null)sub+=queued;
                    var mid=Item(names[i],sub,(double)f["taxWeek"][i],1,extra=>{
                        if(key=="land"||key=="head")ReportCopy(extra,(key=="land"?"Per worker":"A head")+" a year, highest "+ReportMoney(max));
                        if(key=="profit")ReportCopy(extra,"Highest rate "+ReportRate(max));
                        if(locked){ReportCopy(extra,lockTip);return;}
                        if(enabled){
                            if(key=="income"){
                                int j=0;
                                foreach(var x in books["bands"]){
                                    string band=(string)x["band"];
                                    Exact(extra,band+" incomes",(double)Band(band,j++),(double)x["min"],(double)x["max"],.005,true,
                                        v=>Submit("set_tax",new{tax=key,band,rate=v}));
                                }
                            }else if(key=="duty"){
                                foreach(var x in books["duties"]){
                                    string good=(string)x["good"];
                                    int g=setup.Tables["goods"].IndexOf(good);
                                    if(g>=0)Exact(extra,(string)setup.Tables["goods"][g]["name"],(double)Duty(good,g),(double)x["min"],(double)x["max"],.005,true,
                                        v=>Submit("set_duty",new{good,rate=v}));
                                }
                            }else Exact(extra,"Exact rate",rate,0,max,key=="profit"?.005:.05,key=="profit",Set);
                        }
                        ReportLink(extra,enabled?"Switch off":"Switch on",Switch).tooltip=enabled?"Switch off":firstTax;
                    },$"taxrate:{nation}:{key}",locked?lockTip:key=="land"?"Peasants and Farmers pay weekly per worker and are exempt from head tax.":key=="profit"?"Profit tax is paid at month end.":null);
                    if(!enabled&&!locked){var enable=ReportLink(mid,"Switch on",Switch);enable.style.width=124;enable.tooltip=firstTax;}
                    else if(locked||key!="duty"&&key!="income")Coins(mid,rate,max,locked,Set,taxKey:key,lockTip:lockTip,pendingRate:change!=null);
                    else if(key=="duty"){
                        foreach(var duty in books["duties"]){
                            string good=(string)duty["good"];
                            int g=setup.Tables["goods"].IndexOf(good);
                            if(g>=0&&(double)Duty(good,g)>0){
                                var stamp=Art(mid,"g-"+good,19,19);
                                stamp.pickingMode=PickingMode.Position;
                                stamp.tooltip=setup.Tables["goods"][g]["name"]+" · "+ReportRate(Duty(good,g));
                            }
                        }
                    }
                }
                double tolls=(double?)f["roadTolls"]??0;
                Item("Tariffs and road tolls","",(double)f["taxWeek"][5],1,e=>ReportLink(e,"Set tariffs in Trade",()=>Open("trade")),
                    tip:$"Tariffs {ReportMoney((double)f["taxWeek"][5]-tolls)}, road tolls {ReportMoney(tolls)}. Tariffs are set per good in Trade");
                Item("Stamp duties and licence fees","",(double)books["levy"],1,tip:"Collected this week from share and building stamp duties and licence fees on buildings.");
                Item("Minting","",(double)books["mint"],1,null,"mint:"+nation);
                if((bool?)books["levies"]?["on"]!=true)return;
                foreach(var x in books["levies"]["stamp"]){
                    string kind=(string)x["kind"];
                    bool locked=!(bool)x["open"];
                    var stamp=Choice("set_stamp","kind",kind);
                    double rate=(double?)stamp?["rate"]??(double)x["rate"],max=(double)x["max"];
                    void Set(double value)=>Submit("set_stamp",new{kind,rate=value});
                    string sub=locked?"Locked: needs "+((string)setup.Tables.Find("techs",(string)x["tech"])?["name"]??(string)x["tech"]).Split('[')[0]:
                        $"{rate*100:0.0}%, {ReportMoney(x["collected"])} so far";
                    if(stamp!=null)sub+=queued;
                    string what=kind=="shares"?"A cut of every new share issue. Collects nothing until companies issue shares.":
                        "Paid once when a private site starts. Cools late booms and spares banks, but will not stop a crash.";
                    var mid=Item(kind=="shares"?"Share duty":"Building duty",sub,null,1,e=>{
                        ReportCopy(e,what);
                        if(!locked)Exact(e,"Exact rate",rate,0,max,.005,true,Set);
                        ReportCopy(e,"Allowed  0 to "+ReportRate(max));
                    },tip:what);
                    Coins(mid,rate,max,locked,Set,lockTip:sub,pendingRate:stamp!=null);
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
                    var spending=Choice("set_spending","line",key);
                    double paid=(double)f["spendWeek"][i],level=(double?)spending?["level"]??(double)f["level"][i];
                    string why=$"spend:{nation}:{key}";
                    if(i==6){
                        var queue=books["funding"]?["queue"] as JArray;
                        var pause=Choice("set_works_pause");
                        bool paused=(bool?)pause?["paused"]??Flag(f["worksPaused"]);
                        var mid=Item(name,(paused?"Paused":"Running")+(pause!=null?queued:""),paid,-1,e=>{
                            if((double?)books["funding"]?["cap"]>0&&queue!=null){
                                ReportCopy(e,$"Construction queue · {queue.Count} waiting");
                                foreach(var q in queue){
                                    string type=(string)q["type"],state=(string)q["state"];
                                    string project=(string)setup.Tables.Find("buildings",type)?["name"]??type;
                                    string place=(string)setup.Tables.Find("states",state)?["name"]??state;
                                    ReportLink(e,$"{project} · {place} × {q["size"]}",()=>Plan(type,state));
                                }
                            }else ReportLink(e,"Construction queue",()=>Open("construction"));
                        },why);
                        mid.style.flexDirection=FlexDirection.Row;
                        var pauseButton=ReportLink(mid,"Pause All",()=>Submit("set_works_pause",new{paused=true}));
                        pauseButton.SetEnabled(!paused);
                        pauseButton.tooltip="Pause all government construction, including new starts and funding.";
                        var resumeButton=ReportLink(mid,"Resume All",()=>Submit("set_works_pause",new{paused=false}));
                        resumeButton.SetEnabled(paused);
                        resumeButton.tooltip="Resume government construction";
                    }else if(i==0||i==1||i==5||i==7){
                        void Set(double value)=>Submit("set_spending",new{line=key,level=value});
                        string effect=(string)line["effect"];
                        if(level<=0&&paid>.005)effect+=$". This week's {ReportMoney(paid)} covered losses and debts of state buildings.";
                        var mid=Item(name,spending!=null?ReportRate(level)+queued:(level<1?"Below full · ":"")+ReportRate(level)+" · "+effect,paid,-1,e=>{
                            Exact(e,"Level",level,0,cap,.1,true,Set);
                            ReportCopy(e,"Your laws allow up to "+ReportRate(cap)+(Flag(f["forced"])?" · Forced budget caps every line at 80%":""));
                            ReportCopy(e,effect);
                        },why,effect);
                        if((string)line["tone"] is "warn" or "neg"){
                            var label=mid.parent.Q<Label>();
                            label.style.color=(string)line["tone"]=="warn"?BarGold:BarRed;
                        }
                        Coins(mid,level,cap,false,Set,true,pendingRate:spending!=null);
                    }else if(i==8){
                        var programme=Choice("set_works");
                        bool works=(bool?)programme?["on"]??Flag(f["works"]);
                        var mid=Item(name,programme!=null?(works?"On":"Off")+queued:works?"On · Hiring the unemployed":"Off",paid,-1,null,why,"Public works programme, paid with bonds");
                        ReportLink(mid,works?"Stop programme":"Start programme",()=>Submit("set_works",new{on=!works})).SetEnabled(works||!Flag(f["forced"]));
                    }else if(i==4){
                        Item(name,"The whole weekly loss of each subsidised building",paid,-1,extra=>{
                            var levies=books["levies"];
                            if(levies?["subsidyTypes"]?.HasValues!=true){ReportCopy(extra,"No subsidised buildings.");return;}
                            var subsidies=new SortRows<(string name,double total)>((x,k)=>x.name,(x,k)=>x.total,ReportOrder(panel,"subsidies"));
                            if(levies["subsidyTypes"].Count()>1)subsidies.Strip(extra,("name","Building",false),("total","Total subsidy",true));
                            var byType=levies["subsidised"].ToLookup(x=>(string)x["type"]);
                            foreach(var group in levies["subsidyTypes"]){
                                string type=(string)group["type"],buildingName=(string)group["typeName"];
                                var entries=byType[type].OrderByDescending(x=>(double)x["paid"]).ToArray();
                                double total=entries.Sum(x=>(double)x["paid"]);
                                var block=new VisualElement();extra.Add(block);
                                subsidies.Add((buildingName,total),block);
                                var row=ReportLine(block);
                                ReportCopy(row,buildingName+"   "+ReportMoney(total),13,true);
                                var stopping=Choice("nudge","type",type);
                                bool stopped=(string)stopping?["kind"]=="subsidy" && (bool?)stopping["on"]==false;
                                var stop=ReportLink(row,stopped?"Pending":"Stop subsidy",()=>Submit("nudge",new{kind="subsidy",type,on=false,buildingName}));
                                stop.SetEnabled(!stopped);
                                stop.tooltip="Stopping it makes them cut wages or lay off when they lose money.";
                                var payments=new SortRows<JToken>((x,k)=>(string)x[k],(x,k)=>(double)x[k],ReportOrder(panel,"payments:"+type));
                                if(entries.Length>1)payments.Strip(block,("stateName","State",false),("level","Levels",true),("paid","Paid",true));
                                foreach(var b in entries){
                                    var entry=ReportLine(block);
                                    payments.Add(b,entry);
                                    ReportLink(entry,(string)b["stateName"],()=>Open("buildings","site:"+b["id"]));
                                    ReportCopy(entry,b["level"]+" levels   "+ReportMoney(b["paid"]));
                                }
                                payments.Restore();
                            }
                            subsidies.Restore();
                        },why);
                    }else if(paid>.005){
                        string note=key switch{
                            "food_guarantee" or "export_subsidy"=>"Set by your trade orders",
                            "politics"=>"Set by your law campaigns, press bureau and events",
                            "buyout"=>"Set by the buildings you nationalise",
                            "bank_rescue"=>"Set by bank failures you rescue",
                            "licences"=>"Set by the licences you buy",
                            "embassies"=>"Set by the embassies you keep in Diplomacy",
                            "interest"=>"Set by the bonds outstanding","repay"=>"Set by your repayment pace",_=>""
                        };
                        Item(name,note,paid,-1,null,why);
                    }
                }
                if((double?)view["treasury"]<0)ReportCopy(body,"Overdrawn: a raise lasts only until the month end.");
                States(true);
                Heading("Treasury Desk");
                var auto=Choice("set_auto_budget");
                bool automatic=(bool?)auto?["on"]??Flag(f["autoBudget"]);
                var control=Item("Auto-budget",auto!=null?(automatic?"On":"Off")+queued:automatic?"On · The treasury desk runs your budget":"Off · You set every tax and line",null,0);
                treasuryRow=control.parent;
                ReportLink(control,automatic?"Take control":"Hand it over",()=>Submit("set_auto_budget",new{on=!automatic}));
            }
            void States(bool waste)
            {
                if(!(books["states"] is JObject ledger)){if(!waste)ReportCopy(body,"State books are available after the first week.");return;}
                double Lost(JToken x)=>(double)x["waste"]+(double)x["owed"];
                if(!ledger["rows"].Any()){if(!waste)ReportCopy(body,"This nation holds no states.");return;}
                var stateNames=ReportStateNames(ledger["rows"].Select(row=>(string)row["id"]));
                var rows=ledger["rows"].Where(x=>!waste||Lost(x)>.005)
                    .OrderByDescending(x=>waste?Lost(x):(double)x["tax"]).ThenByDescending(x=>waste?0:(double)x["spend"]).ToArray();
                if(waste)Heading("Unrealized Taxes",rows.Sum(Lost),-1);
                var head=ReportLine(body,34);
                head.style.backgroundImage=Binding("tab");
                head.style.marginBottom=3;head.style.borderBottomColor=Brass;head.style.borderBottomWidth=1;
                var ordering=new SortRows<JToken>((r,k)=>stateNames[(string)r["id"]],(r,k)=>(double?)r[k]??double.NaN,ReportOrder(panel,waste?"waste":"state-books"));
                void Title(string title,int width,string field){
                    var label=ReportCopy(head,title,13,true);
                    label.style.width=Length.Percent(width);
                    label.style.color=(Color)new Color32(245,237,209,255);
                    if(field=="id"){label.style.unityTextAlign=TextAnchor.MiddleLeft;label.style.paddingLeft=17;}
                    else{label.style.borderLeftColor=FineRule;label.style.borderLeftWidth=1;}
                    ordering.Bind(label,field,field!="id");
                }
                Title("State",waste?40:33,"id");
                Title(waste?"Tax Waste":"Collection",waste?30:23,waste?"waste":"collect");
                if(!waste)Title("Expenses",22,"spend");
                Title(waste?"Uncollected":"Taxes",waste?30:22,waste?"owed":"tax");
                if(waste&&rows.Length==0)ReportCopy(body,"No state lost taxes this week.");
                foreach(var r in rows){
                    var line=ReportLine(body);line.style.minHeight=33;
                    line.style.backgroundColor=(Color)new Color32(44,52,60,255);
                    line.style.backgroundImage=Lacquer();
                    line.style.unityBackgroundImageTintColor=new Color(.83f,.84f,.89f,.48f);
                    LedgerRule(line);
                    string id=(string)r["id"];
                    var cell=ReportLine(line);
                    cell.style.width=Length.Percent(waste?40:33);
                    var marker=ReportCopy(cell," › ",16,true);marker.style.color=BarGold;
                    var state=ReportCopy(cell,stateNames[id],13,true);
                    state.style.flexShrink=1;state.style.unityTextAlign=TextAnchor.MiddleLeft;
                    state.pickingMode=PickingMode.Position;
                    BarAction(state,"Open "+stateNames[id],()=>Navigate("state",id));
                    bool full=!((double?)r["need"]>0)||(double?)r["cap"]>=(double?)r["need"]-1e-9;
                    if(waste)Amount(line,(double)r["waste"],-1,14).style.width=Length.Percent(30);
                    else{
                        var collection=ReportLine(line);
                        collection.style.width=Length.Percent(23);collection.style.justifyContent=Justify.Center;
                        ReportCopy(collection,ReportRate(r["collect"]),13,true);
                        if((double?)r["collect"]!=null){
                            if(full)Art(collection,"ui-ic-check",14,14);
                            else ReportCopy(collection," ×",16,true).style.color=BarRed;
                        }
                        Amount(line,(double)r["spend"],-1,14).style.width=Length.Percent(22);
                    }
                    var sum=Amount(line,(double)r[waste?"owed":"tax"],waste?-1:1,14);
                    sum.style.width=Length.Percent(waste?30:22);
                    if(waste&&(double)r["owed"]>.005){
                        double due=(double)r["tax"]+Lost(r);
                        if(due>0)sum.text+=$" (−{100*(double)r["owed"]/due:0.0}%)";
                    }
                    var details=new VisualElement();body.Add(details);
                    ordering.Add(r,line,details);
                    details.style.backgroundImage=Binding("row");
                    string key=(waste?"sw:":"st:")+id;
                    void Toggle(){
                        if(openBudgetLines.Contains(key))openBudgetLines.Remove(key);
                        else openBudgetLines.Add(key);
                        if(details.childCount>0){details.Clear();marker.text=" › ";return;}
                        marker.text=" ˅ ";
                        var note=ReportCopy(details,(string)r["note"]);
                        note.style.marginTop=note.style.marginBottom=5;
                        var totals=ReportLine(details,25);totals.style.justifyContent=Justify.SpaceAround;
                        ReportCopy(totals,"Tax waste   "+ReportMoney(r["waste"]));
                        ReportCopy(totals,"Uncollected   "+ReportMoney(r["owed"]));
                        totals.tooltip="Tax waste is due but never requested. Uncollected taxes were requested but could not be paid.";
                        var actions=ReportLine(details,36);actions.style.justifyContent=Justify.Center;
                        if(!full)ReportLink(actions,"Build tax offices here",()=>Plan("tax_offices",id));
                        ReportLink(actions,"Open state",()=>Navigate("state",id));
                    }
                    if(openBudgetLines.Remove(key))Toggle();
                    string tip=waste?"Tax waste is due but not requested. Uncollected taxes were requested but payers lacked cash.":
                        $"{stateNames[id]} paid {ReportMoney(r["tax"])} in taxes and received {ReportMoney(r["spend"])} in spending this week. {r["note"]}";
                    BarAction(line,tip,Toggle);
                }
                ordering.Restore();
                if(waste)return;
                var rest=ReportLine(body,36);
                rest.style.backgroundImage=Binding("summary");
                rest.tooltip="Nation-wide amounts include income tax on owners’ payouts, tariffs, bond interest, repayment and bank rescues.";
                ReportCopy(rest,"Nation-wide").style.width=Length.Percent(56);
                Amount(rest,(double)ledger["rest"]["spend"],-1).style.width=Length.Percent(22);
                Amount(rest,(double)ledger["rest"]["tax"],1).style.width=Length.Percent(22);
                ReportCopy(body,"This week. Land tax is collected weekly. Profit tax arrives at month end.");
            }
            void Finance()
            {
                Button bondShortcut=null;
                var creditPanel=new VisualElement();
                creditPanel.style.minWidth=0;
                creditPanel.style.maxWidth=Length.Percent(100);
                if(!(books["finance"] is JObject finance)){ReportCopy(body,"This map does not run the banking system.");return;}
                if(tab==2){
                    if((double?)finance["limit"] is double limit)
                        ReportCopy(body,$"Credit limit {ReportMoney(limit)}: room for {ReportMoney(Math.Max(0,limit-(double)finance["debt"]))} more of bonds. Unsold at the limit opens a default spell.");
                    Heading("Treasury");
                    string Change(string key)=>(double?)history?[key] is double d?"Change   "+(d>0?"+":"")+ReportMoney(d):"";
                    double treasury=(double)view["treasury"];
                    var reserve=ReportLine(body,46);
                    reserve.style.backgroundImage=Binding("inset");reserve.style.marginTop=4;
                    reserve.style.paddingLeft=reserve.style.paddingRight=9;
                    Edge(reserve,FineRule,.8f,3);
                    double? covered=(double?)history?["weeks"];
                    var fill=new VisualElement{pickingMode=PickingMode.Ignore};reserve.Add(fill);
                    fill.style.position=Position.Absolute;fill.style.left=fill.style.top=fill.style.bottom=0;
                    reserve.style.overflow=Overflow.Hidden;
                    fill.style.width=Length.Percent(covered.HasValue?100*Mathf.Clamp01((float)(covered.Value/(double)history["hi"])):treasury>0?100:0);
                    fill.style.backgroundImage=Binding("tab");
                    fill.style.unityBackgroundImageTintColor=new Color(1,.78f,.43f,.35f);
                    fill.style.backgroundColor=new Color(.54f,.32f,.08f,.74f);
                    fill.style.borderRightWidth=1;fill.style.borderRightColor=BarGold;
                    var title=ReportCopy(reserve,"Reserves",15,true);
                    title.style.flexGrow=1;title.style.unityTextAlign=TextAnchor.MiddleLeft;
                    Amount(reserve,treasury,0,16);
                    if((double?)history?["cashChange"] is double change){
                        ReportCopy(reserve,"  (");Amount(reserve,change,1);ReportCopy(reserve,")");
                    }
                    reserve.tooltip=$"The bar fills at {history?["hi"]:0} weeks of spending."+
                        (covered.HasValue?" Current cover · "+Span(covered.Value):"");
                    var cash=ReportLine(body,29);cash.style.justifyContent=Justify.Center;
                    string band="Cash band · no spending yet";
                    if((double?)history?["weeks"] is double weeks){
                        double lo=(double)history["lo"],hi=(double)history["hi"];
                        band=weeks<0?"Overdrawn · the treasury owes money":$"{Span(weeks)} of spending · Band {lo:0}–{hi:0} weeks"+(weeks<lo?" · below":weeks>hi?" · above":"");
                    }else if(expenses>0)band=Span((double)view["treasury"]/expenses)+" of spending";
                    ReportCopy(cash,band).style.color=BarBlue;
                    var forecast=books["forecast"];
                    if((string)forecast?["kind"]=="cash")Item("If nothing changes","in 5 years",(double?)forecast["in5"],0,tip:"A year’s average revenue less this week’s spending over five years, with no growth or new bonds.");
                    else if((string)forecast?["kind"]=="runs-out")ReportCopy(body,"If nothing changes, reserves run out in "+forecast["weeks"]+" weeks ("+forecast["when"]+")");
                    if(history?["treasury"] is JArray series&&series.Count>=3){
                        var values=series.Values<double>().ToArray();
                        double lo=(double)history["lowCash"],hi=(double)history["highCash"];
                        string caption=$"Treasury · last {values.Length} weeks"+(hi>lo?" · shaded cash band":"")+(values.Min()<0&&Math.Max(hi,values.Max())>0?" · dashed £0":"");
                        ReportTrend(body,values,lo,hi,caption);
                    }
                    Heading("Investment Pool");
                    Item("Investment Pool",Change("poolChange"),(double?)books["pool"],0,null,"pool:"+nation,"Owners’ cash waiting to be invested pays for private building sites.");
                    Heading("Loans");
                    if(Flag(finance["spell"])){
                        var warning=ReportCopy(body,"In default",14,true);
                        warning.style.color=BarRed;warning.pickingMode=PickingMode.Position;
                        warning.tooltip="No bonds sell and spending is capped at revenue until debt falls below the credit limit.";
                    }
                    var terms=ReportLine(body,32);terms.style.justifyContent=Justify.SpaceAround;
                    var rate=ReportCopy(terms,"Interest rate  "+((double?)books["assetRate"] is double r?$"{r*100:0.0}%":"—"),14,true);
                    rate.pickingMode=PickingMode.Position;
                    rate.tooltip="Bank rate plus the risk premium";
                    var ceiling=ReportCopy(terms,"Credit  "+ReportMoney(finance["limit"]),14,true);
                    ceiling.pickingMode=PickingMode.Position;ceiling.tooltip="No bonds sell above the credit limit.";
                    Item("Principal","",(double)finance["debt"],0);
                    if((double?)finance["limit"] is double credit){
                        double left=Math.Max(0,credit-(double)finance["debt"]);
                        Item("Remaining Credit","of "+ReportMoney(credit),left,0);
                        var track=ReportLine(body,7);track.style.backgroundColor=Color.black;
                        var roomBar=new VisualElement();track.Add(roomBar);
                        roomBar.style.width=Length.Percent(credit>0?Mathf.Clamp01((float)(left/credit))*100:0);
                        roomBar.style.height=5;roomBar.style.backgroundColor=BarGold;
                        track.tooltip="Credit limit less outstanding bonds. The bar shows the share still available.";
                    }else{
                        var remaining=Item("Remaining Credit","",null,0,tip:"Credit limit less the principal. Not available until the credit limit is known.");
                        Art(remaining,"ui-ic-lock",14,14);
                        ReportCopy(remaining," Not yet",13).style.color=MutedInk;
                    }
                    bondShortcut=ReportLink(body,"Issue or repay bonds",null);
                }else{
                    var types=books["types"].Children<JObject>().ToList();
                    string Name(string type)=>(string)setup.Tables.Find("buildings",type)?["name"]??type;
                    string Good(string good)=>(string)setup.Tables.Find("goods",good)?["name"]??good;
                    string StateId(JToken x)=>x?.Type==JTokenType.Integer?(string)setup.Tables["states"][(int)x]["id"]:(string)x;
                    string Place(JToken x)=>(string)setup.Tables.Find("states",StateId(x))?["name"]??StateId(x)??"—";
                    string Reason(JToken x)=>(string)x["reason"]??$"Builds in {x["places"]} states";
                    string Status(JToken site)=>(int?)site["stall"]>0?$"stalled {site["stall"]} wk":
                        (int?)site["stuck"]>=2?$"idle {site["stuck"]} wk"+
                            ((double?)site["crew"]<.01?" · no construction workers":Flag(site["pub"])?" · government construction funding":""):"working";
                    var over=books["coming"].Where(x=>(double)x["value"]>(double)books["growth"]).ToList();
                    bool hot=Flag(books["hot"]);
                    if(hot||over.Count>=3){
                        var warning=WelcomeLine(body,"ui-ic-warning",25);
                        var title=ReportCopy(warning,"Investment boom"+(hot?" · Credit is overheating":""),16,true);
                        title.style.flexShrink=1;title.style.color=BarGold;
                        if(over.Count>0){
                            ReportCopy(body,$"Construction exceeds expected demand for {over.Count} goods. Prices will fall when the new sites open.");
                            var goods=ReportLine(body);goods.style.flexWrap=Wrap.Wrap;
                            foreach(var x in over.Take(4)){
                                string id=(string)x["id"];
                                ReportLink(goods,Good(id),()=>Navigate("good",id));
                            }
                        }
                        ReportLink(body,"Open credit tools",()=>panel.ScrollTo(creditPanel));
                    }
                    var sites=books["sites"].Children<JObject>().ToList();
                    var holds=types.Where(x=>!string.IsNullOrEmpty((string)x["hold"])&&(double?)x["gap"]>0)
                        .GroupBy(x=>(string)x["hold"]).OrderByDescending(group=>group.Count()).ToList();
                    int starts=types.Count(x=>string.IsNullOrEmpty((string)x["hold"]));
                    if(Flag(books["returnsKnown"])){
                        var stalled=sites.Where(x=>(int?)x["stall"]>0).ToList();
                        bool warn=stalled.Count>sites.Count/3d||(starts==0&&holds.Count>0);
                        var outlook=new VisualElement();body.Add(outlook);
                        outlook.style.backgroundImage=Binding(warn?"tab":"summary");
                        outlook.style.paddingTop=outlook.style.paddingBottom=5;
                        outlook.style.paddingLeft=outlook.style.paddingRight=7;
                        Edge(outlook,FineRule,.7f,3);
                        outlook.style.borderLeftWidth=3;
                        outlook.style.borderLeftColor=warn?BarGold:starts>0?BarGreen:BarBlue;
                        var header=WelcomeLine(outlook,warn?"ui-ic-warning":"ui-ic-check",17);
                        var headline=ReportCopy(header,(starts>0?$"Investors are building {starts} types":"Investors start nothing new")+
                            (sites.Count>0?$" · {sites.Count} sites under way":""),14,true);
                        headline.style.flexShrink=1;headline.style.unityTextAlign=TextAnchor.MiddleLeft;
                        int blocked=holds.Sum(g=>g.Count());
                        var why=new System.Collections.Generic.List<string>{
                            blocked==0?"Nothing profitable is being held back.":$"{blocked} profitable building types are held back."
                        };
                        foreach(var group in holds){
                            string names=string.Join(", ",group.Take(3).Select(x=>Name((string)x["type"])));
                            why.Add($"{group.Count()} held · {Reason(group.First())} ({names}"+(group.Count()>3?"…)":")"));
                        }
                        if(stalled.Count>0){
                            var needs=stalled.SelectMany(x=>((x["want"] as JObject)?.Properties()??Enumerable.Empty<JProperty>()))
                                .Where(x=>(double)x.Value>0).GroupBy(x=>x.Name)
                                .OrderByDescending(g=>g.Sum(x=>(double)x.Value)).Take(3).Select(g=>Good(g.Key));
                            why.Add($"{stalled.Count} of {sites.Count} sites stalled · "+string.Join(", ",needs));
                        }
                        outlook.tooltip=string.Join("\n",why);
                        var links=ReportLine(outlook);links.style.flexWrap=Wrap.Wrap;
                        switch(holds.FirstOrDefault()?.Key){
                            case "below_hurdle":
                                var first=holds[0].First();
                                ReportLink(links,"Build "+Name((string)first["type"]),()=>Plan((string)first["type"],StateId(first["state"])));
                                break;
                            case "no_staff":
                                ReportLink(links,"See workforce",()=>Open("workforce"));
                                ReportLink(links,"See population",()=>Open("population"));break;
                            case "no_imports":ReportLink(links,"See imports",()=>Open("trade"));break;
                            case "low_employment":
                                ReportLink(links,"See buildings",()=>Open("buildings"));
                                ReportLink(links,"See workforce",()=>Open("workforce"));break;
                            case "mothballed":ReportLink(links,"See buildings",()=>Open("buildings"));break;
                        }
                        if(stalled.Count>0)ReportLink(links,"Open government construction funding",()=>{SelectBudgetTab(0);JumpTo(spendingAnchor);});
                    }
                    Heading("Investors");
                    Item("Investment pool","",(double?)books["pool"],0,null,"pool:"+nation);
                    if(books["held"] is JObject held){
                        string type=(string)held["type"];
                        string place=(int?)held["state"] is int s?" in "+setup.Tables["states"][s]["name"]:"";
                        var reason=(string)types.FirstOrDefault(t=>(string)t["type"]==type)?["reason"]??((string)held["why"])?.Replace('_',' ');
                        ReportLink(body,"Held back · "+Name(type)+place+" · See why",()=>Plan(type,StateId(held["state"])));
                        if(!string.IsNullOrEmpty(reason))ReportCopy(body,reason,13).style.color=BarGold;
                    }else{
                        var clear=ReportLine(body,34);clear.style.backgroundImage=Binding("inset");
                        clear.style.paddingLeft=clear.style.paddingRight=8;
                        ReportCopy(clear,"Held back",14).style.flexGrow=1;
                        Art(clear,"ui-ic-check",15,15);
                        ReportCopy(clear,"None · Investors are not holding back",13).style.color=BarGreen;
                    }
                    ReportCopy(body,"The investment pool pays the full cost of new private construction, including railways and projects abroad.");
                    body=page;
                    void Fold(string label,Action<VisualElement> draw){
                        var button=ReportLink(body,"›   "+label,()=>{});
                        button.style.marginTop=3;button.style.minHeight=30;
                        button.style.unityTextAlign=TextAnchor.MiddleLeft;
                        button.style.paddingLeft=9;
                        button.style.fontSize=14;
                        Edge(button,FineRule,0,1);
                        BudgetStrip(button);
                        button.RegisterCallback<PointerLeaveEvent>(_=>button.style.unityBackgroundImageTintColor=new Color(.86f,.87f,.81f,.55f));
                        var more=new VisualElement();body.Add(more);
                        void Toggle(){
                            if(more.childCount==0){button.text="˅   "+label;draw(more);openBudgetLines.Add(label);}
                            else{button.text="›   "+label;more.Clear();openBudgetLines.Remove(label);}
                        }
                        button.clicked+=Toggle;
                        if(openBudgetLines.Contains(label))Toggle();
                    }
                    void Sorted(VisualElement parent,System.Collections.Generic.IEnumerable<JToken> rows,Action<VisualElement,JToken> render,
                        params (string title,bool numeric,Func<JToken,IComparable> key)[] columns)
                    {
                        var strip=ReportLine(parent);strip.style.flexWrap=Wrap.Wrap;
                        var list=new VisualElement();parent.Add(list);
                        void Show(System.Collections.Generic.IEnumerable<JToken> items){
                            list.Clear();
                            foreach(var x in items)render(list,x);
                        }
                        var order=new ListSort(ReportOrder(panel,"capital:"+columns[0].title));
                        void Refresh(){
                            if(order.Key==null){Show(rows);return;}
                            var column=columns.First(c=>c.title==order.Key);
                            Show(order.Descending?rows.OrderByDescending(column.key):rows.OrderBy(column.key));
                        }
                        foreach(var col in columns){
                            var label=ReportCopy(strip,col.title,12,true);
                            label.style.flexGrow=1;label.style.marginRight=6;
                            label.style.minHeight=24;label.style.flexShrink=0;label.style.color=BarGold;
                            order.Bind(label,col.title,col.numeric,Refresh);
                        }
                        Refresh();
                    }
                    Fold("Being built, by good",parent=>{
                        if(!books["coming"].HasValues){
                            ReportCopy(parent,sites.Count==0?"Nothing being built.":"No site under way makes a traded good. These sites provide services or government construction.");return;
                        }
                        Sorted(parent,books["coming"],(list,x)=>{
                            string id=(string)x["id"];
                            var row=ReportLine(list,33);
                            Art(row,"g-"+id,25,25);
                            ReportLink(row,Good(id),()=>Navigate("good",id)).style.flexGrow=1;
                            bool excess=(double)x["value"]>(double)books["growth"];
                            var change=ReportCopy(row,(double)x["value"]==-1?"New good · none made yet":(excess?"▼ ":"")+"+"+ReportRate(x["value"])+" coming");
                            if(excess)change.style.color=BarRed;
                            change.pickingMode=PickingMode.Position;
                        },("Good",false,x=>Good((string)x["id"])),("Being built vs made now",true,x=>(double)x["value"]));
                        ReportCopy(parent,$"▼ More than the {ReportRate(books["growth"])} demand growth expected over a build.",12);
                    });
                    Fold("Investor returns by building type",parent=>{
                        if(types.Count==0){
                            ReportCopy(parent,Flag(books["returnsKnown"])?"No building types open to investors":"Returns are not yet available.");return;
                        }
                        Sorted(parent,types.OrderByDescending(x=>(double?)x["gap"]).ThenBy(x=>(string)x["type"]),(list,type)=>{
                            string id=(string)type["type"],state=StateId(type["state"]);
                            var card=new VisualElement();list.Add(card);card.style.marginTop=4;
                            card.style.backgroundImage=Binding("row");Edge(card,FineRule,.7f,3);
                            var title=ReportLine(card);
                            Art(title,BuildingPaintingKey(id),32,32);
                            ReportLink(title,Name(id),()=>Plan(id,state)).style.flexGrow=1;
                            if(!Flag(type["has"]))ReportCopy(title," New to us ",12,true).style.color=BarGold;
                            ReportLink(title,(string)type["hold"]!=null?"See why":"Build",()=>Plan(id,state));
                            var info=ReportLine(card,28);info.style.justifyContent=Justify.SpaceAround;
                            double gap=(double)type["gap"];
                            var ret=ReportCopy(info,$"Return {ReportRate(type["ret"])} a year",13,true);
                            ret.style.color=gap>0?BarGreen:BarRed;
                            ReportCopy(info,$"Needed {ReportRate(type["hurdle"])}");
                            ReportCopy(info,$"Margin {gap*100:+0.0;-0.0;±0.0}%");
                            var note=ReportLine(card);
                            if(state!=null)ReportLink(note,Place(type["state"]),()=>Navigate("state",state));
                            else ReportCopy(note,"Best place —");
                            var verdict=ReportCopy(note,Reason(type),13);verdict.style.flexShrink=1;verdict.style.flexGrow=1;
                        },("Building type",false,x=>Name((string)x["type"])),("Return",true,x=>(double?)x["ret"]),("Needed",true,x=>(double?)x["hurdle"]),
                          ("Margin",true,x=>(double?)x["gap"]),("Best place",false,x=>Place(x["state"])),("Investors",false,Reason));
                        ReportCopy(parent,"As of the last month end. Investors compare national and local returns against the required return and check available workers. Idle levels reopen first. New lines require more local orders than production.",12);
                    });
                    if((bool?)books["levies"]?["on"]==true)Fold("Your incentives",parent=>{
                        var active=books["levies"]?["nudges"];
                        if(active?.HasValues!=true){ReportCopy(parent,"No incentives running. Set subsidies, licence fees and return guarantees on a building’s page.");return;}
                        string Incentive(JToken x)=>(string)x["kind"] switch{
                            "subsidy"=>"Subsidy","licence"=>"Licence fee","guarantee"=>"Return guarantee",_=>(string)x["kind"]
                        };
                        string Target(JToken x)=>(string)x["kind"]=="guarantee"?(string)x["building"]:Name((string)x["type"]);
                        Sorted(parent,active,(list,x)=>{
                            var row=ReportLine(list);row.style.flexWrap=Wrap.Wrap;
                            ReportCopy(row,Incentive(x)+"  ",13,true);
                            if((string)x["kind"]=="guarantee")ReportCopy(row,Target(x));
                            else ReportLink(row,Target(x),()=>Plan((string)x["type"]));
                            bool stopping=Choice("nudge","cancel",(string)x["id"])!=null;
                            ReportLink(row,stopping?"Pending":"Stop",()=>Submit("nudge",new{cancel=x["id"]})).SetEnabled(!stopping);
                            string rate=(string)x["kind"]=="guarantee"?"5% a year on book":$"{100*(double)x["rate"]:0}% of sales";
                            string left=(int?)x["until"] is int until?$"{Math.Max(0,Math.Ceiling((until-(int)books["week"])/52d*10)/10)} years left":"until stopped";
                            ReportCopy(list,rate+" · "+left);
                        },("Incentive",false,Incentive),("On",false,Target),("Rate",true,x=>(double?)x["rate"]),("Time",true,x=>(double?)x["until"]));
                    });
                    Fold("Building sites",parent=>{
                        if(sites.Count==0){ReportCopy(parent,"No sites being built");return;}
                        if(sites.Count>60)ReportCopy(parent,$"60 furthest along of {sites.Count}");
                        System.Collections.Generic.IEnumerable<JProperty> Required(JToken site)=>
                            (site["want"] as JObject)?.Properties().Where(x=>(double)x.Value>0)??Enumerable.Empty<JProperty>();
                        Sorted(parent,sites.Take(60),(list,site)=>{
                            string type=(string)site["type"];
                            var state=setup.Tables["states"][(int)site["state"]];
                            var card=new VisualElement();list.Add(card);
                            card.style.backgroundImage=Binding("row");
                            card.style.marginTop=4;
                            card.style.paddingLeft=card.style.paddingRight=4;
                            card.style.paddingBottom=4;
                            Edge(card,FineRule,.6f,3);
                            var row=ReportLine(card);row.style.minHeight=39;
                            Art(row,"b-"+type,32,32);
                            var project=ReportLink(row,Name(type)+" × "+site["size"],()=>Plan(type,(string)state["id"]));
                            project.style.flexGrow=project.style.flexShrink=1;
                            var place=ReportLink(row,(string)state["name"],()=>Navigate("state",(string)state["id"]));
                            place.style.flexShrink=1;
                            ReportCopy(row,ReportRate(site["frac"]),13,true).style.width=46;
                            var track=ReportLine(card,5);track.style.backgroundColor=Color.black;
                            var bar=new VisualElement();track.Add(bar);
                            bar.style.width=Length.Percent(Mathf.Clamp01((float)site["frac"])*100);
                            bar.style.height=3;bar.style.backgroundColor=BarGold;
                            string status=Status(site);
                            var entry=Readout(card,$"Build time {site["weeks"]} weeks · Age {site["age"]} · "+status);
                            if(status!="working")entry.style.color=BarGold;
                            if((int?)site["stuck"]>=2)entry.tooltip="No work or deliveries. The bank takes over sites with outstanding loans after 52 idle weeks.";
                            var waiting=ReportLine(card);waiting.style.flexWrap=Wrap.Wrap;
                            if(Flag(site["priority"]))ReportCopy(waiting,"Priority    ",12,true).style.color=BarGold;
                            ReportCopy(waiting,"Waiting for   ",12).style.color=MutedInk;
                            var required=Required(site).Take(3).ToArray();
                            if(required.Length==0)ReportCopy(waiting,"nothing",12);
                            else foreach(var good in required){
                                var item=ReportLine(waiting,25);
                                Art(item,"g-"+good.Name,20,20);
                                string name=Good(good.Name);
                                ReportCopy(item,$"{name} · {(double)good.Value:0.##}    ",12).style.color=BarBlue;
                                BarAction(item,"Open "+name,()=>Navigate("good",good.Name));
                            }
                        },("Building",false,x=>Name((string)x["type"])),("State",false,x=>Place(x["state"])),("Size",true,x=>(double?)x["size"]),
                          ("Done",true,x=>(double?)x["frac"]),("Build time",true,x=>(double?)x["weeks"]),("Age",true,x=>(double?)x["age"]),
                          ("Status",false,Status),("Priority",true,x=>Flag(x["priority"])),
                          ("Waiting for",false,x=>Required(x).FirstOrDefault() is JProperty good?Good(good.Name):"nothing"));
                        ReportCopy(parent,"Sites as of the last month end.",12);
                    });
                }
                page.Add(creditPanel);
                Debt(view,creditPanel,tab,SelectBudgetTab,bondShortcut);
            }
            void SelectBudgetTab(int next)
            {
                if(activeVisit?.content!=panel)return;
                // Keep this visit's tab intact while Capital loads, even after Back restored an older visit.
                if(next==3 && !(books["types"] is JArray)){
                    Open("budget","capital");
                    return;
                }
                if(opening!=null){
                    CancelNavigation();
                    Refresh();
                }
                tab=next;
                Draw();
            }
            void Draw(bool preserveScroll=false)
            {
                treasuryRow=null;
                treasuryPosition.follow=false;
                lastBudgetTab=tab;page.Clear();body=page;tabs.Clear();
                if(!preserveScroll)panel.scrollOffset=Vector2.zero;
                foreach(int i in new[]{0,1,2,3}){
                    var button=ReportLink(tabs,new[]{"Overview","States","Assets","Capital"}[i],()=>SelectBudgetTab(i));
                    button.style.width=Length.Percent(24.4f);button.style.height=31;
                    button.style.fontSize=14;
                    ReportTab(button,tab==i);
                }
                if(tab==0){
                    Advice();
                    if(books["pressure"]?.Type==JTokenType.String){
                        var line=ReportLine(body,37);
                        ReportCopy(line,$"Tax pressure · {books["pressure"]} · {(int)books["effect"]:+0;-0;0} legitimacy   ",14);
                        ReportLink(line,$"Government · {books["legitimacy"]}/100",()=>Navigate("interests"));
                    }
                    Revenue();Spending();
                }else if(tab==1)States(false);
                else Finance();
            }
            if(tab==3 && !(books["types"] is JArray))tab=0;
            Draw();
            if(restoreTreasury && treasuryRow!=null)KeepTreasuryVisible(treasuryRow,true);
        }
    }
}
