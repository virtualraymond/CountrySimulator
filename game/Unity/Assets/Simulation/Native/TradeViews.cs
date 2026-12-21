using System;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed partial class TradeViews
    {
        readonly ReportEvent.TradeHistory latest;
        readonly bool shared;

        public TradeViews() { latest=new ReportEvent.TradeHistory(); }

        // CampaignSession records progress before trade on every publication.
        // The two route panels use the same keys, order and retention window.
        public TradeViews(ProgressViews progress)
        {
            latest=progress.lastTrade;
            shared=true;
        }
        readonly Queue<JObject> finance = new Queue<JObject>();
        public void Record(NativeWorld w,int n,JObject scratch,JArray reasons)
        {
            if(reasons==null) return;
            IEnumerable<ReportEvent.Entry> Copies()
            {
                int index=0;
                foreach(JObject row in reasons)
                {
                    if((!shared && (string)row["kind"]=="trade") || (string)row["kind"]=="finance")
                        yield return new ReportEvent.Entry((JObject)row.DeepClone(),index);
                    index++;
                }
            }
            foreach(var reason in reasons.Annotation<ReportEvent.Journal>() ?? Copies())
            {
                if(reason.Kind=="finance")
                {
                    finance.Enqueue(reason.Record);
                    if(finance.Count>1000)finance.Dequeue();
                }
                if(!shared)latest.Remember(reason);
            }
        }
        public void Read(NativeWorld w,int n,string panel,JObject view)
        {
            if (panel == "trade" || panel == "trade-policy") view["trade"] = w.State["trade"] is JObject ? new Report(w,n,this).Build(panel=="trade-policy") : null;
        }

        sealed partial class Report
        {
            readonly TradeViews records;
            readonly NativeWorld w;
            readonly int n, width, week;
            readonly string nation;
            readonly GameTables t;
            readonly RouteCosts.Book book;
            readonly JObject trade, bloc, bands = new JObject();
            readonly JObject[] goods;
            readonly JArray orders;
            readonly double[] price;
            readonly int law;
            static readonly string[] Directions = { "import","export" };
            static double Num(JToken row,string field) => (double?)row?[field] ?? 0;
            bool Own(int s) => s >= 0 && book.Nation[s] == n;
            string Name(string table,int i) => (string)t[table][i]["name"] ?? (string)t[table][i]["id"];
            string Place(string id) => (string)t.Find("states",id)?["name"] ?? (string)t.Find("overseas_regions",id)?["name"] ?? id;
            string End(int s) => s < 0 ? t.Has("overseas_regions") && ~s < t["overseas_regions"].Count ?
                Name("overseas_regions",~s) : "Overseas" : Name("states",s);
            public Report(NativeWorld world,int player,TradeViews source)
            {
                records=source; w = world; n = player; t = NativeData.Tables(w.Data); book = NativeRoutes.Book(w);
                week = (int)w.State["week"]; nation = (string)t["nations"][n]["id"];
                width = t["goods"].Count; law = book.Law?[n] ?? 0;
                trade = (JObject)w.State["trade"]; orders = trade["overrides"] as JArray ?? new JArray();
                price = w.Column<double>(w.State["markets"]["price"]);
                if (book.Union?[n] >= 0 && w.State["diplo"]["blocs"] is JArray blocs)
                    bloc = (JObject)blocs.FirstOrDefault(b => (int)b["leader"] == book.Union[n]);
                goods = t.Rows("goods").Select(r => new JObject { ["good"]=r["id"],["imports"]=0,["exports"]=0,
                    ["internal"]=0,["count"]=0,["blocked"]=0,["exportValue"]=0,["importValue"]=0,["gap"]=0,["gapValue"]=0 }).ToArray();
                foreach (string dir in Directions)
                {
                    bool imp = dir == "import";
                    var duties = w.State["nations"][imp ? "dutyImp" : "dutyExp"] is JObject duty ? w.Column<double>(duty) : null;
                    var levels = imp ? book.ImportLevel : book.ExportLevel;
                    var stamp = w.State["nations"][imp ? "tariffImpWk" : "tariffExpWk"];
                    var times = stamp is JObject ? w.Column<int>(stamp) : null;
                    var rates = new JArray();
                    for (int level=-3;level<=3;level++)
                    {
                        double cap = level < 0 ? (imp && law == 1 ? .2 : .5) : law == 0 ? 0 : !imp && law == 1 ? .2 : .5;
                        rates.Add(cap * new[]{0,.25,.5,1}[Math.Abs(level)]);
                    }
                    bands[dir] = rates;
                    for (int g=0;g<width;g++)
                    {
                        int i = n*width+g, changed = times?[i] ?? -1000000;
                        bool recent = changed > -1000000 && week-changed < 13;
                        goods[g][dir] = new JObject { ["net"]=duties?[i]??0, ["level"]=levels?[i] ?? (law==0 ? 0 : 1),
                            ["locked"]=recent && week-changed>1, ["until"]=recent ? changed+13 : (int?)null,
                            ["undoUntil"]=recent && week-changed<=1 ? changed+1 : (int?)null };
                    }
                }
            }

            public JObject Build(bool policy)
            {
                var embargoes=(trade["exceptions"] as JArray ?? new JArray()).Where(x=>(string)x["nation"]==nation &&
                    (string)x["kind"]=="embargo").Select(x=>(string)x["good"]).Distinct().ToList();
                bool canCancel=true;
                int pending=0;
                foreach (var cmd in w.Inbox)
                {
                    string kind=(string)cmd["kind"];
                    if(kind=="override") canCancel=false;
                    if((string)cmd["nation"]!=nation) continue;
                    if(kind=="override") pending++;
                    var args=cmd["args"];
                    if(kind=="tariffException")
                    {
                        pending++;
                        string id=(string)args["good"];
                        if((string)args["kind"]!="embargo") embargoes.Remove(id);
                        else if(!embargoes.Contains(id)) embargoes.Add(id);
                    }
                    if(kind=="setTariffLevel")
                    {
                        pending++;
                        int g=t["goods"].IndexOf((string)args["good"] ?? "");
                        string dir=(string)args["dir"];
                        if(g>=0 && Directions.Contains(dir)) goods[g][dir]["pending"]=args["level"];
                    }
                }
                double Money(string key) => w.State["nations"][key] is JObject col ? w.Column<double>(col)[n] : 0;
                var native=trade["routes"]?.Annotation<TradeRows>();
                var legacy=native==null?NativeWorld.RouteView(trade["routes"]):null;
                int routeCount=native?.Count??legacy.Count;
                if(policy)
                {
                    // Tariffs sorts traded goods first on equal duty income.
                    var traded=new bool[width];
                    for(int i=0;i<routeCount;i++)
                    {
                        if(native!=null)
                        {
                            var r=native[i];
                            if(r.Avg>0 && string.IsNullOrEmpty(r.Blocked) && Own(r.Src)!=Own(r.Dst)) traded[r.Good]=true;
                        }
                        else
                        {
                            var r=legacy[i];
                            if(Num(r,"avg")>0 && string.IsNullOrEmpty((string)r["blocked"]) && Own((int)r["src"])!=Own((int)r["dst"]))
                                traded[(int)r["good"]]=true;
                        }
                    }
                    var services=new HashSet<string>((t.Has("services")?t.Rows("services"):
                        t.Rows("goods").Where((_,i)=>MarketOrder.ServiceSlot(t,i))).Select(r=>(string)r["id"]));
                    for(int g=0;g<width;g++)
                    {
                        goods[g]["service"]=services.Contains((string)goods[g]["good"]);
                        goods[g]["traded"]=traded[g];
                    }
                    return new JObject { ["policyOnly"]=true,["goods"]=new JArray(goods),["agreements"]=NativeDiplomacy.Agreements(w,n),
                        ["law"]=law,["bands"]=bands,["income"]=Money("tariffWeek"),["subsidy"]=Money("subsidyWeek"),
                        ["pending"]=pending,["embargoes"]=new JArray(embargoes) };
                }
                var partners = new Dictionary<string,JObject>();
                var perGood = goods.Select(_ => new Dictionary<string,JObject>()).ToArray();
                var live = new JArray();
                var pendingCargo=new Dictionary<string,double>();
                void Pending(string key,double quantity)
                {
                    if(key==null || !(quantity>0)) return;
                    pendingCargo.TryGetValue(key,out double q);
                    pendingCargo[key]=q+quantity;
                }
                if(trade["lots"] is JArray lots)
                    foreach(var lot in lots) Pending((string)lot["route"],Num(lot,"qty"));
                if(w.Dispatched!=null) foreach(var lot in w.Dispatched) Pending(lot.Route,lot.Quantity);
                int count=0, interrupted=0;
                for(int index=0;index<routeCount;index++)
                {
                    var route=native?[index];
                    var r=legacy?[index];
                    int src=route?.Src??(int)r["src"],dst=route?.Dst??(int)r["dst"],g=route?.Good??(int)r["good"];
                    bool from=Own(src),to=Own(dst);
                    bool blocked=!string.IsNullOrEmpty(route!=null?route.Blocked:(string)r["blocked"]);
                    pendingCargo.TryGetValue((route!=null?route.Key:(string)r["key"])??"",out double transit);
                    double arrived=route?.Arrived??Num(r,"arrived");
                    if((route?.Flow??Num(r,"flow"))>0 || transit>0 || arrived>0 || (route?.Waiting??Num(r,"waiting"))>0)
                    {
                        int owner=route?.Nation??(int)r["nation"];
                        var detail=Live((JObject)r,route,src,dst,g,owner,from||to||owner==n);
                        detail["delivered"]=arrived;
                        detail["legacyTransit"]=transit;
                        detail["blocked"]=blocked;
                        detail["waiting"]=route?.Waiting??Num(r,"waiting");
                        if(dst>=0 && trade["held"]!=null)
                        {
                            int cell=(owner*(int)w.State["dims"]["nStates"]+dst)*width+g;
                            detail["ownerDestinationStock"]=w.TradeValues(trade["held"])[cell];
                        }
                        live.Add(detail);
                    }
                    if (!from && !to) continue;
                    var row=goods[g];
                    double shipped=blocked?0:(route!=null?route.Avg??0:Num(r,"avg"));
                    string field=from && to ? "internal" : from ? "exports" : "imports";
                    row[field]=Num(row,field)+shipped;
                    if (from != to && shipped>0)
                    {
                        int s=from ? dst : src;
                        string key=s<0 ? "sea"+s : "nation"+book.Nation[s], side=from ? "exportValue" : "importValue";
                        string name=s<0 ? End(s) : (string)t["nations"][book.Nation[s]]["name"] ?? End(s);
                        string id=s<0?NativeRoutes.End(t,s):(string)t["nations"][book.Nation[s]]["id"];
                        string panel=s<0?"overseas":"diplomacy";
                        if(!perGood[g].TryGetValue(key,out var link))
                            perGood[g][key]=link=new JObject {["id"]=id,["panel"]=panel,["name"]=name,["imports"]=0,["exports"]=0,["value"]=0};
                        link[field]=Num(link,field)+shipped;
                        if (!partners.TryGetValue(key,out var partner))
                            partners[key]=partner=new JObject {["id"]=id,["panel"]=panel,["name"]=name,["exportValue"]=0,["importValue"]=0};
                        double value=shipped*price[(from ? src : dst)*width+g];
                        link["value"]=Num(link,"value")+value;
                        row[side]=Num(row,side)+value; partner[side]=Num(partner,side)+value;
                    }
                    count++; row["count"]=(int)row["count"]+1;
                    if (blocked) { interrupted++; row["blocked"]=(int)row["blocked"]+1; }
                }
                Catalogue(perGood,live);
                var desk=Desk();
                bool Barred(int m) => (int?)bloc?["principles"]?["market_unification"]>0 && bloc["members"].Values<int>().Contains(m);
                var active=new JArray();
                for(int i=0;i<orders.Count;i++) if((string)orders[i]["nation"]==nation)
                {
                    var row=(JObject)orders[i].DeepClone();
                    row["index"]=i; row["left"]=(int)row["until"]-week;
                    row["cost"]=(string)row["kind"]=="guarantee" ? records.finance.Reverse()
                        .Where(r=>(int?)r["week"]>=week-1 && (string)r["act"]=="guarantee" && (string)r["actor"]?["id"]==nation)
                        .Take(200).Where(r=>(string)row["good"]==null || (string)r["target"]?["id"]==(string)row["good"]).Sum(r=>Num(r,"amount")):(double?)null;
                    active.Add(row);
                }
                return new JObject { ["goods"]=new JArray(goods),["desk"]=desk,["live"]=live,["counts"]=counts,["agreements"]=NativeDiplomacy.Agreements(w,n),["moves"]=Moves(),["savings"]=Savings(),
                    ["railwayResearch"]=RailwayResearch(),
                    ["stopped"]=stopped,["law"]=law,["bands"]=bands,["partners"]=new JArray(partners.Values),
                    ["count"]=count,["interrupted"]=interrupted,["markets"]=Markets(),["weeks"]=26,["income"]=Money("tariffWeek"),
                    ["subsidy"]=Money("subsidyWeek"),["orders"]=active,["canCancel"]=canCancel,["pending"]=pending,
                    ["targets"]=new JArray(t.Rows("nations").Where((_,m)=>m!=n && !Barred(m)).Select(r=>r["id"])),
                    ["embargoes"]=new JArray(embargoes) };
            }

            JArray RailwayResearch()
            {
                var missing = new JArray();
                if (!t.Has("techs") || t["techs"].Count == 0 || !(w.State["nations"]["tech"] is JObject marker) ||
                    !(t.Find("buildings","railway")?["unlockTechs"] is JArray required)) return missing;
                var known = w.Column<byte>(marker);
                foreach (string id in required)
                {
                    int index = t["techs"].IndexOf(id);
                    if (index < 0 || known[n*t["techs"].Count+index] != 1) missing.Add(id);
                }
                return missing;
            }

            JArray Markets()
            {
                var result=new JArray();
                if(!((w.State["continent"] as JObject)?["overseas"] is JObject o) || !t.Has("overseas_regions")) return result;
                var par=book.Par?[n] ?? 1;
                if(par==0) par=1;
                var status=o["status"] is JObject col ? w.Column<sbyte>(col) : null;
                string[] labels={"normal","glut","thin","barter"};
                for(int r=0;r<t["overseas_regions"].Count;r++)
                {
                    var rows=new JArray();
                    for(int g=0;g<width;g++)
                    {
                        int i=r*width+g, side=book.OverseasSide[i];
                        if(side==0) continue;
                        var ring=w.Column<double>(o[side>0?"shipped":"bought"]);
                        double moved=0,normal=w.Column<double>(o["normal"])[i];
                        for(int j=0;j<52;j++) moved+=ring[i*52+j];
                        int code=status?[i] ?? 0;
                        rows.Add(new JObject { ["good"]=goods[g]["good"],["side"]=side>0?"Buys":"Sells",
                            ["price"]=book.OverseasPrice[i]/par,["normal"]=w.Column<double>(o["ref"])[i]/par,
                            ["share"]=normal>0?moved/normal:(double?)null,["status"]=(uint)code<labels.Length?labels[code]:"normal" });
                    }
                    result.Add(new JObject { ["name"]=Name("overseas_regions",r),["purse"]=w.Column<double>(o["purse"])[r]/par,["goods"]=rows });
                }
                return result;
            }
        }
    }
}
