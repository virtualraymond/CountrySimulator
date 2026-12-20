using System;
using System.Linq;
using Newtonsoft.Json.Linq;
using UnityEngine;
using UnityEngine.UIElements;

namespace Ledger.Player
{
    public sealed partial class CampaignScreen
    {
        static readonly Color ShippingMuted=new Color32(188,177,151,255);

        static Label ShippingText(VisualElement root,string caption,int width,int size=13,bool right=false,Color? tone=null)
        {
            var label=BarText(root,caption,size,tone??Paper);
            label.style.width=width;
            label.style.overflow=Overflow.Hidden;
            label.style.textOverflow=TextOverflow.Ellipsis;
            if(right)label.style.unityTextAlign=TextAnchor.MiddleRight;
            return label;
        }

        static void ShippingHead(VisualElement panel,string icon,string total,string label,string tip)
        {
            var head=BarBox(panel,422,57);
            head.style.marginTop=5;head.style.marginBottom=6;
            head.style.paddingLeft=10;
            head.style.backgroundImage=Lacquer();
            head.tooltip=tip;
            Edge(head,Slate);
            Art(head,icon,29,29);
            var figures=BarBox(head,0,48,false);
            figures.style.marginLeft=10;
            BarText(figures,total,21,Paper);
            BarText(figures,label,14,ShippingMuted);
        }

        static void ShippingTile(VisualElement parent,int count,string icon,string total,string title)
        {
            int width=422/count-5;
            var tile=BarBox(parent,width,62,false);
            tile.style.backgroundColor=(Color)new Color32(42,46,46,204);
            tile.style.alignItems=Align.Center;
            tile.style.justifyContent=Justify.Center;
            tile.style.marginRight=5;tile.style.borderLeftWidth=3;tile.style.borderLeftColor=Brass;
            Art(tile,icon,19,19);
            BarText(tile,total,15,Paper);
            BarText(tile,title,12,ShippingMuted);
        }

        static void ShippingTabs(VisualElement parent,string[] labels,Action<VisualElement,int> render)
        {
            var strip=BarBox(parent,422,34);
            strip.style.marginTop=6;strip.style.marginBottom=6;
            var pages=BarBox(parent,422,0,false);
            var buttons=new Button[labels.Length];
            var bodies=new VisualElement[labels.Length];
            void Select(int index)
            {
                for(int j=0;j<buttons.Length;j++)
                {
                    MarketTab(buttons[j],j==index);
                    if(bodies[j]!=null)bodies[j].style.display=j==index?DisplayStyle.Flex:DisplayStyle.None;
                }
                if(bodies[index]!=null)return;
                bodies[index]=BarBox(pages,422,0,false);
                render(bodies[index],index);
                Decorate(bodies[index]);
            }
            for(int j=0;j<buttons.Length;j++)
            {
                int k=j;
                var tab=new Button(()=>Select(k)){text=labels[j]};
                Enamel(tab);
                tab.style.width=422/labels.Length-3;
                tab.style.height=30;tab.style.fontSize=14;
                tab.style.marginLeft=0;tab.style.marginRight=3;
                buttons[j]=tab;
                strip.Add(tab);
            }
            Select(0);
        }

        void ShippingFold(VisualElement parent,string icon,string title,string value,bool visible,Action<VisualElement> render)
        {
            var tab=BarBox(parent,422,30);
            MarketFold(tab);
            tab.style.marginBottom=3;
            var arrow=BarText(tab,visible?"  ▼  ":"  ▶  ",11,BarGold);
            Art(tab,icon,19,19).style.marginLeft=5;
            ShippingText(tab,title,243,15).style.marginLeft=5;
            ShippingText(tab,value,114,13,true,ShippingMuted);
            var body=BarBox(parent,422,0,false);
            body.style.marginBottom=8;
            bool ready=false;
            void Toggle()
            {
                arrow.text=visible?"  ▼  ":"  ▶  ";
                body.style.display=visible?DisplayStyle.Flex:DisplayStyle.None;
                if(!visible || ready)return;
                render(body);ready=true;
                Decorate(body);
            }
            BarAction(tab,title,()=>{visible=!visible;Toggle();});
            Toggle();
        }

