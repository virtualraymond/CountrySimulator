using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using Ledger.Simulation;
using Newtonsoft.Json.Linq;
using UnityEngine;
using UnityEngine.UIElements;

namespace Ledger.Player
{
    public static partial class TradeOverviewScreen
    {
        sealed class Choices
        {
            public bool? domestic;
            public bool selectedOnly;
            public string foreignGood, domesticGood, state, country;
            public int partnerPage, shortagePage;
        }

        static readonly Color Brass = new Color32(173,142,87,255);
        static readonly Color Wheat = new Color32(250,219,157,255);
        static readonly Color Ivory = new Color32(241,230,206,255);
        static readonly Color Green = new Color32(156,224,182,255);
        static readonly Color Coral = new Color32(252,154,130,255);
        static readonly Color[] TileColors = {
            new Color32(51,103,95,255), new Color32(135,102,52,255),
            new Color32(84,102,129,255), new Color32(118,72,62,255)
        };

        static string Number(double n) => n.ToString(Math.Abs(n)<10?"0.##":"N0", CultureInfo.InvariantCulture);
        static string Quantity(JToken value) => (double?)value is double n ?
            (n>0 && n<.01?"<0.01":Number(n)) : "—";
        static string Cash(double n)
        {
            double a=Math.Abs(n);
            if(a>0 && a<.01)return n<0?"−<£0.01":"<£0.01";
            return (n<0?"−£":"£")+(a>=1e6?Number(a/1e6)+"M":a>=1000?Number(a/1000)+"k":Number(a));
        }

        static VisualElement Strip(VisualElement parent,int height)
        {
            var row=new VisualElement();
            parent.Add(row);
            row.style.flexDirection=FlexDirection.Row;
            row.style.alignItems=Align.Center;
            row.style.flexShrink=0;
            row.style.height=height;
            return row;
        }

        static void Share(VisualElement child,float weight=1)
        {
            child.style.flexGrow=weight;
            child.style.flexBasis=0;
            child.style.minWidth=0;
        }

        static Label Caption(VisualElement parent,string text,int size=12,Color? ink=null,
            TextAnchor alignment=TextAnchor.MiddleCenter)
        {
            var label=new Label(text){pickingMode=PickingMode.Ignore};
            parent.Add(label);
            label.style.marginTop=label.style.marginBottom=label.style.marginLeft=label.style.marginRight=0;
            label.style.fontSize=size;
            label.style.color=ink??Ivory;
            label.style.unityTextAlign=alignment;
            label.style.overflow=Overflow.Hidden;
            label.style.whiteSpace=WhiteSpace.NoWrap;
            label.style.textOverflow=TextOverflow.Ellipsis;
            return label;
        }

        static Button Command(VisualElement parent,string text,Action click)
        {
            var b=new Button(click){text=text};
            parent.Add(b);
            CampaignScreen.Enamel(b);
            b.style.fontSize=12;
            b.style.height=26;
            b.style.marginLeft=b.style.marginRight=1;
            Share(b);
            return b;
        }

        static VisualElement Heading(VisualElement parent,string title,string hint="")
        {
            var bar=Strip(parent,26);
            bar.style.backgroundImage=CampaignScreen.Lacquer(true);
            CampaignScreen.Edge(bar,Brass);
            bar.style.paddingLeft=bar.style.paddingRight=6;
            Share(Caption(bar,title,13,Wheat,TextAnchor.MiddleLeft));
            if(hint!="")Caption(bar,hint,11);
            return bar;
        }

        static void Figures(VisualElement parent,params (string title,string value,string tip)[] cells)
        {
            var band=Strip(parent,48);
            foreach(var item in cells)
            {
                var cell=new VisualElement {tooltip=item.tip};
                band.Add(cell);
                Share(cell);
                cell.style.borderLeftWidth=1;
                cell.style.borderLeftColor=Brass;
                Caption(cell,item.title,11,Wheat);
                Caption(cell,item.value,15);
            }
        }

        static void Columns(VisualElement band,params string[] values)
        {
            for(int i=0;i<values.Length;i++)
            {
                var label=Caption(band,values[i],11,null,i==0?TextAnchor.MiddleLeft:TextAnchor.MiddleRight);
                Share(label,i==0?1.6f:1);
                label.style.whiteSpace=WhiteSpace.Normal;
            }
        }

