using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using Ledger.Simulation.Markets;
using Newtonsoft.Json.Linq;
using UnityEngine;
using UnityEngine.UIElements;

namespace Ledger.Player
{
    public sealed partial class CampaignScreen
    {
        sealed class MarketLine
        {
            public int Index, PriceState;
            public string Id, Name, Category;
            public bool Service, Short, Glut;
            public double SortPrice, Price, Base, Buy, Sell, Lost, LostValue, Value, Made, Shelf, Inputs, Stores, Imports, Exports, Pipeline, Produced;
            public double Stock => Shelf+Inputs+Stores;
            public double Premium => Base>0 ? Price/Base-1 : 0;
            public bool Dormant => !Service && Math.Max(Math.Max(Buy,Sell),Math.Max(Stock,Math.Max(Imports,Exports)))<=1e-9;
            public double Gap => Shown(Sell)-Shown(Buy);
            public static double Shown(double n) => n>=10?Math.Floor(n+.5):n;
        }

        static Color MarketTone(string key)=>key switch {
            "staple"=>new Color32(217,166,110,255),"raw"=>new Color32(159,194,124,255),
            "industrial"=>new Color32(126,166,207,255),"consumer"=>new Color32(217,143,176,255),
            "luxury"=>new Color32(183,155,224,255),"military"=>new Color32(201,127,106,255),
            "energy"=>new Color32(216,181,72,255),_=>new Color32(140,154,168,255)};

        static string MarketQty(double x)
        {
            var en=CultureInfo.InvariantCulture;
            if(x<.05)return x==0?"0":"<0.1";
            if(x<10)return x.ToString("0.0",en);
            if(x<10000)return MarketLine.Shown(x).ToString("N0",en);
            if(x<1e6)return (x/1000).ToString(x<1e5?"0.0":"0",en)+"k";
            return (x/1e6).ToString(x<1e7?"0.0":"0",en)+"M";
        }

        static string MarketMoney(double x)
        {
            string sign=x<-.005?"−":"";
            double a=Math.Abs(x);
            return sign+"£"+(a>=1e6?(a/1e6).ToString(a<1e7?"0.0":"0")+"M":
                a>=1000?(a/1000).ToString(a<10000?"0.0":"0")+"k":a.ToString("0.00"));
        }

        static void MarketIcon(VisualElement parent,MarketLine line,int size)=>GoodsPicture(parent,line.Id,size,line.Service);

        internal static void GoodsPicture(VisualElement parent,string id,int size,bool service=false)
        {
            string key=service?"ui-ic-wagon":"g-"+(id=="sulphur"?"sulfur":id);
            var img=Art(parent,key,size,size);
            if(img.image==null && !VectorGood(key))
                img.image=Painting("ui-ic-crate");
        }

        internal static void MarketTab(Button b,bool active)
        {
            ReportTab(b,active);
        }

        static void MarketDisclosure(Label marker,bool expanded,int width,int size=13,int hitHeight=0)
        {
            var icon=Painting("action-status-expand");
            if(icon==null)return;
            // Retain the marker text for readers and the original label as the pointer target.
            marker.style.color=Color.clear;
            marker.style.textShadow=default(TextShadow);
            marker.style.width=width;
            if(expanded && hitHeight>0)
            {
                // Rotating the 18 x 28 hit box would steal clicks from the neighbouring icon.
                var arrow=new Image{image=icon,pickingMode=PickingMode.Ignore};
                arrow.style.width=arrow.style.height=size;
                BarPlace(arrow,(width-size)*.5f,(hitHeight-size)*.5f);
                arrow.style.rotate=new Rotate(Angle.Degrees(90));
                marker.Add(arrow);
                return;
            }
            marker.style.backgroundImage=icon;
            marker.style.backgroundSize=new BackgroundSize(size,size);
            marker.style.backgroundPositionX=marker.style.backgroundPositionY=new BackgroundPosition(BackgroundPositionKeyword.Center);
            marker.style.backgroundRepeat=new BackgroundRepeat(Repeat.NoRepeat,Repeat.NoRepeat);
            marker.style.rotate=new Rotate(Angle.Degrees(expanded?90:0));
        }

        internal static void MarketFold(VisualElement row)
        {
            row.style.backgroundColor=(Color)new Color32(64,61,57,185);
            row.style.borderTopWidth=row.style.borderBottomWidth=1;
            row.style.borderTopColor=(Color)new Color32(130,109,71,192);
            row.style.borderBottomColor=(Color)new Color32(34,31,27,240);
        }

        internal static void MarketSurface(VisualElement row)
        {
            row.style.backgroundColor=(Color)new Color32(45,57,73,230);
            row.style.borderTopWidth=row.style.borderBottomWidth=1;
            row.style.borderTopColor=(Color)new Color32(80,89,101,200);
            row.style.borderBottomColor=(Color)new Color32(22,24,29,255);
        }

        // The national price uses the capital unless a different state is rationed.
        sealed class MarketListOrders : Dictionary<string,ListSort.State> { }

        static ListSort MarketOrder(VisualElement root,string key)
        {
            var orders=ReportMemory<MarketListOrders>(root);
            if(!orders.TryGetValue(key,out var state))orders[key]=state=new ListSort.State();
            return new ListSort(state);
        }

        sealed class MarketSelection
        {
            public int mode, goodsMode;
            public string place, category, sort, query, exactGood, foodSort;
            public bool foodDescending;
            public bool expanded, output, descending;
            public HashSet<string> folded, dead, open;
        }

        internal static void TariffHover(VisualElement row,string nation,string id,JToken good,JToken bands,
            bool active,Action<JObject> issue,string goodName,JToken terms=null,int index=-1)
        {
            const string key="market-tariff-hover";
            VisualElement card=null;
            IVisualElementScheduledItem closing=null,opening=null;
            void Close()
            {
                opening?.Pause();
                closing?.Pause();
                card?.RemoveFromHierarchy();
                card=null;
            }
            void Leave()
            {
                opening?.Pause();
                closing?.Pause();
                if(card?.parent!=null)closing=card.schedule.Execute(Close).StartingIn(250);
            }
            void Show()
            {
                var host=row.parent;
                while(host!=null && !host.ClassListContains("campaign-frame"))host=host.parent;
                if(host==null)return;
                for(int i=host.childCount-1;i>=0;i--)
                    if(host[i].name==key)host[i].RemoveFromHierarchy();
                // Market indexes levels by good. Adapt just the hovered pair.
                if(terms!=null)
                    good=new JObject { ["import"]=terms["import"]["levels"][index],["export"]=terms["export"]["levels"][index] };
                void Queue(JObject command)
                {
                    issue(command);
                    if(terms==null)return;
                    var args=command["args"];
                    terms[(string)args["dir"]]["levels"][index]["pending"]=(int)args["level"];
                }
                var point=host.WorldToLocal(new Vector2(row.worldBound.xMax,row.worldBound.center.y));
                card=new VisualElement { name=key };
                card.style.position=Position.Absolute;
                card.style.width=408;
                card.style.left=Mathf.Clamp(point.x,0,Mathf.Max(0,host.contentRect.width-408));
                card.style.top=Mathf.Clamp(point.y-55,0,Mathf.Max(0,host.contentRect.height-132));
                card.style.paddingLeft=card.style.paddingRight=7;
                card.style.paddingTop=card.style.paddingBottom=5;
                card.style.backgroundColor=(Color)new Color32(30,36,39,255);
                card.style.backgroundImage=Lacquer(true);
                Edge(card,BarGold);
                card.RegisterCallback<DetachFromPanelEvent>(_=>{
                    closing?.Pause();
                    closing=null;
                    card=null;
                });
                host.Add(card);
                BarText(card,goodName+"   ·   Tariffs and subventions",14,BarGold);
                var controls=new VisualElement();
                card.Add(controls);
                var receipt=BarText(card,"",12,BarIvory);
                receipt.style.whiteSpace=WhiteSpace.Normal;
                TradeScreen.TariffBars(controls,nation,id,good,bands,active,Queue,message=>receipt.text=message,goodName);
                card.RegisterCallback<PointerEnterEvent>(_=>closing?.Pause());
                card.RegisterCallback<PointerLeaveEvent>(_=>Leave());
            }
            row.RegisterCallback<PointerEnterEvent>(_=>{
                closing?.Pause();
                if(card?.parent==null)opening=row.schedule.Execute(Show).StartingIn(140);
            });
            row.RegisterCallback<PointerLeaveEvent>(_=>Leave());
            row.RegisterCallback<DetachFromPanelEvent>(_=>{
                opening?.Pause();
                if(card?.parent!=null)card.schedule.Execute(Close);
            });
        }

