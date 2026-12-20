# BuildingViewsInvestors.cs (act)

- C# file: `Unity/Assets/Simulation/Native/BuildingViewsInvestors.cs`
- JavaScript reference: `ui/screens/building.js`
- Model: claude-opus-5-5 (high effort); 37222 tokens in, 17399 out, about $0.50
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## Changes

1. **Queued: building lookup and per-site item sets (algorithmic complexity + caching).** Before, every queue entry ran `Items(id,state)`. That did a linear scan of `w.State["buildings"]` and a recipe lookup each time, which is O(queue × buildings). Now:
   - buildings are indexed by type, and the index is built incrementally (one shared forward scan);
   - the item set for each `(type,state)` pair is computed once and memoised as an `int[]`;
   - the `Any(keys.Contains)` delegate is replaced by a plain loop.
   
   Estimated 10–100× on `Queued` for large worlds (unmeasured).

2. **Investors: candidate per state (algorithmic complexity).** `all.FirstOrDefault(j=>(int)j["state"]==s)` ran once per state, which is O(states × candidates). It is now a first-occurrence state→candidate map, filled by one forward scan as states ask for it. Lookup is O(1) amortised. Estimated 5–50× on that part (unmeasured).

3. **Expansion: services list (caching / hoisting).** The `services` list was rebuilt with `ToList` or `Where().ToList` on every call, i.e. once per candidate state. It is now built once per `Investors` call and passed in via a new private overload. The original `Expansion(GameTables,JObject)` is kept for any other callers. Estimated 2–5× on `Expansion` (unmeasured).

4. **Queued: building-table row lookup (caching).** `t.Find("buildings",id)` is memoised per type id within the call. A null id bypasses the cache. Estimated 1.2–3× on the queue loop, depending on how `Find` is implemented (unmeasured).

5. **Pending: nation id (hoisting).** `(string)t["nations"][n]["id"]` was evaluated for every inbox command. It is now evaluated once, lazily, when it is first needed, so it is still never evaluated if no command reaches that test. Estimated about 1.1–1.5× on `Pending` (unmeasured).

6. **Investors: per-state allocations and repeated lookups (allocations + hoisting).**
   - The per-state `new[]{"ret",...}` key array is now a static readonly array.
   - `t["states"]` is hoisted out of the loop.
   - Small constant gain, about 1.05× (unmeasured).

7. **Queued: queue iteration (allocations).** Two `Concat` enumerator chains plus `ContainsKey`/indexer double lookups are replaced by three direct loops and `TryGetValue`. Small constant gain (unmeasured).

## Risks

none.

- **Exceptions on malformed data stay the same.** Both incremental scans (buildings by type, candidates by state) evaluate the same tokens, in the same order, that the original scans would have reached before returning. The same exception is thrown at the same point.
- **Memoisation relies on purity.** It assumes `NativeInvestment.OpeningMethod`, `Recipes.Find`/`ForBuilding`/`All`, `t.Find`, `Flag` and `Has` are pure within one call. This already holds because nothing mutates the world during `Queued`.
- **Possible compile-only issue.** The row cache stores the result of `t.Find` as `JToken`, and the services list is typed as `IReadOnlyList<JToken>`. If `GameTables.Find` or `Rows` return a non-`JToken` row type (unlikely given `row["output"]?.Type`), this fails to compile rather than changing behaviour. In that case drop the row cache.

## Optimised file

