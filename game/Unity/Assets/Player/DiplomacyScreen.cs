using System;
using System.Linq;
using Newtonsoft.Json.Linq;
using UnityEngine;
using UnityEngine.UIElements;

namespace Ledger.Player
{
    public sealed partial class CampaignScreen
    {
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
            var summary=BarBox(content,422,0,false);
            var nav=BarBox(content,422,33);
            var status=Copy(content,(string)view["result"]??"",13,true);
            var body=BarBox(content,422,0,false);
            int index=Array.FindIndex(countries,c=>(string)c["id"]==(string)view["selectedState"]);
            bool selected=index>=0;
            index=Math.Max(0,index);
            string sort=null,query="";
            bool reverse=false;

            void StartPage(string tab)
            {
                panel.scrollOffset=Vector2.zero;
                body.Clear();summary.Clear();
                foreach(var button in nav.Children().OfType<Button>())
                {
                    bool activeTab=button.text==tab;
                    MarketTab(button,activeTab);
                }
            }
            void Nations()
            {
                StartPage("Nations");
                var plate=BarBox(summary,422,43);
                plate.style.backgroundImage=Lacquer();
                plate.style.borderLeftWidth=3;plate.style.borderLeftColor=BarGold;
                Art(plate,"ui-nav-diplomacy",33,33).style.marginLeft=7;
                double avg=countries.Length==0?0:countries.Average(c=>(double)c["relations"]);
                var label=BarText(plate,countries.Length==0?"—":Band(avg)+" · "+Signed(avg),16,Tint(avg));
                label.style.marginLeft=8;
                BarText(plate,"average relations",13,dim).style.marginLeft=12;
                var grid=BarBox(summary,422,83);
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
                    tile.tooltip=value;
                    BarText(tile,caption,11,dim);
                }
                var h=ag["hegemon"];
                string leader=(string)h?["nation"]??(string)h?["leader"];
                double share=(double?)h?["share"]??0;
                Tile("crown",share>0?Name(leader)+"\n"+share.ToString("P0"):"—",(string)h?["nation"]!=null?"hegemon":"largest economy",137);
                Tile("crown",(string)blocs?["ranks"]?[me]?["name"]??"—","country rank",101);
                Tile("scroll",ag["list"].Count(x=>(string)x["kind"]!=null||(string)x["ally"]!=null).ToString(),"agreements",87);
                Tile("barred-gate",ag["wars"].Count().ToString(),"tariff wars",85);
                var links=BarBox(summary,422,32);
                var bloc=blocs?["me"]?["bloc"] as JObject;
                Art(links,"ui-ic-crown",20,20);
                BarText(links,bloc==null?"No Power Bloc":bloc["members"].Count()+" in your bloc",12,dim).style.marginRight=8;
                Act(links,bloc==null?"Form a Trade League":"View Trade League",League).SetEnabled(blocs!=null);
                Act(links,"Trade",()=>Open("trade"));
                Act(links,"Events",()=>Open("events"));
                var find=BarBox(body,422,36);
                Art(find,"ui-ic-search",20,20);
                var search=new TextField{value=query};
                search.style.width=383;search.style.fontSize=13;
                search.textEdition.placeholder="Search nations";
                find.Add(search);
                var list=BarBox(body,422,0,false);
                int Pacts(JToken c)
                {
                    var p=ag["list"].FirstOrDefault(a=>(string)a["nation"]==(string)c["id"]);
                    return ((string)p?["kind"]==null?0:1)+((string)p?["ally"]==null?0:1);
                }
                void Draw()
                {
                    list.Clear();
                    var heading=BarBox(list,422,25);
                    heading.style.backgroundImage=Lacquer(true);
                    void Head(string key,int width)
                    {
                        var hit=BarBox(heading,width,25);
                        hit.style.justifyContent=key=="Nation"?Justify.FlexStart:Justify.Center;
                        var title=BarText(hit,key+(sort==key?(reverse?" ▼":" ▲"):""),11,sort==key?BarGold:dim);
                        if(key=="Nation")title.style.marginLeft=8;
                        BarAction(hit,"Sort by "+key,()=>{
                            if(sort!=key){sort=key;reverse=key!="Nation";}
                            else if(reverse==(key!="Nation"))reverse=!reverse;
                            else sort=null;
                            Draw();
                        });
                    }
                    Head("Nation",218);Head("Relation",75);Head("Pacts",57);Head("Credit",72);
                    var matches=Enumerable.Range(0,countries.Length).Where(i=>((string)countries[i]["name"]).IndexOf(query.Trim(),StringComparison.OrdinalIgnoreCase)>=0);
                    if(sort!=null){
                        object Key(int i)=>sort switch{"Nation"=>(string)countries[i]["name"],"Relation"=>(double)countries[i]["relations"],
                            "Pacts"=>Pacts(countries[i]),_=>(int)countries[i]["phaseOrder"]};
                        matches=reverse?matches.OrderByDescending(Key):matches.OrderBy(Key);
                    }
                    foreach(int i in matches)
                    {
                        var c=countries[i];
                        string id=(string)c["id"];
                        bool twoLines=((string)c["name"]).Length>20;
                        var row=BarBox(list,422,twoLines?41:31);
                        row.style.marginTop=1;row.style.borderBottomWidth=1;
                        row.style.borderBottomColor=(Color)new Color32(117,100,67,130);
                        var country=BarBox(row,218,twoLines?39:28);
                        MarketSurface(country);
                        BarText(country,"›",15,BarGold).style.marginLeft=4;
                        var flag=Art(country,"fl-"+id,26,18);
                        if(flag.image==null)flag.image=Painting("ui-ic-flag",false);
                        flag.style.marginLeft=4;flag.style.marginRight=4;
                        var name=BarText(country,(string)c["name"],twoLines?12:13,Paper);
                        name.style.whiteSpace=WhiteSpace.Normal;name.style.maxHeight=twoLines?36:25;
                        name.style.width=169;name.style.overflow=Overflow.Hidden;name.style.textOverflow=TextOverflow.Ellipsis;
                        double r=(double)c["relations"];
                        var rel=BarBox(row,75,25);rel.style.justifyContent=Justify.Center;
                        BarText(rel,Signed(r),13,Tint(r));
                        var count=BarBox(row,57,25);count.style.justifyContent=Justify.Center;
                        Art(count,"ui-ic-scroll",15,15);
                        BarText(count,Pacts(c).ToString(),12,Paper);
                        var credit=BarBox(row,72,25);credit.style.justifyContent=Justify.Center;
                        int phase=(int)c["phaseOrder"];
                        string word=(string)c["phase"]??"—";
                        BarText(credit,word,11,phase<0?dim:phase<2?BarGreen:phase==2?BarGold:BarRed);
                        BarAction(row,c["name"]+" · "+Band(r)+" · "+word,()=>{index=i;Country();});
                    }
                    if(list.childCount==1)Copy(list,"No matching nations.");
                }
                search.RegisterValueChangedCallback(e=>{query=e.newValue??"";Draw();});
                Draw();
                Decorate(body);
            }