        void MarketPanel(JObject view,Action<JObject> issue)
        {
            var panel=Panel();
            var content=BarBox(panel,422,0,false);
            var states=view["states"]?.Values<string>().ToList()??new List<string>();
            var goods=setup.Tables["goods"];
            var data=view["markets"];
            var extra=view["marketUI"];
            if(states.Count==0 || goods.Count==0){Text(content,"There are no local markets to show.");return;}
            if(extra==null || !new[]{"price","base","supply","demand","fill","band"}.All(k=>data?[k] is JArray a && a.Count==states.Count*goods.Count))
            {
                Text(content,"Market figures are incomplete. Reopen Markets after settlement.");
                return;
            }
            var nationRow=setup.Tables["nations"][nation];
            int home=Math.Max(0,states.IndexOf((string)nationRow["capital"]));
            var service=extra["service"];
            var services=service["rows"].OfType<JObject>().ToList();
            var serviceIds=new HashSet<string>(services.Select(x=>(string)x["id"]));
            var localNames=ReportStateNames(states);
            string State(int s)=>localNames[states[s]];
            string Category(string key)=>key switch {
                "staple"=>"Staple goods","raw"=>"Raw materials","energy"=>"Energy",
                "industrial"=>"Industrial goods","consumer"=>"Consumer goods","luxury"=>"Luxury goods",
                "military"=>"Military goods","service"=>"Services",_=>"Goods"};
            var catalog=new List<MarketLine>();
            void Add(JObject item,int g,bool svc)
            {
                string id=(string)item["id"];
                if(svc?id=="construction":serviceIds.Contains(id))return;
                catalog.Add(new MarketLine{Index=g,Service=svc,Id=id,Name=(string)item["name"]??id,
                    Category=svc?"service":(string)item["category"]??"goods"});
            }
            for(int g=0;g<goods.Count;g++)Add(goods[g],g,false);
            for(int k=0;k<services.Count;k++)Add(services[k],k,true);
            var prior=refreshVisit?.content?.userData as MarketSelection;
            int place=states.IndexOf(prior!=null?prior.place:(string)view["selectedState"]);
            int Reference()=>place<0?home:place;
            int[] Scope()=>place<0?Enumerable.Range(0,states.Count).ToArray():new[]{place};
            var dim=(Color)new Color32(184,172,146,255);
            var copper=(Color)new Color32(246,178,91,255);
            var aquamarine=(Color)new Color32(101,206,190,255);
            var outline=(Color)new Color32(112,92,53,255);
            var marketLines=new List<MarketLine>();
            double weeklyGdp=0,level=0,totalBalance=0;
            bool awaitingReport=(int?)view["week"]==0;
            bool haveOutput=false;
            void Read()
            {
                var scope=Scope();
                weeklyGdp=scope.Sum(s=>(double)extra["output"][s]);
                totalBalance=0;
                double numerator=0,denominator=0;
                marketLines.Clear();
                foreach(var source in catalog)
                {
                    var x=new MarketLine{Index=source.Index,Id=source.Id,Name=source.Name,Category=source.Category,Service=source.Service};
                    int stride=x.Service?services.Count:goods.Count;
                    var book=x.Service?service:data;
                    double Get(string key,int s)=>(double?)book[key]?[s*stride+x.Index]??0;
                    int at=Reference();
                    foreach(int s in scope)
                    {
                        double demand=Get("demand",s),supply=Get("supply",s),price=Get("price",s);
                        int band=(int)Get("band",s);
                        if(MarketState.IsShortage(band))
                        {
                            if(!x.Short || s==Reference())at=s;
                            x.Short=true;
                        }
                        x.Glut|=band<0;
                        x.Buy+=demand;x.Sell+=supply;
                        double lost=demand*Math.Max(0,1-Get("fill",s));
                        x.Lost+=lost;
                        if(lost>=demand*.005)x.LostValue+=lost*price;
                        x.Value+=(supply-demand)*price;
                        if(x.Service)continue;
                        double Stock(string key)=>(double?)extra["stocks"][key]?[s*stride+x.Index]??0;
                        x.Shelf+=Stock("shelf");x.Stores+=Stock("stores");x.Inputs+=Stock("inputs");
                        x.Imports+=Stock("imports");x.Exports+=Stock("exports");x.Pipeline+=Stock("pipeline");
                        x.Produced+=Stock("made");x.Made+=Stock("made")*price;
                    }
                    if(!x.Service)
                    {
                        totalBalance+=x.Value;
                        if(Get("base",Reference())>0 && x.Buy>0)
                        {
                            numerator+=Get("price",Reference())*x.Buy;
                            denominator+=Get("base",Reference())*x.Buy;
                        }
                    }
                    x.SortPrice=Get("base",Reference())>0?Get("price",Reference())/Get("base",Reference()):Get("price",Reference());
                    x.Price=Get("price",at);x.Base=Get("base",at);x.PriceState=at;
                    marketLines.Add(x);
                }
                haveOutput=marketLines.Any(x=>x.Made>0);
                level=denominator>0?numerator/denominator-1:double.NaN;
            }
            Read();
            Label Cell(VisualElement parent,string caption,int width,int size,Color tint,TextAnchor align=TextAnchor.MiddleRight)
            {
                var l=BarText(parent,caption,size,tint);
                l.pickingMode=PickingMode.Position;
                l.style.width=width;l.style.unityTextAlign=align;
                l.style.overflow=Overflow.Hidden;l.style.textOverflow=TextOverflow.Ellipsis;
                return l;
            }
            Button ButtonAt(VisualElement parent,string title,int width,Action callback)
            {
                var b=new Button(callback){text=title};
                Enamel(b);
                b.style.marginLeft=0;b.style.marginRight=2;
                b.style.paddingLeft=b.style.paddingRight=1;
                b.style.width=width;b.style.height=28;b.style.fontSize=13;
                parent.Add(b);
                return b;
            }
            void Orders()=>Open("marketorders",states[Reference()]);
            var tabs=BarBox(content,422,33);
            var banner=BarBox(content,422,0,false);
            var tools=BarBox(content,422,34);
            var selectors=BarBox(content,422,34);
            var filter=BarBox(content,422,0,false);
            var table=BarBox(content,422,0,false);
            int mode=((string)view["selectedState"]) switch { "tab:food"=>1,"tab:unfilled"=>2,_=>0 };
            bool expanded=false,outputOpen=false;
            string category=null;
            var folded=new HashSet<string>();
            var deadOpen=new HashSet<string>();
            var open=new HashSet<string>();
            string sortKey=null;
            bool descending=true;
            var search=new TextField{name="market-search"};
            // Chart links identify one good even when its display name also matches other rows.
            string exactGood=null;
            void SelectGood(MarketLine item)
            {
                exactGood=item.Id;
                open.Add(item.Id);
                search.SetValueWithoutNotify(item.Name);
            }
            Action repaint=null;
            void Switch(int next)
            {
                mode=next;
                repaint();
            }
            int goodsMode=0;
            var selectedGood=(string)view["selectedState"];
            if(selectedGood?.StartsWith("good:",StringComparison.Ordinal)==true)
            {
                string id=selectedGood.Substring(5);
                var linked=catalog.FirstOrDefault(x=>x.Id==id);
                if(linked!=null)SelectGood(linked);
            }
            var all=ButtonAt(tabs,"Goods",61,()=>Switch(goodsMode));
            all.name="market-goods-tab";
            ButtonAt(tabs,"Trade",58,()=>Open("trade"));
            var food=ButtonAt(tabs,"Food",53,()=>Switch(1));
            var unmet=ButtonAt(tabs,"Unfilled",73,()=>Switch(2));
            var terms=extra["terms"];
            var bands=terms?["import"]!=null && terms["export"]!=null
                ? new JObject { ["import"]=terms["import"]["rates"],["export"]=terms["export"]["rates"] } : null;
            string country=(string)nationRow["id"];
            foreach(var tab in tabs.Children().OfType<Button>())MarketTab(tab,false);
            var reveal=BarBox(tools,102,28);
            reveal.style.backgroundImage=Lacquer();Edge(reveal,outline,1,3);
            var chevron=BarText(reveal,"  › ",15,BarGold);
            if(Painting("action-status-expand")!=null)
            {
                // Keep the rotated marker inside the left edge of the Filters button.
                chevron.style.width=chevron.style.height=18;
                chevron.style.overflow=Overflow.Hidden;
            }
            Art(reveal,"ui-rail-market",16,16);
            BarText(reveal,"Filters",14,Paper).style.marginLeft=4;
            BarAction(reveal,"Filter by local market, category or trade",()=>{expanded=!expanded;repaint();});
            Art(tools,"ui-ic-search",18,18).style.marginLeft=7;
            search.style.width=288;search.style.fontSize=13;
            search.style.marginLeft=6;
            search.style.marginTop=search.style.marginBottom=0;
            search.style.paddingTop=search.style.paddingBottom=0;
            search.textEdition.placeholder="Search goods";
            var input=search.Q<VisualElement>(className:TextField.inputUssClassName);
            if(input!=null)
            {
                input.style.backgroundColor=(Color)new Color32(21,29,34,248);
                input.style.color=Paper;
                input.style.unityTextAlign=TextAnchor.MiddleCenter;
                Edge(input,Slate,1,3);
                input.style.borderTopColor=Color.black;
                input.style.borderBottomColor=outline;
            }
            tools.Add(search);
            var names=Enumerable.Range(0,states.Count).Select(State).ToList();
            names.Insert(0,"National market");
            var locations=new DropdownField(names,place+1){name="market-location"};
            selectors.Add(locations);
            var pricesAndOrders=ButtonAt(selectors,"Prices and orders",199,Orders);
            var filters=BarBox(filter,422,34);
            var categories=BarBox(filter,422,40);
            var choices=new Dictionary<int,Button>();
            foreach(var opt in new[]{(0,"All",44),(5,"Exporting",88),(6,"Importing",88),(3,"Short",60),(4,"Glut",50)})
                choices[opt.Item1]=ButtonAt(filters,opt.Item2,opt.Item3,()=>Switch(opt.Item1));
            var symbols=new Dictionary<string,VisualElement>();
            VisualElement CategoryButton()
            {
                var host=BarBox(categories,37,37);
                host.style.marginRight=6;
                host.style.justifyContent=Justify.Center;
                host.style.borderTopLeftRadius=host.style.borderTopRightRadius=
                    host.style.borderBottomLeftRadius=host.style.borderBottomRightRadius=Length.Percent(50);
                host.style.overflow=Overflow.Hidden;
                return host;
            }
            var every=CategoryButton();
            Art(every,"ui-rail-market",25,25);
            BarAction(every,"Every category",()=>{category=null;repaint();});
            foreach(var group in catalog.GroupBy(x=>x.Category))
            {
                var icon=CategoryButton();
                symbols[group.Key]=icon;
                MarketIcon(icon,group.First(),25);
                BarAction(icon,Category(group.Key),()=>{category=category==group.Key?null:group.Key;repaint();});
            }

            var orderRow=BarBox(filter,422,32);
            var ranks=new (string title,string key,bool high)[]{
                ("By category",null,false),("Highest premium","price",true),("Most unfilled","lost",true),
                ("Lowest price","absolute",false),("Name","name",false),("Lowest premium","price",false),
                ("Least unfilled","lost",false),("Highest price","absolute",true),("Name Z–A","name",true),
                ("Highest balance","balance",true),("Lowest balance","balance",false),
                ("Most sold","sell",true),("Least sold","sell",false),("Most bought","buy",true),("Least bought","buy",false)};
            var ranking=new DropdownField(ranks.Select(r=>r.title).ToList(),0);
            ranking.style.width=213;
            orderRow.Add(ranking);
            Cell(orderRow,"  "+(string)nationRow["name"]+" Market",197,12,BarIvory,TextAnchor.MiddleLeft);
            ranking.RegisterValueChangedCallback(_=>{
                if(ranking.index<0)return;
                sortKey=ranks[ranking.index].key;
                descending=ranks[ranking.index].high;
                repaint();
            });

            void PickOutput(MarketLine item)
            {
                // Drill into the displayed market without losing the state selector.
                category=null;
                folded.Remove(item.Category);
                SelectGood(item);
                Switch(0);
            }
            int summaryPlace=int.MinValue;
            VisualElement output=null;
            List<MarketLine> chartRows=null;
            void Summary(List<MarketLine> matches)
            {
                // Row expansion and table sorting reuse the same chart and legend scroll position.
                if(summaryPlace==place)
                {
                    if(output==null || chartRows.SequenceEqual(matches))return;
                    chartRows=matches;
                    output.Clear();
                    if(outputOpen)MarketComposition(output,marketLines,chartRows,PickOutput);
                    return;
                }
                summaryPlace=place;
                chartRows=matches;
                output=null;
                banner.Clear();
                var plate=BarBox(banner,422,36);
                plate.name="market-summary";
                plate.style.backgroundImage=Lacquer(true);
                plate.style.paddingLeft=6;plate.style.marginTop=3;
                plate.style.borderLeftWidth=3;plate.style.borderLeftColor=BarGold;
                Art(plate,"ui-ic-scales",28,24);
                var scopeName=place>=0?State(place):(string)nationRow["name"];
                var scopeLabel=Cell(plate,scopeName,185,14,BarIvory,TextAnchor.MiddleLeft);
                scopeLabel.style.marginLeft=6;
                scopeLabel.tooltip=scopeName;
                Art(plate,"ui-ic-coin",19,19);
                Cell(plate,haveOutput?"GDP  "+MarketMoney(weeklyGdp)+"/wk":"GDP after week 1",139,13,haveOutput?Paper:dim);
                var stats=BarBox(banner,422,48);
                if(haveOutput)
                {
                    var arrow=Cell(plate,"",23,15,BarGold,TextAnchor.MiddleCenter);
                    output=BarBox(banner,422,0,false);
                    output.name="market-output";
                    void ShowOutput()
                    {
                        arrow.text=outputOpen?"˅":"›";
                        MarketDisclosure(arrow,outputOpen,23);
                        output.style.display=outputOpen?DisplayStyle.Flex:DisplayStyle.None;
                        if(outputOpen&&output.childCount==0)MarketComposition(output,marketLines,chartRows,PickOutput);
                    }
                    BarAction(plate,"Output by good · GDP deducts goods used as inputs",()=>{
                        outputOpen=!outputOpen;
                        if(panel.userData is MarketSelection selection)selection.output=outputOpen;
                        ShowOutput();
                    });
                    ShowOutput();
                }
                else plate.tooltip="Weekly output by good appears once production is recorded.";
                stats.style.backgroundColor=(Color)new Color32(26,31,33,208);
                stats.style.borderBottomWidth=1;stats.style.borderBottomColor=outline;
                void Tile(string key,string caption,string value,Color color,string tip,int target)
                {
                    var tile=BarBox(stats,101,39,false);
                    tile.style.marginRight=4;tile.style.backgroundColor=(Color)new Color32(42,46,46,204);
                    tile.style.alignItems=Align.Center;
                    tile.style.borderLeftColor=outline;tile.style.borderLeftWidth=1;
                    var line=BarBox(tile,0,22);
                    Art(line,key,16,16);
                    int valueSize=value.Length>8?11:14;
                    if(target==0 && value.Length>2 && (value[0]=='▲'||value[0]=='▼'))
                        DirectionalMetric(line,value,valueSize,color);
                    else BarText(line,value,valueSize,color).style.marginLeft=3;
                    BarText(tile,caption,12,dim);
                    BarAction(tile,tip,()=>Switch(mode==target?0:target));
                }
                int count=marketLines.Count(x=>x.Short);
                Tile("ui-ic-scales","Balance",haveOutput?MarketMoney(totalBalance):"after week 1",!haveOutput?dim:totalBalance<0?BarRed:BarGreen,
                    "Sell orders less buy orders at local prices. Select for unfilled goods.",2);
                Tile("ui-ic-warning","goods short",count.ToString(),count>0?BarGold:Paper,"Goods and services rationed at the ceiling.",3);
                Tile("ui-ic-pallet","goods in glut",marketLines.Count(x=>x.Glut&&!x.Service).ToString(),Paper,"Goods with excess stock.",4);
                string basis=place<0?"National goods demand":"State goods demand";
                string ratio=double.IsNaN(level)?"No base value available.":$"{1+level:N2}× the base value.";
                Tile("ui-ic-scales","price level",double.IsNaN(level)?"—":level.ToString("▲ 0%;▼ 0%;±0%"),Paper,
                    $"{basis} at current prices in {State(Reference())} compared with that state’s 1836 base prices. {ratio}",0);
            }
            void Count(VisualElement band,int count)
            {
                var badge=BarBox(band,24,17);
                badge.style.marginRight=7;
                BarRim(badge,Color.black,9);
                badge.style.backgroundColor=BarGold;
                Cell(badge,count.ToString(),22,12,Dark,TextAnchor.MiddleCenter).style.textShadow=default(TextShadow);
            }
            var unmetOrder=MarketOrder(panel,"unmet");
            var stateOrders=new Dictionary<string,ListSort>();
            ListSort StateOrder(string id)
            {
                if(!stateOrders.TryGetValue(id,out var order))stateOrders[id]=order=MarketOrder(panel,"state:"+id);
                return order;
            }
            string foodSort=prior?.foodSort;
            bool foodDescending=prior?.foodDescending??true;
            void FoodStates()
            {
                if(!extra["food"].Any())return;
                var strip=BarBox(table,422,29);
                strip.style.marginTop=5;
                MarketFold(strip);
                var closed=folded.Contains("foodStates");
                MarketDisclosure(BarText(strip,closed?"   ›   ":"   ˅   ",14,BarGold),!closed,25);
                Art(strip,"ui-ic-basket",20,20);
                BarText(strip,"  How well each state eats",15,Paper);
                BarAction(strip,"State food security",()=>{if(!folded.Add("foodStates"))folded.Remove("foodStates");repaint();});
                if(closed)return;
                var headers=BarBox(table,422,24);
                void Column(string title,string key,int width)
                {
                    var field=BarBox(headers,width,24);
                    Cell(field,title+(foodSort==key?(foodDescending?" ▼":" ▲"):""),width,12,dim,
                        key=="name"?TextAnchor.MiddleLeft:TextAnchor.MiddleRight);
                    BarAction(field,"Sort by "+title,()=>{
                        foodDescending=foodSort==key?!foodDescending:key!="name";
                        foodSort=key;repaint();
                    });
                }
                Column("  State","name",175);Column("Fed","fed",70);
                Column("Hungry","hungry",78);Column("Famine","starving",85);
                double Share(int s)
                {
                    var x=extra["food"][s];
                    return (double)x["heads"]>0?(double)x["starving"]/(double)x["heads"]:0;
                }
                double Metric(int s)=>foodSort=="starving"?Share(s):foodSort=="fed"?
                    (double)extra["food"][s]["fed"]:1-(double)extra["food"][s]["fed"];
                var scope=Scope();
                IEnumerable<int> ordered=foodSort==null?scope:foodSort=="name"?(foodDescending?scope.OrderByDescending(State):scope.OrderBy(State)):
                    (foodDescending?scope.OrderByDescending(Metric):scope.OrderBy(Metric));
                foreach(var s in ordered)
                {
                    var item=extra["food"][s];
                    double fed=Math.Min(1,(double)item["fed"]),starving=Share(s);
                    var line=BarBox(table,422,26);
                    MarketSurface(line);
                    line.style.marginBottom=1;
                    Cell(line,"  "+State(s),175,13,Paper,TextAnchor.MiddleLeft);
                    Cell(line,fed.ToString("P1"),70,12,BarIvory);
                    Cell(line,(1-fed).ToString("P1"),78,12,BarIvory);
                    Cell(line,starving>0?starving.ToString("P1"):"none",85,12,(bool)item["famine"]?BarRed:starving>0?BarGold:dim);
                    BarAction(line,"Open "+State(s)+" · Fed includes the food people grow on their own plots",()=>Navigate("state",states[s]));
                }
            }

            void Draw()
            {
                bool goodsTab=mode!=1 && mode!=2;
                if(goodsTab)goodsMode=mode;
                panel.userData=new MarketSelection {
                    mode=mode,goodsMode=goodsMode,place=place<0?null:states[place],
                    category=category,expanded=expanded,output=outputOpen,
                    sort=sortKey,descending=descending,query=search.value,exactGood=exactGood,foodSort=foodSort,foodDescending=foodDescending,
                    folded=folded,dead=deadOpen,open=open
                };
                tools.style.display=goodsTab?DisplayStyle.Flex:DisplayStyle.None;
                banner.style.display=tools.style.display;
                selectors.style.display=!goodsTab || expanded?DisplayStyle.Flex:DisplayStyle.None;
                locations.style.width=goodsTab?213:415;
                locations.tooltip=locations.value;
                pricesAndOrders.style.display=goodsTab?DisplayStyle.Flex:DisplayStyle.None;
                filter.style.display=goodsTab && expanded?DisplayStyle.Flex:DisplayStyle.None;
                chevron.text=expanded?"  ˅ ":"  › ";
                MarketDisclosure(chevron,expanded,18);
                foreach(var b in new[]{all,food,unmet})
                {
                    bool selected=b==all?mode!=1 && mode!=2:b==food?mode==1:mode==2;
                    MarketTab(b,selected);
                }
                if(goodsTab && expanded)
                {
                    foreach(var kv in choices)
                    {
                        var button=kv.Value;
                        bool selected=kv.Key==mode;
                        button.style.color=selected?BarGold:Paper;
                        button.style.backgroundImage=Lacquer(selected);
                        Edge(button,selected?outline:(Color)new Color32(33,29,25,255),1,3);
                        button.style.borderTopColor=selected?Dark:(Color)new Color32(130,125,109,255);
                        button.style.borderLeftColor=selected?Dark:(Color)new Color32(84,81,72,255);
                        button.style.borderBottomColor=selected?BarGold:(Color)new Color32(12,15,17,255);
                    }
                    every.style.backgroundImage=Medallion(category==null);
                    foreach(var kv in symbols)kv.Value.style.backgroundImage=Medallion(kv.Key==category);
                }
                table.Clear();
                ranking.SetValueWithoutNotify(ranks[Math.Max(0,Array.FindIndex(ranks,r=>r.key==sortKey && r.high==descending))].title);
                string keyword=goodsTab?(search.value??"").Trim():"";
                if(mode==1)
                {
                    var foodRows=Scope().Where(s=>s<extra["food"].Count()).Select(s=>extra["food"][s]).ToList();
                    double heads=foodRows.Sum(x=>(double)x["heads"]);
                    if(heads>0)
                    {
                        double hunger=foodRows.Sum(x=>(double)x["heads"]*Math.Max(0,1-(double)x["fed"]))/heads;
                        int famines=foodRows.Count(x=>(bool)x["famine"]);
                        var harvest=BarBox(table,422,74);
                        harvest.style.marginTop=4;harvest.style.marginBottom=3;
                        harvest.style.overflow=Overflow.Hidden;
                        harvest.style.backgroundColor=(Color)new Color32(36,37,31,255);
                        var field=Art(harvest,"bn-harvest",422,74);
                        field.scaleMode=ScaleMode.ScaleAndCrop;
                        field.style.position=Position.Absolute;
                        field.style.left=field.style.top=-1;
                        field.tintColor=new Color(.68f,.68f,.68f,1);
                        var message=BarBox(harvest,420,72,false);
                        message.style.justifyContent=Justify.Center;
                        message.style.alignItems=Align.Center;
                        BarText(message,famines==0?"No ongoing famines":famines==1?"1 state in famine":famines+" states in famine",
                            18,famines>0?BarRed:BarIvory);
                        BarText(message,$"{hunger:P1} of the staple need unmet",14,BarIvory);
                        harvest.tooltip="Peasants eat from their own plots first. Hunger measures the share of the staple need left unmet, weighted by population.";
                        Edge(harvest,outline,1,3);
                    }
                    ButtonAt(table,"Food security and famine relief",419,()=>{
                        if(place<0)Open("population","food");
                        else FoodScope("own",states[place]);
                    });
                }
                if(goodsTab && (mode>=3 || category!=null || place>=0 || keyword.Length>0))
                {
                    string label=mode switch{3=>"Shortages",4=>"Gluts",5=>"Exports",6=>"Imports",_=>"Market"};
                    if(category!=null)label+=" · "+Category(category);
                    ButtonAt(table,label+"  ·  Clear filters",419,()=>{locations.SetValueWithoutNotify(names[0]);place=-1;category=null;exactGood=null;search.SetValueWithoutNotify("");Read();Switch(0);});
                }
                var matches=marketLines.Where(x=>(!goodsTab||category==null||category==x.Category) &&
                    (!goodsTab || (exactGood!=null ? x.Id==exactGood :
                        x.Name.IndexOf(keyword,StringComparison.OrdinalIgnoreCase)>=0 || x.Id.IndexOf(keyword,StringComparison.OrdinalIgnoreCase)>=0))
                    && (mode switch{1=>x.Category=="staple",2=>!x.Service && x.Lost>0 && x.Lost>=x.Buy*.005,
                        3=>x.Short,4=>x.Glut,5=>x.Exports>0,6=>x.Imports>0,_=>true})).ToList();
                if(goodsTab)Summary(matches);
                if(mode==2){Unfilled(matches);return;}
                if(mode==1)
                {
                    var staples=BarBox(table,422,28);
                    MarketFold(staples);
                    bool closed=folded.Contains("foodStaples");
                    MarketDisclosure(BarText(staples,closed?"   ›   ":"   ˅   ",14,BarGold),!closed,25);
                    if(matches.Count>0)MarketIcon(staples,matches[0],18);
                    BarText(staples,$"  Staple goods   ·   {matches.Count(x=>x.Short)} short",14,Paper);
                    BarAction(staples,"Staples short in at least one state",()=>{
                        if(!folded.Add("foodStaples"))folded.Remove("foodStaples");Draw();
                    });
                    if(closed){FoodStates();return;}
                }
                if(mode==1 && matches.Count==0)
                {
                    Text(table,"No staple goods.");
                    FoodStates();
                    return;
                }
                var head=BarBox(table,422,23);
                head.style.backgroundImage=Lacquer(true);
                head.style.borderTopWidth=head.style.borderBottomWidth=1;
                head.style.borderTopColor=head.style.borderBottomColor=outline;
                void Head(string name,int width,string key)
                {
                    var h=BarBox(head,width,21);
                    if(sortKey==key)
                    {
                        h.style.borderBottomWidth=1;
                        h.style.borderBottomColor=BarGold;
                    }
                    var label=Cell(h,(sortKey==key?(key=="price"?"Price":name.Replace("/wk",""))+(descending?" ▼":" ▲"):name),width,
                        width<55||(key=="price"&&sortKey!=key)?10:11,sortKey==key?BarGold:dim,key=="name"?TextAnchor.MiddleLeft:key=="price"?TextAnchor.MiddleCenter:TextAnchor.MiddleRight);
                    if(width<55)label.style.unityFontStyleAndWeight=FontStyle.Normal;
                    if(key=="name")label.style.paddingLeft=5;
                    BarAction(h,"Sort by "+name+" · select a third time to group by category",()=>{
                        if(sortKey!=key){sortKey=key;descending=key!="name";}
                        else if(descending==(key!="name"))descending=!descending;
                        else sortKey=null;
                        Draw();
                    });
                }
                Head("Good",156,"name");Head("Market Price",76,"price");Head("Unfilled",51,"lost");
                Head("Balance",54,"balance");Head("Sell/wk",40,"sell");Head("Buy/wk",41,"buy");
                if(matches.Count==0)
                {
                    Text(table,"Nothing matches. Clear the filter or search.");
                    return;
                }
                double Metric(MarketLine x)=>sortKey switch{
                    "price"=>x.SortPrice,"absolute"=>x.Price,"lost"=>x.Lost,"balance"=>x.Value,"sell"=>x.Sell,"buy"=>x.Buy,_=>x.LostValue};
                if(sortKey=="name")matches=(descending?matches.OrderByDescending(x=>x.Name):matches.OrderBy(x=>x.Name)).ToList();
                else if(sortKey!=null || mode==2)matches=(descending || sortKey==null?matches.OrderByDescending(Metric):matches.OrderBy(Metric)).ToList();
                if(sortKey!=null && goodsTab)
                {
                    matches=matches.OrderBy(x=>x.Service).ToList();
                    ButtonAt(table,"Group by category",418,()=>{sortKey=null;Draw();});
                }
                foreach(var group in matches.GroupBy(x=>mode==1?"goods":sortKey==null||x.Service?x.Category:"goods"))
                {
                    var key=group.Key;
                    if(key!="goods")
                    {
                        bool shut=folded.Contains(key);
                        var header=BarBox(table,422,28);
                        header.style.marginTop=5;header.style.marginBottom=2;
                        MarketFold(header);
                        var marker=BarText(header,shut?"›":"˅",15,BarGold);
                        MarketDisclosure(marker,!shut,13);
                        marker.style.marginLeft=7;marker.style.marginRight=6;
                        MarketIcon(header,group.First(),19);
                        var title=BarText(header,Category(key),15,Paper);title.style.marginLeft=4;title.style.flexGrow=1;
                        Count(header,group.Count());
                        BarAction(header,shut?"Expand":"Fold",()=>{if(!folded.Add(key))folded.Remove(key);Draw();});
                        if(shut)continue;
                    }
                    if(mode==1){foreach(var staple in group)Line(staple);continue;}
                    foreach(var x in group.Where(x=>!x.Dormant))Line(x);
                    int dead=group.Count(x=>x.Dormant);
                    if(dead==0)continue;
                    var fold=BarBox(table,422,23);
                    fold.style.marginTop=2;
                    fold.style.backgroundColor=(Color)new Color32(21,22,19,150);
                    bool show=keyword.Length>0 || deadOpen.Contains(key);
                    MarketDisclosure(BarText(fold,show?"    ˅   ":"    ›   ",13,BarGold),show,25,11);
                    BarText(fold,(awaitingReport?"Awaiting first report":"Not traded"),13,dim).style.flexGrow=1;
                    Count(fold,dead);
                    BarAction(fold,string.Join(", ",group.Where(x=>x.Dormant).Select(x=>x.Name)),()=>{if(!deadOpen.Add(key))deadOpen.Remove(key);Draw();});
                    if(show)foreach(var x in group.Where(x=>x.Dormant))Line(x);
                }
                if(mode==1)FoodStates();
            }

            IEnumerable<JToken> Producers(MarketLine x)=>extra["makers"]?[x.Index] is JArray a?a:Enumerable.Empty<JToken>();
            string ProducerName(string type)=>type=="plots"?"Subsistence Farming":(string)setup.Tables.Find("buildings",type)?["name"]??type;
            void BuildMaker(VisualElement actions,MarketLine x)
            {
                var maker=Producers(x).FirstOrDefault(m=>(bool)m["open"]);
                if(maker==null)return;
                string type=(string)maker["type"];
                ButtonAt(actions,"Build",85,()=>Plan(type)).tooltip="Build "+ProducerName(type)+" to make "+x.Name;
            }
            void MakerTiles(VisualElement card,MarketLine x)
            {
                var makers=Producers(x).ToList();
                if(makers.Count==0)return;
                var producerOrder=StateOrder("makers:"+x.Id);
                if(makers.Count>1)
                {
                    producerOrder.Strip(card,Draw,("name","Producer",false),("sites","Sites",true));
                    if(producerOrder.Key!=null)makers=producerOrder.Apply(makers,(item,key)=>ProducerName((string)item["type"]),
                        (item,key)=>(double)item["sites"]).ToList();
                }
                var tiles=BarBox(card,410,38);
                Cell(tiles,"Produced by",100,13,dim,TextAnchor.MiddleLeft);
                foreach(var m in makers.Take(4))
                {
                    string type=(string)m["type"];
                    var tile=BarBox(tiles,61,34);
                    tile.style.marginRight=4;
                    MarketSurface(tile);
                    Art(tile,BuildingPaintingKey(type),32,32);
                    Cell(tile,m["sites"].ToString(),24,12,BarGold);
                    BarAction(tile,ProducerName(type)+" · "+m["sites"]+" of yours",()=>Plan(type));
                }
                if(makers.Count>4)Cell(tiles,"+"+(makers.Count-4),42,13,dim).tooltip=
                    string.Join(", ",makers.Skip(4).Select(m=>ProducerName((string)m["type"])));
            }

            void OpenMarketGood(MarketLine x)=>Navigate("good",place<0?x.Id:x.Id+"|"+states[place]);
            Button WorldPrices(VisualElement card,MarketLine x)
            {
                // Goods normally opens Market. Only this visit starts on World overview.
                var world=ButtonAt(card,"World prices  →",410,
                    ()=>NavigateReport("good",x.Id,0,new IndustryVisit{tab=0}));
                world.name="market-world-prices-"+x.Id;
                world.tooltip="Compare "+x.Name+" prices across the world";
                world.style.color=BarIvory;
                world.style.fontSize=13;
                Edge(world,new Color32(141,120,87,255),1,3);
                var worldTint=new Color(.72f,.86f,.79f);
                world.style.unityBackgroundImageTintColor=worldTint;
                world.RegisterCallback<PointerLeaveEvent>(_=>world.style.unityBackgroundImageTintColor=worldTint);
                return world;
            }

            void Unfilled(List<MarketLine> matches)
            {
                var losses=extra["losses"].Where(q=>place<0 || (int)q["state"]==place)
                    .OrderByDescending(q=>(double)q["lost"]).ToLookup(q=>(int)q["g"]);
                string Why(JToken q)=>((string)q["cause"]) switch {
                    "Blocked"=>"Blocked · "+(((string)q["block"]) switch {
                        "embargo_good"=>"embargo on this good","export_ban"=>"export ban",
                        "closed_leg"=>"road or river closed",_=> (string)q["block"]??"embargo"}),
                    "No transport"=>"No transport","No route"=>"No import route","Supply short"=>"Sources sold out",
                    "Growing"=>"Imports growing",_=>"Imports at full flow"};
                string Tip(JToken q)=>((string)q["cause"]) switch {
                    "Blocked"=>"Routes that would bring it are blocked.",
                    "No transport"=>"Traders would bring it, but carriers on the way are missing or full. See Freight.",
                    "No route"=>"No source lands it cheaper after freight and duty.",
                    "Supply short"=>"The source market sold out. More freight will not help.",
                    "Growing"=>"Traders plan to bring more than they carry now.",
                    _=>"All profitable routes are full. Remaining bids are below import costs."};
                int Affected(string cause)=>matches.Count(x=>losses[x.Index].Any(q=>(string)q["cause"]==cause));
                var plate=BarBox(table,422,35);
                plate.style.backgroundImage=Lacquer();
                string emptyMessage=null;
                if(matches.Count==0)
                {
                    string title;
                    if(marketLines.Any(x=>!x.Service && x.Lost>0))
                    {
                        title="Below the reporting threshold";
                        emptyMessage="Less than 0.5% of orders went unfilled for each good.";
                    }
                    else if((int?)view["week"]==0)
                    {
                        title="Awaiting the first weekly report";
                        emptyMessage="Check unfilled orders after week 1.";
                    }
                    else if(!marketLines.Any(x=>!x.Service && x.Buy>0))
                    {
                        title="No buy orders";
                        emptyMessage="No goods were ordered in this market this week.";
                    }
                    else
                    {
                        title="No unfilled orders recorded";
                        emptyMessage="No shortfalls were reported for goods in this market.";
                    }
                    BarText(plate,"  "+title,15,Paper);
                    plate.tooltip=emptyMessage;
                }
                else
                {
                    Art(plate,"ui-ic-warning",24,24);
                    BarText(plate,"  "+MarketMoney(matches.Sum(x=>x.LostValue))+" of orders unfilled a week",15,Paper);
                    plate.tooltip="Unfilled buy orders valued at each state's price";
                }
                var totals=BarBox(table,422,30);
                Cell(totals,$"{matches.Count} goods unfilled",120,12,Paper,TextAnchor.MiddleCenter);
                Cell(totals,Affected("Blocked")+" blocked",76,12,BarGold,TextAnchor.MiddleCenter);
                Cell(totals,Affected("No transport")+" no transport",104,12,BarGold,TextAnchor.MiddleCenter);
                Cell(totals,Affected("No route")+" no import route",122,12,BarGold,TextAnchor.MiddleCenter);
                var head=BarBox(table,422,24);
                MarketFold(head);
                unmetOrder.Bind(Cell(head,"  Good",207,12,dim,TextAnchor.MiddleLeft),"Good",false,Draw);
                unmetOrder.Bind(Cell(head,"Unfilled",67,12,dim),"Unfilled",true,Draw);
                unmetOrder.Bind(Cell(head,"Filled",63,12,dim),"Filled",true,Draw);
                unmetOrder.Bind(Cell(head,"Worth",77,12,dim),"Worth",true,Draw);
                if(emptyMessage!=null)Text(table,emptyMessage);
                var original=matches.OrderByDescending(x=>x.LostValue).ThenByDescending(x=>x.Lost);
                foreach(var x in unmetOrder.Apply(original,(item,key)=>item.Name,(item,key)=>
                    key=="Unfilled"?item.Lost:key=="Filled"?1-item.Lost/item.Buy:item.LostValue))
                {
                    var main=losses[x.Index].FirstOrDefault();
                    if(main==null)continue;
                    var line=BarBox(table,422,44);
                    line.name="market-unfilled-row-"+x.Id;
                    ContextLink(line,"good",x.Id,place<0?null:states[place]);
                    MarketSurface(line);
                    line.style.marginTop=2;
                    line.style.borderLeftWidth=3;line.style.borderLeftColor=MarketTone(x.Category);
                    bool showing=open.Contains(x.Id);
                    MarketDisclosure(Cell(line,showing?"▼":"▶",16,10,BarGold),showing,16,11);
                    MarketIcon(line,x,28);
                    var title=BarBox(line,160,42,false);
                    var name=Cell(title,x.Name,160,14,Paper,TextAnchor.MiddleLeft);
                    name.name="market-unfilled-name-"+x.Id;
                    void OpenGood()=>OpenMarketGood(x);
                    BarAction(name,"Open "+x.Name,OpenGood);
                    Cell(title,Why(main),160,11,BarGold,TextAnchor.MiddleLeft).tooltip=Why(main)+" · "+Tip(main);
                    Cell(line,MarketQty(x.Lost),67,13,Paper);
                    Cell(line,(1-x.Lost/x.Buy).ToString("P1"),63,12,BarIvory);
                    Cell(line,MarketMoney(x.LostValue),77,13,BarGold);
                    BarAction(line,Tip(main),()=>{if(!open.Add(x.Id))open.Remove(x.Id);Draw();});
                    if(!showing)continue;
                    var card=BarBox(table,422,0,false);
                    card.style.backgroundColor=(Color)new Color32(30,32,30,240);
                    var labels=BarBox(card,422,23);
                    var stateOrder=StateOrder(x.Id);
                    const int stateWidth=124,unmetWidth=58,filledWidth=58,whyWidth=422-stateWidth-unmetWidth-filledWidth;
                    Label WrapColumn(VisualElement parent,string text,int width,int inset,Color ink)
                    {
                        var label=Cell(parent,text,width,12,ink,TextAnchor.MiddleLeft);
                        label.style.paddingLeft=inset;
                        label.style.paddingRight=4;
                        label.style.whiteSpace=WhiteSpace.Normal;
                        label.style.textOverflow=TextOverflow.Clip;
                        return label;
                    }
                    stateOrder.Bind(WrapColumn(labels,"State",stateWidth,5,dim),"State",false,Draw);
                    stateOrder.Bind(Cell(labels,"Unmet",unmetWidth,12,dim,TextAnchor.MiddleRight),"Unmet",true,Draw);
                    stateOrder.Bind(Cell(labels,"Filled",filledWidth,12,dim,TextAnchor.MiddleRight),"Filled",true,Draw);
                    stateOrder.Bind(WrapColumn(labels,"Why",whyWidth,9,dim),"Why",false,Draw);
                    foreach(var q in stateOrder.Apply(losses[x.Index],
                        (item,key)=>key=="State"?State((int)item["state"]):Why(item),
                        (item,key)=>key=="Unmet"?(double)item["lost"]:(double)data["fill"][(int)item["state"]*goods.Count+x.Index]))
                    {
                        int s=(int)q["state"],i=s*goods.Count+x.Index;
                        var row=BarBox(card,422,0);
                        row.style.minHeight=27;
                        row.style.paddingTop=row.style.paddingBottom=3;
                        WrapColumn(row,State(s),stateWidth,5,BarGold);
                        Cell(row,MarketQty((double)q["lost"]),unmetWidth,12,Paper,TextAnchor.MiddleRight);
                        Cell(row,((double)data["fill"][i]).ToString("P1"),filledWidth,12,BarIvory,TextAnchor.MiddleRight);
                        string reason=Why(q)+((int)data["band"][i]>0?" · rationed":"");
                        WrapColumn(row,reason,whyWidth,9,Paper);
                        BarAction(row,State(s)+" · "+reason+" · "+Tip(q),()=>Navigate("state",states[s]));
                    }
                    var actions=BarBox(card,414,34);
                    BuildMaker(actions,x);
                    ButtonAt(actions,"Trade orders",119,()=>Open("trade","orders:"+x.Id));
                    if((string)main["cause"]=="No transport")ButtonAt(actions,"Freight",84,()=>Navigate("freight"));
                    else ButtonAt(actions,"Routes",84,()=>Open("trade","routes:"+x.Id));
                    ButtonAt(actions,"Open",68,OpenGood).name="market-unfilled-open-"+x.Id;
                    WorldPrices(card,x).style.marginLeft=6;
                }
            }

            void Line(MarketLine x)
            {
                void ToggleDetails()
                {
                    if(!open.Add(x.Id))open.Remove(x.Id);
                    Draw();
                }
                void OpenGood()=>OpenMarketGood(x);
                bool details=open.Contains(x.Id);
                bool pendingOrders=awaitingReport && x.Buy==0 && x.Sell==0;
                // Let the rendered name set the height when it wraps at the column edge.
                var line=BarBox(table,422,0);
                line.style.minHeight=28;
                if(!x.Service)
                {
                    ContextLink(line,"good",x.Id,place<0?null:states[place]);
                    if(bands!=null)TariffHover(line,country,x.Id,null,bands,issue!=null && !string.IsNullOrEmpty(country),
                        issue,x.Name,terms,x.Index);
                }
                line.style.marginBottom=1;
                MarketSurface(line);
                line.style.backgroundColor=(Color)new Color32(50,68,85,237);
                line.style.backgroundImage=Lacquer();
                line.style.unityBackgroundImageTintColor=(Color)new Color32(255,255,255,145);
                line.style.borderTopColor=(Color)new Color32(103,125,141,185);
                line.style.borderBottomColor=(Color)new Color32(17,25,33,255);
                line.style.borderLeftWidth=3;line.style.borderLeftColor=MarketTone(x.Category);
                var identity=BarBox(line,153,0);
                identity.style.minHeight=26;
                var wash=BarBox(identity,44,26);
                BarPlace(wash,0,0);
                wash.style.height=Length.Percent(100);
                var tint=MarketTone(x.Category);tint.a=details?.55f:.36f;
                wash.style.backgroundColor=tint;
                wash.pickingMode=PickingMode.Ignore;
                var expand=Cell(identity,details?"˅":"›",18,15,BarGold,TextAnchor.MiddleCenter);
                expand.name="market-expand-"+x.Id;
                expand.style.height=28;
                // The hit area includes both one-pixel row borders.
                expand.style.marginTop=expand.style.marginBottom=-1;
                MarketDisclosure(expand,details,18,12,28);
                expand.tooltip=(details?"Collapse ":"Expand ")+x.Name;
                if(!x.Service)BarAction(expand,expand.tooltip,ToggleDetails);
                MarketIcon(identity,x,23);
                var name=BarBox(identity,105,0);name.style.marginLeft=3;
                name.style.minHeight=25;
                var caption=Cell(name,x.Name,105,x.Name.Length>13?12:14,details?BarGold:Paper,TextAnchor.MiddleLeft);
                caption.style.whiteSpace=WhiteSpace.Normal;
                caption.style.textOverflow=TextOverflow.Clip;
                caption.tooltip=x.Name;
                if(!x.Service)
                {
                    caption.style.borderBottomWidth=1;caption.style.borderBottomColor=outline;
                    BarAction(name,"Open "+x.Name,OpenGood);
                }
                var price=BarBox(line,76,23);
                double premium=x.Premium;
                string change=x.Base<=0?"—":premium.ToString("+0%;−0%;±0%");
                var ink=x.Base<=0||change=="±0%"?BarIvory:premium>0?copper:aquamarine;
                price.style.backgroundColor=(Color)new Color32(24,36,46,100);
                BarRim(price,Slate,3);
                Cell(price,x.Price>=10 && x.Price<100?$"£{x.Price:0.0}":MarketMoney(x.Price),38,12,Paper,TextAnchor.MiddleCenter);
                Cell(price,change,36,change.Length>4?10:11,ink,TextAnchor.MiddleCenter).style.marginBottom=5;
                string priceTip=State(x.PriceState)+" · Base "+MarketMoney(x.Base);
                if(x.PriceState==Reference())
                {
                    string explanation=(x.Service?"sprice:":"price:")+states[x.PriceState]+":"+x.Id;
                    SetContextKey(price,explanation);
                }
                else price.tooltip=priceTip;
                Indicator(price,32,premium/.75,ink,17);
                if(x.Dormant)Cell(line,pendingOrders?"After week 1":"Not traded",178,12,dim,TextAnchor.MiddleCenter);
                else
                {
                    bool missing=!x.Service && x.Lost>0 && MarketLine.Shown(x.Lost)>=MarketLine.Shown(x.Buy)*.005;
                    var unmetCell=Cell(line,(x.Short?"! ":"")+(missing?MarketQty(x.Lost):x.Service&&!x.Short?"":"—"),51,12,x.Short?BarGold:dim);
                    double gapUnits=Math.Max(0,-x.Gap);
                    unmetCell.tooltip=(x.Short && x.Buy>0?"Price at ceiling and buyers rationed. ":"")+
                        (missing?$"{MarketQty(x.Lost)} of {MarketQty(x.Buy)} wanted went unfilled. {1-x.Lost/x.Buy:P1} filled."+
                        (gapUnits>0?$" {MarketQty(Math.Max(0,gapUnits-x.Lost))} bought from stocks beyond sell orders.":""):
                        x.Service?"Local service":x.Buy<=0?((int?)view["week"]==0?"Awaiting the first weekly report.":"No buy orders this week."):
                        x.Lost>0?"Unfilled orders are below the display threshold.":"Every buy order was filled.");
                    var gap=BarBox(line,54,25);
                    bool even=Math.Abs(x.Gap)<.05;
                    var hue=even?dim:x.Gap<0?BarRed:BarGreen;
                    var signed=pendingOrders?"—":even?"±0":(x.Gap>0?"+":"−")+MarketQty(Math.Abs(x.Gap));
                    Cell(gap,signed,54,12,hue).style.marginBottom=4;
                    if(!pendingOrders)Indicator(gap,49,x.Gap/Math.Max(1e-9,Math.Max(x.Sell,x.Buy)),hue,20);
                    void Order(string side,double quantity,int width,Color color)
                    {
                        var label=Cell(line,pendingOrders?"—":MarketQty(quantity),width,12,pendingOrders?dim:color);
                        string tip=pendingOrders?"Awaiting the first weekly report.":(side=="sell"?"Offered for sale":"Wanted")+" per week · "+MarketQty(quantity);
                        if(pendingOrders || place>=0){label.tooltip=tip;return;}
                        label.style.borderBottomWidth=1;label.style.borderBottomColor=outline;
                        string explanation="marketorders:"+side+":"+x.Id;
                        SetContextKey(label,explanation);
                    }
                    Order("sell",x.Sell,40,Paper);
                    Order("buy",x.Buy,41,BarIvory);
                }
                BarAction(line,x.Name+" · "+State(x.PriceState)+" · "+MarketMoney(x.Price)+
                    (pendingOrders?" · Orders after week 1":"")+(x.Short?" · Rationed":"")+(x.Glut?" · Glut":"")+
                    (x.Service?" · Select for details":" · Open good"),
                    x.Service?(Action)ToggleDetails:OpenGood);
                if(!details)return;
                var card=BarBox(table,422,0,false);
                card.style.backgroundColor=(Color)new Color32(24,33,40,248);
                card.style.borderLeftWidth=3;card.style.borderLeftColor=MarketTone(x.Category);
                card.style.borderBottomWidth=1;card.style.borderBottomColor=outline;
                card.style.paddingLeft=4;card.style.paddingTop=5;card.style.paddingBottom=4;
                void Pair(string left,string right)
                {
                    var row=BarBox(card,410,0);
                    row.style.minHeight=22;
                    row.style.borderBottomWidth=1;row.style.borderBottomColor=(Color)new Color32(92,105,110,85);
                    Cell(row,left,203,13,Paper,TextAnchor.MiddleLeft).style.whiteSpace=WhiteSpace.Normal;
                    Cell(row,right,203,13,BarIvory,TextAnchor.MiddleLeft).style.whiteSpace=WhiteSpace.Normal;
                }
                Pair(MarketMoney(x.Price)+" in "+State(x.PriceState),"Base price  "+MarketMoney(x.Base));
                if(!x.Service)
                {
                    double cover=x.Buy>1e-9?x.Stock/x.Buy:double.NaN;
                    string duration=double.IsNaN(cover)?"—":cover>=99?"99+ wk":cover.ToString(cover<10?"0.0":"0")+" wk";
                    Pair("Stocks  "+MarketQty(x.Stock),"Cover  "+duration);
                    Pair("On shelves  "+MarketQty(x.Shelf),"In stores  "+MarketQty(x.Stores));
                    Pair("Input stocks  "+MarketQty(x.Inputs),"");
                    string Flow(double amount)=>awaitingReport && amount==0?"Pending":MarketQty(amount);
                    Pair("Imports /wk  "+Flow(x.Imports),"Exports /wk  "+Flow(x.Exports));
                    var rank=extra["rank"][x.Index] as JObject;
                    string balance=pendingOrders?"Balance after week 1":
                        x.Value==0?"Balanced":(x.Value<0?"Deficit  ":"Surplus  ")+
                        (Math.Abs(x.Value)<.005?"<£0.01":MarketMoney(Math.Abs(x.Value)))+"/wk";
                    Pair(rank==null?(awaitingReport?"Output after week 1":"No domestic production"):$"Rank #{rank["rank"]} · {(double)rank["share"]:P1}",
                        balance);
                    if(x.Pipeline>0)
                    {
                        var coming=BarBox(card,410,23);
                        Cell(coming,"Being built  "+MarketQty(x.Pipeline),204,13,BarGold,TextAnchor.MiddleLeft);
                        Cell(coming,x.Produced>0?$"{x.Pipeline/x.Produced:P0} of output":"New production",203,13,Paper,TextAnchor.MiddleLeft);
                        string explanation="coming:"+(place<0?(string)nationRow["id"]:states[place])+":"+x.Id;
                        SetContextKey(coming,explanation);
                    }
                    var reports=extra["losses"].Where(q=>(int)q["g"]==x.Index && (place<0 || (int)q["state"]==place))
                        .OrderByDescending(q=>(double)q["lost"]).ToList();
                    var reportOrder=StateOrder("detail:"+x.Id);
                    if(reports.Count>1)reportOrder.Strip(card,Draw,("state","State",false),("lost","Unfilled",true),("cause","Cause",false));
                    foreach(var loss in reportOrder.Apply(reports,(item,key)=>key=="state"?State((int)item["state"]):(string)item["cause"],
                        (item,key)=>(double)item["lost"]))
                    {
                        int s=(int)loss["state"];
                        var report=BarBox(card,410,23);
                        Cell(report,State(s),160,13,BarGold,TextAnchor.MiddleLeft);
                        Cell(report,MarketQty((double)loss["lost"])+" unfilled",100,12,dim);
                        Cell(report,(string)loss["cause"]=="No route"?"No import route":(string)loss["cause"],138,13,Paper);
                        BarAction(report,"Open state",()=>Navigate("state",states[s]));
                    }
                }
                if(!x.Service)MakerTiles(card,x);
                var actions=BarBox(card,410,33);
                if(!x.Service)
                {
                    ButtonAt(actions,"Open",68,OpenGood);
                    ButtonAt(actions,"Trade orders",119,()=>Open("trade","orders:"+x.Id));
                    ButtonAt(actions,"Routes",84,()=>Open("trade","routes:"+x.Id));
                    WorldPrices(card,x);
                }
                else ButtonAt(actions,"Freight",110,()=>Navigate("freight"));
                if(!x.Service && x.Gap<=-.05)BuildMaker(actions,x);
            }
            repaint=Draw;
            if(Environment.GetCommandLineArgs().Contains("-ledgerLayoutCheck"))
            {
                string check=Environment.GetEnvironmentVariable("LEDGER_UI_ROUTE");
                if(check=="markets-filters")expanded=true;
                if(check=="markets-grain")open.Add("grain");
                if(check=="markets-food")mode=1;
                if(check=="markets-unfilled")mode=2;
            }
            if(prior!=null)
            {
                mode=prior.mode;goodsMode=prior.goodsMode;category=prior.category;
                expanded=prior.expanded;outputOpen=prior.output;
                folded=prior.folded;deadOpen=prior.dead;open=prior.open;
                sortKey=prior.sort;descending=prior.descending;
                exactGood=prior.exactGood;
                search.SetValueWithoutNotify(prior.query);
            }
            locations.RegisterValueChangedCallback(_=>{place=locations.index-1;Read();Draw();});
            search.RegisterValueChangedCallback(_=>{exactGood=null;Draw();});
            Draw();
            Decorate(panel);
        }

