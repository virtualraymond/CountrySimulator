# TradeViewsDesk.cs (act)

- C# file: `Unity/Assets/Simulation/Native/TradeViewsDesk.cs`
- JavaScript reference: `ui/screens/tradedesk.js`
- Model: claude-opus-5-5 (high effort); 23539 tokens in, 27831 out, about $0.65
- Prompt: extreme performance, ranked by estimated speedup
- Result: candidate not applied and not parity-checked.

---

## Changes

Ranked from largest to smallest expected gain. All speedups are estimates and **unmeasured**.

1. **Market aggregation in `Desk`: loop interchange and hoisting** (data layout / hot path). The old code looped goods on the outside and states on the inside, reading `s*width+g` with a stride and calling `Own(s)` `width × states` times. The new code builds the owned-state list once, then walks each owned state's row contiguously into per-good accumulator arrays. Each accumulator still adds states in ascending order, so every sum is bit-identical. Expected: ~3–10× for that phase on large good/state counts.
2. **Tariff `lost` sum cached per quote list** (algorithmic). `list.Sum(...)` ran once for every Tariff quote, which is O(q²) per good. It is now computed once per (list, duty) while `Desk` processes that good, with the same sequential summation order. Expected: up to ~q× on goods with many tariff-bound quotes; ~1× otherwise.
3. **Best-route selection without LINQ** (allocations / algorithmic). `Where().OrderByDescending().ToList()`, two `FirstOrDefault` calls and `List.Remove` are replaced by one linear scan. It keeps the highest flow and the earliest index on ties, which is exactly what the stable sort produced, then uses `RemoveAt`/`Insert`. Expected: ~2–4× on that step; removes a sort and several allocations per good.
4. **Ranking of asks** (allocations). The `SelectMany`/`Where`/`OrderByDescending`/`ThenBy`/`Take` chain is replaced by an index sort per direction. The comparison is worth descending, then culture name, then original index, which reproduces LINQ's stable order. Name keys are computed once per element in the same order LINQ computed them. The culture comparer is created lazily once and cached. Expected: ~1.5–3× on ranking (small phase).
5. **Order matching in `RouteReport`** (allocations). `Enumerable.Range().Where(lambda).ToArray()` becomes a counting loop that keeps the first match. It still evaluates every order. Expected: small, removes a closure and an array per blocked quote.
6. **`Moves()` sort** (allocations). The LINQ chain becomes a keyed index sort with an index tie-break, then a lazy dedupe that stops at 5. Dedupe keys are built exactly as before. Expected: small.
7. **`Producers()` site counting and needs check** (allocations). `GroupBy`/`ToDictionary` becomes a counting dictionary that still throws on a null type after the full scan. `needs.All(Known)` becomes a short-circuiting loop, and `t.Has("techs")` is checked once. Expected: ~2× on that small phase.
8. **Services set, `margin` reuse, single `services.Contains` per good, single freight read** (hot-path micro-cleanups). Evaluation order is the same, and `freight` is still only read when the status chain reaches it. Expected: small.

## Risks

