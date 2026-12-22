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
            readonly List<JObject> recommended = new List<JObject>();
            readonly JObject counts=new JObject {["No transport"]=0,["Freight full"]=0,["Freight cost"]=0,["Tariff"]=0,["Blocked"]=0,["No price gap"]=0};
            // The largest price gap for each good that something stops.
            readonly Dictionary<int,JObject> stopped = new Dictionary<int,JObject>();

            readonly Dictionary<(string state,string type),JObject> quotesBySite = new Dictionary<(string,string),JObject>();
            NativeWorld planning;

            JObject BuildOrder(string state,string type)
            {
                if(quotesBySite.TryGetValue((state,type),out var cached))return cached;
                // Rail checks may rebuild the legacy leg cache. Keep that work off the live campaign.
                var source=type=="railway" && !NativeConstruction.RailReady(w)?(planning??=w.Fork()):w;
                var args=new JObject {["state"]=state,["type"]=type,["size"]=1};
                var row=t.Find("buildings",type);
                int s=t["states"].IndexOf(state);
                var quote=row!=null?ConstructionViews.Choice(source,n,s,row):null;
                double crew=row?["output"]?.Type==JTokenType.String?Num(row,"buildLabourWeeks"):Num(row?["build"],"crewWeeks");
                var reason=quote!=null?quote["reason"]:
                    (source.State["fiscal"] is JObject?NativeConstruction.Check(source,n,args):"no_fiscal");
                return quotesBySite[(state,type)]=new JObject {["kind"]="state_build",["args"]=args,
                    ["duration"]=crew>0?quote["weeks"]:null,["cost"]=crew>0?quote["cost"]:null,["reason"]=reason};
            }

            Dictionary<string,string> Producers()
            {
                var makers=new Dictionary<string,string>();
                var sites=new Dictionary<string,int>();
                foreach(var building in w.State["buildings"])
                {
                    if(!Own((int)building["state"])) continue;
                    string type=(string)building["type"];
                    sites[type]=Count(type)+1;
                }
                int Count(string type) => sites.TryGetValue(type,out int count)?count:0;
                var tech=w.State["nations"]["tech"] is JObject marker ? w.Column<byte>(marker) : null;
                bool Known(JToken token)
                {
                    int i=token.Type==JTokenType.Integer?(int)token:t["techs"].IndexOf((string)token);
                    return tech!=null && i>=0 && i<t["techs"].Count && tech[n*t["techs"].Count+i]==1;
                }
                foreach(string table in new[]{"methods","methodsteps"})
                    foreach(var row in t.Rows(table))
                    {
                        string type=(string)row["building"];
                        if(string.IsNullOrEmpty(type)) continue;
                        if(row["principle"] is JObject rule && ((int?)bloc?["principles"]?[(string)rule["group"]]??0)<(int)rule["level"]) continue;
                        if(t.Has("techs") && ((bool?)row["openTech"]==true ||
                           ((bool?)row["start"]!=true && row["needs"] is JArray needs && !needs.All(Known)))) continue;
                        var outputs=table=="methods"?row["outputs"]:row["delta"]?["outputs"];
                        if(!(outputs is JArray items)) continue;
                        foreach(var item in items)
                        {
                            string id=(string)item["good"];
                            if(id!=null && Num(item,"qty")>0 && (!makers.TryGetValue(id,out var old) || Count(type)>Count(old))) makers[id]=type;
                        }
                    }
                return makers;
            }

            JArray Desk()
            {
                var services=new HashSet<string>((t.Has("services")?t.Rows("services"):
                    t.Rows("goods").Where((_,i)=>MarketOrder.ServiceSlot(t,i))).Select(r=>(string)r["id"]));
                var market=w.State["markets"];
                var supply=w.Column<double>(market["supply"]); var demand=w.Column<double>(market["demand"]);
                var fill=w.Column<double>(market["fill"]); var band=w.Column<sbyte>(market["band"]);
                int capital=t["states"].IndexOf((string)t["nations"][n]["capital"]??"");
                int home=Own(capital)?capital:Array.IndexOf(book.Nation,n);
                // Preserve state order for every sum, skipping foreign states for all goods.
                var offsets=new List<int>();
                for(int s=0;s<book.Nation.Length;s++) if(Own(s)) offsets.Add(s*width);
                var shortages=new bool[width];
                var ask=new List<(int g,string dir,double qty,double worth)>();
                for(int g=0;g<width;g++)
                {
                    double gap=0,value=0,total=0,supplied=0,unfilled=0;
                    bool shortage=false;
                    foreach(int offset in offsets)
                    {
                        int i=offset+g;
                        supplied+=supply[i]; total+=demand[i]; unfilled+=demand[i]*Math.Max(0,1-fill[i]); shortage|=band[i]==1;
                        gap+=supply[i]-demand[i]; value+=(supply[i]-demand[i])*price[i];
                    }
                    goods[g]["gap"]=gap; goods[g]["gapValue"]=value;
                    bool service=services.Contains((string)goods[g]["good"]);
                    goods[g]["service"]=service;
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
                var names=StringComparer.Create(CultureInfo.GetCultureInfo("en-US"),false);
                var ranked=new[]{"imp","exp"}.SelectMany(dir=>ask.Where(x=>x.dir==dir).OrderByDescending(x=>x.worth)
                    .ThenBy(x=>Name("goods",x.g),names).Take(20)).ToList();
                var importsOnly=new bool[width];
                foreach(var request in ranked) importsOnly[request.g]=request.dir=="imp";
                var quotes=NativeRoutes.DeskQuotes(w,n,ranked.Select(x=>x.g),importsOnly).ToDictionary(x=>(string)x["good"]);
                var makers=Producers();
                foreach(var (g,dir,qty,_) in ranked)
                {
                    string id=(string)goods[g]["good"];
                    quotes.TryGetValue(id,out var entry);
                    var side=entry?[dir];
                    var list=side?["quotes"] as JArray ?? new JArray();
                    JObject local=null;
                    if(dir=="imp" && side!=null && makers.TryGetValue(id,out string maker)) local=BuildOrder((string)side["at"],maker);
                    var routes=new List<JObject>(6);
                    JObject first=null,running=null,profitable=null;
                    double maxFlow=0,maxProfitable=0;
                    double? duties=null;
                    foreach(var q in list)
                    {
                        // Even hidden routes can contribute recommended actions.
                        var report=RouteReport(g,dir,qty,list,q,local,ref duties);
                        if(routes.Count<6) routes.Add(report);
                        if((string)report["block"]!=null) continue;
                        first??=report;
                        double flow=Num(report,"flow");
                        if(!(flow>.01)) continue;
                        if(flow>maxFlow) { running=report; maxFlow=flow; }
                        if(flow>maxProfitable && Num(report,"pay")+Num(report["parts"],"margin")>=0)
                        { profitable=report; maxProfitable=flow; }
                    }
                    var best=profitable??running??first;
                    if(best!=null && best!=routes[0])
                    {
                        if(!routes.Remove(best)) routes.RemoveAt(5);
                        routes.Insert(0,best);
                    }
                    var item=new JObject {["g"]=g,["dir"]=dir,["qty"]=qty,["short"]=shortages[g],["routes"]=new JArray(routes)};
                    if(side?["at"]!=null) item["at"]=side["at"];
                    result.Add(item);
                }
                return result;
            }

            JObject RouteReport(int g,string dir,double qty,JArray list,JToken q,JObject local,ref double? duties)
            {
                string id=(string)goods[g]["good"],partner=(string)q["partner"],block=(string)q["block"];
                string from=Place((string)q["src"]),to=Place((string)q["dst"]);
                bool imp=dir=="imp";
                string field=imp?"import":"export", duty=imp?"impDuty":"expDuty";
                var p=q["parts"];
                double pay=Num(q,"pay"), flow=Num(q,"flow"), turned=Num(q,"turned"), mine=Num(p,duty),
                    other=Num(p,imp?"expDuty":"impDuty"), gap=Num(q,"buyer")-Num(p,"src"), profit=pay+Num(p,"margin");
                // A paying route that no carrier serves, or whose carriers took better cargo.
                var missing=q["missing"] as JObject;
                bool closed=missing!=null && Num(missing,"room")<FlowPlanning.Minimum;
                string status=block!=null?"Blocked":flow>.01?profit<0?"Winding down":turned>flow*.25?"Freight full":"Running":
                    pay>=0?closed?"No transport":turned>.01?"Freight full":"Would pay":gap<=1e-6?"No price gap":gap<Num(p,"freight")?"Freight cost":
                    gap-Num(p,"freight")<mine+other-Num(p,"sub")?"Tariff":"Too thin";
                var actions=new JArray();
                void Add(string label,JObject order,string text,double? after=null)
                {
                    var a=(JObject)order.DeepClone();
                    a["label"]=label; a["catchText"]=text; a["profit"]=profit; a["after"]=after; a["upTo"]=flow<=.01;
                    double? weekly=after>=Num(p,"margin") ? after*(flow>.01?flow:qty) : null;
                    a["weekly"]=weekly;
                    actions.Add(a);
                    if(weekly>.005) recommended.Add(new JObject {["g"]=g,["from"]=from,["to"]=to,["action"]=a});
                }
                if(status=="Tariff")
                {
                    int level=(int)goods[g][field]["level"];
                    var rates=bands[field];
                    if(mine>=other && mine>0 && level>0 && !(bool)goods[g][field]["locked"] && (double)rates[3+level]>0)
                    {
                        int lv=level;
                        double cut;
                        do { lv--; cut=mine*(1-(double)rates[lv+3]/(double)rates[level+3]); } while(lv>0 && pay+cut<0);
                        duties??=list.Sum(r=>(string)r["block"]==null && Num(r,"flow")>.01?Num(r,"flow")*Num(r["parts"],duty):0);
                        double lost=cut/mine*duties.Value;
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
                        int match=-1;
                        for(int i=0;i<orders.Count;i++) if(Match(orders[i]))
                        {
                            if(match>=0) { match=-2; break; }
                            match=i;
                        }
                        if(match>=0) Add("Cancel "+block.Replace('_',' '),new JObject {["kind"]="override",["args"]=new JObject {["cancel"]=match}},
                            "This order will no longer protect the market.",profit);
                        else if(match==-2) Add("Review orders",new JObject {["kind"]="review"},"Multiple orders match this restriction. Check their scope before cancelling.");
                        else if(partner!=null) Add("Diplomacy",new JObject {["kind"]="diplomacy",["partner"]=partner},"Review restrictions with the other nation.");
                    }
                }
                if((status=="No transport" || status=="Freight full") && missing!=null)
                {
                    string type=(string)missing["build"],state=(string)missing["state"];
                    string text=((string)missing["service"] switch { "railfreight"=>"Rail freight","shipping"=>"Shipping",_=>"Haulage" })+
                        (closed?" is missing at ":" is full at ")+Place(state)+".";
                    int more=(int)missing["missing"]-1;
                    if(closed && more>0) text+=$" {more} more {(more==1?"stop":"stops")} on this route also {(more==1?"lacks":"lack")} carriers.";
                    if((bool)missing["mine"]) Add("Build "+((string)t.Find("buildings",type)?["name"]??type),BuildOrder(state,type),text);
                    else Add("",new JObject {["kind"]="note"},text+" That state is abroad.");
                }
                if(status=="Freight cost" && q["dear"] is JObject dear)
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
                var report=new JObject {["dir"]=dir,["partner"]=partner,["region"]=q["region"],["src"]=q["src"],["dst"]=q["dst"],["from"]=from,["to"]=to,["block"]=block,["flow"]=flow,["turned"]=turned,["missing"]=missing?.DeepClone(),
                    ["parts"]=p,["buyer"]=q["buyer"],["landed"]=q["landed"],["pay"]=pay,["status"]=status,["actions"]=actions};
                if((gap>1e-6 || status=="No price gap") && counts[status]!=null) counts[status]=(int)counts[status]+1;
                if(gap>1e-6 && flow<=.01 && status is "No transport" or "Freight full" or "Freight cost" or "Tariff" or "Blocked" &&
                    (!stopped.TryGetValue(g,out var known) || Num(known,"gain")<gap*qty))
                    stopped[g]=new JObject {["g"]=g,["report"]=report,["gain"]=gap*qty};
                return report;
            }

            JArray Moves()
            {
                var seen=new HashSet<string>();
                return new JArray(recommended.OrderByDescending(r=>Num(r["action"],"weekly")).Where(r=>{
                    var a=r["action"];
                    return seen.Add(new JArray(a["kind"],a["args"],a["partner"],a["index"]).ToString(Newtonsoft.Json.Formatting.None));
                }).Take(5));
            }
        }
    }
}