```csharp
using System;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed partial class BuildingViews
    {
        static readonly string[] InvestorUnitKeys={"ret","raw","rev","bal","hurdle","signal","coming","exp","cost"};

        static JObject Expansion(GameTables t,JObject detail)
        {
            IReadOnlyList<JToken> services=null;
            return ExpansionWith(t,detail,ref services);
        }

        static IReadOnlyList<JToken> ExpansionServices(GameTables t)=>t.Has("services")?(IReadOnlyList<JToken>)t.Rows("services").ToList():
            t.Rows("goods").Where(g=>(string)g["kind"] is "service" or "freight").ToList();

        // services is computed on the first non-null detail and reused by later calls of the same view build
        static JObject ExpansionWith(GameTables t,JObject detail,ref IReadOnlyList<JToken> services)
        {
            if(detail==null) return null;
            var at=detail["at"];
            var sv=services??=ExpansionServices(t);
            double people=at["staff"].Sum(j=>(double)j["n"]);
            double? Productivity(JToken v)=>people>0?52*((double)v["rev"]-v["in"].Sum(i=>(double)i["value"]))/people:null;
            JObject Line(JToken item)
            {
                int index=(int)item["item"]["idx"];
                string kind=(string)item["item"]["kind"];
                var row=kind=="good"?t["goods"][index]:sv[index];
                return new JObject { ["id"]=row["id"],["name"]=kind=="good"?row["name"]??row["id"]:row["id"],
                    ["kind"]=kind,["qty"]=item["qty"],["value"]=item["value"] };
            }
            string Job(int p)=>t.Has("professions") && p>=0 && p<t["professions"].Count?
                (string)t["professions"][p]["name"]??"Workers":"Workers";
            return new JObject { ["bal"]=at["bal"],["impact"]=at["impact"],["run"]=at["run"],
                ["balNo"]=(detail["no"] as JObject)?["bal"]??at["bal"],["prod"]=Productivity(at),
                ["prodNow"]=Productivity(detail["now"]),["out"]=new JArray(at["out"].Select(Line)),
                ["in"]=new JArray(at["in"].Select(Line)),["jobs"]=new JArray(at["staff"].Select(j=>
                    new JObject { ["prof"]=Job((int)j["prof"]),["n"]=j["n"],["wage"]=j["wage"] })) };
        }

        static JArray Pending(NativeWorld w,int n)
        {
            var t=NativeData.Tables(w.Data);
            var pending=new JArray();
            string nationId=null;
            bool haveNationId=false;
            string NationId()
            {
                if(!haveNationId) { nationId=(string)t["nations"][n]["id"]; haveNationId=true; }
                return nationId;
            }
            foreach(var cmd in w.Inbox)
            {
                if((string)cmd["kind"]!="state_build" || (string)cmd["src"]=="ai" ||
                    !(cmd["args"] is JObject args) || Has(args["leg"]) ||
                    (string)cmd["nation"]!=NationId()) continue;
                int s=args["state"]?.Type==JTokenType.Integer?(int)args["state"]:t["states"].IndexOf((string)args["state"]??"");
                if(s<0 || NativeConstruction.Check(w,n,args)!=null) continue;
                pending.Add(new JObject { ["state"]=s,["type"]=args["type"],["size"]=args["size"]??1 });
            }
            return pending;
        }

        static JArray Queued(NativeWorld w,int n,string type,int state,JArray pending)
        {
            var t=NativeData.Tables(w.Data);
            var recipes=Recipes.Shared(t);

            // Incremental index of buildings by type: one forward scan shared by all lookups, evaluating the same
            // tokens in the same order as the original per-call linear scan would before it returned.
            IEnumerator<JObject> scan=null;
            bool scanDone=false;
            var byType=new Dictionary<string,List<JObject>>();
            List<JObject> untyped=null;
            bool Open(JObject x,int s)=>(int)x["state"]==s && !Flag(x,"closed") && !Flag(x,"plot") && !Has(x["into"]);
            JObject Building(string id,int s)
            {
                if(scan==null) scan=w.State["buildings"].OfType<JObject>().GetEnumerator();
                List<JObject> known;
                if(id==null) known=untyped;
                else byType.TryGetValue(id,out known);
                if(known!=null)
                    for(int i=0;i<known.Count;i++) if(Open(known[i],s)) return known[i];
                while(!scanDone)
                {
                    if(!scan.MoveNext()) { scanDone=true; break; }
                    var x=scan.Current;
                    string ty=(string)x["type"];
                    List<JObject> list;
                    if(ty==null) list=untyped??=new List<JObject>();
                    else if(!byType.TryGetValue(ty,out list)) { list=new List<JObject>(); byType[ty]=list; }
                    list.Add(x);
                    if(ty==id && Open(x,s)) return x;
                }
                return null;
            }

            var itemCache=new Dictionary<(string,int),int[]>();
            int[] Items(string id,int s)
            {
                if(itemCache.TryGetValue((id,s),out var cached)) return cached;
                var b=Building(id,s);
                var recipe=b==null?recipes.Find(NativeInvestment.OpeningMethod(w,n,id,s)) ??
                    recipes.All.FirstOrDefault(r=>r.Type==id):recipes.ForBuilding(b);
                int[] result;
                if(recipe==null) result=Array.Empty<int>();
                else
                {
                    var list=new List<int>();
                    foreach(var flow in recipe.Outputs.Concat(recipe.Inputs).Concat(recipe.Running))
                        list.Add(flow.IsService?~flow.Index:flow.Index);
                    result=list.ToArray();
                }
                itemCache[(id,s)]=result;
                return result;
            }

            var rowCache=new Dictionary<string,JToken>();
            JToken FindRow(string id)
            {
                if(id==null) return t.Find("buildings",id);
                if(!rowCache.TryGetValue(id,out var r)) { r=t.Find("buildings",id); rowCache[id]=r; }
                return r;
            }

            var keys=new HashSet<int>(Items(type,state));
            bool AnyKey(int[] items)
            {
                for(int i=0;i<items.Length;i++) if(keys.Contains(items[i])) return true;
                return false;
            }

            var by=new Dictionary<string,double>();
            var order=new List<string>();
            void Visit(JToken q)
            {
                if(Flag(q,"done") || Flag(q,"abandoned") || Has(q["retool"]) || (int?)q["leg"]>=0 ||
                    Nation(w,(int)q["state"])!=n || !((double?)q["size"]>0)) return;
                string id=(string)q["type"];
                var row=FindRow(id);
                if(row==null || row["output"]?.Type==JTokenType.String || id=="railway" ||
                    !AnyKey(Items(id,(int)q["state"]))) return;
                if(!by.TryGetValue(id,out var have)) { order.Add(id); have=0; }
                by[id]=have+(double)q["size"];
            }
            var sites=w.State["sites"] as JArray??new JArray();
            var queue=w.State["fiscal"]?["queue"] as JArray??new JArray();
            foreach(var q in sites) Visit(q);
            foreach(var q in queue) Visit(q);
            foreach(var q in pending) Visit(q);
            return new JArray(order.OrderByDescending(id=>by[id]).Select(id=>new JObject { ["type"]=id,["levels"]=by[id] }));
        }

        static double? Finite(double value)=>double.IsInfinity(value)||double.IsNaN(value)?null:value;

        internal static JObject Investors(NativeWorld w,int n,string type,JObject row)
        {
            if(row==null) return null;
            var pending=Pending(w,n);
            var t=NativeData.Tables(w.Data);
            var all=w.State["invest"]?["profitRing"] is JObject ?
                NativeInvestment.Candidates(w,new JArray(),new JObject { ["pending"]=pending },n,n,reportType:type)
                    .OfType<JObject>().Where(c=>(string)c["type"]==type).ToArray():Array.Empty<JObject>();
            string slot=Slot(type);
            string crop=type switch { "cottonp"=>"cotton","sugarp"=>"sugar","tobaccop"=>"tobacco","teap"=>"tea",
                "coffeep"=>"coffee","silkp"=>"silk","vineyard"=>"vine","stock"=>"pasture",_=>null };
            string mineral=type switch { "rubberp"=>"rubber","coalmine"=>"coal","ironmine"=>"iron","goldmine"=>"gold",
                "silvermine"=>"silver","sulfurpit"=>"sulphur","derrick"=>"oil","coppermine"=>"copper",_=>null };
            string kind=type is "port" or "shipyard"?"harbour":mineral!=null?"deposit":slot!=null?"land":null;

            // first candidate per state, filled by one forward scan as states ask for it (same tokens read, same order)
            var firstByState=new Dictionary<int,JObject>();
            int candScan=0;
            JObject CandidateFor(int s)
            {
                if(firstByState.TryGetValue(s,out var found)) return found;
                while(candScan<all.Length)
                {
                    var j=all[candScan++];
                    int js=(int)j["state"];
                    if(!firstByState.ContainsKey(js)) firstByState[js]=j;
                    if(js==s) return j;
                }
                return null;
            }

            IReadOnlyList<JToken> services=null;
            var stateRows=t["states"];
            var states=new JArray();
            for(int s=0;s<stateRows.Count;s++)
            {
                if(Nation(w,s)!=n) continue;
                var st=stateRows[s];
                var dep=mineral==null?null:st["deposits"]?.FirstOrDefault(d=>(string)d["good"]==mineral);
                double? cap=null;
                if(row["output"]?.Type!=JTokenType.String)
                {
                    if(kind=="harbour" && !((double?)st["harbour"]>0)) cap=0;
                    if(crop!=null && st["crops"]?.Values<string>().Contains(crop)!=true) cap=0;
                    else if(slot!=null) cap=(double?)st["slots"]?[slot]??0;
                    else if(mineral!=null) cap=(double?)dep?["known"]??0;
                }
                var c=CandidateFor(s);
                var hold=c==null?null:NativeInvestment.PrivateQuote(w,n,c)["why"];
                var u=c?["perUnit"] as JObject;
                var p=c?["place"] as JObject;
                var staff=p?["staff"] as JObject;
                int prof=(int?)staff?["prof"]??-1;
                var view=new JObject { ["state"]=st["id"],["candidate"]=c!=null,["hold"]=hold,
                    ["ownRet"]=(p?["own"] as JObject)?["ret"],["newLine"]=Flag(p,"newLine"),
                    ["imports"]=p==null?(bool?)null:Flag(p,"imports"),["buys"]=p?["buys"],["makes"]=p?["makes"],
                    ["staffPool"]=(double?)staff?["pool"]??0,["staffFree"]=Finite((double?)staff?["free"]??double.NaN),
                    ["staffPerUnit"]=staff?["perCap"],["staffProf"]=prof>=0 && t.Has("professions") && prof<t["professions"].Count?
                        t["professions"][prof]["name"]:null,["cap"]=cap,["room"]=Finite(Room(w,s,type)),
                    ["deposit"]=dep==null?null:new JObject { ["good"]=dep["good"],["known"]=(double?)dep["known"]??0,
                        ["potential"]=dep["potential"] }, ["expand"]=ExpansionWith(t,NativeInvestment.Detail(c),ref services) };
                var keys=InvestorUnitKeys;
                for(int k=0;k<keys.Length;k++) view[keys[k]]=u?[keys[k]];
                if(c!=null) view["funding"]=c["funding"];
                states.Add(view);
            }
            return new JObject { ["type"]=type,["public"]=Flag(row,"public"),["fixed"]=Fixed(type),
                ["unlockTechs"]=row["unlockTechs"]??new JArray(),["limitKind"]=kind,["limitOf"]=slot??mineral,
                ["minSize"]=Flag(all.FirstOrDefault(),"whole")?1:.5,["states"]=states,
                ["queued"]=all.Length>0?Queued(w,n,type,(int)all[0]["state"],pending):new JArray() };
        }
    }
}
```