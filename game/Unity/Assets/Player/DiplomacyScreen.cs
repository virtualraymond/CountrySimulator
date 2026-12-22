using System;
using System.Linq;
using System.Collections.Generic;
using Newtonsoft.Json.Linq;
using UnityEngine;
using UnityEngine.UIElements;

namespace Ledger.Player
{
    public sealed partial class CampaignScreen
    {
        sealed class DiplomacyChoices
        {
            public readonly ListSort.State termOrder=new ListSort.State();
            public readonly ListSort.State buyOrder=new ListSort.State();
            public readonly ListSort.State sellOrder=new ListSort.State();
            public readonly ListSort.State moveOrder=new ListSort.State();
            public string page,country,move,sort,query="";
            public bool reverse,fromCountry,descending;
            public int countrySection;
            public bool? score,claimSort;
            public readonly Dictionary<string,string> swaps=new Dictionary<string,string>();
        }

        void Diplomacy(JObject view)
        {
            var panel=Panel();
            var content=BarBox(panel,422,0,false);
            var data=view["diplomacy"];
            if(!(data?["ag"] is JObject ag)){Text(content,"Diplomacy is unavailable on this map.");return;}
            var blocs=ag["blocs"] as JObject;
            var countries=data["countries"].OrderByDescending(c=>(double)c["relations"]).ToArray();
            var queued=(JArray)data["queued"];
            string me=(string)view["nation"];
            string Name(string id)=>id==me?"You":(string)countries.FirstOrDefault(x=>(string)x["id"]==id)?["name"]??id;
            Color rim=new Color32(119,97,64,255);
            Color dim=new Color32(189,173,143,255);
            string Signed(double value)=>Math.Floor(value+.5).ToString("+0;−0;±0");
            string Band(double value)=>value< -40?"Hostile":value< -10?"Cool":value<30?"Neutral":value<60?"Cordial":"Friendly";
            Color Tint(double value)=>value< -10?BarRed:value>=30?BarGreen:Paper;
            Image Flag(VisualElement parent,string nation,int width,int height)
            {
                var flag=NationBanner(parent,nation,width,height);
                flag.tooltip=Name(nation);
                return flag;
            }
            Label Copy(VisualElement parent,string value,int size=13,bool accent=false)
            {
                var text=Text(parent,value,Math.Min(size,15),accent);
                text.style.maxWidth=416;
                text.style.marginTop=text.style.marginBottom=2;
                text.style.marginLeft=text.style.marginRight=0;
                if(accent && size>=18)
                {
                    text.style.backgroundImage=Lacquer();
                    text.style.width=418;
                    text.style.paddingLeft=7;
                    text.style.paddingTop=text.style.paddingBottom=4;
                    text.style.unityFontStyleAndWeight=FontStyle.Bold;
                    Edge(text,rim);
                }
                return text;
            }
            Button Act(VisualElement parent,string value,Action action)
            {
                var b=Control(parent,value,action);
                Enamel(b);
                b.style.paddingLeft=b.style.paddingRight=6;
                b.style.marginLeft=0;b.style.marginRight=3;
                b.style.height=StyleKeyword.Auto;b.style.minHeight=28;
                b.style.fontSize=13;b.style.maxWidth=416;
                b.style.whiteSpace=WhiteSpace.Normal;
                return b;
            }
            var nav=BarBox(content,422,33);
            var status=Copy(content,(string)view["result"]??"",13,true);
            var body=BarBox(content,422,0,false);
            int index=Array.FindIndex(countries,c=>(string)c["id"]==(string)view["selectedState"]);
            bool selected=index>=0;
            index=Math.Max(0,index);
            var choices=ReportMemory<DiplomacyChoices>(panel);
            string sort=choices.sort,query=choices.query;
            bool reverse=choices.reverse;

            void StartPage(string tab)
            {
                choices.page=tab;
                panel.scrollOffset=Vector2.zero;
                body.Clear();
                foreach(var button in nav.Children().OfType<Button>())
                {
                    bool activeTab=button.text==tab;
                    MarketTab(button,activeTab);
                }
            }
            void Overview()
            {
                StartPage("Overview");
                var plate=BarBox(body,422,43);
                plate.style.backgroundImage=Lacquer();
                plate.style.borderLeftWidth=3;plate.style.borderLeftColor=BarGold;
                Art(plate,"ui-nav-diplomacy",33,33).style.marginLeft=7;
                double avg=countries.Length==0?0:countries.Average(c=>(double)c["relations"]);
                var label=BarText(plate,countries.Length==0?"—":Band(avg)+" · "+Signed(avg),16,Tint(avg));
                label.style.marginLeft=8;
                BarText(plate,"average relations",13,dim).style.marginLeft=12;
                plate.tooltip="Average relations from −100 to +100. Hostile below −40, Cool below −10, Neutral below 30, Cordial below 60, Friendly from 60.";
                var grid=BarBox(body,422,83);
                void Tile(string icon,string value,string caption,int width)
                {
                    var tile=BarBox(grid,width,76,false);
                    tile.style.alignItems=Align.Center;tile.style.justifyContent=Justify.Center;
                    tile.style.backgroundColor=(Color)new Color32(42,46,46,204);tile.style.marginRight=3;
                    tile.style.borderLeftColor=rim;tile.style.borderLeftWidth=2;
                    Art(tile,"ui-ic-"+icon,18,18);
                    var tag=BarText(tile,value,value.Length>18?11:13,Paper);
                    tag.style.whiteSpace=WhiteSpace.Normal;tag.style.width=width-5;
                    tag.style.unityTextAlign=TextAnchor.MiddleCenter;
                    tag.style.maxHeight=40;tag.style.overflow=Overflow.Hidden;
                    tile.tooltip=caption switch
                    {
                        "country rank"=>string.Join("\n",blocs?["ranks"]?[me]?["lines"]?.Values<string>()??Array.Empty<string>()),
                        "agreements"=>"Treaties, trade agreements, guarantees and alliances you hold",
                        "tariff wars"=>"Tariff wars you are fighting",
                        _=>value
                    };
                    BarText(tile,caption,11,dim);
                }
                var h=ag["hegemon"];
                string leader=(string)h?["nation"]??(string)h?["leader"];
                double share=(double?)h?["share"]??0;
                Tile("crown",share>0?Name(leader)+"\n"+share.ToString("P0"):"—",(string)h?["nation"]!=null?"hegemon":"largest economy",137);
                Tile("crown",(string)blocs?["ranks"]?[me]?["name"]??"—","country rank",101);
                Tile("scroll",ag["list"].Count(x=>(string)x["kind"]!=null||(string)x["ally"]!=null).ToString(),"agreements",87);
                Tile("barred-gate",ag["wars"].Count().ToString(),"tariff wars",85);
                var links=BarBox(body,422,32);
                var bloc=blocs?["me"]?["bloc"] as JObject;
                Art(links,"ui-ic-crown",20,20).style.marginRight=4;
                BarText(links,bloc==null?"No Power Bloc":bloc["members"].Count()+" in your bloc",12,dim).style.marginRight=8;
                if(bloc!=null)Act(links,"View Trade League",League);
                Act(links,"Trade",()=>Open("trade"));
                Act(links,"Events",()=>Open("events"));
                if(bloc==null && blocs!=null)Formation(body);
            }
            void Nations()
            {
                StartPage("Nations");
                var find=BarBox(body,422,36);
                find.style.justifyContent=Justify.Center;
                Art(find,"action-filter-magnifier",18,18).style.marginRight=5;
                var search=new TextField{value=query};
                search.style.width=304;search.style.fontSize=13;
                search.style.height=26;
                search.style.paddingTop=search.style.paddingBottom=0;
                var editor=(TextElement)search.textEdition;
                for(VisualElement line=editor;line!=null && line!=search;line=line.parent)
                {
                    line.style.paddingTop=line.style.paddingBottom=0;
                    line.style.marginTop=line.style.marginBottom=0;
                    line.style.height=line.style.minHeight=22;
                    line.style.flexShrink=0;
                    line.style.alignSelf=Align.Stretch;
                }
                editor.style.unityTextAlign=TextAnchor.MiddleLeft;
                search.textEdition.placeholder="Search nations";
                find.Add(search);
                var clear=Seal(find,"action-close","Clear nation search",22,()=>{search.value="";search.Focus();});
                var list=BarBox(body,422,0,false);
                int Pacts(JToken c)
                {
                    var p=ag["list"].FirstOrDefault(a=>(string)a["nation"]==(string)c["id"]);
                    return ((string)p?["kind"]==null?0:1)+((string)p?["ally"]==null?0:1);
                }
                void Draw()
                {
                    choices.sort=sort;
                    choices.query=query;
                    clear.style.visibility=query.Length>0?Visibility.Visible:Visibility.Hidden;
                    choices.reverse=reverse;
                    list.Clear();
                    var heading=BarBox(list,422,25);
                    heading.style.backgroundImage=Lacquer(true);
                    void Head(string key,int width)
                    {
                        var hit=BarBox(heading,width,25);
                        hit.style.justifyContent=key=="Nation"?Justify.FlexStart:Justify.Center;
                        bool highFirst=key!="Nation"&&key!="Rank";
                        if(key=="Rank")Art(hit,"ui-ic-crown",16,16);
                        var title=BarText(hit,(key=="Rank"?"":key)+(sort==key?(reverse?" ▼":" ▲"):""),11,sort==key?BarGold:dim);
                        if(key=="Nation")title.style.marginLeft=8;
                        BarAction(hit,key=="Rank"?"Sort by continental output rank":"Sort by "+key,()=>{
                            if(sort!=key){sort=key;reverse=highFirst;}
                            else if(reverse==highFirst)reverse=!reverse;
                            else sort=null;
                            Draw();
                        });
                    }
                    Head("Rank",32);Head("Nation",186);Head("Relation",75);Head("Pacts",57);Head("Credit",72);
                    string term=query.Trim();
                    var matches=Enumerable.Range(0,countries.Length).Where(i=>
                        ((string)countries[i]["name"]).IndexOf(term,StringComparison.OrdinalIgnoreCase)>=0 ||
                        string.Equals((string)countries[i]["id"],term,StringComparison.OrdinalIgnoreCase));
                    if(sort=="Rank"){
                        int? Rank(int i)=>(int?)countries[i]["rank"];
                        var ranked=matches.OrderBy(i=>!Rank(i).HasValue);
                        matches=reverse?ranked.ThenByDescending(Rank):ranked.ThenBy(Rank);
                    }
                    else if(sort!=null){
                        object Key(int i)=>sort switch{"Nation"=>(string)countries[i]["name"],"Relation"=>(double)countries[i]["relations"],
                            "Pacts"=>Pacts(countries[i]),_=>(int)countries[i]["phaseOrder"]};
                        matches=reverse?matches.OrderByDescending(Key):matches.OrderBy(Key);
                    }
                    foreach(int i in matches)
                    {
                        var c=countries[i];
                        string id=(string)c["id"];
                        bool twoLines=((string)c["name"]).Length>20;
                        var row=BarBox(list,422,0);
                        row.style.minHeight=31;
                        row.style.marginTop=1;row.style.borderBottomWidth=1;
                        row.style.borderBottomColor=(Color)new Color32(117,100,67,130);
                        var position=BarBox(row,32,24);
                        position.style.justifyContent=Justify.Center;
                        int? outputRank=(int?)c["rank"];
                        BarText(position,outputRank?.ToString()??"—",12,BarGold);
                        position.tooltip=outputRank.HasValue?"Continental output rank #"+outputRank:"Output not counted yet";
                        var country=BarBox(row,186,0);
                        country.style.minHeight=28;
                        MarketSurface(country);
                        country.style.backgroundImage=Lacquer();
                        var flag=NationBanner(country,id,26,18);
                        flag.tooltip=(string)c["name"];
                        flag.style.marginLeft=4;flag.style.marginRight=4;
                        var name=BarText(country,(string)c["name"],twoLines?12:13,Paper);
                        name.style.whiteSpace=WhiteSpace.Normal;name.style.width=148;
                        name.style.marginTop=name.style.marginBottom=2;
                        double r=(double)c["relations"];
                        var rel=BarBox(row,75,25);rel.style.justifyContent=Justify.Center;
                        BarText(rel,(r< -10?"▼ ":r>=30?"▲ ":"■ ")+Signed(r),13,Tint(r));
                        var count=BarBox(row,57,25);count.style.justifyContent=Justify.Center;
                        Art(count,"ui-ic-scroll",15,15);
                        BarText(count,Pacts(c).ToString(),12,Paper).style.marginLeft=3;
                        var credit=BarBox(row,72,25);credit.style.justifyContent=Justify.Center;
                        int phase=(int)c["phaseOrder"];
                        string word=(string)c["phase"]??"—";
                        BarText(credit,word,11,phase<0?dim:phase<2?BarGreen:phase==2?BarGold:BarRed);
                        ContextLink(row,"diplomacy",id);
                        BarAction(row,c["name"]+" · "+Band(r)+" · "+word,()=>{index=i;choices.countrySection=0;Country();});
                    }
                    if(list.childCount==1)Copy(list,"No matching nations.");
                }
                search.RegisterValueChangedCallback(e=>{query=e.newValue??"";Draw();});
                Draw();
                Decorate(body);
            }

            // The inbox adds a receiptId. Match only the action's original arguments.
            bool Queued(string kind,JObject payload)
            {
                foreach(var order in session.PendingOrders)
                {
                    if((string)order["nation"]!=me || (string)order["kind"]!=kind)continue;
                    var args=order["args"] as JObject;
                    if(args==null || args.Count!=payload.Count+(args.Property("receiptId")==null?0:1))continue;
                    bool same=true;
                    foreach(var field in payload.Properties())
                        if(!JToken.DeepEquals(args[field.Name],field.Value)){same=false;break;}
                    if(same)return true;
                }
                return false;
            }

            void Order(string title, string kind, object args, string why = null, VisualElement parent = null)
            {
                var payload = JObject.FromObject(args);
                bool sent = queued.Any(q => (string)q["kind"] == kind &&
                    payload.Properties().All(p => JToken.DeepEquals(q["args"]?[p.Name], p.Value)));
                var row = Row(parent ?? body);
                row.style.width=418;row.style.marginBottom=3;
                Button button = null;
                button = Act(row, title, () =>
                {
                    var command = new JObject { ["nation"] = me, ["kind"] = kind, ["args"] = payload };
                    try{session.Issue(command);}catch(Exception error){status.text="Order failed. "+error.Message;return;}
                    queued.Add(command);
                    button.SetEnabled(false);
                    button.text = title + (kind=="press_claim"?" · judged at month end":" · queued");
                    pending = status.text = title + " queued for the next weekly settlement.";
                });
                if (sent) button.text += " · queued";
                button.SetEnabled(!sent && why == null);
                if(!sent && why!=null)Copy(row,why.Replace('_',' '),12);
            }

            string capture=Environment.GetCommandLineArgs().Contains("-ledgerLayoutCheck")
                ?Environment.GetEnvironmentVariable("LEDGER_UI_ROUTE"):null;

            var termOrder=new ListSort(choices.termOrder);
            var buyOrder=new ListSort(choices.buyOrder);
            var sellOrder=new ListSort(choices.sellOrder);
            var moveOrder=new ListSort(choices.moveOrder);
            void Country()
            {
                StartPage("Nations");
                if(countries.Length==0){Copy(body,"No foreign governments.");return;}
                choices.page="Country";
                choices.country=(string)countries[index]["id"];
                var c=countries[index];
                string id=(string)c["id"];
                int i=(int)c["i"];
                double rel=(double)c["relations"];
                var rank=blocs?["ranks"]?[id];
                var header=BarBox(body,420,0);
                header.style.backgroundImage=Lacquer();
                if(!selected)BindBack(header,Nations);
                Act(header,"‹ Nations",Nations);
                Flag(header,id,38,26).style.marginRight=5;
                ContextLink(header,"diplomacy",id);
                var title=Copy(header,(string)c["name"],16,true);
                title.style.width=269;
                var choice=Choice(body,"Change country",countries.Select(x=>$"{x["name"]}   {Signed((double)x["relations"])}").ToArray(),
                    index,j=>{if(j>=0 && j!=index){index=j;Country();}});
                choice.style.width=416;choice.style.fontSize=13;
                Decorate(choice);
                string output=c["share"]?.Type==JTokenType.Float || c["share"]?.Type==JTokenType.Integer
                    ? $"{(double)c["share"]:P0} of continental output  ·  #{c["rank"]}" : "Output not counted yet";
                Copy(body,$"{rank?["name"]}   ·   {output}").tooltip=string.Join("\n",rank?["lines"]?.Values<string>()??Array.Empty<string>());
                if((string)rank?["invest"] is string invest)Copy(body,"Your owners may build here",13,true).tooltip=invest;
                var standing=BarBox(body,420,32);
                standing.style.backgroundColor=(Color)new Color32(29,31,29,180);
                BarText(standing,Band(rel)+" "+Signed(rel),14,Tint(rel)).style.marginLeft=5;
                BarText(standing,(string)c["drift"]??"",12,dim).style.marginLeft=8;
                BarText(standing,$"Credit  {c["phase"]}  {(double?)c["confidence"]:N1}",12,Paper).style.marginLeft=9;
                standing.tooltip="Credit phase and bank confidence";

                var countryTabs=BarBox(body,420,32);
                var relationsPanel=BarBox(body,420,0,false);
                var tradePanel=BarBox(body,420,0,false);
                var activityPanel=BarBox(body,420,0,false);
                var answer=ag["answers"][i];
                var sheet=BarBox(body,420,0,false);
                sheet.style.marginTop=4;sheet.style.marginBottom=5;
                sheet.style.backgroundColor=(Color)new Color32(27,30,32,218);
                Edge(sheet,rim);
                var heading=BarBox(sheet,418,34);
                heading.style.backgroundImage=Lacquer();heading.style.justifyContent=Justify.Center;
                Flag(heading,me,34,23);
                BarText(heading,"Diplomatic actions",16,Paper).style.marginLeft=17;
                Flag(heading,id,34,23).style.marginLeft=17;
                if(answer?["give"] is JObject)
                {
                    double score=(double)answer["score"];
                    string Part(JToken v)=>((double)v).ToString("+0.0;−0.0;0.0");
                    string Side(string side,string label)
                    {
                        var a=answer[side];
                        return $"{label}\nStarting score  {Part(a["base"])}   ·   Relative GDP  {Part(a["gdp"])}\nTrade against the smaller economy  {Part(a["trade"])}";
                    }
                    var groups=answer["parts"].Where(p=>Math.Abs((double)p["v"])>=.005)
                        .OrderByDescending(p=>Math.Abs((double)p["v"]))
                        .Select(p=>$"{data["groups"][(string)p["id"]]??p["id"]}  {Part(p["v"])}");
                    var terms=Side("give","Giving the tariff cut")+"\n"+Side("receive","Receiving the tariff cut")
                        +$"\nPlanned economy  {Part(answer["econ"])}\nInterest Groups  {Part(answer["groups"])}  ·  Voice × stance × 12.5\n"
                        +string.Join("\n",groups)+"\nThey accept at 0 or more once relations qualify.";
                    bool shown=choices.score ?? (capture=="diplomacy-score");
                    var detail=new VisualElement();
                    var scoreBar=BarBox(sheet,418,30);
                    scoreBar.style.backgroundColor=(Color)new Color32(212,193,155,255);
                    Art(scoreBar,score<0?"ui-ic-warning":"ui-ic-check",19,19).style.marginLeft=7;
                    var verdict=BarText(scoreBar,$"Trade offer   ·   {(score<0?"refuses":"accepts")}  {Part(answer["score"])}",14,
                        score<0?new Color32(104,33,26,255):new Color32(33,67,33,255));
                    verdict.style.marginLeft=8;
                    verdict.style.textShadow=new TextShadow{color=Color.clear};
                    var toggle=Act(scoreBar,"Score details",()=>{shown=!shown;choices.score=shown;detail.style.display=shown?DisplayStyle.Flex:DisplayStyle.None;});
                    toggle.style.marginLeft=StyleKeyword.Auto;toggle.tooltip=scoreBar.tooltip=terms;
                    sheet.Add(detail);detail.style.display=shown?DisplayStyle.Flex:DisplayStyle.None;
                    Copy(detail,terms).style.marginLeft=5;
                }
                foreach(var a in c["actions"])
                {
                    string label=(string)a["label"];
                    var row=BarBox(sheet,418,0);
                    row.style.minHeight=39;row.style.marginTop=2;
                    MarketSurface(row);
                    row.tooltip=(string)a["tip"];
                    string icon=(string)a["icon"];
                    var image=Art(row,(icon=="diplomacy"||icon=="trade"?"ui-nav-":"ui-ic-")+icon,23,23);
                    if(image.image==null)image.image=Painting("ui-ic-scroll");
                    image.style.marginLeft=4;
                    var cmd=a["cmd"] as JObject;
                    bool claim=(string)a["dialog"]=="claim";
                    bool sent=cmd!=null && Queued((string)cmd["kind"],(JObject)cmd["args"]);
                    var reason=Copy(row,sent?"Queued":(string)a["status"],12);
                    reason.style.width=156;
                    reason.style.color=(string)a["tone"] switch{"pos"=>BarGreen,"neg"=>BarRed,"warn"=>BarGold,_=>Paper};
                    Button button=null;
                    button=Act(row,label,()=>{
                        if(claim){Claims(id);return;}
                        if(cmd==null)return;
                        var command=(JObject)cmd.DeepClone();command["nation"]=me;
                        try{IssueLocal(command,"diplomacy");}catch(Exception error){status.text="Order failed. "+error.Message;return;}
                        queued.Add(command);button.SetEnabled(false);
                        reason.text="Queued for next week";
                        pending=status.text=label+" queued for the next weekly settlement.";
                    });
                    button.RemoveFromHierarchy();
                    row.Insert(1,button);
                    button.style.width=215;button.style.marginLeft=5;
                    button.style.unityTextAlign=TextAnchor.MiddleLeft;
                    button.tooltip=reason.tooltip=row.tooltip;
                    button.SetEnabled(!sent && !(bool)a["off"] && (claim||cmd!=null));
                }
                Copy(relationsPanel,"Why relations are "+Signed(rel),18,true);
                if(!c["lines"].Any())Copy(relationsPanel,"No term moves relations now.");
                if(c["lines"].Count()>1)termOrder.Strip(relationsPanel,Country,("label","Term",false),("v","Effect",true));
                foreach(var line in termOrder.Apply(c["lines"], (x,k)=>(string)x[k], (x,k)=>(double?)x[k]??double.NaN))
                {
                    var term=BarBox(relationsPanel,418,0);
                    Art(term,"ui-ic-"+((string)line["icon"]??"info"),19,19);
                    Copy(term,(string)line["label"]).style.width=310;
                    double v=(double)line["v"];
                    BarText(term,v.ToString("+0.0;−0.0;0"),13,v>0?BarGreen:BarRed);
                }
                Copy(relationsPanel,$"Now {rel:N1}   ·   Target {(double?)c["target"]:N1}   ·   closes 1% of the gap each week").tooltip="The sum of the terms is limited to −100 through +100.";
                var e=ag["embassy"];
                var embassy=e["to"][id];
                Copy(relationsPanel,$"Embassy   ·   £{(double)e["cost"]:N2} per week   ·   +{e["gain"]} weekly   ·   goodwill {(double)embassy["goodwill"]:N1} / {e["max"]}");
                if((bool)embassy["stalled"])Copy(relationsPanel,"Unpaid this week. Goodwill is unchanged.");
                var deal=ag["list"].FirstOrDefault(x=>(string)x["nation"]==id);
                var agreements=new[]{(string)deal?["kind"],(string)deal?["ally"]}.Where(x=>!string.IsNullOrEmpty(x));
                var termsHeld=Copy(relationsPanel,"Agreements   ·   "+string.Join("  ·  ",agreements.DefaultIfEmpty("none")));
                if((double?)deal?["cut"] is double cut)termsHeld.tooltip=$"Tariffs cut {cut:P0}";
                var league=(string)blocs?["of"]?[id];
                if(league!=null)Copy(relationsPanel,"Trade League of "+Name(league));
                if(blocs?["leverage"]?[id] is JObject leverage)
                {
                    var l=Copy(relationsPanel,$"Leverage {leverage["value"]} toward {leverage["target"]}  ·  Advantage {leverage["advantage"]}");
                    if(leverage["gen"] is JObject g)
                        l.tooltip=$"Base {g["base"]}  ·  Membership {g["member"]}\nDependence {g["depValue"]} of 5 × 200 = {g["dep"]}\n"
                            +string.Join("\n",g["depLines"]?.Values<string>()??Array.Empty<string>())
                            +$"\nBorder {g["border"]}  ·  Agreement {g["agreement"]}\nCohesion multiplier {g["mult"]}  ·  Generation {g["total"]}\nTheir share {leverage["own"]}  ·  Resistance {leverage["resistance"]}\nAn invitation needs 200 advantage.";
                }
                Copy(tradePanel,"Trade with them   ·   £ per week",18,true);
                foreach(string direction in new[]{"buy","sell"})
                {
                    if(!c[direction].Any())Copy(tradePanel,"You "+direction+" nothing.");
                    var tradeOrder=direction=="buy"?buyOrder:sellOrder;
                    if(c[direction].Count()>1)tradeOrder.Strip(tradePanel,Country,("good","Good",false),("value","Weekly value",true));
                    foreach(var good in tradeOrder.Apply(c[direction], (x,k)=>(string)x[k], (x,k)=>(double?)x[k]??double.NaN))
                    {
                        var line=BarBox(tradePanel,420,33);
                        string gid=(string)good["gid"];
                        GoodsPicture(line,gid,24);
                        var link=Act(line,$"You {direction}  ·  {good["good"]}   £{(double)good["value"]:N0}",()=>Open("trade","tariffs:"+gid));
                        link.tooltip="Open tariffs for "+good["good"];
                    }
                }
                var risk=ag["risk"].FirstOrDefault(r=>(string)r["nation"]==id);
                if(risk!=null)Copy(tradePanel,$"Retaliation likely   ·   You buy {(double)risk["share"]:P0} of their exports. Leading good is {risk["good"]}.");
                var debt=c["debts"];
                if((double)debt["theyOwe"]<=0 && (double)debt["weOwe"]<=0)Copy(tradePanel,"Money between you   ·   nothing owed");
                else Copy(tradePanel,$"They owe £{(double)debt["theyOwe"]:N0}   ·   You owe £{(double)debt["weOwe"]:N0}").tooltip=
                    $"They owe  ·  Bonds £{(double?)debt["bondsHeld"]:N0}  ·  Loans £{(double?)debt["loansHeld"]:N0}\nYou owe  ·  Bonds £{(double?)debt["bondsOwed"]:N0}  ·  Loans £{(double?)debt["loansOwed"]:N0}";
                Copy(activityPanel,"Intentions",18,true);
                if(ag["intents"]?[i]?["campaign"] is JObject law)Copy(activityPanel,$"Campaigning for {law["law"]??law["group"]}   ·   {Math.Min(1,(double?)law["progress"]??0):P0}");
                else if(!c["building"].Any()&&!c["works"].Any())Copy(activityPanel,"None announced.");
                foreach(var site in c["building"])Copy(activityPanel,$"Building {site["type"]} in {site["state"]}");
                foreach(var site in c["works"])Copy(activityPanel,$"Plans {site["type"]} in {site["state"]}"+((string)site["to"] is string to?" to "+to:""));
                Copy(activityPanel,(string)deal?["kind"]=="pact"?"Private plans not shared yet":"Private plans hidden").tooltip="Plans are shared with Trade Agreement partners only.";
                Copy(activityPanel,"Recent moves",18,true);
                if(!c["moves"].Any())Copy(activityPanel,"No recorded moves yet.");
                foreach(var m in c["moves"].Take(6))Move(activityPanel,c,m);
                Act(activityPanel,"All moves by "+c["name"],()=>Moves(id));

                // Most opens are for actions. Build the long foreign relations
                // list only on its first display for this country.
                void DrawTies()
                {
                    Copy(relationsPanel,"Their relations",18,true);
                    var ties=new ListSort(ReportOrder(panel,"country-ties"));
                    ties.Strip(relationsPanel,Country,("name","Nation",false),("relation","Relation",true));
                    var others=countries.Append(data["home"]).Where(x=>(int)x["i"]!=i).OrderBy(x=>(int)x["i"]);
                    double Relation(JToken other)=>(double)c["ties"][(int)other["i"]];
                    foreach(var other in ties.Apply(others,(x,k)=>(string)x[k],(x,k)=>Relation(x)))
                    {
                        double r=Relation(other);
                        var line=BarBox(relationsPanel,420,0);
                        line.style.minHeight=27;line.style.borderBottomWidth=1;line.style.borderBottomColor=rim;
                        Flag(line,(string)other["id"],23,16);
                        Copy(line,(string)other["name"]).style.width=271;
                        BarText(line,Band(r)+" "+Signed(r),12,Tint(r));
                        if((string)other["id"]!=me)ContextLink(line,"diplomacy",(string)other["id"]);
                        line.tooltip=$"{c["name"]} and {other["name"]}";
                    }
                }
                bool tiesShown=false;
                var pages=new[]{sheet,relationsPanel,tradePanel,activityPanel};
                void ShowSection(int section)
                {
                    if(section==1&&!tiesShown){DrawTies();tiesShown=true;}
                    choices.countrySection=section;
                    for(int j=0;j<pages.Length;j++)
                    {
                        pages[j].style.display=j==section?DisplayStyle.Flex:DisplayStyle.None;
                        MarketTab((Button)countryTabs[j],j==section);
                    }
                }
                foreach(string caption in new[]{"Interactions","Relations","Trade","Activity"})
                {
                    int section=countryTabs.childCount;
                    var tab=Act(countryTabs,caption,()=>ShowSection(section));
                    tab.style.width=102;
                }
                ShowSection(choices.countrySection);
            }

            void Claims(string id)
            {
                StartPage("Nations");
                BindBack(Act(body,"‹ Back to "+Name(id),Country),Country);
                Copy(body,"Border claims   ·   "+Name(id),20,true);
                choices.page="Claims";
                choices.country=id;
                var claims = data["claims"];
                var states = claims["states"].Where(s => (string)s["holder"] == id).ToArray();
                if (states.Length == 0) Copy(body,"No shared border.");
                else
                {
                    Copy(body,$"Power £{(double)claims["power"]:N0}   ·   requires {claims["bar"]}× their power at month end. Relations {claims["rel"]} for five years even on failure.");
                    if(claims["pending"] is JArray pendingClaims && pendingClaims.Count>0)
                        Copy(body,"Pending   ·   "+string.Join(", ",pendingClaims.Values<string>()));
                    var controls=BarBox(body,420,32);
                    var results=new VisualElement();
                    bool descending=false;
                    bool? current=null;
                    Button stateSort=null,ratioSort=null;
                    stateSort=Act(controls,"State",()=>Sort(false));
                    ratioSort=Act(controls,"Power ratio",()=>Sort(true));
                    void Sort(bool power)
                    {
                        results.Clear();
                        descending=current==power ? !descending : power;
                        current=choices.claimSort=power;
                        choices.descending=descending;
                        string arrow=descending?" ▼":" ▲";
                        stateSort.text="State"+(power?"":arrow);
                        ratioSort.text="Power ratio"+(power?arrow:"");
                        var ordered=power?states.OrderBy(s=>(double?)s["ratio"]):states.OrderBy(s=>(string)s["name"]);
                        Draw(descending?ordered.Reverse().ToArray():ordered.ToArray());
                    }
                    body.Add(results);
                    if(choices.claimSort is bool byPower)
                    {
                        current=byPower;
                        descending=!choices.descending;
                        Sort(byPower);
                    }
                    else Draw(states);
                    void Draw(JToken[] ordered)
                    {
                        foreach (var s in ordered)
                        {
                            double? ratio = (double?)s["ratio"];
                            string label = $"Press claim on {s["name"]}   ·   " + (ratio.HasValue ? $"{ratio:N2}×" : "unknown power");
                            if (!(ratio >= (double)claims["bar"])) label += " · will fail";
                            Order(label,"press_claim",new {state=(string)s["state"]},(string)s["code"] switch
                            {
                                "cooldown" => $"{claims["coolLeft"]} weeks left", "capital" => "Their capital",
                                "last_state" => "Their last state", "pending" => "Claim pending", var why => why
                            },results);
                        }
                    }
                }
            }

            void Move(VisualElement feed, JToken country, JToken move) =>
                Copy(feed,$"Week {move["week"]}   ·   {country["name"]}   ·   {move["text"]}").tooltip=(string)move["text"];

            void Moves(string nation=null,bool? fromCountry=null)
            {
                StartPage("Moves");
                // Move filters follow the source table, independent of the relations sort.
                var all = countries.Append(data["home"]).OrderBy(c=>(int)c["i"]).ToArray();
                var filters=Row(body);
                choices.fromCountry=fromCountry ?? (nation!=null);
                if(choices.fromCountry)BindBack(filters,Country);
                filters.style.width=420;
                var feed = new VisualElement();
                void Filter(int j)
                {
                    choices.move=j==0?null:(string)all[j-1]["id"];
                    feed.Clear();
                    int item=0;
                    foreach(var chip in filters.Children().OfType<Button>())MarketTab(chip,item++==j);
                    var recent = all.Where((_,i) => j == 0 || j == i+1).SelectMany(c => c["moves"].Select(m => (c,m)))
                        .OrderByDescending(x => (int)x.m["week"]).Take(120);
                    if (!recent.Any()) Copy(feed,"No recorded moves yet.");
                    else moveOrder.Strip(feed,()=>Filter(j),("week","Week",true),("country","Country",false),("text","Move",false));
                    foreach (var entry in moveOrder.Apply(recent,(x,k)=>k=="country"?(string)x.c["name"]:(string)x.m["text"],(x,k)=>(double)x.m["week"])) Move(feed,entry.c,entry.m);
                }
                Act(filters,"All",()=>Filter(0));
                for(int j=0;j<all.Length;j++)
                {
                    int pick=j+1;
                    string name=(string)all[j]["name"];
                    int split=name.LastIndexOf(" of ",StringComparison.Ordinal);
                    var chip=Act(filters,split<0?name:name.Substring(split+4),()=>Filter(pick));
                    chip.tooltip=name;
                }
                body.Add(feed);
                Filter(nation==null?0:Array.FindIndex(all,c=>(string)c["id"]==nation)+1);
            }

            void Formation(VisualElement parent)
            {
                Order("Form a Trade League","formBloc",new {},(string)blocs["me"]["form"] switch
                {
                    "minor" => "Requires Great or Major Power rank",
                    "cooldown" => "Formation attempted in the last 24 months",
                    var code => code
                },parent);
            }
            void League()
            {
                StartPage("Trade League");
                if (blocs == null) { Copy(body,"Trade Leagues unavailable."); return; }
                var player = blocs["me"];
                var bloc = player["bloc"] as JObject;
                var banner=BarBox(body,418,48);
                banner.style.backgroundImage=Lacquer();
                banner.style.justifyContent=Justify.Center;
                Flag(banner,me,42,28).style.marginRight=8;
                BarText(banner,"Trade League",18,Paper);
                Art(banner,"ui-ic-crown",30,30).style.marginLeft=8;
                Copy(body,"Once a second member joins, members trade tariff-free and share the leader’s external tariff. The leader’s trade centres handle 25% more.");
                if (bloc == null)
                    Formation(body);
                else
                {
                    bool leads = (bool)player["leads"];
                    var leader=BarBox(body,418,0);
                    leader.style.backgroundImage=Lacquer();leader.style.minHeight=46;
                    Flag(leader,(string)bloc["leader"],42,28).style.marginLeft=7;
                    var identity=Copy(leader,$"  {Name((string)bloc["leader"])}   ·   {((bool)bloc["active"]?"Rank "+bloc["rank"]:"Inactive")}",15,true);
                    identity.style.width=350;
                    Copy(body,string.Join("   ·   ",bloc["members"].Values<string>().Select(Name)));
                    var cohesion=Copy(body,$"Cohesion {bloc["cohesion"]} heading to {bloc["target"]}");
                    if(bloc["targetParts"] is JObject parts)
                        cohesion.tooltip=$"Starting level {parts["base"]}\nGoods short in the capital ({parts["nShort"]})  {parts["short"]}\nGoods led by members ({parts["nTop"]}) × 3  {parts["top"]}"
                            +$"\nShare of GDP × 50  {parts["gdp"]}\nWorst relation {parts["worstRel"]}  ·  {parts["relations"]}\nWorst dependence {parts["worstDep"]}  ·  {parts["dependence"]}\nMembership  {parts["members"]}\nMoves by one a week toward {bloc["target"]}.";
                    var rate=bloc["rate"];
                    Copy(body,$"Mandates {bloc["mandates"]} / {bloc["maxMandates"]}   ·   {bloc["progress"]} of {bloc["need"]}   ·   {rate["weekly"]} per week").tooltip=
                        $"Rank {rate["rank"]}  ·  {Math.Max(1,6-(int)rate["rank"])} a week\nGreat Powers {rate["great"]} × 10   ·   Major {rate["major"]} × 5   ·   Minor {rate["minor"]} × 2\nCohesion multiplier {rate["mult"]}\nA league needs two members to earn mandates.";
                    var leave = player["leave"];
                    Order(leads ? "Disband the bloc" : "Leave the bloc","leaveBloc",new {},(string)leave["reason"] switch
                    {
                        "cooldown" => $"Requires {leave["weeks"]} weeks of membership",
                        "leverage" => $"Leader advantage {leave["advantage"]} exceeds {leave["limit"]}", var code => code
                    });
                    var p = blocs["principles"];
                    Copy(body,$"Principles   ·   {p["free"]} free picks   ·   up to {p["max"]} groups",20,true);
                    foreach (var g in p["groups"])
                    {
                        string group = (string)g["id"];
                        int level = (int?)bloc["principles"][group] ?? 0;
                        if (!leads && level == 0) continue;
                        Copy(body,$"{g["name"]}   ·   level {level}",18,true);
                        foreach (var tier in g["levels"])
                        {
                            string effects = string.Join("   ·   ",tier["effects"].Select(x => $"{x["label"]} {x["text"]}"));
                            Copy(body,$"{tier["level"]}   ·   " + (effects.Length == 0 ? "No modeled effect" : effects),15);
                        }
                        if (!leads) continue;
                        string Why(string code, JToken timer) => code switch
                        {
                            "maxed" => "Maximum level", "too_many" => "Group limit reached",
                            "cooldown" => $"{timer} weeks left", "mandates" => "Insufficient mandates",
                            "closed_borders" => "Requires opening borders", "identity" => "Unavailable to Trade Leagues", _ => code
                        };
                        var adopt = g["adopt"];
                        Order((level > 0 ? "Upgrade" : "Adopt") + $" · {adopt["cost"]} mandates","adoptPrinciple",
                            new {group},Why((string)adopt["code"],p["weeksLeft"]));
                        if (!(g["change"] is JObject change)) continue;
                        Order($"Remove · {p["cost"]} mandate","changePrinciple",new {group},Why((string)change["remove"],change["weeksLeft"]));
                        var swaps = change["into"].ToArray();
                        if (swaps.Length == 0) continue;
                        var slot = new VisualElement();
                        void Swap(int j)
                        {
                            if (j < 0) return;
                            slot.Clear();
                            var s = swaps[j];
                            choices.swaps[group]=(string)s["id"];
                            Order($"Swap for {s["name"]} · {p["cost"]} mandate","changePrinciple",new {group,into=(string)s["id"]},
                                Why((string)s["code"],change["weeksLeft"]),slot);
                        }
                        choices.swaps.TryGetValue(group,out var replacement);
                        int pick=Math.Max(0,Array.FindIndex(swaps,s=>(string)s["id"]==replacement));
                        Choice(body,"Replace at level one",swaps.Select(s => (string)s["name"]).ToArray(),pick,Swap);
                        body.Add(slot);
                        Decorate(body);
                        Swap(pick);
                    }
                }
                Copy(body,"World leagues",20,true);
                if (!blocs["list"].Any()) Copy(body,"No leagues formed yet.");
                foreach (var b in blocs["list"])
                    Copy(body,$"#{b["rank"]}   ·   {Name((string)b["leader"])}   ·   cohesion {b["cohesion"]}   ·   " +
                        string.Join(", ",b["members"].Values<string>().Select(Name)));
            }

            void Tab(string title,Action action)
            {
                var button=Act(nav,title,action);
                button.style.width=title=="Trade League"?119:97;button.style.marginLeft=0;
            }
            Tab("Overview",Overview);
            Tab("Nations",Nations);
            Tab("Moves",()=>Moves());
            Tab("Trade League",League);
            if(choices.page!=null)
            {
                index=Array.FindIndex(countries,c=>(string)c["id"]==choices.country);
                bool available=index>=0;
                index=Math.Max(0,index);
                switch(choices.page)
                {
                    case "Overview": Overview(); break;
                    case "Moves": Moves(choices.move,choices.fromCountry && available); break;
                    case "Trade League": League(); break;
                    case "Country" when available: Country(); break;
                    case "Claims" when available: Claims(choices.country); break;
                    default: Nations(); break;
                }
                return;
            }
            // Match the country selected in each Chrome comparison capture.
            if(capture=="diplomacy-country" || capture=="diplomacy-score")
                index=Math.Max(0,Array.FindIndex(countries,x=>me=="usa"?(string)x["id"]=="mex":(int?)x["rank"]==1));
            if(capture=="diplomacy-moves")Moves();
            else if(capture=="diplomacy-league")League();
            else if(capture=="diplomacy-claim" && countries.Length>0)
            {
                index=Math.Max(0,Array.FindIndex(countries,x=>data["claims"]["states"].Any(s=>(string)s["holder"]==(string)x["id"])));
                Claims((string)countries[index]["id"]);
            }
            else if(selected || capture=="diplomacy-country" || capture=="diplomacy-score")Country();
            else Nations();
        }
    }
}
