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
            public readonly Tab foreign=new Tab(), home=new Tab();
        }

        sealed class Tab
        {
            public string selected;
            public Vector2 scroll;
            public readonly Dictionary<string,Detail> goods=new Dictionary<string,Detail>();
        }

        sealed class Detail
        {
            public bool expanded;
            public string selected;
            public int page;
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
        static string Quantity(JToken value) => (double?)value is double n ? Units(n) : "—";
        static string Units(double n,bool signed=false)
        {
            double a=Math.Abs(n);
            return (n<0?"−":signed && n>0?"+":"")+(a>0 && a<.01?"<0.01":Number(a));
        }
        static string Unmet(double missing,JToken demand)
        {
            if(!((double?)demand is double total) || total<=0)return "—";
            double percent=100*missing/total;
            if(percent>0 && percent<.1)return "<0.1%";
            if(percent>99.9 && percent<100)return ">99.9%";
            return percent.ToString("0.#",CultureInfo.InvariantCulture)+"%";
        }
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
            band.style.backgroundImage=CampaignScreen.Lacquer(true);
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

        static readonly Color Muted=new Color32(194,205,216,255);
        const string Valuation="Estimated £ totals use average weekly shipments at home prices. Exports use the origin price and imports the destination price.";

        static void Metric(VisualElement parent,string key,string primary,Color ink,
            string secondaryKey=null,string secondary=null)
        {
            var cell=new VisualElement {pickingMode=PickingMode.Ignore};
            parent.Add(cell);
            Share(cell);
            var amount=Caption(cell,primary,14,ink,TextAnchor.MiddleRight);
            amount.name="Trade-"+key;
            amount.style.unityFontStyleAndWeight=FontStyle.Bold;
            if(secondaryKey!=null)
                Caption(cell,secondary,11,Muted,TextAnchor.MiddleRight).name="Trade-"+secondaryKey;
        }

        static void ForeignFigures(VisualElement row,JToken item)
        {
            double exports=(double?)item["exports"]??0,imports=(double?)item["imports"]??0;
            double sold=(double?)item["exportValue"]??0,bought=(double?)item["importValue"]??0;
            double net=exports-imports,balance=sold-bought;
            Metric(row,"exports",Units(exports),Ivory,"exportValue",Cash(sold));
            Metric(row,"imports",Units(imports),Ivory,"importValue",Cash(bought));
            Metric(row,"net",Units(net,true),net==0?Ivory:net>0?Green:Coral,
                "netValue",(balance>0?"+":"")+Cash(balance));
        }

        static void Explain(VisualElement host,string text)
        {
            var label=Caption(host,text,12,null,TextAnchor.MiddleLeft);
            label.style.whiteSpace=WhiteSpace.Normal;
            label.style.marginTop=label.style.marginBottom=4;
        }

        static VisualElement Record(VisualElement parent,bool selected,Action click)
        {
            var row=Strip(parent,46);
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

        internal static string ReopenSelection(Dictionary<Type,object> choices,string fallback)
        {
            if(choices==null || !choices.TryGetValue(typeof(Choices),out var value) ||
                !(value is Choices memory) || memory.domestic==null)return fallback;
            return memory.domestic==true?"domestic:"+memory.home.selected:"foreign:"+memory.foreign.selected;
        }

        public static void Show(VisualElement root, GameTables tables, JObject view, Action<JObject> issue,
            Action back, Action<string,string> open=null, Action<string,string> navigate=null,
            Action<string,string> plan=null, Func<VisualElement,string,string,string,int,Button> buildSeal=null,bool revealSelection=false)
        {
            root.Clear();
            var panel=root as ScrollView ?? new ScrollView();
            if(panel!=root){root.Add(panel);panel.style.flexGrow=1;}
            var memory=CampaignScreen.ReportMemory<Choices>(root);
            string[] entry=((string)view["selectedState"]??"").Split(':');
            bool firstVisit=memory.domestic==null;
            memory.domestic??=entry[0]=="domestic";
            Tab Current()=>memory.domestic==true?memory.home:memory.foreign;
            string jump=(firstVisit || revealSelection) && entry.Length>1 && entry[1]!=""?entry[1]:null;
            if(jump!=null)Current().selected=jump;
            var reveal=new Dictionary<string,Action>();
            var tileBorders=new List<Action>();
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
            var flows=(data?["domesticGoods"] as JArray??new JArray()).ToArray();
            var shortages=(data?["domestic"] as JArray??new JArray()).ToLookup(Key);
            bool Held(JToken r)=>Value(r,"turned")>=.01;
            // The stop that keeps goods from this state, when one has no room.
            string Carriers(JToken r)=>(string)r["missing"]?["service"] switch {"haulage"=>"Haulage","railfreight"=>"Rail freight","shipping"=>"Shipping",_=>null};
            string Stop(JToken r)=>Name("states",(string)r["missing"]?["state"]);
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
                if(memory.domestic==local)return;
                Current().scroll=panel.scrollOffset;
                memory.domestic=local;
                Draw();
                var target=Current();
                panel.schedule.Execute(()=>{if(Current()==target)panel.scrollOffset=target.scroll;});
            }
            void Select(string id)
            {
                if(reveal.TryGetValue(id,out var show))show();
            }
            void Remember(string id)
            {
                Current().selected=id;
                root.userData=(memory.domestic==true?"domestic:":"foreign:")+id;
                foreach(var paint in tileBorders)paint();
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
                var links=new List<(string,string,Action,string)> {
                    ("","Good information",()=>navigate?.Invoke("good",id),null)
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
                        links.Add(("Trading partners",name+"   "+share,()=>VisitPartner(partner),(string)partner["panel"]=="overseas"?null:(string)partner["id"]));
                }
                links.Add(("","Trade orders",()=>open?.Invoke("trade","orders:"+id),null));
                links.Add(("","Tariffs",()=>open?.Invoke("trade","tariffs:"+id),null));
                bool export=field=="exportValue";
                string footer=(export?"Export policy   ":"Import policy   ")+Policy(r[export?"export":"import"]);
                string detail=Quantity(r["exports"])+" units exported   ·   "+Quantity(r["imports"])+" units imported\n"+Valuation;
                footer+="\n"+(export?"Import policy   ":"Export policy   ")+Policy(r[export?"import":"export"]);
                Interactions(row,(row.Q<Image>("TradeGoodArt")??row.Q<Image>())?.image as Texture2D,Good(r),summary,detail,
                    new HoverData(bars.ToArray(),footer),links.ToArray());
            }

            void DomesticMenu(VisualElement row,JToken r,string summary,string detail)
            {
                string id=Key(r);
                var links=new List<(string,string,Action,string)> {
                    ("","Good information",()=>navigate?.Invoke("good",id),null),
                    ("","Local prices",()=>open?.Invoke("markets",State(r)),null),
                    ("Transport","View freight capacity",()=>navigate?.Invoke("freight",null),null),
                    ("Transport","Inspect railways",()=>open?.Invoke("trade","railways"),null),
                    ("Transport","Open construction",()=>open?.Invoke("construction",null),null)
                };
                if(Held(r) && (bool?)r["missing"]?["mine"]==true && plan!=null)
                {
                    string type=(string)r["missing"]["build"],stop=(string)r["missing"]["state"];
                    links.Insert(2,("Transport","Plan "+Name("buildings",type)+" · "+Stop(r),()=>plan(type,stop),null));
                }
                string source=(string)r["source"];
                string footer="No domestic surplus reported.";
                if(!string.IsNullOrEmpty(source) && Value(r,"surplus")>=.01)
                {
                    string name=Name("states",source);
                    footer=name+" has "+Quantity(r["surplus"])+" surplus units. Potential supplier.";
                    links.Add(("","Supplying state · "+name,()=>navigate?.Invoke("state",source),null));
                }
                links.Add(("","Orders",()=>open?.Invoke("trade","orders:"+id),null));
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
                reveal.Clear();
                tileBorders.Clear();
                Remember(Current().selected);
                if(open!=null && data!=null && goods.Length>0)
                {
                    string Suffix()=>string.IsNullOrEmpty(Current().selected)?"":":"+Current().selected;
                    var actions=Strip(body,34);
                    actions.style.backgroundImage=CampaignScreen.Lacquer(true);
                    void Tool(string text,string icon,Action click)
                    {
                        var button=Command(actions,text,click);
                        button.style.paddingLeft=18;
                        var art=CampaignScreen.Art(button,icon,17,17);
                        art.style.position=Position.Absolute;
                        art.style.left=2;
                        art.style.top=Length.Percent(50);
                        art.style.marginTop=-8.5f;
                    }
                    Tool("Trade desk","ui-nav-trade",()=>open("trade","quotes"));
                    Tool("Tariffs","ui-nav-laws",()=>open("trade","tariffs"+Suffix()));
                    Tool("Orders","ui-nav-log",()=>open("trade","orders"+Suffix()));
                    Tool("Charts","ui-nav-market",()=>open("trade","charts"));
                    int pending=(int?)data["pending"]??0;
                    if(pending>0)Explain(body,(pending==1?"1 pending trade order":pending+" pending trade orders")+" · Awaiting settlement");
                }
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
                if(week>0 && jump!=null){Select(jump);jump=null;}
            }

            void Map(VisualElement pair,string title,string field,double total)
            {
                var column=new VisualElement();
                pair.Add(column);
                Share(column);
                Heading(column,title,"By value");
                var surface=Strip(column,106);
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
                        parent.name="TradeTile-"+field+"-"+(other?"other":Key(r));
                        void Border()
                        {
                            bool on=other?ranked.Skip(first).Any(g=>Key(g)==memory.foreign.selected)
                                :memory.foreign.selected==Key(r);
                            CampaignScreen.Edge(parent,on?Wheat:Color.black,on?2:1);
                        }
                        tileBorders.Add(Border);
                        Border();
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
                            parent.AddManipulator(new Clickable(()=>Select(Key(rest[0]))));
                            Interactions(parent,null,"Other goods",summary,"Open "+Good(rest[0])+" or right-click for all goods.",
                                new HoverData(rest.Take(4).Select(x=>(Good(x),Cash(Value(x,field)),Value(x,field)/tailValue)).ToArray(),
                                    "Right-click to choose any of the "+rest.Length+" goods."),
                                rest.Select(x=>("Goods",Good(x)+"   "+Cash(Value(x,field)),(Action)(()=>Select(Key(x))),Key(x))).ToArray());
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
                Figures(body,("Exports",Cash(x),Valuation),
                    ("Imports",Cash(m),Valuation),
                    ("Balance",Cash(x-m),Cash(x)+" exports less "+Cash(m)+" imports"),
                    ("Tariff revenue",(double?)data["income"] is double duty?Cash(duty):"—",
                        "Gross tariff receipts. Subventions: "+((double?)data["subsidy"] is double cost?Cash(cost):"—")));
                var pair=Strip(body,134);
                Map(pair,"Exports","exportValue",x);
                Map(pair,"Imports","importValue",m);
                Directory(goods,false);
            }

            double TradeUnits(JToken row,string key)=>key=="net"?Value(row,"exports")-Value(row,"imports"):Value(row,key);

            void Headers(VisualElement header,CampaignScreen.ListSort order,Action redraw,
                params (string key,string title)[] fields)
            {
                foreach(var field in fields)
                {
                    var label=Caption(header,field.title,11,Wheat,TextAnchor.MiddleRight);
                    Share(label);
                    order.Bind(label,field.key,true,redraw);
                }
            }

            void ForeignHeaders(VisualElement header,CampaignScreen.ListSort order,Action redraw)=>
                Headers(header,order,redraw,("exports","Exports"),("imports","Imports"),("net","Net units"));

            void Partners(VisualElement host,JToken item,Detail detail,Action refresh)
            {
                string good=Key(item);
                var order=new CampaignScreen.ListSort(CampaignScreen.ReportOrder(root,"partners:"+good));
                var partners=order.Apply((item["partners"] as JArray??new JArray()).Where(r=>Total(r)>0 && !string.IsNullOrEmpty((string)r["id"])).OrderByDescending(Total),
                    (r,_)=>Partner(r),TradeUnits).ToArray();
                int index=Array.FindIndex(partners,r=>(string)r["id"]==detail.selected);
                if(index>=0)detail.page=index/PageSize;
                Explain(host,"Import policy   "+Policy(item["import"])+"     ·     Export policy   "+Policy(item["export"]));
                var bar=Heading(host,"Trading partners",order.Key==null?"By total value":"By "+order.Key);
                detail.page=Math.Min(detail.page,Math.Max(0,(partners.Length-1)/PageSize));
                Pages(bar,detail.page,partners.Length,i=>{detail.page=i;detail.selected=null;refresh();});
                if(partners.Length==0)Explain(host,"No foreign trade recorded for "+Good(item)+" this week.");
                else
                {
                    var header=Strip(host,23);
                    header.style.paddingLeft=34;
                    header.style.paddingRight=6;
                    var title=Caption(header,"Partner",11,Wheat,TextAnchor.MiddleLeft);
                    Share(title,2);
                    void Rank(){detail.page=0;refresh();}
                    order.Bind(title,"partner",false,Rank);
                    ForeignHeaders(header,order,Rank);
                }
                foreach(var r in partners.Skip(detail.page*PageSize).Take(PageSize))
                {
                    string id=(string)r["id"];
                    bool chosen=detail.selected==id;
                    var row=Record(host,chosen,()=>{detail.selected=chosen?null:id;refresh();});
                    double sold=Value(r,"exportValue"),bought=Value(r,"importValue");
                    row.name="TradePartner-"+good+"-"+id;
                    row.style.paddingRight=chosen?4:6;
                    if((string)r["panel"]=="overseas")CampaignScreen.Art(row,"ui-nav-trade",26,18);
                    else CampaignScreen.NationBanner(row,id,26,18);
                    row[0].style.marginRight=4;
                    var name=Caption(row,Partner(r),12,Ivory,TextAnchor.MiddleLeft);
                    name.style.whiteSpace=WhiteSpace.Normal;
                    Share(name,2);
                    ForeignFigures(row,r);
                    Interactions(row,null,Partner(r),Good(item)+"   ·   "+Cash(sold+bought),
                        "Exports   "+Cash(sold)+"   ·   "+Quantity(r["exports"])+" units\nImports   "+Cash(bought)+"   ·   "+Quantity(r["imports"])+" units\nBalance   "+Cash(sold-bought)+"\n"+Valuation,
                        ("",(string)r["panel"]=="overseas"?"View overseas region":"View country",()=>VisitPartner(r),null),
                        ("","Trade desk",()=>open?.Invoke("trade","quotes"),null),
                        ("Trade","Agreements",()=>open?.Invoke("trade","agreements"),null),
                        ("Trade","Orders",()=>open?.Invoke("trade","orders:"+good),null));
                }
            }

            void Domestic()
            {
                var rows=shortages.SelectMany(group=>group).ToArray();
                Figures(body,("States",rows.Select(State).Distinct().Count().ToString(),"States with shortages"),
                    ("Goods",shortages.Count.ToString(),"Goods with shortages"),
                    ("Shortfalls",rows.Length.ToString(),"State and good pairs with demand above supply"),
                    ("No transport",rows.Count(Held).ToString(),"Shortfalls that traders would fill if carriers had room"));
                Heading(body,"Domestic shipments","National totals by good");
                if(flows.Length==0)Explain(body,"No shipment figures available.");
                Directory(flows,true);
            }

            void Shortfalls(VisualElement host,JToken item,Detail detailState,Action refresh)
            {
                string good=Key(item);
                var order=new CampaignScreen.ListSort(CampaignScreen.ReportOrder(root,"destinations:"+good));
                var rows=order.Apply(shortages[good].OrderByDescending(Held).ThenByDescending(r=>Value(r,"shortfallValue"))
                    .ThenByDescending(r=>Value(r,"shortfall")/Math.Max(1e-12,Value(r,"demand"))),
                    (r,_)=>Place(r),(r,key)=>(double?)r[key]??(order.Descending?double.NegativeInfinity:double.PositiveInfinity)).ToArray();
                int index=Array.FindIndex(rows,r=>State(r)==detailState.selected);
                if(index>=0)detailState.page=index/PageSize;
                var bar=Heading(host,"Regional shortfalls",order.Key==null?"Missing transport first":"By "+(order.Key=="available"?"supply":order.Key));
                bar.tooltip="Default order. Shortfalls that lack carriers come first. Within each group, rank by shortfall × local price, then share of demand unmet.";
                detailState.page=Math.Min(detailState.page,Math.Max(0,(rows.Length-1)/PageSize));
                Pages(bar,detailState.page,rows.Length,i=>{
                    detailState.page=i;
                    detailState.selected=State(rows[i*PageSize]);
                    refresh();
                });
                if(rows.Length==0)Explain(host,"No regional shortfalls reported for "+Good(item)+".");
                else
                {
                    var header=Strip(host,23);
                    header.style.paddingLeft=27;
                    header.style.paddingRight=4;
                    var title=Caption(header,"Destination",11,Wheat,TextAnchor.MiddleLeft);
                    Share(title,2);
                    void Rank(){detailState.page=0;refresh();}
                    order.Bind(title,"destination",false,Rank);
                    Headers(header,order,Rank,("demand","Demand"),("available","Supply"),("shortfall","Shortfall"),("price","Unit price"));
                }
                var visible=rows.Skip(detailState.page*PageSize).Take(PageSize);
                var focus=visible.FirstOrDefault(r=>State(r)==detailState.selected);
                foreach(var r in visible)
                {
                    string state=State(r);
                    bool chosen=r==focus;
                    var row=Record(host,chosen,()=>{detailState.selected=state;refresh();});
                    string sent=(double?)r["freight"] is double ratio?(ratio>.995 && ratio<1?">99%":Number(100*ratio)+"%"):"—";
                    row.name="TradeShortage-"+good+"-"+state;
                    CampaignScreen.GoodsPicture(row,Key(r),23);
                    var destination=Caption(row,Place(r),12,Ivory,TextAnchor.MiddleLeft);
                    destination.style.whiteSpace=WhiteSpace.Normal;
                    Share(destination,2);
                    Metric(row,"demand",Quantity(r["demand"]),Ivory);
                    Metric(row,"available",Quantity(r["available"]),Ivory);
                    Metric(row,"shortfall",Quantity(r["shortfall"]),Coral,"unmet",Unmet(Value(r,"shortfall"),r["demand"]));
                    Metric(row,"price",(double?)r["price"] is double price?Cash(price):"—",Ivory);
                    string detail=((double?)r["shortfallValue"] is double cost?"Shortfall at local prices   "+Cash(cost)+"\n":"")+
                        "Demand "+Quantity(r["demand"])+"   ·   Supply "+Quantity(r["available"])+"   ·   Unmet "+Unmet(Value(r,"shortfall"),r["demand"])+
                        "\nSent = inbound dispatches ÷ (dispatches + units no carrier could take). A dash means no cargo.";
                    DomesticMenu(row,r,"Shortfall "+Quantity(r["shortfall"])+"   ·   Sent "+sent,detail);
                }
                if(focus==null)return;
                Heading(host,Place(focus)+"   ·   "+Good(focus),
                    "Inbound sent   "+((double?)focus["freight"] is double fill?Number(100*fill)+"%":"—"));
                Explain(host,"Demand "+Quantity(focus["demand"])+"   ·   Supply "+Quantity(focus["available"])+
                    "   ·   Shortfall "+Quantity(focus["shortfall"])+"\n"+
                    ((string)focus["source"] is string sourceId && Value(focus,"surplus")>=.01?Name("states",sourceId)+" has "+Quantity(focus["surplus"])+" surplus units. ":Held(focus)?"":"No domestic surplus reported. ")+
                    (!Held(focus)?"Review local supply and incoming shipments.":
                        Quantity(focus["turned"])+" units a week found no carrier."+(Carriers(focus)==null?"":" "+Carriers(focus)+" is short at "+Stop(focus)+".")));
                if(Held(focus) && (bool?)focus["missing"]?["mine"]==true && buildSeal!=null)
                {
                    string type=(string)focus["missing"]["build"],stop=(string)focus["missing"]["state"];
                    var line=Strip(host,38);
                    line.name="TradeShortageBuild";
                    string hint="Build "+Name("buildings",type)+"   ·   "+Stop(focus);
                    buildSeal(line,type,stop,hint,31);
                    Caption(line,hint,12,Ivory,TextAnchor.MiddleLeft).style.marginLeft=6;
                }
            }
            void Directory(JToken[] items,bool local)
            {
                var tab=Current();
                double UnitsByGood(JToken item,string key)=>key=="shortfall"?
                    shortages[Key(item)].Sum(r=>Value(r,"shortfall")):TradeUnits(item,key);
                string Category(JToken item)=>((string)tables.Find("goods",Key(item))?["category"]) switch {
                    "staple"=>"Staple goods","raw"=>"Raw materials","energy"=>"Energy",
                    "industrial"=>"Industrial goods","consumer"=>"Consumer goods","luxury"=>"Luxury goods",
                    "military"=>"Military goods","service"=>"Services",_=>"Goods"};
                double Activity(JToken item)=>local?
                    Value(item,"sent")+Value(item,"arrived")+Value(item,"transit")+shortages[Key(item)].Sum(r=>Value(r,"shortfall")):Total(item);
                Heading(body,local?"Shipment units":"Foreign trade by good",
                    local?"Shortfall · % of national demand":"Units above · Estimated £ below");
                foreach(var group in items.GroupBy(Category))
                {
                    var bar=Strip(body,28);
                    bar.style.backgroundImage=CampaignScreen.Lacquer(true);
                    CampaignScreen.Edge(bar,Brass);
                    bar.style.paddingLeft=bar.style.paddingRight=5;
                    // The catalog order is stable even as the most active good changes.
                    CampaignScreen.GoodsPicture(bar,Key(group.First()),23);
                    bar[0].style.marginRight=6;
                    var category=Caption(bar,group.Key,12,Wheat,TextAnchor.MiddleLeft);
                    category.style.marginRight=13;
                    Share(category,2);
                    var order=new CampaignScreen.ListSort(CampaignScreen.ReportOrder(root,(local?"domestic:":"foreign:")+group.Key));
                    order.Bind(category,"good",false,Draw);
                    category.tooltip="Sort goods by name within "+group.Key+". Click again to reverse, then restore activity order.";
                    if(local)Headers(bar,order,Draw,("sent","Sent"),("arrived","Arrived"),("transit","In transit"),("shortfall","Shortfall"));
                    else ForeignHeaders(bar,order,Draw);
                    foreach(var item in order.Apply(group.OrderByDescending(Activity),(r,_)=>Good(r),UnitsByGood))
                    {
                        string id=Key(item);
                        if(!tab.goods.TryGetValue(id,out var state))tab.goods[id]=state=new Detail();
                        var row=Strip(body,46);
                        row.name="TradeGood-"+id;
                        CampaignScreen.MarketSurface(row);
                        row.style.backgroundImage=CampaignScreen.Lacquer();
                        row.style.paddingLeft=row.style.paddingRight=6;
                        var chevron=CampaignScreen.Art(row,"action-status-expand",16,16);
                        chevron.tintColor=Wheat;
                        row.RegisterCallback<PointerEnterEvent>(_=>row.style.unityBackgroundImageTintColor=Wheat);
                        row.RegisterCallback<PointerLeaveEvent>(_=>row.style.unityBackgroundImageTintColor=Color.white);
                        CampaignScreen.GoodsPicture(row,id,26);
                        row[1].name="TradeGoodArt";
                        var name=Caption(row,Good(item),12,Ivory,TextAnchor.MiddleLeft);
                        name.style.whiteSpace=WhiteSpace.Normal;
                        Share(name,2);
                        if(local)
                        {
                            double missing=shortages[id].Sum(r=>Value(r,"shortfall"));
                            Metric(row,"sent",Quantity(item["sent"]),Ivory);
                            Metric(row,"arrived",Quantity(item["arrived"]),Ivory);
                            Metric(row,"transit",Quantity(item["transit"]),Ivory);
                            Metric(row,"shortfall",Units(missing),missing>0?Coral:Ivory,"unmet",Unmet(missing,item["demand"]));
                            Interactions(row,row.Q<Image>("TradeGoodArt")?.image as Texture2D,Good(item),
                                "Sent "+Quantity(item["sent"])+"   ·   Arrived "+Quantity(item["arrived"]),
                                "In transit now   "+Quantity(item["transit"])+" units\nRegional shortfalls   "+Units(missing)+" units\nNational demand unmet   "+Unmet(missing,item["demand"]),
                                ("","Good information",()=>navigate?.Invoke("good",id),null),
                                ("","Freight capacity",()=>navigate?.Invoke("freight",null),null),
                                ("","Orders",()=>open?.Invoke("trade","orders:"+id),null));
                        }
                        else
                        {
                            double sold=Value(item,"exportValue"),bought=Value(item,"importValue");
                            ForeignFigures(row,item);
                            ForeignMenu(row,item,sold>=bought?"exportValue":"importValue",
                                "Exports "+Cash(sold)+"   ·   Imports "+Cash(bought));
                        }
                        VisualElement host=null;
                        void Refresh()
                        {
                            Remember(id);
                            Render();
                        }
                        void Render()
                        {
                            chevron.style.rotate=new Rotate(Angle.Degrees(state.expanded?90:0));
                            name.style.color=state.expanded?Wheat:Ivory;
                            if(!state.expanded)
                            {
                                host?.RemoveFromHierarchy();
                                host=null;
                                return;
                            }
                            if(host==null)
                            {
                                host=new VisualElement {name="TradeDetail-"+id};
                                host.style.flexShrink=0;
                                host.style.marginLeft=12;
                                host.style.borderLeftWidth=2;
                                host.style.borderLeftColor=Brass;
                                body.Insert(body.IndexOf(row)+1,host);
                            }
                            host.Clear();
                            if(local)Shortfalls(host,item,state,Refresh);
                            else Partners(host,item,state,Refresh);
                        }
                        row.AddManipulator(new Clickable(()=>{
                            state.expanded=!state.expanded;
                            Remember(state.expanded?id:tab.selected==id?null:tab.selected);
                            Render();
                            if(!state.expanded)return;
                            // Wait for the inserted table to lay out. Keep its heading row in view
                            // when the complete table is taller than the viewport.
                            void RevealDetail(GeometryChangedEvent evt)
                            {
                                var detail=(VisualElement)evt.target;
                                detail.UnregisterCallback<GeometryChangedEvent>(RevealDetail);
                                if(host!=detail || row.panel==null)return;
                                var viewport=panel.contentViewport;
                                float below=detail.ChangeCoordinatesTo(viewport,new Rect(Vector2.zero,detail.layout.size)).yMax-viewport.contentRect.yMax;
                                float above=row.ChangeCoordinatesTo(viewport,new Rect(Vector2.zero,row.layout.size)).yMin-viewport.contentRect.yMin;
                                float delta=Mathf.Min(below,above);
                                if(delta>0)panel.scrollOffset+=new Vector2(0,delta);
                            }
                            host.RegisterCallback<GeometryChangedEvent>(RevealDetail);
                        }));
                        reveal[id]=()=>{
                            Remember(id);
                            if(!state.expanded){state.expanded=true;Render();}
                            row.schedule.Execute(()=>{
                                if(row.panel!=null && state.expanded)
                                    panel.scrollOffset=new Vector2(0,Mathf.Max(0,row.layout.y+body.layout.y));
                            });
                        };
                        if(state.expanded)Render();
                    }
                }
            }
            Draw();
        }
    }
}
