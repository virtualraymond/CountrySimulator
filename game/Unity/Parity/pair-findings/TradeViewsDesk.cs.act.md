# TradeViewsDesk.cs (act)

- C# file: `Unity/Assets/Simulation/Native/TradeViewsDesk.cs`
- JavaScript reference: `ui/screens/tradedesk.js`
- Model: claude-opus-5-5 (high effort); 23225 tokens in, 28302 out, about $0.66
- Result: Candidate not applied. No parity check covers this file yet.

---

**Changes**
1. `Desk`: the service set is built with plain loops instead of LINQ `Where`/`Select`. The per-goods-row index still counts every row, so `ServiceSlot` is called in the same order.
2. `Desk`: the owned state indices are collected once, guarded by `width>0`, instead of calling `Own(s)` for every good and every state.
3. `Desk`: `goods[g]` and `services.Contains(id)` are looked up once per good instead of twice. Supply and demand are read once per cell. The arithmetic expressions are unchanged.
4. `Desk`: the `SelectMany/OrderByDescending/ThenBy/Take` ranking is replaced by `RankAsks`. It sorts one array per direction by worth descending, then name, then original index. This gives the same order as LINQ's stable sort, and `Name` is computed once per entry.
5. `Desk`: the en-US `StringComparer` is created once and cached in a static field instead of on every call.
6. `Desk`: `wanted` and the six shown routes are filled with `JArray.Add`. This is the same internal path as the enumerable constructor, including cloning of tokens that already have a parent.
7. `Desk`: no empty `JArray` is allocated when a side has no quotes. The route list is presized.
8. `Desk`: the filter, sort and `FirstOrDefault` chain is replaced by one pass. It keeps the highest-flow paying route, then the highest-flow running route, then the first unblocked route, taking the earliest on ties, as the stable sort did.
9. `Producers`: the `GroupBy/ToDictionary` building count becomes a counting loop. It is written to raise the same exceptions as before: `ArgumentNullException` for missing buildings or a null type.
10. `Producers`: `t.Has("techs")` and `t["techs"]` are evaluated once, not per row and per `Known` call. `needs.All(Known)` becomes a short-circuit loop in the same order. The table-name array is now static, and the building count is computed once per row.
11. `RouteReport`: `goods[g]`, `goods[g][field]`, the `margin` part and the `freight` part are each looked up once.
12. `RouteReport`: `list.Sum(...)` becomes a sequential loop starting at 0. It adds in the same order, so the result is bit-identical.
13. `RouteReport`: `Enumerable.Range(...).Where(...).ToArray()` becomes a counting loop that records the first match. It still visits every order, so any exception would be raised the same way.
14. `RouteReport`: the `counts[status]` lookup is done once instead of twice.
15. `Moves`: LINQ is replaced by a sort on precomputed `weekly` keys with an index tiebreak, which is equivalent to the stable descending sort. The loop stops after 5 accepted moves, as `Take(5)` did.
16. `Moves`: the dedup key is now written directly with a `JsonTextWriter` and a reused `StringBuilder`. Before, it built a temporary `JArray`, which deep-cloned `args`, and called `ToString`. The resulting text is identical: same writer, no formatting, null written for a missing token.

**Risks**
- 2, 9 and 10 assume `Own`, `t.Has`, `t[...]` and `Name` are pure lookups that do not change during these methods. The original code already relies on this, and they read tables and ownership only.
- No change is expected to alter any value, order, exception or output.