        void Transport(string route,JObject view)
        {
            var panel=Panel();
            var body=BarBox(panel,422,0,false);
            bool freight=route=="freight";
            if(freight)FreightPanel(body,view);
            else OverseasPanel(body,view);
            var links=Row(body);
            links.style.width=422;
            links.style.marginTop=14;
            Control(links,"Trade",()=>Open("trade"));
            Control(links,"Construction",()=>Open("construction"));
            Control(links,"Population",()=>Open("population"));
            Control(links,freight?"Overseas":"Freight",()=>Navigate(freight?"overseas":"freight"));
        }

        void FreightPanel(VisualElement panel,JObject view)
        {
            string Icon(string kind)=>kind switch{"haulage"=>"ui-ic-wagon","railfreight"=>"ui-ic-rail",_=>"ui-ic-ship"};
            var needs=view["needs"];
            double refused=needs.Sum(x=>(double)x["goods"]);
            ShippingHead(panel,refused<.5?"ui-ic-check":"ui-ic-wagon",refused.ToString("N0"),
                refused<.5?"nothing turned away for lack of freight":"goods turned away a week",
                $"Recent weekly average in your states. Other nations turned away {(double?)view["other"]??0:N0} goods.");
            var kinds=needs.GroupBy(x=>(string)x["kind"]).ToList();
            if(kinds.Count>0)
            {
                var tiles=BarBox(panel,422,64);
                foreach(var group in kinds)
                    ShippingTile(tiles,kinds.Count,Icon(group.Key),group.Sum(x=>(double)x["goods"]).ToString("N0"),(string)group.First()["word"]);
            }
            void Order(VisualElement row,string caption,string kind,JToken args)
            {
                var receipt=BarText(row,"",13,BarGold);
                receipt.style.whiteSpace=WhiteSpace.Normal;receipt.style.maxWidth=395;
                Control(row,caption,()=>{
                    if(busy || session.Ended)return;
                    try
                    {
                        session.Issue(new JObject{["kind"]=kind,["nation"]=nation,["args"]=args});
                        pending=receipt.text=caption+" · Submitted for weekly settlement";
                        row.SetEnabled(false);
                    }
                    catch(Exception error){receipt.text="Order failed · "+error.Message;}
                }).SetEnabled(!session.Ended);
                receipt.BringToFront();
            }
            void Build(VisualElement row,JToken quote,string name)
            {
                if((string)quote["reason"] is string reason)
                {
                    Text(row,reason=="locked"?"Research required":reason.Replace('_',' '),14,true);
                    return;
                }
                var args=quote["args"];
                Order(row,$"Build {args["size"]} × {name}","state_build",args);
            }
            ShippingTabs(panel,new[]{"Bottlenecks","Routes","Debug"},(body,tab)=>{
                if(tab==0)
                {
                    if(!needs.Any())
                    {
                        var clear=BarBox(body,422,34);
                        Art(clear,"ui-ic-check",17,17);
                        BarText(clear,"None of your states turns goods away for lack of freight.",14,ShippingMuted);
                    }
                    foreach(var item in needs)
                    {
                        ShippingFold(body,Icon((string)item["kind"]),$"{item["name"]} · {item["word"]}",
                            $"{(double)item["goods"]:N0} /wk",true,card=>{
                                Text(card,$"{item["buildName"]} levels needed {item["want"]}   ·   Coming {item["coming"]}   ·   Idle {item["idle"]}",14);
                                if((double)item["blocked"]>0)Text(card,$"No room for {item["blocked"]} more levels.",14,true);
                                if((string)item["kind"]!="port" && (double)item["short"]>=.5)
                                    Text(card,$"Short by {(double)item["short"]:N1} freight a week.",14);
                                var controls=Row(card);
                                controls.style.width=420;
                                foreach(var q in item["orders"])Build(controls,q,(string)item["buildName"]);
                                if(!item["orders"].Any() && (double)item["blocked"]<=0)Text(card,"Enough levels are coming.",14,true);
                                var actions=Row(card);
                                Control(actions,"Review state",()=>Navigate("state",(string)item["state"]));
                                if((int)item["idle"]>0)Control(actions,"Review staffing",()=>Open("buildings",(string)item["state"]));
                            });
                    }
                }
                else if(tab==1)
                {
                    Text(body,"Traffic diverted to roads",18,true);
                    if(!view["detours"].Any())Text(body,"No diversions recorded.",14);
                    foreach(var x in view["detours"])
                    {
                        Text(body,$"{x["from"]} to {x["to"]}   ·   {x["modes"]} full   ·   {(double)x["used"]:N1} diverted",14);
                        Build(Row(body),x["order"],"Railway");
                    }
                }
                else
                {
                    Text(body,"Debug settings · affect every nation",17,true);
                    bool free=(bool)view["freeFreight"];
                    Order(Row(body),free?"Restore freight limits and costs":"Remove freight limits and costs",
                        "debug_free_freight",new JObject{["on"]=!free});
                    if((bool?)view["eventsOff"] is bool off)
                        Order(Row(body),off?"Resume political events":"Disable political events",
                            "debug_political_events",new JObject{["off"]=!off});
                }
            });
        }
        static void OverseasTrend(VisualElement body, JToken values)
        {
            double[] data = values.Values<double>().ToArray();
            if (data.Length < 2) return;
            var row = Row(body);
            double low = data.Min(), high = data.Max(), first = data[0], last = data[data.Length-1];
            string delta = first > 0 ? (last/first - 1).ToString("+0.0%;-0.0%;0%") : "No baseline";
            Text(row, $"{data.Length} observations   ·   £{first:N2} to £{last:N2}   ·   {delta}", 15);
            var chart = new VisualElement { tooltip = $"Low £{low:N2}   ·   High £{high:N2}" };
            chart.style.width = 180;
            chart.style.height = 32;
            chart.style.marginLeft = 12;
            chart.generateVisualContent += context =>
            {
                var pen = context.painter2D;
                pen.strokeColor = new UnityEngine.Color32(122, 210, 196, 255);
                pen.lineWidth = 2;
                pen.BeginPath();
                for (int i = 0; i < data.Length; i++)
                {
                    float y = high > low ? 29 - 26 * (float)((data[i]-low)/(high-low)) : 16;
                    var point = new UnityEngine.Vector2(i * chart.contentRect.width / (data.Length-1), y);
                    if (i == 0) pen.MoveTo(point);
                    else pen.LineTo(point);
                }
                pen.Stroke();
            };
            row.Add(chart);
        }