            void Order(string title, string kind, object args, string why = null, VisualElement parent = null)
            {
                var payload = JObject.FromObject(args);
                bool sent = queued.Any(q => (string)q["kind"] == kind &&
                    payload.Properties().All(p => JToken.DeepEquals(q["args"]?[p.Name], p.Value)));
                var row = Row(parent ?? body);
                row.style.width=418;row.style.marginBottom=3;
                bool proposal=kind=="proposeAgreement";
                if(proposal)
                {
                    MarketSurface(row);
                    row.style.paddingTop=row.style.paddingBottom=2;
                    string key=(string)payload["kind"];
                    Art(row,key=="guarantee"||key=="alliance"?"ui-ic-shield":"ui-ic-scroll",23,23).style.marginLeft=3;
                }
                Button button = null;
                button = Act(row, title, () =>
                {
                    var command = new JObject { ["nation"] = me, ["kind"] = kind, ["args"] = payload };
                    try{session.Issue(command);}catch(Exception error){status.text="Order failed. "+error.Message;return;}
                    queued.Add(command);
                    button.SetEnabled(false);
                    button.text = title + " · queued";
                    pending = status.text = title + " queued for the next weekly settlement.";
                });
                if (sent) button.text += " · queued";
                button.SetEnabled(!sent && why == null);
                if(proposal)
                {
                    button.style.width=257;
                    button.style.unityTextAlign=TextAnchor.MiddleLeft;
                    button.style.marginLeft=4;
                }
                if(!sent && why!=null)
                {
                    var note=Copy(row,why.Replace('_',' '),12);
                    if(proposal){note.style.width=119;note.style.color=why=="Active"?BarGreen:dim;}
                }
            }