        static void Indicator(VisualElement row,int width,double fraction,Color tint,int top)
        {
            var bar=BarBox(row,width,3);
            bar.style.position=Position.Absolute;
            bar.style.top=top;bar.style.right=2;
            bar.style.backgroundColor=(Color)new Color32(15,23,28,255);
            int length=Mathf.RoundToInt(Mathf.Clamp01((float)Math.Abs(fraction))*width/2);
            if(length>0)
            {
                var fill=BarBox(bar,length,3);
                BarPlace(fill,width/2-(fraction<0?length:0),0);
                fill.style.backgroundColor=tint;
            }
            var tick=BarBox(bar,1,5);BarPlace(tick,width/2,-1);tick.style.backgroundColor=BarGold;
        }

        sealed class GoodsOutlineFolds : HashSet<string> { }

        void GoodsOutline(ScrollView panel,List<JObject> goods,string state,bool pinned)
        {
            var rim=new Color32(129,106,70,255);
            var plate=BarBox(panel,404,37);
            plate.style.backgroundImage=Lacquer(true);
            Art(plate,"ui-rail-market",25,25).style.marginLeft=6;
            string country=(string)setup.Tables.Find("nations",nation)?["name"]??nation;
            var title=BarText(plate,country+" Market",15,Paper);
            title.style.width=358;title.style.marginLeft=6;
            title.style.overflow=Overflow.Hidden;title.style.textOverflow=TextOverflow.Ellipsis;
            BarAction(plate,"Open the national market",()=>Open("markets"));
            Text(panel,"Prices in "+state+"   ·   National supply and orders",13);
            var list=BarBox(panel,404,0,false);
            var controls=BarBox(panel,404,34);
            Button Key(VisualElement root,string text,Action clicked,int width)
            {
                var b=Control(root,text,clicked);
                Enamel(b);
                b.style.height=27;b.style.width=width;
                b.style.marginLeft=0;b.style.marginRight=3;
                b.style.fontSize=12;b.style.paddingLeft=b.style.paddingRight=1;
                return b;
            }
            Key(controls,"Browse all goods",()=>Navigate("good"),137);
            Key(controls,pinned?"Market prices":"Pinned goods",()=>Navigate(pinned?"olmarket":"olgoods"),121);
            Key(controls,"Outliner",()=>Navigate("watch"),98);
            var outlineOrder=MarketOrder(panel,pinned?"pinned":"outline");
            string edit=null;
            var closed=ReportMemory<GoodsOutlineFolds>(panel);
            double Premium(JToken g)=>(double)g["base"]>0?(double)g["price"]/(double)g["base"]-1:0;
            void Rebuild()
            {
                list.Clear();
                var pins=Pins;
                outlineOrder.Strip(list,Rebuild,("name","Good",false),("price","Price",true),("premium","vs base",true),
                    ("supply","Supply",true),("demand","Orders",true));
                double OutlineNumber(JObject item,string field)
                {
                    if(field=="premium")return Premium(item);
                    if(field=="price" && pinned && pins[(int)item["pinIndex"]] is JObject pin && (string)pin["state"]!=null)
                        return WatchValue(session.View,pin)??double.NaN;
                    return (double)item[field];
                }
                void Group(string heading,List<JObject> items)
                {
                    var band=BarBox(list,404,27);
                    MarketFold(band);band.style.marginTop=4;
                    bool folded=closed.Contains(heading);
                    var marker=BarText(band,folded?"›":"˅",13,BarGold);
                    marker.style.marginLeft=5;
                    MarketDisclosure(marker,!folded,13);
                    var label=BarText(band,heading,14,Paper);label.style.flexGrow=1;label.style.marginLeft=6;
                    BarText(band,items.Count.ToString(),13,BarGold).style.marginRight=8;
                    BarAction(band,heading,()=>{if(!closed.Add(heading))closed.Remove(heading);Rebuild();});
                    if(folded)return;
                    if(items.Count==0)Text(list,pinned?"Open a good and pin it to follow its price here.":"No prices beyond 0.5% in this direction.",13);
                    foreach(var item in outlineOrder.Apply(items,(entry,key)=>(string)entry["name"],OutlineNumber))
                    {
                        string id=(string)item["id"],name=(string)item["name"];
                        var pin=pinned?pins[(int)item["pinIndex"]] as JObject:null;
                        string local=(string)pin?["state"];
                        string key=id+"|"+local;
                        double? observed=local==null?(double?)item["price"]:WatchValue(session.View,pin);
                        if(local!=null)name+=" · "+((string)setup.Tables.Find("states",local)?["name"]??local);
                        double price=observed??0,vs=Premium(item),supply=(double)item["supply"],demand=(double)item["demand"];
                        double? limit=(double?)pin?["limit"];
                        bool above=(bool?)pin?["above"]!=false;
                        bool hit=observed.HasValue && limit.HasValue && (above?price>limit.Value:price<limit.Value);
                        var row=BarBox(list,404,39);row.style.marginTop=1;
                        MarketSurface(row);
                        if(hit)row.style.backgroundColor=(Color)new Color32(86,50,46,225);
                        var line=BarBox(row,pinned?335:403,39);
                        GoodsPicture(line,id,24);
                        var captions=BarBox(line,pinned?185:243,38,false);
                        captions.style.marginLeft=4;
                        var caption=BarText(captions,name,13,Paper);
                        caption.style.width=pinned?181:239;caption.style.overflow=Overflow.Hidden;
                        caption.style.textOverflow=TextOverflow.Ellipsis;
                        BarText(captions,$"Supply {MarketQty(supply)}   ·   Orders {MarketQty(demand)}",11,BarIvory);
                        var cost=BarText(line,observed.HasValue?MarketMoney(price):"—",12,Paper);
                        cost.style.width=57;cost.style.unityTextAlign=TextAnchor.MiddleRight;
                        var delta=BarBox(line,62,36);delta.style.justifyContent=Justify.FlexEnd;
                        BarText(delta,local!=null?"Local":vs.ToString("+0%;−0%;±0%"),12,local!=null?BarGold:vs>0?(Color)new Color32(240,161,93,255):vs<0?BarBlue:BarIvory);
                        Indicator(delta,53,(supply-demand)/Math.Max(1e-9,Math.Max(supply,demand)),supply>=demand?BarGreen:BarRed,29);
                        ContextLink(line,"good",id,local);
                        if(local==null)BarAction(line,$"{name}   ·   £{price:N2}   ·   {vs:+0.0%;−0.0%;0%} vs base",()=>Navigate("good",id));
                        if(!pinned||pin==null)continue;
                        void Mini(string icon,string tip,Action click,bool on)
                        {
                            var chip=BarBox(row,29,28);
                            chip.style.justifyContent=Justify.Center;chip.style.marginLeft=3;
                            Edge(chip,on?BarGold:(Color)rim,1,4);
                            Art(chip,icon,19,19);BarAction(chip,tip,click);
                        }
                        Mini("ui-ic-alert","Edit price alert",()=>{edit=edit==key?null:key;Rebuild();},limit.HasValue);
                        Mini("ui-ic-pin","Unpin "+name,()=>{pin.Remove();StorePins(pins);Rebuild();},true);
                        if(limit.HasValue)BarText(list,$"{(hit?"Alert":"Watching")}   ·   {(above?"above":"below")} £{limit.Value:N2}",12,hit?BarRed:BarGold);
                        if(edit!=key)continue;
                        var form=BarBox(list,404,34);
                        var op=new DropdownField(new List<string>{"Above £","Below £"},above?0:1);
                        op.style.width=110;op.style.fontSize=13;
                        var field=new DoubleField{value=limit??price};
                        field.style.width=101;field.style.fontSize=13;
                        form.Add(op);form.Add(field);
                        Key(form,"Set alert",()=>{
                            if(!(field.value>=0)||double.IsInfinity(field.value)){Edge(field,BarRed);return;}
                            pin["limit"]=field.value;pin["above"]=op.index==0;
                            StorePins(pins);edit=null;Rebuild();
                        },80);
                        Key(form,"Clear",()=>{pin.Remove("limit");StorePins(pins);edit=null;Rebuild();},69).SetEnabled(limit.HasValue);
                    }
                }
                if(pinned)
                {
                    var watched=new List<JObject>();
                    for(int i=0;i<pins.Count;i++)
                    {
                        if((string)pins[i]["route"]!="good")continue;
                        var good=goods.FirstOrDefault(g=>(string)g["id"]==(string)pins[i]["id"]);
                        if(good==null)continue;
                        var entry=(JObject)good.DeepClone();
                        entry["pinIndex"]=i;
                        watched.Add(entry);
                    }
                    Group("Pinned goods",watched);
                }
                else foreach(int d in new[]{1,-1})Group(d>0?"Dearest above base":"Cheapest below base",
                    goods.Where(x=>d*Premium(x)>.005).OrderByDescending(x=>d*Premium(x)).Take(4).ToList());
                Decorate(list);
            }
            Rebuild();
        }