```csharp
using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed partial class TradeViews
    {
        sealed partial class Report
        {
            static readonly string[] deskMethodTables = {"methods","methodsteps"};
            static StringComparer deskNameOrder;

            readonly List<JObject> recommended = new List<JObject>();
            readonly JObject counts=new JObject {["Freight"]=0,["Tariff"]=0,["Blocked"]=0,["No price gap"]=0};
            readonly JArray stopped = new JArray();

            readonly Dictionary<(string state,string type),JObject> quotesBySite = new Dictionary<(string,string),JObject>();
            NativeWorld planning;

            JObject BuildOrder(string state,string type)
            {
                if(quotesBySite.TryGetValue((state,type),out var cached))return cached;
                // Rail checks may rebuild the legacy leg cache. Keep that work off the live campaign.
                planning??=w.Fork();
                var args=new JObject {["state"]=state,["type"]=type,["size"]=1};
                var row=t.Find("buildings",type);
                int s=t["states"].IndexOf(state);
                var quote=row!=null?ConstructionViews.Choice(planning,n,s,row):null;
                double crew=row?["output"]?.Type==JTokenType.String?Num(row,"buildLabourWeeks"):Num(row?["build"],"crewWeeks");
                var reason=quote?["reason"]??(planning.State["fiscal"] is JObject?NativeConstruction.Check(planning,n,args):"no_fiscal");
                return quotesBySite[(state,type)]=new JObject {["kind"]="state_build",["args"]=args,
                    ["duration"]=crew>0?quote["weeks"]:null,["cost"]=crew>0?quote["cost"]:null,["reason"]=reason};
            }

            Dictionary<string,string> Producers()
            {
                var makers=new Dictionary<string,string>();
                var buildings=w.State["buildings"];
                if(buildings==null) throw new ArgumentNullException("source");
                var sites=new Dictionary<string,int>();
                bool untyped=false;
                foreach(var b in buildings)
                {
                    if(!Own((int)b["state"])) continue;
                    string kind=(string)b["type"];
                    if(kind==null) { untyped=true; continue; }
                    sites.TryGetValue(kind,out int c);
                    sites[kind]=c+1;
                }
                if(untyped) sites.Add(null,0); // same ArgumentNullException ToDictionary raised on a null key
                int Count(string type) => sites.TryGetValue(type,out int count)?count:0;
                var tech=w.State["nations"]["tech"] is JObject marker ? w.Column<byte>(marker) : null;
                bool hasTechs=t.Has("techs");
                var techs=hasTechs?t["techs"]:default;
                bool Known(JToken token)
                {
                    int i=token.Type==JTokenType.Integer?(int)token:techs.IndexOf((string)token);
                    return tech!=null && i>=0 && i<techs.Count && tech[n*techs.Count+i]==1;
                }
                bool AllKnown(JArray needs)
                {
                    foreach(var need in needs) if(!Known(need)) return false;
                    return true;
                }
                foreach(string table in deskMethodTables)
                    foreach(var row in t.Rows(table))
                    {
                        string type=(string)row["building"];
                        if(string.IsNullOrEmpty(type)) continue;
                        if(row["principle"] is JObject rule && ((int?)bloc?["principles"]?[(string)rule["group"]]??0)<(int)rule["level"]) continue;
                        if(hasTechs && ((bool?)row["openTech"]==true ||
                           ((bool?)row["start"]!=true && row["needs"] is JArray needs && !AllKnown(needs)))) continue;
                        var outputs=table=="methods"?row["outputs"]:row["delta"]?["outputs"];
                        if(!(outputs is JArray items)) continue;
                        int have=Count(type);
                        foreach(var item in items)
                        {
                            string id=(string)item["good"];
                            if(id!=null && Num(item,"qty")>0 && (!makers.TryGetValue(id,out var old) || have>Count(old))) makers[id]=type;
                        }
                    }
                return makers;
            }

            void RankAsks(List<(int g,string dir,double qty,double worth)> ask,string dir,StringComparer names,
                List<(int g,string dir,double qty,double worth)> ranked)
            {
                int m=0;
                for(int i=0;i<ask.Count;i++) if(ask[i].dir==dir) m++;
                if(m==0) return;
                var pick=new int[m]; var worth=new double[m]; var label=new string[m]; var order=new int[m];
                for(int i=0,k=0;i<ask.Count;i++)
                {
                    if(ask[i].dir!=dir) continue;
                    pick[k]=i; worth[k]=ask[i].worth; label[k]=Name("goods",ask[i].g); order[k]=k; k++;
                }
                Array.Sort(order,(a,b)=>
                {
                    int c=worth[b].CompareTo(worth[a]);
                    if(c!=0) return c;
                    c=names.Compare(label[a],label[b]);
                    return c!=0?c:a.CompareTo(b);
                });
                for(int k=0;k<m && k<20;k++) ranked.Add(ask[pick[order[k]]]);
            }

            JArray Desk()
            {
                var services=new HashSet<string>();
                if(t.Has("services"))
                {
                    foreach(var r in t.Rows("services")) services.Add((string)r["id"]);
                }
                else
                {
                    int i=0;
                    foreach(var r in t.Rows("goods"))
                    {
                        if(MarketOrder.ServiceSlot(t,i)) services.Add((string)r["id"]);
                        i++;
                    }
                }
                var market=w.State["markets"];
                var supply=w.Column<double>(market["supply"]); var demand=w.Column<double>(market["demand"]);
                var fill=w.Column<double>(market["fill"]); var band=w.Column<sbyte>(market["band"]);
                int capital=t["states"].IndexOf((string)t["nations"][n]["capital"]??"");
                int home=Own(capital)?capital:Array.IndexOf(book.Nation,n);
                var shortages=new bool[width];
                var ask=new List<(int g,string dir,double qty,double worth)>();
                int[] owned=null; int ownedCount=0;
                if(width>0)
                {
                    int stateCount=book.Nation.Length;
                    owned=new int[stateCount];
                    for(int s=0;s<stateCount;s++) if(Own(s)) owned[ownedCount++]=s;
                }
                for(int g=0;g<width;g++)
                {
                    double gap=0,value=0,total=0,supplied=0,unfilled=0;
                    bool shortage=false;
                    for(int k=0;k<ownedCount;k++)
                    {
                        int i=owned[k]*width+g;
                        double sup=supply[i],dem=demand[i];
                        supplied+=sup; total+=dem; unfilled+=dem*Math.Max(0,1-fill[i]); shortage|=band[i]==1;
                        gap+=sup-dem; value+=(sup-dem)*price[i];
                    }
                    var good=goods[g];
                    good["gap"]=gap; good["gapValue"]=value;
                    bool service=services.Contains((string)good["good"]);
                    good["service"]=service;
                    shortages[g]=shortage;
                    gap=supplied-total;
                    if(home<0 || service) continue;
                    double tolerance=Math.Max(.5,.02*total);
                    bool need=shortage || gap < -tolerance;
                    double qty=need?Math.Max(-gap,unfilled):gap;
                    if(qty>(need?.05:tolerance)) ask.Add((g,need?"imp":"exp",qty,qty*price[home*width+g]));
                }
                var result=new JArray();
                if(ask.Count==0) return result;
                var names=deskNameOrder??=StringComparer.Create(CultureInfo.GetCultureInfo("en-US"),false);
                var ranked=new List<(int g,string dir,double qty,double worth)>();
                RankAsks(ask,"imp",names,ranked);
                RankAsks(ask,"exp",names,ranked);
                var wanted=new JArray();
                foreach(var x in ranked) wanted.Add(goods[x.g]["good"]);
                var quotes=NativeRoutes.TradeDesk(w,n,wanted).ToDictionary(x=>(string)x["good"]);
                var makers=Producers();
                foreach(var (g,dir,qty,_) in ranked)
                {
                    string id=(string)goods[g]["good"];
                    quotes.TryGetValue(id,out var entry);
                    var side=entry?[dir];
                    var list=side?["quotes"] as JArray;
                    JObject local=null;
                    if(dir=="imp" && side!=null && makers.TryGetValue(id,out string maker)) local=BuildOrder((string)side["at"],maker);
                    var routes=new List<JObject>(list?.Count??0);
                    if(list!=null)
                        foreach(var q in list) routes.Add(RouteReport(g,dir,qty,list,q,local));
                    JObject paying=null,running=null,open=null;
                    double payingFlow=0,runningFlow=0;
                    foreach(var r in routes)
                    {
                        if((string)r["block"]!=null) continue;
                        open??=r;
                        double f=Num(r,"flow");
                        if(!(f>.01)) continue;
                        if(running==null || f>runningFlow) { running=r; runningFlow=f; }
                        if((paying==null || f>payingFlow) && Num(r,"pay")+Num(r["parts"],"margin")>=0) { paying=r; payingFlow=f; }
                    }
                    var best=paying ?? running ?? open;
                    if(best!=null) { routes.Remove(best); routes.Insert(0,best); }
                    var shown=new JArray();
                    for(int k=0;k<routes.Count && k<6;k++) shown.Add(routes[k]);
                    var item=new JObject {["g"]=g,["dir"]=dir,["qty"]=qty,["short"]=shortages[g],["routes"]=shown};
                    if(side?["at"]!=null) item["at"]=side["at"];
                    result.Add(item);
                }
                return result;
            }

            JObject RouteReport(int g,string dir,double qty,JArray list,JToken q,JObject local)
            {
                var good=goods[g];
                string id=(string)good["good"],partner=(string)q["partner"],block=(string)q["block"];
                string from=Place((string)q["src"]),to=Place((string)q["dst"]);
                bool imp=dir=="imp";
                string field=imp?"import":"export", duty=imp?"impDuty":"expDuty";
                var p=q["parts"];
                double pay=Num(q,"pay"), flow=Num(q,"flow"), waiting=Num(q,"waiting"), mine=Num(p,duty),
                    other=Num(p,imp?"expDuty":"impDuty"), gap=Num(q,"buyer")-Num(p,"src"), margin=Num(p,"margin"), profit=pay+margin,
                    freight=Num(p,"freight");
                string status=block!=null?"Blocked":flow>.01?profit<0?"Winding down":waiting>flow*.25?"Goods wait":"Running":
                    pay>=0?"Would pay":gap<=1e-6?"No price gap":gap<freight?"Freight":
                    gap-freight<mine+other-Num(p,"sub")?"Tariff":"Too thin";
                var actions=new JArray();
                void Add(string label,JObject order,string text,double? after=null)
                {
                    var a=(JObject)order.DeepClone();
                    a["label"]=label; a["catchText"]=text; a["profit"]=profit; a["after"]=after; a["upTo"]=flow<=.01;
                    double? weekly=after>=margin ? after*(flow>.01?flow:qty) : null;
                    a["weekly"]=weekly;
                    actions.Add(a);
                    if(weekly>.005) recommended.Add(new JObject {["g"]=g,["from"]=from,["to"]=to,["action"]=a});
                }
                if(status=="Tariff")
                {
                    var tariff=good[field];
                    int level=(int)tariff["level"];
                    var rates=bands[field];
                    if(mine>=other && mine>0 && level>0 && !(bool)tariff["locked"] && (double)rates[3+level]>0)
                    {
                        int lv=level;
                        double cut;
                        do { lv--; cut=mine*(1-(double)rates[lv+3]/(double)rates[level+3]); } while(lv>0 && pay+cut<0);
                        double carried=0;
                        foreach(var r in list)
                        {
                            double term=0;
                            if((string)r["block"]==null)
                            {
                                double f=Num(r,"flow");
                                if(f>.01) term=f*Num(r["parts"],duty);
                            }
                            carried+=term;
                        }
                        double lost=cut/mine*carried;
                        Add("Cut "+field+" tariff to level "+lv,new JObject {["kind"]="setTariffLevel",
                            ["args"]=new JObject {["good"]=id,["dir"]=field,["level"]=lv},["lost"]=lost,["beforeDuty"]=mine,["afterDuty"]=mine-cut},
                            pay+cut<0?"Removing this tariff alone will not open the route.":"One week to undo. Locked until week 13 after the change.",profit+cut);
                    }
                    else if(other>mine && partner!=null)
                        Add("Seek agreement",new JObject {["kind"]="diplomacy",["partner"]=partner},
                            "Partner approval required. Their duty would fall by 30%.",profit+.3*other);
                }
                if(status=="Blocked")
                {
                    if(block=="embargo_good" && imp)
                        Add("Lift import embargo",new JObject {["kind"]="tariffException",["args"]=new JObject {["good"]=id,["kind"]=null}},
                            "Your import tariff applies again.",profit);
                    else
                    {
                        bool Match(JToken o) => (string)o["nation"]==nation && ((string)o["good"]==null || (string)o["good"]==id) &&
                            (block=="embargo" && (string)o["kind"]=="embargo" && (string)o["target"]==partner ||
                             block=="export_ban" && (string)o["kind"]=="export_ban" && ((string)o["state"]==null || (string)o["state"]==(string)q["src"]) ||
                             block=="closed_leg" && (string)o["kind"]=="close_leg");
                        int orderCount=orders.Count, matches=0, firstMatch=-1;
                        for(int i=0;i<orderCount;i++)
                            if(Match(orders[i])) { if(matches==0) firstMatch=i; matches++; }
                        if(matches==1) Add("Cancel "+block.Replace('_',' '),new JObject {["kind"]="override",["args"]=new JObject {["cancel"]=firstMatch}},
                            "This order will no longer protect the market.",profit);
                        else if(matches>1) Add("Review orders",new JObject {["kind"]="review"},"Multiple orders match this restriction. Check their scope before cancelling.");
                        else if(partner!=null) Add("Diplomacy",new JObject {["kind"]="diplomacy",["partner"]=partner},"Review restrictions with the other nation.");
                    }
                }
                if((status=="Freight" || status=="Goods wait") && q["dear"] is JObject dear)
                {
                    string type=(string)dear["mode"] switch { "road" or "river" or "canal"=>"wagonyard","rail"=>"railway","coast" or "sea"=>"port",_=>null };
                    string state=(string)dear["state"];
                    if(type!=null && (bool)dear["mine"]) Add("Build "+((string)t.Find("buildings",type)?["name"]??type),BuildOrder(state,type),"Highest freight cost at "+Place(state)+".");
                    else if(type!=null) Add("",new JObject {["kind"]="note"},"The most expensive freight leg starts abroad in "+Place(state)+".");
                }
                if(status=="No price gap" && local!=null)
                {
                    string maker=(string)local["args"]["type"];
                    Add("Build "+((string)t.Find("buildings",maker)?["name"]??maker),local,
                        "Produce locally in "+to+". The imported good costs at least as much at source.");
                }
                if(flow>.01 && imp && partner!=null && partner!=nation && block==null)
                    Add("Embargo for 26 weeks",new JObject {["kind"]="override",["impact"]=-profit*flow,["args"]=new JObject {["kind"]="embargo",
                        ["target"]=partner,["good"]=id,["weeks"]=26}},"Stops this good in both directions and worsens relations.");
                var report=new JObject {["dir"]=dir,["partner"]=partner,["region"]=q["region"],["src"]=q["src"],["dst"]=q["dst"],["from"]=from,["to"]=to,["block"]=block,["flow"]=flow,["waiting"]=waiting,
                    ["parts"]=p,["buyer"]=q["buyer"],["landed"]=q["landed"],["pay"]=pay,["status"]=status,["actions"]=actions};
                if(gap>1e-6)
                {
                    var counted=counts[status];
                    if(counted!=null) counts[status]=(int)counted+1;
                }
                if(stopped.Count<10 && gap>1e-6 && (status=="Freight" || status=="Tariff" || status=="Blocked"))
                    stopped.Add(new JObject {["g"]=g,["report"]=report,["gain"]=gap*qty});
                return report;
            }

            static string MoveDedupKey(JToken a,System.Text.StringBuilder sb)
            {
                sb.Clear();
                using(var sw=new System.IO.StringWriter(sb,CultureInfo.InvariantCulture))
                {
                    var jw=new Newtonsoft.Json.JsonTextWriter(sw) {Formatting=Newtonsoft.Json.Formatting.None};
                    jw.WriteStartArray();
                    WriteKeyPart(jw,a["kind"]);
                    WriteKeyPart(jw,a["args"]);
                    WriteKeyPart(jw,a["partner"]);
                    WriteKeyPart(jw,a["index"]);
                    jw.WriteEndArray();
                    jw.Flush();
                }
                return sb.ToString();
            }

            static void WriteKeyPart(Newtonsoft.Json.JsonTextWriter jw,JToken token)
            {
                if(token==null) jw.WriteNull();
                else token.WriteTo(jw);
            }

            JArray Moves()
            {
                int m=recommended.Count;
                var weekly=new double[m]; var order=new int[m];
                for(int i=0;i<m;i++) { weekly[i]=Num(recommended[i]["action"],"weekly"); order[i]=i; }
                Array.Sort(order,(x,y)=>
                {
                    int c=weekly[y].CompareTo(weekly[x]);
                    return c!=0?c:x.CompareTo(y);
                });
                var seen=new HashSet<string>();
                var sb=new System.Text.StringBuilder();
                var result=new JArray();
                int taken=0;
                for(int k=0;k<m;k++)
                {
                    if(taken==5) break;
                    var r=recommended[order[k]];
                    if(seen.Add(MoveDedupKey(r["action"],sb))) { result.Add(r); taken++; }
                }
                return result;
            }
        }
    }
}
```