            void Country()
            {
                StartPage("Nations");
                if (countries.Length == 0) { Copy(body, "No foreign governments."); return; }
                var c = countries[index];
                string id = (string)c["id"];
                int i = (int)c["i"];
                double rel = (double)c["relations"];
                var choice=Choice(body, "Country   ·   ordered by relations",
                    countries.Select(x => $"{x["name"]}   {(double)x["relations"]:+0.0;-0.0;0}").ToArray(),
                    index, j => { if (j >= 0 && j != index) { index = j; Country(); } });
                choice.style.width=416;choice.style.fontSize=13;
                Decorate(choice);
                var standing=BarBox(body,420,42);
                standing.style.backgroundImage=Lacquer();
                Art(standing,"fl-"+id,40,28).style.marginLeft=5;
                BarText(standing,Band(rel)+"  "+Signed(rel),15,Tint(rel)).style.marginLeft=6;
                BarText(standing,"Credit   "+((string)c["phase"]??"—"),13,Paper).style.marginLeft=10;
                if((double?)c["confidence"] is double confidence)BarText(standing,confidence.ToString("N1"),12,BarGold).style.marginLeft=5;
                var rank = blocs?["ranks"]?[id];
                var league = (string)blocs?["of"]?[id];
                Copy(body, $"{c["name"]}   ·   {rank?["name"]}" + (league == null ? "" : "   ·   League of " + Name(league)), 22, true);
                Copy(body, $"Relations {rel:N1} heading to {(double?)c["target"]:N1}   ·   closes 1% of the gap each week");
                if(c["lines"].Any())Copy(body, string.Join("    ", c["lines"].Select(l => $"{l["label"]} {(double)l["value"]:+0.0;-0.0;0}")), 15);
                var e = ag["embassy"];
                var embassy = e["to"][id];
                bool on = (bool)embassy["on"];
                Copy(body, $"Embassy   ·   £{(double)e["cost"]:N2} per week   ·   +{e["gain"]} weekly   ·   goodwill {(double)embassy["goodwill"]:N1} / {e["max"]}");
                if ((bool)embassy["stalled"]) Copy(body, "Unpaid this week. Goodwill is unchanged.");
                Order(on ? "Recall embassy" : "Improve relations", on ? "recallEmbassy" : "improveRelations",
                    new { to = id }, on ? null : (string)embassy["blocked"] switch
                    {
                        "relations" => "Relations have reached the embassy limit",
                        "goodwill" => "All goodwill earned", "war" => "Tariff war", "embargo" => "Embargo in force",
                        "decentralized" => "No government", var code => code
                    });
                var deal = ag["list"].FirstOrDefault(x => (string)x["nation"] == id);
                var answer = ag["answers"][i];
                var proposals=BarBox(body,420,0,false);
                proposals.style.marginTop=5;proposals.style.marginBottom=6;
                proposals.style.backgroundColor=(Color)new Color32(24,28,31,204);
                Edge(proposals,rim);
                var heading=BarBox(proposals,418,36);
                heading.style.backgroundImage=Lacquer(true);heading.style.justifyContent=Justify.Center;
                Art(heading,"fl-"+me,34,23);
                BarText(heading,"Agreements",16,Paper).style.marginLeft=17;
                Art(heading,"fl-"+id,34,23).style.marginLeft=17;
                var score=BarBox(proposals,418,26);
                double value=(double)answer["score"];
                Art(score,value<0?"ui-ic-warning":"ui-ic-check",18,18).style.marginLeft=5;
                BarText(score,"Trade offer score   "+value.ToString("+0.0;−0.0;0"),13,value<0?BarRed:BarGreen).style.marginLeft=5;
                BarText(score,"accepts at zero or more",12,dim).style.marginLeft=12;
                Copy(proposals,$"Economic effect {(double)answer["econ"]:+0.0;−0.0;0}   ·   Interest groups {(double)answer["groups"]:+0.0;−0.0;0}   ·   Free trade {((bool?)answer["freeTrade"]==true?"yes":"no")}",12).style.marginLeft=5;
                void Offer(string kind, string label, bool active, bool trade)
                {
                    int need = (int)ag["thresh"][kind];
                    string code = (string)ag["proposals"][id][kind];
                    string why = active ? "Active" : rel < need ? $"Needs relations of {need}" : code switch
                    {
                        "limit" => "Trade agreement limit reached", "standard" => "Living standards too far apart",
                        "exists" => "Already signed", _ => code
                    };
                    if (why == null) label += trade && (double)answer["score"] < 0 ? " · will refuse" : " · will accept";
                    Order(label, "proposeAgreement", new { to = id, kind }, why,proposals);
                }
                string signed = (string)deal?["kind"], ally = (string)deal?["ally"];
                Offer("treaty","Treaty · cut tariffs 30%",signed == "treaty" || signed == "pact",true);
                Offer("pact","Trade agreement · cut tariffs 60%",signed == "pact",true);
                Offer("guarantee","Guarantee independence · +25 relations target",ally != null,false);
                Offer("alliance","Alliance · +30 relations target and shared claim power",ally == "alliance",false);

                var invite = blocs?["invite"]?[id];
                var offer = invite ?? blocs?["ask"]?[id];
                if (offer != null && (league == null || league != (string)blocs["of"][me]))
                {
                    Copy(body,$"Trade League score {offer["score"]}   ·   accepts at {offer["accept"]}",19,true);
                    Copy(body,string.Join("   ·   ", ((JObject)offer["parts"]).Properties().Select(p => p.Name + " " + p.Value)),15);
                    var leverage = blocs["leverage"][id];
                    if (leverage != null) Copy(body,$"Leverage {leverage["value"]} heading to {leverage["target"]}   ·   advantage {leverage["advantage"]}");
                    string reason = (string)offer["reason"] switch
                    {
                        "gdp" => "Their economy must be smaller", "declined" => "They declined in the past two years",
                        "leverage" => $"Needs a leverage advantage of {blocs["me"]["inviteAt"]}", var reasonCode => reasonCode
                    };
                    if (invite != null) Order("Invite to your Trade League","inviteToBloc",new {target=id},reason);
                    else Order("Ask to join their Trade League","askToJoin",new {leader=id},reason);
                }
                var demand = blocs?["impose"]?[id];
                string blocked = (string)demand?["reason"];
                if (demand != null && blocked != "principle" && blocked != "not_leader")
                {
                    Copy(body,$"Education   ·   {demand["cur"]} to {demand["lawName"]}   ·   {(double)demand["chance"]:P0} per checkpoint");
                    Copy(body,"Adoption earns +20 relations. Refusal costs 30 relations and 5 cohesion.",15);
                    Order("Demand Education System","imposeLaw",new {target=id},blocked switch
                    {
                        "gate" => "They cannot enact that law", "same_law" => "They have your law already",
                        "pending" => "Demand pending", "cooldown" => "They refused within the past year", _ => blocked
                    });
                }
                var embargo = data["embargoes"].FirstOrDefault(o => (string)o["target"] == id);
                if (data["embargoes"].Any(o => (string)o["nation"] == id)) Copy(body,"They embargo your trade.");
                if (embargo == null) Order("Embargo · stop trade for 26 weeks, −35 relations target","override",new {kind="embargo",target=id});
                else Order("Lift embargo","override",new {cancel=(int)embargo["index"]},
                    queued.Any(q => (string)q["kind"]=="override") ? "Settle existing trade orders first" : null);
                var war = ag["wars"].FirstOrDefault(w => (string)w["with"] == id);
                if (war != null) Order($"Offer truce · {war["rounds"]} tariff war rounds","truce",new {with=id},rel < -40 ? "Relations below −40" : null);
                var risk = ag["risk"].FirstOrDefault(r => (string)r["nation"] == id);
                if (risk != null) Copy(body,$"Tariff war risk   ·   You buy {(double)risk["share"]:P0} of their exports. Leading good is {risk["good"]}.");

                Copy(body,"Border claims",20,true);
                var claims = data["claims"];
                var states = claims["states"].Where(s => (string)s["holder"] == id).ToArray();
                if (states.Length == 0) Copy(body,"No shared border.");
                else
                {
                    Copy(body,$"Power £{(double)claims["power"]:N0}   ·   requires {claims["bar"]}× their power at month end. Relations {claims["rel"]} for five years even on failure.");
                    foreach (var s in states)
                    {
                        double? ratio = (double?)s["ratio"];
                        string label = $"Press claim on {s["name"]}   ·   " + (ratio.HasValue ? $"{ratio:N2}×" : "unknown power");
                        if (!(ratio >= (double)claims["bar"])) label += " · will fail";
                        Order(label,"press_claim",new {state=(string)s["state"]},(string)s["code"] switch
                        {
                            "cooldown" => $"{claims["coolLeft"]} weeks left", "capital" => "Their capital",
                            "last_state" => "Their last state", "pending" => "Claim pending", var why => why
                        });
                    }
                }
                foreach (string direction in new[] {"buy","sell"})
                {
                    if (!c[direction].Any()) continue;
                    Copy(body,"You " + direction + " per week   ·   " +
                        string.Join("   ·   ",c[direction].Select(g => $"{g["good"]} £{(double)g["value"]:N0}")));
                }
                var debt = c["debts"];
                Copy(body,$"They owe £{(double)debt["theyOwe"]:N0}   ·   You owe £{(double)debt["weOwe"]:N0}");
                var intent = ag["intents"][i];
                if (intent["campaign"] is JObject law) Copy(body,$"Campaigning for {law["law"]}   ·   {law["progress"]}");
                foreach (var site in intent["building"].Concat(intent["works"])) Copy(body,$"Public works   ·   {site["type"]} in {site["state"]}");
                foreach (var m in c["moves"].Take(6)) Move(body,c,m);
                Act(body,"All moves by " + c["name"], () => Moves(index + 2));
            }