- **Changes 1, 4, 7 and 8** assume `Own`, `Name`, `Num` and `t.Has` are pure (no side effects, stable results during one `Desk` call). They are called fewer times or earlier than before; results are identical if that holds.
- **Change 1** relies on IEEE double arithmetic being identical whether values sit in locals or array reads. That holds on x64/SSE. Legacy x87 Mono could in theory differ in extended precision.
- **Change 2**: the cache is only used for the list `Desk` is currently processing, and is cleared per good. Other callers of `RouteReport` always recompute. Quote lists are not mutated during a good's processing, since `report["parts"]` and the other assignments clone parented tokens.
- **Change 7**: with a missing `buildings` token or a null building type, the code throws the same exception type (`ArgumentNullException`), but it may now come after a different failing cast.
- **Known divergences from the JS reference, left unchanged** because fixing them would alter current C# results:
  - The `counts` keys and labels differ from the JS (and so does the saved shape).
  - The tariff level search differs from `tariffFix`.
  - Quotes are not pre-sorted by pay.
  - The `stopped` list takes the first 10 routes rather than the 10 with the widest gap.
  - Order matching rules differ from the JS.

  Aligning these would need coordinated changes to consumers in other files.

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
            readonly List<JObject> recommended = new List<JObject>();
            readonly JObject counts=new JObject {["Freight"]=0,["Tariff"]=0,["Blocked"]=0,["No price gap"]=0};
            readonly JArray stopped = new JArray();

            readonly Dictionary<(string state,string type),JObject> quotesBySite = new Dictionary<(string,string),JObject>();
            NativeWorld planning;

            // Per-good cache of the tariff "lost income" sum: only valid for the quote list Desk is processing now.
            JArray deskLostScope;
            JArray deskLostList;
            string deskLostDuty;
            double deskLostSum;

            static StringComparer deskNameOrder;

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
                var all=w.State["buildings"];
                if(all==null) throw new ArgumentNullException("source");
                var sites=new Dictionary<string,int>();
                bool nullType=false;
                foreach(var b in all)
                {
                    if(!Own((int)b["state"])) continue;
                    string key=(string)b["type"];
                    if(key==null){ nullType=true; continue; }
                    sites.TryGetValue(key,out int c);
                    sites[key]=c+1;
                }
                if(nullType) throw new ArgumentNullException("key");
                int Count(string type) => sites.TryGetValue(type,out int count)?count:0;
                var tech=w.State["nations"]["tech"] is JObject marker ? w.Column<byte>(marker) : null;
                bool Known(JToken token)
                {
                    int i=token.Type==JTokenType.Integer?(int)token:t["techs"].IndexOf((string)token);
                    return tech!=null && i>=0 && i<t["techs"].Count && tech[n*t["techs"].Count+i]==1;
                }
                bool AllKnown(JArray needs)
                {
                    foreach(var token in needs) if(!Known(token)) return false;
                    return true;
                }
                bool hasTechs=t.Has("techs");
                foreach(string table in new[]{"methods","methodsteps"})
                    foreach(var row in t.Rows(table))
                    {
                        string type=(string)row["building"];
                        if(string.IsNullOrEmpty(type)) continue;
                        if(row["principle"] is JObject rule && ((int?)bloc?["principles"]?[(string)rule["group"]]??0)<(int)rule["level"]) continue;
                        if(hasTechs && ((bool?)row["openTech"]==true ||
                           ((bool?)row["start"]!=true && row["needs"] is JArray needs && !AllKnown(needs)))) continue;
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
                var services=new HashSet<string>();
                if(t.Has("services"))
                {
                    foreach(var r in t.Rows("services")) services.Add((string)r["id"]);
                }
                else
                {
                    int slot=0;
                    foreach(var r in t.Rows("goods"))
                    {
                        if(MarketOrder.ServiceSlot(t,slot)) services.Add((string)r["id"]);
                        slot++;
                    }
                }
                var market=w.State["markets"];
                var supply=w.Column<double>(market["supply"]); var demand=w.Column<double>(market["demand"]);
                var fill=w.Column<double>(market["fill"]); var band=w.Column<sbyte>(market["band"]);
                int capital=t["states"].IndexOf((string)t["nations"][n]["capital"]??"");
                int home=Own(capital)?capital:Array.IndexOf(book.Nation,n);

                int stateCount=book.Nation.Length;
                var owned=new List<int>(stateCount);
                for(int s=0;s<stateCount;s++) if(Own(s)) owned.Add(s);

                var shortages=new bool[width];
                var suppliedSum=new double[width];
                var totalSum=new double[width];
                var unfilledSum=new double[width];
                var gapSum=new double[width];
                var valueSum=new double[width];
                var pr=price;
                int wd=width;
                for(int o=0;o<owned.Count;o++)
                {
                    int rowStart=owned[o]*wd;
                    for(int g=0;g<wd;g++)
                    {
                        int i=rowStart+g;
                        double sup=supply[i], dem=demand[i];
                        suppliedSum[g]+=sup; totalSum[g]+=dem; unfilledSum[g]+=dem*Math.Max(0,1-fill[i]);
                        if(band[i]==1) shortages[g]=true;
                        gapSum[g]+=sup-dem; valueSum[g]+=(sup-dem)*pr[i];
                    }
                }

                var ask=new List<(int g,string dir,double qty,double worth)>();
                for(int g=0;g<wd;g++)
                {
                    var gd=goods[g];
                    gd["gap"]=gapSum[g]; gd["gapValue"]=valueSum[g];
                    bool service=services.Contains((string)gd["good"]);
                    gd["service"]=service;
                    double total=totalSum[g];
                    double gap=suppliedSum[g]-total;
                    if(home<0 || service) continue;
                    double tolerance=Math.Max(.5,.02*total);
                    bool need=shortages[g] || gap < -tolerance;
                    double qty=need?Math.Max(-gap,unfilledSum[g]):gap;
                    if(qty>(need?.05:tolerance)) ask.Add((g,need?"imp":"exp",qty,qty*pr[home*wd+g]));
                }
                var result=new JArray();
                if(ask.Count==0) return result;
                var names=deskNameOrder??=StringComparer.Create(CultureInfo.GetCultureInfo("en-US"),false);
                var ranked=new List<(int g,string dir,double qty,double worth)>();
                void Rank(string dir)
                {
                    var idx=new List<int>();
                    for(int k=0;k<ask.Count;k++) if(ask[k].dir==dir) idx.Add(k);
                    if(idx.Count==0) return;
                    var nm=new string[idx.Count];
                    var worth=new double[idx.Count];
                    var order=new int[idx.Count];
                    for(int k=0;k<idx.Count;k++){ worth[k]=ask[idx[k]].worth; order[k]=k; }
                    for(int k=0;k<idx.Count;k++) nm[k]=Name("goods",ask[idx[k]].g);
                    Array.Sort(order,(x,y)=>
                    {
                        int c=-worth[x].CompareTo(worth[y]);
                        if(c!=0) return c;
                        c=names.Compare(nm[x],nm[y]);
                        return c!=0?c:x.CompareTo(y);
                    });
                    for(int k=0;k<order.Length && k<20;k++) ranked.Add(ask[idx[order[k]]]);
                }
                Rank("imp");
                Rank("exp");
                var wanted=new JArray();
                for(int k=0;k<ranked.Count;k++) wanted.Add(goods[ranked[k].g]["good"]);
                var quotes=NativeRoutes.TradeDesk(w,n,wanted).ToDictionary(x=>(string)x["good"]);
                var makers=Producers();
                for(int k=0;k<ranked.Count;k++)
                {
                    var (g,dir,qty,_)=ranked[k];
                    string id=(string)goods[g]["good"];
                    quotes.TryGetValue(id,out var entry);
                    var side=entry?[dir];
                    var list=side?["quotes"] as JArray ?? new JArray();
                    JObject local=null;
                    if(dir=="imp" && side!=null && makers.TryGetValue(id,out string maker)) local=BuildOrder((string)side["at"],maker);
                    deskLostScope=list; deskLostList=null; deskLostDuty=null;
                    var routes=new List<JObject>(list.Count);
                    foreach(var q in list)
                    {
                        var report=RouteReport(g,dir,qty,list,q,local);
                        routes.Add(report);
                    }
                    deskLostScope=null; deskLostList=null; deskLostDuty=null;

                    int payIdx=-1,runIdx=-1,openIdx=-1;
                    double payFlow=0,runFlow=0;
                    for(int r=0;r<routes.Count;r++)
                    {
                        var rep=routes[r];
                        if((string)rep["block"]!=null) continue;
                        if(openIdx<0) openIdx=r;
                        double f=Num(rep,"flow");
                        if(!(f>.01)) continue;
                        if(runIdx<0 || f>runFlow){ runIdx=r; runFlow=f; }
                        if((payIdx<0 || f>payFlow) && Num(rep,"pay")+Num(rep["parts"],"margin")>=0){ payIdx=r; payFlow=f; }
                    }
                    int bestIdx=payIdx>=0?payIdx:runIdx>=0?runIdx:openIdx;
                    if(bestIdx>0)
                    {
                        var best=routes[bestIdx];
                        routes.RemoveAt(bestIdx);
                        routes.Insert(0,best);
                    }
                    var shown=new JArray();
                    int lim=Math.Min(6,routes.Count);
                    for(int r=0;r<lim;r++) shown.Add(routes[r]);
                    var item=new JObject {["g"]=g,["dir"]=dir,["qty"]=qty,["short"]=shortages[g],["routes"]=shown};
                    if(side?["at"]!=null) item["at"]=side["at"];
                    result.Add(item);
                }
                return result;
            }

            JObject RouteReport(int g,string dir,double qty,JArray list,JToken q,JObject local)
            {
                string id=(string)goods[g]["good"],partner=(string)q["partner"],block=(string)q["block"];
                string from=Place((string)q["src"]),to=Place((string)q["dst"]);
                bool imp=dir=="imp";
                string field=imp?"import":"export", duty=imp?"impDuty":"expDuty";
                var p=q["parts"];
                double pay=Num(q,"pay"), flow=Num(q,"flow"), waiting=Num(q,"waiting"), mine=Num(p,duty),
                    other=Num(p,imp?"expDuty":"impDuty"), gap=Num(q,"buyer")-Num(p,"src"), margin=Num(p,"margin"), profit=pay+margin;
                string status;
                if(block!=null) status="Blocked";
                else if(flow>.01) status=profit<0?"Winding down":waiting>flow*.25?"Goods wait":"Running";
                else if(pay>=0) status="Would pay";
                else if(gap<=1e-6) status="No price gap";
                else
                {
                    double freight=Num(p,"freight");
                    status=gap<freight?"Freight":gap-freight<mine+other-Num(p,"sub")?"Tariff":"Too thin";
                }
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
                    int level=(int)goods[g][field]["level"];
                    var rates=bands[field];
                    if(mine>=other && mine>0 && level>0 && !(bool)goods[g][field]["locked"] && (double)rates[3+level]>0)
                    {
                        int lv=level;
                        double cut;
                        do { lv--; cut=mine*(1-(double)rates[lv+3]/(double)rates[level+3]); } while(lv>0 && pay+cut<0);
                        double running;
                        if(list!=null && ReferenceEquals(list,deskLostScope) && ReferenceEquals(list,deskLostList) && deskLostDuty==duty)
                            running=deskLostSum;
                        else
                        {
                            running=0;
                            foreach(var r in list)
                                running+=(string)r["block"]==null && Num(r,"flow")>.01?Num(r,"flow")*Num(r["parts"],duty):0;
                            if(list!=null && ReferenceEquals(list,deskLostScope)){ deskLostList=list; deskLostDuty=duty; deskLostSum=running; }
                        }
                        double lost=cut/mine*running;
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
                        int matchCount=0, firstMatch=-1;
                        for(int i=0;i<orders.Count;i++)
                            if(Match(orders[i])) { if(matchCount==0) firstMatch=i; matchCount++; }
                        if(matchCount==1) Add("Cancel "+block.Replace('_',' '),new JObject {["kind"]="override",["args"]=new JObject {["cancel"]=firstMatch}},
                            "This order will no longer protect the market.",profit);
                        else if(matchCount>1) Add("Review orders",new JObject {["kind"]="review"},"Multiple orders match this restriction. Check their scope before cancelling.");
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
                if(gap>1e-6 && counts[status]!=null) counts[status]=(int)counts[status]+1;
                if(stopped.Count<10 && gap>1e-6 && (status=="Freight" || status=="Tariff" || status=="Blocked"))
                    stopped.Add(new JObject {["g"]=g,["report"]=report,["gain"]=gap*qty});
                return report;
            }

            JArray Moves()
            {
                int count=recommended.Count;
                var keys=new double[count];
                var order=new int[count];
                for(int i=0;i<count;i++){ keys[i]=Num(recommended[i]["action"],"weekly"); order[i]=i; }
                if(count>1)
                    Array.Sort(order,(x,y)=>
                    {
                        int c=-keys[x].CompareTo(keys[y]);
                        return c!=0?c:x.CompareTo(y);
                    });
                var seen=new HashSet<string>();
                var result=new JArray();
                for(int k=0;k<count && result.Count<5;k++)
                {
                    var r=recommended[order[k]];
                    var a=r["action"];
                    if(seen.Add(new JArray(a["kind"],a["args"],a["partner"],a["index"]).ToString(Newtonsoft.Json.Formatting.None)))
                        result.Add(r);
                }
                return result;
            }
        }
    }
}
```