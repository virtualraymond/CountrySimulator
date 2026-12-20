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
            public double Price, Base, Buy, Sell, Lost, LostValue, Value, Made, Shelf, Inputs, Stores, Spoiled, Imports, Exports, Pipeline, Produced;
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
            var img=Art(parent,service?"ui-ic-wagon":"g-"+(id=="sulphur"?"sulfur":id),size,size);
            if(img.image==null && id!="fruit" && id!="consumer_services")
                img.image=Painting("ui-ic-crate");
        }

        internal static void MarketTab(Button b,bool active)
        {
            b.style.backgroundImage=Lacquer(true);
            Edge(b,active?BarGold:(Color)new Color32(102,87,60,255),1,5);
            b.style.borderBottomLeftRadius=b.style.borderBottomRightRadius=0;
            b.style.borderBottomColor=active?(Color)new Color32(48,45,39,255):BarGold;
            b.style.color=active?Paper:(Color)new Color32(202,193,171,255);
            b.style.unityFontStyleAndWeight=active?FontStyle.Bold:FontStyle.Normal;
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
        void MarketPanel(JObject view)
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
            string State(int s)=>(string)setup.Tables.Find("states",states[s])?["name"]??states[s];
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
            int place=states.IndexOf((string)view["selectedState"]);
            int Reference()=>place<0?home:place;
            int[] Scope()=>place<0?Enumerable.Range(0,states.Count).ToArray():new[]{place};
            var dim=(Color)new Color32(184,172,146,255);
            var copper=(Color)new Color32(247,150,91,255);
            var aquamarine=(Color)new Color32(102,191,222,255);
            var outline=(Color)new Color32(112,92,53,255);
            var marketLines=new List<MarketLine>();
            double weeklyGdp=0,level=0,totalBalance=0;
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
                        x.Shelf+=Stock("shelf");x.Stores+=Stock("stores");x.Inputs+=Stock("inputs");x.Spoiled+=Stock("spoiled");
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
            var search=new TextField();
            Action repaint=null;
            void Switch(int next)
            {
                mode=next;category=null;sortKey=null;
                search.SetValueWithoutNotify("");
                folded.Clear();repaint();
            }
            var all=ButtonAt(tabs,"Goods",61,()=>Switch(0));
            ButtonAt(tabs,"Trade",58,()=>Open("trade"));
            var food=ButtonAt(tabs,"Food",53,()=>Switch(1));
            var unmet=ButtonAt(tabs,"Unfilled",73,()=>Switch(2));
            ButtonAt(tabs,"Tariffs",64,()=>Open("trade","tariffs"));
            ButtonAt(tabs,"Agreements",101,()=>Open("diplomacy"));
            foreach(var tab in tabs.Children().OfType<Button>())MarketTab(tab,false);
            var reveal=BarBox(tools,102,28);
            reveal.style.backgroundImage=Lacquer();Edge(reveal,outline,1,3);
            var chevron=BarText(reveal,"  › ",15,BarGold);
            Art(reveal,"ui-rail-market",16,16);
            BarText(reveal,"Filters",14,Paper).style.marginLeft=4;
            BarAction(reveal,"Filter by local market, category or trade",()=>{expanded=!expanded;repaint();});
            Art(tools,"ui-ic-search",18,18).style.marginLeft=7;
            search.style.width=288;search.style.fontSize=13;
            search.style.marginLeft=6;
            search.style.marginTop=search.style.marginBottom=0;
            search.style.paddingTop=search.style.paddingBottom=0;
            search.textEdition.placeholder="Search goods";
            tools.Add(search);
            var selectors=BarBox(filter,422,34);
            var names=Enumerable.Range(0,states.Count).Select(State).ToList();
            var repeats=names.GroupBy(x=>x).Where(g=>g.Count()>1).Select(g=>g.Key).ToHashSet();
            for(int i=0;i<states.Count;i++)if(repeats.Contains(names[i]))names[i]+=" ("+states[i]+")";
            names.Insert(0,"National market");
            var locations=new DropdownField(names,place+1);
            locations.style.width=213;selectors.Add(locations);
            ButtonAt(selectors,"Prices and orders",199,Orders);
            var filters=BarBox(filter,422,34);
            var categories=BarBox(filter,422,40);
            var choices=new Dictionary<int,Button>();
            foreach(var opt in new[]{(0,"All",44),(5,"Exporting",88),(6,"Importing",88),(3,"Short",60),(4,"Glut",50)})
                choices[opt.Item1]=ButtonAt(filters,opt.Item2,opt.Item3,()=>Switch(opt.Item1));
            var symbols=new Dictionary<string,VisualElement>();
            foreach(var group in catalog.GroupBy(x=>x.Category))
            {
                var icon=BarBox(categories,37,37);
                icon.style.marginRight=6;
                icon.style.justifyContent=Justify.Center;
                symbols[group.Key]=icon;
                MarketIcon(icon,group.First(),23);
                BarAction(icon,Category(group.Key),()=>{category=category==group.Key?null:group.Key;repaint();});
            }

            var orderRow=BarBox(filter,422,32);
            var ranking=new DropdownField(new List<string>{"By category","Highest premium","Most unfilled","Lowest price","Name"},0);
            ranking.style.width=213;
            orderRow.Add(ranking);
            Cell(orderRow,"  "+(string)nationRow["name"]+" Market",197,12,BarIvory,TextAnchor.MiddleLeft);
            ranking.RegisterValueChangedCallback(_=>{
                sortKey=ranking.index switch{1=>"price",2=>"lost",3=>"absolute",4=>"name",_=>null};
                descending=ranking.index==1 || ranking.index==2;
                repaint();
            });

            void Summary()
            {
                banner.Clear();
                var plate=BarBox(banner,422,30);
                plate.style.backgroundImage=Lacquer();
                plate.style.paddingLeft=8;plate.style.marginTop=4;
                plate.style.borderLeftWidth=3;plate.style.borderLeftColor=BarGold;
                Art(plate,"ui-ic-coin",22,22);
                BarText(plate,haveOutput?MarketMoney(weeklyGdp)+"/wk":"after week 1",15,haveOutput?Paper:dim).style.marginLeft=5;
                BarText(plate,"GDP",13,dim).style.marginLeft=7;
                if(place>=0)Cell(plate,"   "+State(place),160,13,BarGold,TextAnchor.MiddleLeft);
                if(haveOutput)
                {
                    BarText(plate,outputOpen?"   −":"   +",16,BarGold);
                    BarAction(plate,"Output by good · GDP deducts goods used as inputs",()=>{outputOpen=!outputOpen;Summary();});
                    if(outputOpen)MarketComposition(banner,marketLines);
                }
                var stats=BarBox(banner,422,48);
                void Tile(string key,string caption,string value,Color color,string tip,int target)
                {
                    var tile=BarBox(stats,101,39,false);
                    tile.style.marginRight=5;tile.style.backgroundColor=(Color)new Color32(42,46,46,204);
                    tile.style.alignItems=Align.Center;
                    tile.style.borderLeftColor=outline;tile.style.borderLeftWidth=3;
                    var line=BarBox(tile,0,22);
                    Art(line,key,16,16);
                    BarText(line,value,value.Length>8?11:14,color).style.marginLeft=3;
                    BarText(tile,caption,12,dim);
                    BarAction(tile,tip,()=>Switch(mode==target?0:target));
                }
                int count=marketLines.Count(x=>x.Short);
                Tile("ui-ic-scales","Balance",haveOutput?MarketMoney(totalBalance):"after week 1",!haveOutput?dim:totalBalance<0?BarRed:BarGreen,
                    "Sell orders less buy orders at local prices. Select for unfilled goods.",2);
                Tile("ui-ic-warning","goods short",count.ToString(),count>0?BarGold:Paper,"Goods and services rationed at the ceiling.",3);
                Tile("ui-ic-pallet","goods in glut",marketLines.Count(x=>x.Glut&&!x.Service).ToString(),Paper,"Goods with excess stock.",4);
                Tile("ui-ic-scales","price level",double.IsNaN(level)?"—":level.ToString("▲ 0%;▼ 0%;±0%"),Paper,"Demand at current prices against base prices.",0);
            }
            void Count(VisualElement band,int count)
            {
                var badge=BarBox(band,24,17);
                badge.style.marginRight=7;
                BarRim(badge,Color.black,9);
                badge.style.backgroundColor=BarGold;
                Cell(badge,count.ToString(),22,12,Dark,TextAnchor.MiddleCenter).style.textShadow=default(TextShadow);
            }
            string foodSort="starving";
            bool foodDescending=true;
            void FoodStates()
            {
                if(!extra["food"].Any())return;
                var strip=BarBox(table,422,29);
                strip.style.marginTop=5;
                MarketFold(strip);
                var closed=folded.Contains("foodStates");
                BarText(strip,closed?"   ›   ":"   ˅   ",14,BarGold);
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
                var ordered=foodSort=="name"?(foodDescending?scope.OrderByDescending(State):scope.OrderBy(State)):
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
                filter.style.display=expanded?DisplayStyle.Flex:DisplayStyle.None;
                chevron.text=expanded?"  ˅ ":"  › ";
                foreach(var b in new[]{all,food,unmet})
                {
                    bool selected=b==all?mode!=1 && mode!=2:b==food?mode==1:mode==2;
                    MarketTab(b,selected);
                }
                foreach(var kv in choices)kv.Value.style.color=kv.Key==mode?BarGold:Paper;
                foreach(var kv in symbols)kv.Value.style.backgroundImage=Medallion(kv.Key==category);
                Summary();
                table.Clear();
                ranking.SetValueWithoutNotify(ranking.choices[sortKey switch{"price"=>1,"lost"=>2,"absolute"=>3,"name"=>4,_=>0}]);
                string keyword=(search.value??"").Trim();
                if(mode==1)
                {
                    var foodRows=Scope().Where(s=>s<extra["food"].Count()).Select(s=>extra["food"][s]).ToList();
                    double heads=foodRows.Sum(x=>(double)x["heads"]);
                    if(heads>0)
                    {
                        double hunger=foodRows.Sum(x=>(double)x["heads"]*Math.Max(0,1-(double)x["fed"]))/heads;
                        BarText(table,$"  {hunger:P1} staple need unmet   ·   {foodRows.Count(x=>(bool)x["famine"])} states in famine",14,Paper);
                    }
                    ButtonAt(table,"Food security and famine relief",419,()=>Open("population"));
                }
                if(mode>=3 || category!=null || place>=0)
                {
                    string label=mode switch{3=>"Shortages",4=>"Gluts",5=>"Exports",6=>"Imports",_=>"Market"};
                    if(category!=null)label+=" · "+Category(category);
                    ButtonAt(table,label+"  ·  Clear filters",419,()=>{locations.SetValueWithoutNotify(names[0]);place=-1;Read();Switch(0);});
                }
                var matches=marketLines.Where(x=>(category==null||category==x.Category) &&
                    (x.Name.IndexOf(keyword,StringComparison.OrdinalIgnoreCase)>=0 || x.Id.IndexOf(keyword,StringComparison.OrdinalIgnoreCase)>=0)
                    && (mode switch{1=>x.Category=="staple",2=>!x.Service && x.Lost>0 && x.Lost>=x.Buy*.005,
                        3=>x.Short,4=>x.Glut,5=>x.Exports>0,6=>x.Imports>0,_=>true})).ToList();
                if(matches.Count==0){Text(table,"Nothing matches. Clear the filter or search.");return;}
                if(mode==2)BarText(table,$"  {matches.Count} goods unfilled   ·   {MarketMoney(matches.Sum(x=>x.LostValue))} /wk",15,BarGold);
                var head=BarBox(table,422,23);
                head.style.backgroundImage=Lacquer();
                head.style.borderBottomWidth=1;head.style.borderBottomColor=outline;
                void Head(string name,int width,string key)
                {
                    var h=BarBox(head,width,23);
                    var label=Cell(h,(sortKey==key?name.Replace("/wk","")+(descending?" ▼":" ▲"):name),width,
                        width<55?10:11,sortKey==key?BarGold:dim,key=="name"?TextAnchor.MiddleLeft:TextAnchor.MiddleRight);
                    if(width<55)label.style.unityFontStyleAndWeight=FontStyle.Normal;
                    if(key=="name")label.style.paddingLeft=5;
                    BarAction(h,"Sort by "+name+" · select a third time to group by category",()=>{
                        if(sortKey!=key){sortKey=key;descending=key!="name";}
                        else if(descending==(key!="name"))descending=!descending;
                        else sortKey=null;
                        Draw();
                    });
                }
                Head("Good",156,"name");Head("Price",78,"price");Head("Unfilled",49,"lost");
                Head("Balance",54,"balance");Head("Sell/wk",40,"sell");Head("Buy/wk",41,"buy");
                double Metric(MarketLine x)=>sortKey switch{
                    "price"=>x.Premium,"absolute"=>x.Price,"lost"=>x.Lost,"balance"=>x.Value,"sell"=>x.Sell,"buy"=>x.Buy,_=>x.LostValue};
                if(sortKey=="name")matches=(descending?matches.OrderByDescending(x=>x.Name):matches.OrderBy(x=>x.Name)).ToList();
                else if(sortKey!=null || mode==2)matches=(descending || sortKey==null?matches.OrderByDescending(Metric):matches.OrderBy(Metric)).ToList();
                foreach(var group in matches.GroupBy(x=>sortKey==null && mode!=2?x.Category:"goods"))
                {
                    var key=group.Key;
                    if(key!="goods")
                    {
                        bool shut=folded.Contains(key);
                        var header=BarBox(table,422,28);
                        header.style.marginTop=5;header.style.marginBottom=2;
                        MarketFold(header);
                        var marker=BarText(header,shut?"›":"˅",15,BarGold);
                        marker.style.marginLeft=7;marker.style.marginRight=6;
                        MarketIcon(header,group.First(),19);
                        var title=BarText(header,Category(key),15,Paper);title.style.marginLeft=4;title.style.flexGrow=1;
                        Count(header,group.Count());
                        BarAction(header,shut?"Expand":"Fold",()=>{if(!folded.Add(key))folded.Remove(key);Draw();});
                        if(shut)continue;
                    }
                    foreach(var x in group.Where(x=>!x.Dormant))Line(x);
                    int dead=group.Count(x=>x.Dormant);
                    if(dead==0)continue;
                    var fold=BarBox(table,422,23);
                    fold.style.marginTop=2;
                    fold.style.backgroundColor=(Color)new Color32(21,22,19,150);
                    bool show=keyword.Length>0 || deadOpen.Contains(key);
                    BarText(fold,(show?"    ˅   ":"    ›   ")+"Not traded",13,dim).style.flexGrow=1;
                    Count(fold,dead);
                    BarAction(fold,string.Join(", ",group.Where(x=>x.Dormant).Select(x=>x.Name)),()=>{if(!deadOpen.Add(key))deadOpen.Remove(key);Draw();});
                    if(show)foreach(var x in group.Where(x=>x.Dormant))Line(x);
                }
                if(mode==1)FoodStates();
            }

            void Line(MarketLine x)
            {
                bool details=open.Contains(x.Id);
                var line=BarBox(table,422,28);
                line.style.marginBottom=1;
                MarketSurface(line);
                line.style.borderLeftWidth=3;line.style.borderLeftColor=MarketTone(x.Category);
                var identity=BarBox(line,153,28);
                var wash=BarBox(identity,153,28);
                BarPlace(wash,0,0);
                var tint=MarketTone(x.Category);tint.a=.17f;
                wash.style.backgroundColor=tint;
                wash.pickingMode=PickingMode.Ignore;
                BarText(identity,details?"  ▼ ":"  ▶ ",10,BarGold);
                MarketIcon(identity,x,23);
                var name=BarBox(identity,105,25);name.style.marginLeft=3;
                var caption=Cell(name," "+x.Name,105,13,Paper,TextAnchor.MiddleLeft);
                if(!x.Service)
                {
                    caption.style.borderBottomWidth=1;caption.style.borderBottomColor=outline;
                    BarAction(name,"Open "+x.Name,()=>Navigate("good",x.Id));
                }
                var price=BarBox(line,76,21);
                double ratio=x.Base>0?x.Price/x.Base:1;
                bool normal=ratio>=.9 && ratio<1.15;
                var ink=normal?dim:ratio>1?copper:aquamarine;
                price.style.backgroundColor=(Color)new Color32(24,36,46,100);
                BarRim(price,Slate,3);
                Cell(price,x.Price>=10 && x.Price<100?$"£{x.Price:0.0}":MarketMoney(x.Price),37,11,Paper,TextAnchor.MiddleCenter);
                Cell(price,x.Base<=0?"—":normal?"±0%":x.Premium.ToString("▲0%;▼0%;±0%"),36,11,ink,TextAnchor.MiddleCenter);
                price.tooltip=State(x.PriceState)+" · Base "+MarketMoney(x.Base);
                Indicator(price,71,x.Premium/.75,ink,17);
                if(x.Dormant)Cell(line,"Not traded",178,12,dim,TextAnchor.MiddleCenter);
                else
                {
                    bool missing=x.Lost>0 && MarketLine.Shown(x.Lost)>=MarketLine.Shown(x.Buy)*.005;
                    Cell(line,(x.Short?"! ":"")+(missing?MarketQty(x.Lost):"—"),51,12,x.Short?BarGold:dim);
                    var gap=BarBox(line,54,25);
                    bool even=Math.Abs(x.Gap)<.05;
                    var hue=even?dim:x.Gap<0?BarRed:BarGreen;
                    var signed=even?"±0":(x.Gap>0?"+":"−")+MarketQty(Math.Abs(x.Gap));
                    Cell(gap,signed,54,12,hue).style.marginBottom=4;
                    Indicator(gap,23,x.Gap/Math.Max(1e-9,Math.Max(x.Sell,x.Buy)),hue,20);
                    Cell(line,MarketQty(x.Sell),40,12,Paper);
                    Cell(line,MarketQty(x.Buy),41,12,BarIvory);
                }
                BarAction(line,x.Name+" · "+State(x.PriceState)+" · "+MarketMoney(x.Price)+
                    (x.Short?" · Rationed":"")+(x.Glut?" · Glut":"")+" · Select for details",
                    ()=>{if(!open.Add(x.Id))open.Remove(x.Id);Draw();});
                if(!details)return;
                var card=BarBox(table,422,0,false);
                card.style.backgroundColor=(Color)new Color32(30,32,30,240);
                card.style.paddingLeft=6;card.style.paddingTop=5;card.style.paddingBottom=4;
                void Pair(string left,string right)
                {
                    var row=BarBox(card,410,21);
                    Cell(row,left,203,13,Paper,TextAnchor.MiddleLeft);
                    Cell(row,right,203,13,BarIvory,TextAnchor.MiddleLeft);
                }
                Pair("Price in "+State(x.PriceState),"Base price  "+MarketMoney(x.Base));
                if(!x.Service)
                {
                    double cover=x.Buy>1e-9?x.Stock/x.Buy:double.NaN;
                    string duration=double.IsNaN(cover)?"—":cover>=99?"99+ wk":cover.ToString(cover<10?"0.0":"0")+" wk";
                    Pair("Stocks  "+MarketQty(x.Stock),"Cover  "+duration);
                    Pair("Input stocks  "+MarketQty(x.Inputs),"Spoiled /wk  "+MarketQty(x.Spoiled));
                    Pair("Imports /wk  "+MarketQty(x.Imports),"Exports /wk  "+MarketQty(x.Exports));
                    var rank=extra["rank"][x.Index] as JObject;
                    Pair(rank==null?"No domestic production":$"Rank #{rank["rank"]} · {(double)rank["share"]:P1}",
                        (x.Value<0?"Deficit  ":"Surplus  ")+MarketMoney(Math.Abs(x.Value))+"/wk");
                    if(x.Pipeline>0)Pair("Being built  "+MarketQty(x.Pipeline),x.Produced>0?$"{x.Pipeline/x.Produced:P0} of output":"New production");
                    foreach(var loss in extra["losses"].Where(q=>(int)q["g"]==x.Index && (place<0 || (int)q["state"]==place))
                        .OrderByDescending(q=>(double)q["lost"]))
                    {
                        int s=(int)loss["state"];
                        var report=BarBox(card,410,23);
                        Cell(report,State(s),160,13,BarGold,TextAnchor.MiddleLeft);
                        Cell(report,MarketQty((double)loss["lost"])+" unfilled",100,12,dim);
                        Cell(report,(string)loss["cause"],138,13,Paper);
                        BarAction(report,"Open state",()=>Navigate("state",states[s]));
                    }
                }
                var actions=BarBox(card,410,33);
                if(!x.Service)
                {
                    ButtonAt(actions,"Open",68,()=>Navigate("good",x.Id));
                    ButtonAt(actions,"Trade orders",119,()=>Open("trade","orders:"+x.Id));
                    ButtonAt(actions,"Routes",84,()=>Open("trade","routes:"+x.Id));
                }
                else ButtonAt(actions,"Freight",110,()=>Navigate("freight"));
                ButtonAt(actions,"Build",85,()=>Go("planner"));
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
            locations.RegisterValueChangedCallback(_=>{place=locations.index-1;Read();Draw();});
            search.RegisterValueChangedCallback(_=>Draw());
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
            string edit=null;
            var closed=new HashSet<string>();
            double Premium(JToken g)=>(double)g["base"]>0?(double)g["price"]/(double)g["base"]-1:0;
            void Rebuild()
            {
                list.Clear();
                var pins=Pins;
                void Group(string heading,List<JObject> items)
                {
                    var band=BarBox(list,404,27);
                    MarketFold(band);band.style.marginTop=4;
                    bool folded=closed.Contains(heading);
                    BarText(band,folded?"›":"˅",13,BarGold).style.marginLeft=5;
                    var label=BarText(band,heading,14,Paper);label.style.flexGrow=1;label.style.marginLeft=6;
                    BarText(band,items.Count.ToString(),13,BarGold).style.marginRight=8;
                    BarAction(band,heading,()=>{if(!closed.Add(heading))closed.Remove(heading);Rebuild();});
                    if(folded)return;
                    if(items.Count==0)Text(list,pinned?"Open a good and pin it to follow its price here.":"No prices beyond 0.5% in this direction.",13);
                    foreach(var item in items)
                    {
                        string id=(string)item["id"],name=(string)item["name"];
                        var pin=pins.OfType<JObject>().FirstOrDefault(x=>(string)x["route"]=="good" && (string)x["id"]==id);
                        double price=(double)item["price"],vs=Premium(item),supply=(double)item["supply"],demand=(double)item["demand"];
                        double? limit=(double?)pin?["limit"];
                        bool above=(bool?)pin?["above"]!=false;
                        bool hit=limit.HasValue && (above?price>limit.Value:price<limit.Value);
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
                        var cost=BarText(line,MarketMoney(price),12,Paper);
                        cost.style.width=57;cost.style.unityTextAlign=TextAnchor.MiddleRight;
                        var delta=BarBox(line,62,36);delta.style.justifyContent=Justify.FlexEnd;
                        BarText(delta,vs.ToString("+0%;−0%;±0%"),12,vs>0?(Color)new Color32(240,161,93,255):vs<0?BarBlue:BarIvory);
                        Indicator(delta,53,(supply-demand)/Math.Max(1e-9,Math.Max(supply,demand)),supply>=demand?BarGreen:BarRed,29);
                        BarAction(line,$"{name}   ·   £{price:N2}   ·   {vs:+0.0%;−0.0%;0%} vs base",()=>Navigate("good",id));
                        if(!pinned||pin==null)continue;
                        void Mini(string icon,string tip,Action click,bool on)
                        {
                            var chip=BarBox(row,29,28);
                            chip.style.justifyContent=Justify.Center;chip.style.marginLeft=3;
                            Edge(chip,on?BarGold:(Color)rim,1,4);
                            Art(chip,icon,19,19);BarAction(chip,tip,click);
                        }
                        Mini("ui-ic-alert","Edit price alert",()=>{edit=edit==id?null:id;Rebuild();},limit.HasValue);
                        Mini("ui-ic-pin","Unpin "+name,()=>{pin.Remove();StorePins(pins);Rebuild();},true);
                        if(limit.HasValue)BarText(list,$"{(hit?"Alert":"Watching")}   ·   {(above?"above":"below")} £{limit.Value:N2}",12,hit?BarRed:BarGold);
                        if(edit!=id)continue;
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
                if(pinned)Group("Pinned goods",pins.Where(x=>(string)x["route"]=="good")
                    .Select(x=>goods.FirstOrDefault(g=>(string)g["id"]==(string)x["id"])).Where(g=>g!=null).ToList());
                else foreach(int d in new[]{1,-1})Group(d>0?"Dearest above base":"Cheapest below base",
                    goods.Where(x=>d*Premium(x)>.005).OrderByDescending(x=>d*Premium(x)).Take(4).ToList());
                Decorate(list);
            }
            Rebuild();
        }

        void MarketComposition(VisualElement root,List<MarketLine> all)
        {
            var items=all.Where(x=>x.Made>0).OrderByDescending(x=>x.Made).ToList();
            double total=items.Sum(x=>x.Made);
            if(total<=0)return;
            var card=BarBox(root,422,145);
            var chart=BarBox(card,144,133);
            chart.style.marginLeft=4;
            void Divide(int first,int end,double amount,float x,float y,float w,float h)
            {
                if(first+1==end)
                {
                    var item=items[first];
                    var rect=BarBox(chart,0,0);
                    BarPlace(rect,x,y);rect.style.width=w;rect.style.height=h;
                    rect.style.backgroundColor=MarketTone(item.Category);
                    Edge(rect,Dark,.5f,0);
                    BarAction(rect,$"{item.Name} · {item.Made/total:P1}",()=>Navigate("good",item.Id));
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
            Divide(0,items.Count,total,0,0,144,133);
            var legend=new ScrollView();
            legend.style.width=267;legend.style.height=132;
            card.Add(legend);
            foreach(var item in items)
            {
                var row=BarBox(legend,248,22);
                var tile=BarBox(row,10,10);tile.style.marginLeft=6;tile.style.backgroundColor=MarketTone(item.Category);
                MarketIcon(row,item,19);
                var name=BarText(row,item.Name,12,Paper);
                name.style.width=108;name.style.overflow=Overflow.Hidden;name.style.textOverflow=TextOverflow.Ellipsis;
                BarText(row,$"{item.Made/total:P0}   {MarketMoney(item.Made)}",12,BarGold);
                BarAction(row,"Weekly output at each state's prices",()=>Navigate("good",item.Id));
            }
        }
    }
}