        static void ShortageColumns(VisualElement band,params string[] values)
        {
            for(int i=0;i<values.Length;i++)
            {
                var label=Caption(band,values[i],11,null,i<3?TextAnchor.MiddleLeft:TextAnchor.MiddleRight);
                Share(label,i switch {0=>1.35f,1=>1.18f,2=>1.45f,3=>.85f,_=>.68f});
                label.style.marginLeft=label.style.marginRight=3;
                label.style.whiteSpace=WhiteSpace.Normal;
            }
        }

        static void Explain(VisualElement host,string text)
        {
            var label=Caption(host,text,12,null,TextAnchor.MiddleLeft);
            label.style.whiteSpace=WhiteSpace.Normal;
            label.style.marginTop=label.style.marginBottom=4;
        }

        static VisualElement Record(VisualElement parent,bool selected,Action click)
        {
            var row=Strip(parent,40);
            CampaignScreen.MarketSurface(row);
            row.style.paddingLeft=row.style.paddingRight=selected?2:4;
            if(selected)CampaignScreen.Edge(row,Wheat,2);
            row.AddManipulator(new Clickable(click));
            return row;
        }

        const int PageSize=6;
        static void Pages(VisualElement bar,int index,int count,Action<int> set)
        {
            if(count<=PageSize)return;
            void Step(string symbol,int page,bool enabled)
            {
                var b=Command(bar,symbol,()=>set(page));
                b.style.flexGrow=0;
                b.style.flexBasis=28;
                b.style.height=22;
                b.SetEnabled(enabled);
            }
            Step("‹",index-1,index>0);
            Caption(bar,$"{index+1} / {(count+PageSize-1)/PageSize}",11);
            Step("›",index+1,(index+1)*PageSize<count);
        }