        void OverseasPanel(VisualElement panel,JObject view)
        {
            string Name(string table,JToken id)=>(string)setup.Tables.Find(table,(string)id)?["name"]??(string)id;
            var regions=view["regions"];
            var migration=view["migration"];
            var routes=regions.SelectMany(r=>r["routes"]).ToList();
            var live=routes.Where(x=>!(bool)x["blocked"]).ToList();
            bool emigration=(bool)migration["on"];
            ShippingHead(panel,"ui-rail-overseas",live.Sum(x=>(double)x["flow"]).ToString("N0"),
                "goods a week overseas","All live routes to and from overseas regions");
            var tiles=BarBox(panel,422,64);
            int count=2+(routes.Count>live.Count?1:0)+(emigration?1:0);
            ShippingTile(tiles,count,"ui-rail-overseas",regions.Count().ToString(),"regions");
            ShippingTile(tiles,count,"ui-ic-scales",live.Count.ToString(),"live routes");
            if(routes.Count>live.Count)ShippingTile(tiles,count,"ui-ic-barred-gate",(routes.Count-live.Count).ToString(),"blocked");
            if(emigration)ShippingTile(tiles,count,"ui-ic-migration",$"▼ {migration["states"].Sum(x=>(double)x["year"]["out"])*1000:N0}","left this year");

            void Region(VisualElement body,JToken r)
            {
                double purse=(double)r["purse"],normal=(double)r["normalPurse"];
                string mood=normal<=0?"":purse>=normal*1.5?"boom":purse<=normal*.5?"bust":"steady";
                var chips=BarBox(body,422,28);
                chips.tooltip="Normal spending power "+MarketMoney(normal);
                Art(chips,"ui-ic-coin",18,18);
                BarText(chips,MarketMoney(purse),14,Paper).style.marginRight=13;
                if(mood.Length>0)
                {
                    Art(chips,"ui-ic-scales",17,17);
                    BarText(chips,mood,14,ShippingMuted).style.marginRight=13;
                }
                if((double?)r["appetite"] is double appetite)
                {
                    Art(chips,"ui-ic-basket",18,18);
                    BarText(chips,$"{appetite:P0}",14,Paper).style.marginRight=13;
                }
                Art(chips,"ui-ic-ship",17,17);
                BarText(chips,(int)r["sail"]<0?" no route":$" {r["sail"]} wk",14,Paper);
                OverseasTrend(body,r["quarter"]);
                var ports=Row(body);
                ports.style.width=422;ports.style.marginBottom=2;
                Art(ports,"ui-ic-ship",17,17);
                BarText(ports,"From your ports",13,Paper).style.marginRight=6;
                if(!r["ports"].Any())BarText(ports,"No connection",13,ShippingMuted);
                foreach(var port in r["ports"])
                {
                    string cost=(double?)port["freight"] is double f?MarketMoney(f):"—";
                    var chip=BarBox(ports,0,24);
                    chip.style.marginRight=4;
                    chip.style.marginBottom=3;
                    BarRim(chip,ShippingMuted,3);
                    Art(chip,"ui-ic-ship",15,15);
                    BarText(chip,$" {Name("states",port["state"])} {port["sailWeeks"]} wk · {cost} ",12,ShippingMuted);
                    BarAction(chip,((bool)port["steam"]?"Steam":"Sail")+" · Freight per unit of grain",
                        ()=>Navigate("state",(string)port["state"]));
                }
                var header=BarBox(body,422,23);
                ShippingText(header,"      Good",203,12,false,ShippingMuted);
                ShippingText(header,"Trade",68,12,false,ShippingMuted);
                ShippingText(header,"Price",75,12,true,ShippingMuted);
                ShippingText(header,"Normal",70,12,true,ShippingMuted);
                foreach(var g in r["goods"])
                {
                    string id=(string)g["good"];
                    var line=BarBox(body,422,29);
                    MarketSurface(line);
                    var arrow=ShippingText(line,"  ▶",22,10,false,BarGold);
                    var link=BarBox(line,181,25);
                    GoodsPicture(link,id,21);
                    ShippingText(link,Name("goods",g["good"]),152,14).style.marginLeft=4;
                    BarAction(link,"Open the local market",()=>Navigate("good",id));
                    bool buys=(string)g["side"]=="buys";
                    Art(line,buys?"ui-ic-ship":"ui-ic-crate",16,16);
                    ShippingText(line,buys?" buys":" sells",52);
                    double price=(double)g["price"],basis=(double)g["normal"];
                    ShippingText(line,MarketMoney(price),58,13,true);
                    bool up=price>basis;
                    ShippingText(line,price==basis?"":" "+(up?"▲":"▼"),17,11,true,up?(Color)new Color32(240,161,93,255):(Color)new Color32(99,200,216,255));
                    ShippingText(line,MarketMoney(basis),70,13,true,BarIvory);
                    var details=BarBox(body,422,0,false);
                    details.style.display=DisplayStyle.None;
                    bool expanded=false;
                    BarAction(line,"Compare 52 weeks of trade and prices",()=>{
                        expanded=!expanded;
                        arrow.text=expanded?"  ▼":"  ▶";
                        details.style.display=expanded?DisplayStyle.Flex:DisplayStyle.None;
                        if(details.childCount>0)return;
                        string share=(double?)g["share"] is double fraction?fraction.ToString("P1"):"unknown";
                        Text(details,$"Volume against normal over 52 weeks   ·   {share}   ·   {g["status"]}",14,true);
                        OverseasTrend(details,g["history"]);
                        var actions=Row(details);
                        Control(actions,"Open good",()=>Navigate("good",id));
                        Control(actions,"Trade",()=>Open("trade"));
                        Decorate(details);
                    });
                }
                ShippingFold(body,"ui-ic-scales","Live routes",r["routes"].Count().ToString(),false,list=>{
                    if(!r["routes"].Any()){Text(list,"No routes yet.",14);return;}
                    var mine=new Toggle("Only routes serving my states");
                    mine.style.color=Paper;list.Add(mine);
                    var items=BarBox(list,422,0,false);
                    void RefreshRoutes()
                    {
                        items.Clear();
                        var visible=r["routes"].Where(q=>!mine.value || (bool)q["mine"]).OrderByDescending(q=>(double)q["flow"]);
                        if(!visible.Any())Text(items,"No routes serving your states.",14);
                        foreach(var row in visible)
                        {
                            var band=BarBox(items,422,27);
                            Art(band,"g-"+row["goodId"],20,20);
                            ShippingText(band,$" {row["state"]} {((bool)row["outgoing"]?"exports":"imports")} {row["good"]}",300);
                            bool blocked=(bool)row["blocked"];
                            ShippingText(band,blocked?"Blocked":$"{(double)row["flow"]:N1} /wk",91,13,true,blocked?BarRed:BarGold);
                            BarAction(band,(string)row["trader"]??"Open trade",()=>Open("trade"));
                        }
                    }
                    mine.RegisterValueChangedCallback(_=>RefreshRoutes());
                    RefreshRoutes();
                });
            }

            ShippingTabs(panel,new[]{"Regions","Emigration"},(body,index)=>{
                if(index==0)
                {
                    if(!regions.Any())Text(body,"This map has no overseas markets.",15);
                    foreach(var r in regions)
                        ShippingFold(body,"ui-rail-overseas",(string)r["name"],MarketMoney((double)r["purse"]),true,group=>Region(group,r));
                    return;
                }
                if(!emigration){Text(body,"Migration is off on this map.",15);return;}
                if((double?)migration["homeMonth"] is double home)Text(body,$"Hands at home earn £{home:N2} per month",15,true);
                Text(body,"Earnings abroad",18,true);
                foreach(var r in migration["regions"])
                {
                    var line=BarBox(body,422,28);
                    ShippingText(line,(string)r["name"],185);
                    ShippingText(line,(double)r["there"]>0?$"£{(double)r["there"]:N2} /mo":"Awaiting wages",130,13,true);
                    ShippingText(line,(int)r["sail"]>=0?$"{r["sail"]} wk":"No route",89,13,true,ShippingMuted);
                }
                Text(body,"Arrivals and departures",18,true);
                if(!migration["states"].Any())Text(body,"No arrivals or departures recorded.",14);
                string People(JToken x)=>$"{(double)x["out"]*1000:N0} left    {(double)x["in"]*1000:N0} arrived    {(double)x["back"]*1000:N0} returned";
                foreach(var s in migration["states"])
                {
                    var name=Text(body,Name("states",s["state"]),16,true);
                    BarAction(name,"Open state",()=>Navigate("state",(string)s["state"]));
                    Text(body,"This year    "+People(s["year"])+"\nLast year    "+People(s["last"]),13);
                }
            });
        }
    }
}