            void Move(VisualElement feed, JToken country, JToken move) =>
                Copy(feed,$"Week {move["week"]}   ·   {country["name"]}   ·   {move["kind"]}   ·   {move["act"]} {move["target"]}".Replace('_',' '));

            void Moves(int filter)
            {
                StartPage("Moves");
                var all = new[] {data["home"]}.Concat(countries).ToArray();
                var feed = new VisualElement();
                void Filter(int j)
                {
                    feed.Clear();
                    var recent = all.Where((_,i) => j == 0 || j == i+1).SelectMany(c => c["moves"].Select(m => (c,m)))
                        .OrderByDescending(x => (int)x.m["week"]).Take(120);
                    if (!recent.Any()) Copy(feed,"No decisions recorded this session.");
                    foreach (var entry in recent) Move(feed,entry.c,entry.m);
                }
                var choice=Choice(body,"Decisions by country",new[]{"All"}.Concat(all.Select(c => (string)c["name"])).ToArray(),filter,Filter);
                choice.style.width=416;choice.style.fontSize=13;Decorate(choice);
                body.Add(feed);
                Filter(filter);
            }

            void League()
            {
                StartPage("Trade League");
                if (blocs == null) { Copy(body,"Trade Leagues unavailable."); return; }
                var player = blocs["me"];
                var bloc = player["bloc"] as JObject;
                Copy(body,"Trade League",22,true);
                Copy(body,"Once a second member joins, members trade tariff-free and share the leader’s external tariff. The leader’s trade centres handle 25% more.");
                if (bloc == null)
                    Order("Form a Trade League","formBloc",new {},(string)player["form"] switch
                    {
                        "minor" => "Requires Great or Major Power rank", "cooldown" => "Formation attempted in the last 24 months", var code => code
                    });
                else
                {
                    bool leads = (bool)player["leads"];
                    Copy(body,$"Leader   ·   {Name((string)bloc["leader"])}   ·   cohesion {bloc["cohesion"]} heading to {bloc["target"]}");
                    Copy(body,$"Mandates {bloc["mandates"]} / {bloc["maxMandates"]}   ·   {bloc["progress"]} of {bloc["need"]}   ·   {bloc["rate"]["weekly"]} per week");
                    var leave = player["leave"];
                    Order(leads ? "Disband the league for all members" : "Leave league","leaveBloc",new {},(string)leave["reason"] switch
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
                            Order($"Swap for {s["name"]} · {p["cost"]} mandate","changePrinciple",new {group,into=(string)s["id"]},
                                Why((string)s["code"],change["weeksLeft"]),slot);
                        }
                        Choice(body,"Replace at level one",swaps.Select(s => (string)s["name"]).ToArray(),0,Swap);
                        body.Add(slot);
                        Decorate(body);
                        Swap(0);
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
                button.style.width=137;button.style.marginLeft=0;
            }
            Tab("Nations",Nations);
            Tab("Moves",()=>Moves(0));
            Tab("Trade League",League);
            if(Environment.GetCommandLineArgs().Contains("-ledgerLayoutCheck") &&
                Environment.GetEnvironmentVariable("LEDGER_UI_ROUTE")=="diplomacy-country")selected=true;
            if(selected)Country();else Nations();
        }
    }
}