        public static void Show(VisualElement root, GameTables tables, JObject view, Action<JObject> issue,
            Action back, Action<string,string> open=null, Action<string,string> navigate=null,
            Action<string,string> plan=null, Func<VisualElement,string,string,string,int,Button> buildSeal=null)
        {
            root.Clear();
            var panel=root as ScrollView ?? new ScrollView();
            if(panel!=root){root.Add(panel);panel.style.flexGrow=1;}
            var memory=CampaignScreen.ReportMemory<Choices>(root);
            string[] entry=((string)view["selectedState"]??"").Split(':');
            memory.domestic??=entry[0]=="domestic";
            if(entry.Length>1)
            {
                if(entry[0]=="domestic")memory.domesticGood??=entry[1];
                if(entry[0]=="foreign")memory.foreignGood??=entry[1];
            }
            var data=view["trade"] as JObject;
            string Name(string type,string id)=>string.IsNullOrEmpty(id)?"—":(string)tables.Find(type,id)?["name"]??id;
            string State(JToken r)=>(string)r?["state"];
            string Key(JToken r)=>(string)r?["good"];
            string Good(JToken r)=>Name("goods",Key(r));
            string Place(JToken r)=>Name("states",State(r));
            string Partner(JToken r)=>(string)r?["name"]??(string)r?["id"]??"—";
            double Value(JToken r,string field)=>(double?)r?[field]??0;
            double Total(JToken r)=>Value(r,"exportValue")+Value(r,"importValue");
            var goods=(data?["goods"] as JArray??new JArray()).ToArray();
            JToken[] rankedShortages=null,filteredShortages=null;
            string filteredGood=null;
            bool restoreShortage=true;
            JToken[] shipmentGoods=null;
            int stateCount=0,goodCount=0,heldCount=0;
            int week=(int?)data?["week"]??(int?)view["week"]??0;
            var banner=Strip(panel,60);
            CampaignScreen.ReportPainting(banner,"bn-port",.62f);
            CampaignScreen.Art(banner,"ui-nav-market",42,42);
            var caption=new VisualElement();
            banner.Add(caption);
            Share(caption);
            Caption(caption,Name("nations",(string)view["nation"])+" Market",18,Wheat,TextAnchor.MiddleLeft);
            Caption(caption,week>0?"Weekly report   ·   Week "+week:"Awaiting the first weekly report",12,Ivory,TextAnchor.MiddleLeft);
            var tabs=Strip(panel,30);
            Button foreign=null,domestic=null;
            var body=new VisualElement();
            foreign=Command(tabs,"Foreign Trade",()=>Switch(false));
            domestic=Command(tabs,"Domestic Trade",()=>Switch(true));
            panel.Add(body);
            body.style.flexShrink=0;
            void Switch(bool local)
            {
                memory.domestic=local;
                panel.scrollOffset=Vector2.zero;
                Draw();
            }
            void Select(string id)
            {
                if(memory.domestic==true)
                {
                    memory.domesticGood=id;
                    memory.state=null;
                    if(memory.selectedOnly)memory.shortagePage=0;
                }
                else {memory.foreignGood=id;memory.country=null;}
                Draw();
            }
            void VisitPartner(JToken partner)
            {
                string target=(string)partner["id"];
                if(string.IsNullOrEmpty(target))return;
                if((string)partner["panel"]=="overseas")navigate?.Invoke("overseas",target);
                else open?.Invoke("diplomacy",target);
            }

            void ForeignMenu(VisualElement row,JToken r,string field,string summary)
            {
                string id=Key(r);
                var links=new List<(string,string,Action)> {
                    ("","Good information",()=>navigate?.Invoke("good",id))
                };
                var bars=new List<(string,string,double)>(4);
                double total=Value(r,field);
                foreach(var partner in (r["partners"] as JArray??new JArray()).OrderByDescending(p=>Value(p,field)))
                {
                    double amount=Value(partner,field);
                    if(amount<=0 || total<=0)continue;
                    string share=Number(100*amount/total)+"%";
                    string name=Partner(partner);
                    if(bars.Count<4)bars.Add((name,Cash(amount),amount/total));
                    if(!string.IsNullOrEmpty((string)partner["id"]))
                        links.Add(("Trading partners",name+"   "+share,()=>VisitPartner(partner)));
                }
                links.Add(("","Trade orders",()=>open?.Invoke("trade","orders:"+id)));
                links.Add(("","Tariffs",()=>open?.Invoke("trade","tariffs:"+id)));
                bool export=field=="exportValue";
                string footer=(export?"Export policy   ":"Import policy   ")+Policy(r[export?"export":"import"]);
                string detail=Quantity(r[export?"exports":"imports"])+" units   ·   Leading partners by value";
                Interactions(row,row.Q<Image>()?.image as Texture2D,Good(r),summary,detail,
                    new HoverData(bars.ToArray(),footer),links.ToArray());
            }

            void DomesticMenu(VisualElement row,JToken r,string summary,string detail)
            {
                string id=Key(r);
                var links=new List<(string,string,Action)> {
                    ("","Good information",()=>navigate?.Invoke("good",id)),
                    ("","Local prices",()=>open?.Invoke("markets",State(r))),
                    ("Transport","View freight capacity",()=>navigate?.Invoke("freight",null)),
                    ("Transport","Inspect railways",()=>open?.Invoke("trade","railways")),
                    ("Transport","Open construction",()=>open?.Invoke("construction",null))
                };
                string source=(string)r["source"];
                string footer="No domestic surplus reported.";
                if(!string.IsNullOrEmpty(source))
                {
                    string name=Name("states",source);
                    footer=name+" has "+Quantity(r["surplus"])+" surplus units. Potential supplier.";
                    links.Add(("","Supplying state · "+name,()=>navigate?.Invoke("state",source)));
                }
                links.Add(("","Orders",()=>open?.Invoke("trade","orders:"+id)));
                var bars=(double?)r["freight"] is double sent
                    ? new[]{("Inbound cargo sent","",sent)}
                    : Array.Empty<(string,string,double)>();
                Interactions(row,row.Q<Image>()?.image as Texture2D,Place(r)+" · "+Good(r),summary,detail,
                    new HoverData(bars,footer,true),links.ToArray());
            }
            void Draw()
            {
                bool local=memory.domestic==true;
                CampaignScreen.MarketTab(foreign,!local);
                CampaignScreen.MarketTab(domestic,local);
                body.Clear();
                if(data==null || goods.Length==0)Explain(body,"Trade is unavailable on this map.");
                else if(week<=0)
                {
                    Explain(body,"Weekly trade figures available after week 1.");
                    if(local)
                    {
                        Heading(body,"Domestic shipments","Between states");
                        Explain(body,"After the first dispatch, choose a good to compare units sent, received and still in transit. Regional shortfalls show where demand exceeds supply and which states have a surplus.");
                    }
                    else
                    {
                        Heading(body,"Foreign trade","Across borders");
                        Explain(body,"Once merchants trade abroad, compare export and import values by good and inspect your largest trading partners. You can review tariffs and trade orders before the first report.");
                    }
                }
                else if(local)Domestic();
                else Foreign();
                string selected=local?memory.domesticGood:memory.foreignGood;
                root.userData=(local?"domestic:":"foreign:")+selected;
                if(open==null || data==null || goods.Length==0)return;
                string suffix=string.IsNullOrEmpty(selected)?"":":"+selected;
                int pending=(int?)data?["pending"]??0;
                if(pending>0)Explain(body,(pending==1?"1 pending trade order":pending+" pending trade orders")+" · Awaiting settlement");
                var actions=Strip(body,32);
                Command(actions,"Trade desk",()=>open("trade","quotes"));
                Command(actions,"Tariffs",()=>open("trade","tariffs"+suffix));
                Command(actions,"Orders",()=>open("trade","orders"+suffix));
                Command(actions,"Charts",()=>open("trade","charts"));
            }
            void Picker(JToken[] list,JToken selected)
            {
                if(selected==null || list.Length==0)return;
                int index=Array.IndexOf(list,selected);
                var row=Strip(body,34);
                CampaignScreen.MarketSurface(row);
                void Move(int delta)=>Select(Key(list[(index+delta+list.Length)%list.Length]));
                var prev=Command(row,"‹",()=>Move(-1));
                CampaignScreen.GoodsPicture(row,Key(selected),28);
                Share(Caption(row,Good(selected),14,Wheat),5);
                Caption(row,$"{index+1} / {list.Length}",11);
                var next=Command(row,"›",()=>Move(1));
                prev.SetEnabled(list.Length>1);
                next.SetEnabled(list.Length>1);
            }

            void Map(VisualElement pair,string title,string field,double total)
            {
                var column=new VisualElement();
                pair.Add(column);
                Share(column);
                Heading(column,title,"By value");
                var surface=Strip(column,134);
                surface.style.alignItems=Align.Stretch;
                if(total<=0){Share(Caption(surface,"No "+title.ToLowerInvariant()));return;}
                var ranked=goods.Where(r=>Value(r,field)>0).OrderByDescending(r=>Value(r,field)).ToArray();
                int limit=Math.Min(4,ranked.Length);
                // A fourth tile can represent a long tail. Preserve true areas even for thin slivers.
                void Split(VisualElement parent,int first,int end,double sum,bool across)
                {
                    parent.style.overflow=Overflow.Hidden;
                    if(end-first==1)
                    {
                        var r=ranked[first];
                        bool other=first==3 && ranked.Length>4;
                        string titleText=other?"Other":Good(r);
                        parent.style.backgroundColor=TileColors[first];
                        parent.style.justifyContent=Justify.Center;
                        parent.style.alignItems=Align.Center;
                        bool on=memory.country==null && (other
                            ? ranked.Skip(first).Any(g=>Key(g)==memory.foreignGood)
                            : memory.foreignGood==Key(r));
                        CampaignScreen.Edge(parent,on?Wheat:Color.black,on?2:1);
                        if(!other)CampaignScreen.GoodsPicture(parent,Key(r),23);
                        var name=Caption(parent,titleText,11);
                        var value=Caption(parent,Cash(sum),11,Wheat);
                        // Keep the icon when the full name cannot fit. The hover retains every figure.
                        parent.RegisterCallback<GeometryChangedEvent>(e=>{
                            float width=e.newRect.width-6,height=e.newRect.height-6;
                            bool icon=!other && width>=19 && height>=21;
                            if(!other)parent[0].style.display=icon?DisplayStyle.Flex:DisplayStyle.None;
                            float free=height-(icon?23:0);
                            bool Fits(Label text)=>text.MeasureTextSize(text.text,0,VisualElement.MeasureMode.Undefined,
                                0,VisualElement.MeasureMode.Undefined).x+4<=width;
                            bool showValue=free>=16 && Fits(value);
                            value.style.display=showValue?DisplayStyle.Flex:DisplayStyle.None;
                            name.style.display=free>=(showValue?33:16) && Fits(name)?DisplayStyle.Flex:DisplayStyle.None;
                        });
                        string summary=title+"   "+Cash(sum)+"   ·   "+Number(100*sum/total)+"%";
                        if(other)
                        {
                            var rest=ranked.Skip(first).ToArray();
                            double tailValue=rest.Sum(x=>Value(x,field));
                            parent.AddManipulator(new Clickable(()=>{
                                int index=Array.FindIndex(rest,x=>Key(x)==memory.foreignGood);
                                Select(Key(rest[(index+1)%rest.Length]));
                            }));
                            Interactions(parent,null,"Other goods",summary,"Select to cycle through these goods.",
                                new HoverData(rest.Take(4).Select(x=>(Good(x),Cash(Value(x,field)),Value(x,field)/tailValue)).ToArray(),
                                    "Right-click to choose any of the "+rest.Length+" goods."),
                                rest.Select(x=>("Goods",Good(x)+"   "+Cash(Value(x,field)),(Action)(()=>Select(Key(x))))).ToArray());
                        }
                        else
                        {
                            parent.AddManipulator(new Clickable(()=>Select(Key(r))));
                            ForeignMenu(parent,r,field,summary);
                        }
                        return;
                    }
                    parent.style.flexDirection=across?FlexDirection.Row:FlexDirection.Column;
                    parent.style.alignItems=Align.Stretch;
                    if(sum<=0)return;
                    int mid=first+1;
                    double left=Value(ranked[first],field);
                    while(mid<end-1 && left+Value(ranked[mid],field)*.5<sum*.5)
                        left+=Value(ranked[mid++],field);
                    var a=new VisualElement();
                    var b=new VisualElement();
                    parent.Add(a);parent.Add(b);
                    Share(a,(float)(100*left/sum));
                    Share(b,(float)(100*(sum-left)/sum));
                    Split(a,first,mid,left,!across);
                    Split(b,mid,end,sum-left,!across);
                }
                Split(surface,0,limit,total,true);
            }

            string Policy(JToken policy)
            {
                if(!((int?)policy?["level"] is int level))return "—";
                string Describe(int n)=>n==0?"None":(Math.Abs(n)==1?"Low":Math.Abs(n)==2?"High":"Maximum")+
                    (n>0?" tariff":" subsidy");
                return Describe(level)+((int?)policy["pending"] is int next?" → "+Describe(next)+" queued":"");
            }

            void Foreign()
            {
                double x=goods.Sum(g=>Value(g,"exportValue")),m=goods.Sum(g=>Value(g,"importValue"));
                var selected=goods.FirstOrDefault(r=>Key(r)==memory.foreignGood)??goods.OrderByDescending(Total).First();
                memory.foreignGood=Key(selected);
                Figures(body,("Exports",Cash(x),"Weekly value of goods sold abroad"),
                    ("Imports",Cash(m),"Weekly value of goods bought abroad"),
                    ("Balance",Cash(x-m),Cash(x)+" exports less "+Cash(m)+" imports"),
                    ("Tariff revenue",(double?)data["income"] is double duty?Cash(duty):"—",
                        "Gross tariff receipts. Subventions: "+((double?)data["subsidy"] is double cost?Cash(cost):"—")));
                var pair=Strip(body,164);
                Map(pair,"Exports","exportValue",x);
                Map(pair,"Imports","importValue",m);
                var partners=(data["partners"] as JArray??new JArray()).Where(r=>Total(r)>0 && !string.IsNullOrEmpty((string)r["id"])).OrderByDescending(Total).ToArray();
                var bar=Heading(body,"Trading partners","By total value");
                memory.partnerPage=Math.Min(memory.partnerPage,Math.Max(0,(partners.Length-1)/PageSize));
                Pages(bar,memory.partnerPage,partners.Length,i=>{memory.partnerPage=i;memory.country=null;Draw();});
                if(partners.Length==0)Explain(body,"No foreign trade recorded this week.");
                else Columns(Strip(body,22),"Partner","Exports","Imports","Balance","Total");
                JToken active=null;
                foreach(var r in partners.Skip(memory.partnerPage*PageSize).Take(PageSize))
                {
                    string id=(string)r["id"];
                    bool chosen=memory.country==id;
                    if(chosen)active=r;
                    var row=Record(body,chosen,()=>{memory.country=chosen?null:id;Draw();});
                    double sold=Value(r,"exportValue"),bought=Value(r,"importValue");
                    Columns(row,Partner(r),Cash(sold),Cash(bought),Cash(sold-bought),Cash(sold+bought));
                    row[3].style.color=sold>=bought?Green:Coral;
                    Interactions(row,null,Partner(r),"Total trade   "+Cash(sold+bought),
                        "Exports   "+Cash(sold)+"\nImports   "+Cash(bought)+"\nBalance   "+Cash(sold-bought),
                        ("",(string)r["panel"]=="overseas"?"View overseas region":"View country",()=>VisitPartner(r)),
                        ("","Trade desk",()=>open?.Invoke("trade","quotes")),
                        ("Trade","Agreements",()=>open?.Invoke("trade","agreements")),
                        ("Trade","Orders",()=>open?.Invoke("trade","orders")));
                }
                if(active!=null)
                {
                    Heading(body,Partner(active),"By good");
                    var breakdown=new List<string>();
                    foreach(var item in goods)
                    {
                        var match=(item["partners"] as JArray)?.FirstOrDefault(p=>(string)p["id"]==memory.country);
                        if(match!=null && Total(match)>0)breakdown.Add(Good(item)+" "+Cash(Total(match)));
                    }
                    Explain(body,string.Join("   ·   ",breakdown));
                }
                Picker(goods,selected);
                var top=(selected["partners"] as JArray)?.OrderByDescending(Total).FirstOrDefault();
                Explain(body,"Exports "+Cash(Value(selected,"exportValue"))+"   ·   Imports "+Cash(Value(selected,"importValue"))+
                    (top!=null && Total(top)>0?"\nLargest partner   "+Partner(top)+"   ·   "+Cash(Total(top)):"")+
                    "\nImport policy   "+Policy(selected["import"])+"   ·   Export policy   "+Policy(selected["export"]));
            }

            void Domestic()
            {
                double ShareMissing(JToken r)=>Value(r,"shortfall")/Math.Max(1e-12,Value(r,"demand"));
                bool Held(JToken r)=>(double?)r["freight"] is double sent && sent<1;
                if(rankedShortages==null)
                {
                    rankedShortages=(data["domestic"] as JArray??new JArray()).OrderByDescending(Held)
                        .ThenByDescending(r=>Value(r,"shortfallValue")).ThenByDescending(ShareMissing).ToArray();
                    stateCount=rankedShortages.Select(State).Distinct().Count();
                    goodCount=rankedShortages.Select(Key).Distinct().Count();
                    heldCount=rankedShortages.Count(Held);
                }
                var rows=rankedShortages;
                var flows=shipmentGoods??=(data["domesticGoods"] as JArray??new JArray()).ToArray();
                var selected=flows.FirstOrDefault(r=>Key(r)==memory.domesticGood) ??
                    flows.FirstOrDefault(r=>Key(r)==Key(rows.FirstOrDefault())) ??
                    flows.OrderByDescending(r=>Value(r,"sent")+Value(r,"arrived")+Value(r,"transit")).FirstOrDefault();
                memory.domesticGood=Key(selected)??memory.domesticGood??Key(rows.FirstOrDefault());
                Figures(body,("States",stateCount.ToString(),"States with shortages"),
                    ("Goods",goodCount.ToString(),"Goods with shortages"),
                    ("Shortfalls",rows.Length.ToString(),"State and good pairs with demand above supply"),
                    ("Freight held",heldCount.ToString(),"Shortfalls with inbound cargo waiting for freight"));
                Heading(body,"Domestic shipments","National totals");
                Picker(flows,selected);
                if(selected!=null)
                {
                    var flow=new VisualElement();
                    body.Add(flow);
                    CampaignScreen.ReportPainting(flow,"ev-railway",.32f);
                    Figures(flow,("Sent this week",Quantity(selected["sent"]),"Units dispatched between home states"),
                        ("Arrived this week",Quantity(selected["arrived"]),"Units received, including earlier dispatches"),
                        ("In transit now",Quantity(selected["transit"]),"Units currently travelling between home states"));
                }
                else Explain(body,"No shipment figures available.");
                if(selected!=null && rankedShortages.Length>0)
                {
                    var controls=Strip(body,30);
                    void Filter(bool enabled)
                    {
                        if(memory.selectedOnly==enabled)return;
                        memory.selectedOnly=enabled;
                        memory.shortagePage=0;
                        restoreShortage=true;
                        Draw();
                    }
                    CampaignScreen.MarketTab(Command(controls,"All goods",()=>Filter(false)),!memory.selectedOnly);
                    CampaignScreen.MarketTab(Command(controls,"Only "+Good(selected),()=>Filter(true)),memory.selectedOnly);
                    if(memory.selectedOnly)
                    {
                        if(filteredGood!=memory.domesticGood || filteredShortages==null)
                        {
                            filteredGood=memory.domesticGood;
                            filteredShortages=rankedShortages.Where(r=>Key(r)==filteredGood).ToArray();
                        }
                        rows=filteredShortages;
                    }
                }
                if(restoreShortage)
                {
                    restoreShortage=false;
                    if(memory.state!=null)
                    {
                        int index=Array.FindIndex(rows,r=>State(r)==memory.state && Key(r)==memory.domesticGood);
                        if(index>=0)memory.shortagePage=index/PageSize;
                        else memory.state=null;
                    }
                }
                var bar=Heading(body,"Regional shortfalls","Freight delays first");
                bar.tooltip="Cargo waiting for freight comes first. Within each group, rank by shortfall × local price, then share of demand unmet.";
                memory.shortagePage=Math.Min(memory.shortagePage,Math.Max(0,(rows.Length-1)/PageSize));
                Pages(bar,memory.shortagePage,rows.Length,i=>{
                    memory.shortagePage=i;
                    memory.state=State(rows[i*PageSize]);
                    memory.domesticGood=Key(rows[i*PageSize]);
                    Draw();
                });
                if(rows.Length==0)Explain(body,memory.selectedOnly && selected!=null?
                    "No regional shortfalls reported for "+Good(selected)+".":"No regional shortfalls reported.");
                else
                {
                    var header=Strip(body,23);
                    header.style.paddingLeft=27;
                    header.style.paddingRight=4;
                    ShortageColumns(header,"Destination","Good","Surplus in","Shortfall","Sent");
                }
                var visible=rows.Skip(memory.shortagePage*PageSize).Take(PageSize);
                var focus=visible.FirstOrDefault(r=>Key(r)==memory.domesticGood && (memory.state==null || State(r)==memory.state));
                foreach(var r in visible)
                {
                    string state=State(r),source=Name("states",(string)r["source"]);
                    bool chosen=r==focus;
                    var row=Record(body,chosen,()=>{memory.state=state;memory.domesticGood=Key(r);Draw();});
                    string sent=(double?)r["freight"] is double ratio?(ratio>.995 && ratio<1?">99%":Number(100*ratio)+"%"):"—";
                    CampaignScreen.GoodsPicture(row,Key(r),23);
                    ShortageColumns(row,Place(r),Good(r),source,Quantity(r["shortfall"]),sent);
                    row[4].style.color=Coral;
                    string detail=((double?)r["shortfallValue"] is double cost?"Shortfall at local prices   "+Cash(cost)+"\n":"")+
                        "Demand "+Quantity(r["demand"])+"   ·   Supply "+Quantity(r["available"])+
                        "\nSent = inbound dispatches ÷ (dispatches + units waiting for freight). A dash means no cargo.";
                    DomesticMenu(row,r,"Shortfall "+Quantity(r["shortfall"])+"   ·   Sent "+sent,detail);
                }
                if(focus==null)return;
                Heading(body,Place(focus)+"   ·   "+Good(focus));
                Explain(body,"Demand "+Quantity(focus["demand"])+"   ·   Supply "+Quantity(focus["available"])+
                    "   ·   Shortfall "+Quantity(focus["shortfall"])+"\n"+
                    ((string)focus["source"] is string sourceId?Name("states",sourceId)+" has "+Quantity(focus["surplus"])+" surplus units. ":"No domestic surplus reported. ")+
                    (Held(focus)?"Some inbound cargo is waiting for freight.":"Review local supply and incoming shipments."));
            }
            Draw();
        }
    }
}