        static Texture2D chartBacking,marketChartFrame,tradeChartFrame,marketChartCorner;

        internal static void FrameMarketChart(VisualElement area,bool small)
        {
            // The visible opening spans 85% of the market frame and 91% of the trade frame.
            float inset=small?5.5f:10f;
            VisualElement Layer(ref Texture2D texture,string resource)
            {
                if(!texture)texture=Resources.Load<Texture2D>(resource);
                var layer=new VisualElement{pickingMode=PickingMode.Ignore};
                layer.style.position=Position.Absolute;
                layer.style.left=layer.style.top=Length.Percent(-inset);
                layer.style.backgroundImage=texture;
                area.Add(layer);
                return layer;
            }
            void Surround(VisualElement layer)
            {
                layer.style.right=layer.style.bottom=Length.Percent(-inset);
            }
            var backing=Layer(ref chartBacking,"chart-backing");
            Surround(backing);
            backing.SendToBack();
            Surround(small?Layer(ref tradeChartFrame,"chart-trade-frame"):Layer(ref marketChartFrame,"chart-market-frame"));
            if(small)return;
            var corner=Layer(ref marketChartCorner,"chart-corner");
            corner.style.width=26;corner.style.height=23;
        }

        void MarketComposition(VisualElement root,List<MarketLine> all,List<MarketLine> matches,Action<MarketLine> pick)
        {
            var items=matches.Where(x=>x.Made>0).OrderByDescending(x=>x.Made).ToList();
            double shown=items.Sum(x=>x.Made);
            bool filtered=matches.Count!=all.Count;
            double total=filtered?all.Where(x=>x.Made>0).Sum(x=>x.Made):shown;
            if(total<=0)return;
            var title=BarBox(root,422,23);
            MarketFold(title);
            var heading=BarText(title,"Output by good",14,BarIvory);
            heading.style.marginLeft=8;heading.style.flexGrow=1;
            string amountText=filtered?$"Shown {MarketMoney(shown)} of {MarketMoney(total)} per week":MarketMoney(total)+" per week";
            BarText(title,amountText,13,BarGold).style.marginRight=8;
            title.tooltip="Gross production at local prices. GDP deducts intermediate goods."+
                (filtered?" Tiles fill the chart for matching goods. Shares use total gross output.":"");
            var card=BarBox(root,422,142);
            card.style.backgroundColor=(Color)new Color32(25,32,34,226);
            Edge(card,(Color)new Color32(112,92,53,255),1,2);
            card.style.borderTopColor=Color.black;
            const int chartWidth=124,chartHeight=114;
            var chart=BarBox(card,chartWidth,chartHeight);
            chart.style.marginLeft=15;
            if(items.Count==0)
            {
                FrameMarketChart(chart,false);
                var empty=BarText(card,matches.Count==0?"No goods match these filters.":"No output for matching goods.",13,Paper);
                empty.style.marginLeft=19;
                return;
            }
            void Divide(int first,int end,double amount,float x,float y,float w,float h)
            {
                if(first+1==end)
                {
                    var item=items[first];
                    var rect=BarBox(chart,0,0);
                    BarPlace(rect,x,y);rect.style.width=w;rect.style.height=h;
                    rect.style.backgroundColor=MarketTone(item.Category);
                    Edge(rect,Dark,.5f,0);
                    float size=Mathf.Min(w,h);
                    if(size>=20){
                        int diameter=Math.Min(35,(int)size-2);
                        var picture=BarBox(rect,diameter,diameter);
                        BarPlace(picture,(w-diameter)*.5f,(h-diameter)*.5f);
                        MarketIcon(picture,item,diameter);
                    }
                    BarAction(rect,$"{item.Name} · {item.Made/total:P1} · {MarketMoney(item.Made)} per week",()=>pick(item));
                    return;
                }
                int split=first+1;
                double a=items[first].Made;
                while(split<end-1 && a<amount*.5)a+=items[split++].Made;
                float f=(float)(a/amount);
                bool wide=w>=h;
                Divide(first,split,a,x,y,wide?w*f:w,wide?h:h*f);
                Divide(split,end,amount-a,wide?x+w*f:x,wide?y:y+h*f,wide?w*(1-f):w,wide?h:h*(1-f));
            }
            Divide(0,items.Count,shown,0,0,chartWidth,chartHeight);
            FrameMarketChart(chart,false);
            const int legendHeight=132,rowHeight=22,headerHeight=legendHeight-5*rowHeight;
            var legend=new ScrollView(ScrollViewMode.Vertical);
            legend.horizontalScrollerVisibility=ScrollerVisibility.Hidden;
            legend.style.paddingTop=legend.style.paddingBottom=0;
            legend.contentViewport.style.paddingTop=legend.contentViewport.style.paddingBottom=0;
            legend.contentContainer.style.paddingTop=legend.contentContainer.style.paddingBottom=0;
            legend.style.marginLeft=16;
            legend.style.backgroundColor=(Color)new Color32(19,26,31,158);
            legend.style.width=265;legend.style.height=legendHeight;
            card.Add(legend);
            // Filtering can recreate the legend after the initial panel styling pass.
            Decorate(card);
            var legendOrder=MarketOrder(root,"legend");
            var rows=new List<(MarketLine item,VisualElement row)>();
            void OrderLegend()
            {
                foreach(var entry in legendOrder.Apply(rows,(x,key)=>x.item.Name,(x,key)=>x.item.Made))
                    entry.row.BringToFront();
            }
            var legendHeader=BarBox(legend,248,headerHeight);
            var goodHeading=BarText(legendHeader,"Good",14,BarGold);
            goodHeading.style.marginLeft=6;
            goodHeading.style.width=137;
            var valueHeading=BarText(legendHeader,"Share / value",14,BarGold);
            goodHeading.style.height=valueHeading.style.height=headerHeight;
            legendOrder.Bind(goodHeading,"name",false,OrderLegend);
            legendOrder.Bind(valueHeading,"made",true,OrderLegend);
            foreach(var item in items)
            {
                var row=BarBox(legend,248,rowHeight);
                row.style.borderBottomWidth=1;row.style.borderBottomColor=(Color)new Color32(89,99,102,90);
                rows.Add((item,row));
                var tile=BarBox(row,10,10);tile.style.marginLeft=6;tile.style.backgroundColor=MarketTone(item.Category);
                MarketIcon(row,item,19);
                var name=BarText(row,item.Name,13,Paper);
                name.style.width=108;name.style.overflow=Overflow.Hidden;name.style.textOverflow=TextOverflow.Ellipsis;
                var share=BarText(row,item.Made/total<.005?"<1%":$"{item.Made/total:P0}",12,BarGold);
                share.style.width=40;share.style.unityTextAlign=TextAnchor.MiddleRight;
                var amount=BarText(row,MarketMoney(item.Made),12,BarIvory);
                amount.style.width=59;amount.style.unityTextAlign=TextAnchor.MiddleRight;
                row.name="market-output-"+item.Id;
                BarAction(row,$"{item.Name} · {item.Made/total:P1} at local prices · Show orders",()=>pick(item));
            }
            if(legendOrder.Key!=null)OrderLegend();
        }
    }
}
