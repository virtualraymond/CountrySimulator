# ExplanationViewsWalkLevers.cs (act)

- C# file: `Unity/Assets/Simulation/Native/ExplanationViewsWalkLevers.cs`
- JavaScript reference: `worker/why-walks.js`
- Model: claude-opus-5-5 (high effort); 19476 tokens in, 22541 out, about $0.53
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## 1. Changes

Ranked by expected gain. All speedups are estimates and have not been measured.

1. **`WalkMaker` memo** (area: caching / algorithmic complexity).
   - Before: every call rebuilt the answer by walking every building row. For each row it allocated a `JObject`, called `Recipes.ForBuilding` and allocated a LINQ delegate.
   - After: the answer for each good is kept in a static `ConditionalWeakTable` keyed on the `t["buildings"]["rows"]` token. A change in row count clears it.
   - A miss runs the original loop in the original order. If that loop throws, nothing is cached, so the same exception happens again on the next call.
   - Expected: 50–500× per call after the first call for a good; this function is used by both `FedActions` and `WalkBuild`.
2. **Levers and commands built without reflection** (area: allocations / data layout).
   - Before: `JObject.FromObject` on anonymous types ran the reflection-based serializer for every lever and every command.
   - After: the `JObject`s are built directly, with properties in the same order and the same token types:
     - null string → `JValue.CreateNull()`;
     - `int` → Integer;
     - `double` → Float;
     - `bool` → Boolean.
   - This fast path is only used when `JsonConvert.DefaultSettings == null`. Otherwise it falls back to the original `FromObject` code. `FromObject` only honours global settings in that case, so the output is identical either way.
   - The original `WalkLever` and `WalkCommand` are kept unchanged for other partial files.
   - Expected: 10–30× per lever construction.
3. **`FedActions`: `drawn` collected once** (area: repeated scans / allocations). Before, the lazy `OfType<JObject>()` sequence was re-enumerated by up to three `Any` calls, each with a closure delegate. Now it is copied into a `List<JObject>` once and scanned with plain loops. The `cmd`/`args` lookup is no longer repeated per comparison. Expected: 2–3× on that part.
4. **`WalkActions` loops** (area: hot-path restructuring / allocations).
   - The nation id (`Row("nations",me)["id"]`) used to be looked up for every candidate. It is now looked up once, the first time it is needed. Evaluation order is unchanged: `o["nation"]` is read before `Row` is first called.
   - `Any`, `OfType` and the delegate wrappers are replaced with loops.
   - `w["markets"]` is read once instead of twice.
   - Expected: 1.5–3× on this method, excluding `WalkBuild` and `RouteView`.
5. **`WalkBuild` / `WalkFreight`: LINQ removed** (area: allocations).
   - `FirstOrDefault` with lambdas and the `new[]{s,src}` array are replaced with loops.
   - The two passes in `WalkFreight` keep their order (first state `s`, then `src`).
   - A null `needs` still throws `ArgumentNullException("source")`, as `FirstOrDefault` did.
   - Expected: about 1.1× (minor); the call to `TransportViews.Read` dominates.
6. **`WorksLever`: `WalkPct(jobless)` computed once** instead of twice (area: hoisting). Expected: negligible, about 1.05×.

## 2. Risks

- **`WalkMaker` memo:**
  - It assumes building rows and recipes are not changed in place without the rows token or its count changing.
  - On a cache hit, `Recipes.Shared(NativeData.Tables(t))` is no longer called, so any side effect it has is skipped.
  - If the game edits table rows in place at runtime (for example through mod hot-reload), cached answers could be stale.
- **Lever and command objects:** `cmd` objects in levers made in this file are now attached directly rather than copied by the serializer. Every `cmd` passed this way is freshly created and never modified afterwards, so the content is identical. Calls to `WalkLever` from other partial files still go through the original, unchanged path.
- **`WalkPct` hoisting:** this assumes `WalkPct` is pure (a formatting helper).
- **Possible larger changes, not made because they could change results or need other files:**
  - The JavaScript caches build plans (`planOf`) and the bottleneck overlay per week. Caching `BuildingViews.Plan` and `TransportViews.Read` per `w["week"]` would be a large gain. It would return stale data if the world changes during a week, and it needs a week accessor and invalidation hooks in other files.
  - The existing C# differs from the JavaScript in some details: `WalkMine(dst)` instead of `isRegionEnd`, and how `Match` checks the nation. These are kept as they are, not "fixed".

## 3. Optimised file

```csharp
using System;
using System.Collections.Generic;
using System.Linq;
using System.Globalization;
using System.Runtime.CompilerServices;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed partial class ExplanationViews
    {
        // ---------------------------------------------------------------- original builders (kept unchanged for other partial files)

        static JObject WalkLever(string kind,string label,JObject cmd,string state,string good=null,string cost="free",
            string time="next week",string side="",string note=null,string type=null,double size=0)
        {
            var x=JObject.FromObject(new {kind,label,cmd,state,good,cost,time,side,note});
            if(type!=null) x["type"]=type;
            if(size!=0) x["size"]=size;
            return x;
        }

        bool WalkMine(int s) => me>=0 && Get(w["states"],"nation",s,-1)==me;
        static JObject WalkCommand(string kind,object args) => JObject.FromObject(new {kind,args});

        // ---------------------------------------------------------------- reflection-free builders (identical tokens when no global serializer settings)

        static bool WalkPlainJson => JsonConvert.DefaultSettings==null;
        static JValue WalkStr(string v) => v==null ? JValue.CreateNull() : new JValue(v);

        // cmd must be freshly built and not mutated afterwards (true for every caller in this file).
        static JObject WalkLeverOwned(string kind,string label,JObject cmd,string state,string good=null,string cost="free",
            string time="next week",string side="",string note=null,string type=null,double size=0)
        {
            if(!WalkPlainJson) return WalkLever(kind,label,cmd,state,good,cost,time,side,note,type,size);
            var x=new JObject
            {
                {"kind",WalkStr(kind)},
                {"label",WalkStr(label)},
                {"cmd",(JToken)cmd??JValue.CreateNull()},
                {"state",WalkStr(state)},
                {"good",WalkStr(good)},
                {"cost",WalkStr(cost)},
                {"time",WalkStr(time)},
                {"side",WalkStr(side)},
                {"note",WalkStr(note)}
            };
            if(type!=null) x["type"]=type;
            if(size!=0) x["size"]=size;
            return x;
        }

        static JObject WalkCmdObj(string kind,JObject args) => new JObject{{"kind",WalkStr(kind)},{"args",args}};

        static JObject WalkOverrideCmd(string kind,string state,string good) => WalkPlainJson
            ? WalkCmdObj("override",new JObject{{"kind",WalkStr(kind)},{"state",WalkStr(state)},{"good",WalkStr(good)},{"weeks",new JValue(26L)}})
            : WalkCommand("override",new {kind,state,good,weeks=26});

        static JObject WalkBuildCmd(string type,string state) => WalkPlainJson
            ? WalkCmdObj("state_build",new JObject{{"type",WalkStr(type)},{"state",WalkStr(state)},{"size",new JValue(1L)}})
            : WalkCommand("state_build",new {type,state,size=1});

        static JObject WalkBuildCmd(string type,string state,double size) => WalkPlainJson
            ? WalkCmdObj("state_build",new JObject{{"type",WalkStr(type)},{"state",WalkStr(state)},{"size",new JValue(size)}})
            : WalkCommand("state_build",new {type,state,size});

        static JObject WalkStoreCmd(string state,string good,double qtyWeek) => WalkPlainJson
            ? WalkCmdObj("set_store_order",new JObject{{"state",WalkStr(state)},{"good",WalkStr(good)},{"qtyWeek",new JValue(qtyWeek)}})
            : WalkCommand("set_store_order",new {state,good,qtyWeek});

        static JObject WalkWorksCmd() => WalkPlainJson
            ? WalkCmdObj("set_works",new JObject{{"on",new JValue(true)}})
            : WalkCommand("set_works",new {on=true});

        // ---------------------------------------------------------------- levers

        JObject WorksLever(int s)
        {
            if(!WalkMine(s) || !(w["fiscal"] is JObject f) || Get(f,"works",me)!=0) return null;
            var h=w["households"];
            double jobless=Get(h,"jobless",s)/Math.Max(1e-9,Get(h,"labour",s));
            if(!(jobless>.07)) return null;
            var cmd=WalkWorksCmd();
            string state=WalkState(s);
            string pct=WalkPct(jobless);
            return WalkLeverOwned("works","Start the works programme",cmd,state,
                cost:"wages for the jobless come from the Works line of the budget",
                time:"up to a month: the programme is switched at month end",side:$"the treasury pays {pct} of workers' wages",
                note:$"{pct} of workers have no job");
        }

        JObject LawsLever(int s,string label) => !WalkMine(s)?null:WalkLeverOwned("laws",label,null,WalkState(s),
            cost:"-",time:"months: a law change needs a campaign",side:"changes the law for every state of the nation");

        // ---------------------------------------------------------------- maker of a good (memoised per building-rows token)

        sealed class WalkMakerMemo
        {
            public int Count=int.MinValue;
            public readonly Dictionary<int,string> ByGood=new Dictionary<int,string>();
        }
        static readonly ConditionalWeakTable<JToken,WalkMakerMemo> walkMakerMemos=new ConditionalWeakTable<JToken,WalkMakerMemo>();

        static bool WalkMakes(Recipe.Flow x,int g) => !x.IsService && x.Index==g && x.PerCapacity>0;

        string WalkMaker(int g)
        {
            var rows=t["buildings"]?["rows"];
            if(rows==null) return WalkMakerScan(g);   // original path (and original exception)
            var memo=walkMakerMemos.GetOrCreateValue(rows);
            int n=rows is JArray ra ? ra.Count : -1;
            lock(memo)
            {
                if(memo.Count!=n){ memo.ByGood.Clear(); memo.Count=n; }
                if(memo.ByGood.TryGetValue(g,out var hit)) return hit;
            }
            string found=WalkMakerScan(g);
            lock(memo)
            {
                if(memo.Count==n) memo.ByGood[g]=found;
            }
            return found;
        }

        string WalkMakerScan(int g)
        {
            var recipes=Recipes.Shared(NativeData.Tables(t));
            string any=null;
            foreach(var row in t["buildings"]["rows"])
            {
                string type=(string)row["id"];
                var outputs=recipes.ForBuilding(new JObject {["type"]=type}).Outputs;
                if(outputs.Length>0 && WalkMakes(outputs[0],g)) return type;
                if(any==null)
                {
                    for(int k=0;k<outputs.Length;k++)
                        if(WalkMakes(outputs[k],g)){ any=type; break; }
                }
            }
            return any;
        }

        // The fed drawer offers these actions even when no shortage was detected.
        // Suppress choices already shown by the worker's explanation trail.
        partial void FedActions(string state,JObject view)
        {
            int g=DrawerStaple(),s=WhyIndex("states",state);
            var actions=new JArray();
            view["entryActs"]=actions;
            if(g<0 || s<0 || !WalkMine(s)) return;
            var drawn=new List<JObject>();
            if(view["trail"]?["acts"] is JArray trailActs)
                foreach(var a in trailActs)
                    if(a is JObject ao) drawn.Add(ao);
            string good=WalkGood(g),name=WhyName("goods",good),place=WhyState(s);
            void Offer(string kind,string label,string tip)
            {
                for(int i=0;i<drawn.Count;i++)
                {
                    var x=drawn[i];
                    var cmdObj=x["cmd"] as JObject;
                    if((string)cmdObj?["kind"]!="override") continue;
                    var args=cmdObj["args"];
                    if((string)args["kind"]==kind && (string)args["state"]==state && (string)args["good"]==good) return;
                }
                actions.Add(WalkLeverOwned(kind,label,WalkOverrideCmd(kind,state,good),
                    state,good,cost:"",time:"",note:tip));
            }
            Offer("guarantee",$"Guarantee supply of {name} here",$"Guarantee {name} supply in {place} for 26 weeks");
            Offer("export_ban",$"Ban {name} export from {place}",$"Ban {name} exports from {place} for 26 weeks");
            string type=WalkMaker(g);
            if(type==null) return;
            for(int i=0;i<drawn.Count;i++)
            {
                var x=drawn[i];
                if((string)x["kind"]=="build" && (string)x["type"]==type && (string)x["state"]==state) return;
            }
            string maker=WhyName("buildings",type);
            actions.Add(WalkLeverOwned("build","Build "+maker,WalkBuildCmd(type,state),
                state,cost:"",time:"",note:$"Build one level of {maker} in {place}",type:type,size:1));
        }

        JObject WalkBuild(int s,int g)
        {
            string type=WalkMaker(g),state=WalkState(s);
            if(type==null) return null;
            var plan=BuildingViews.Plan(world,me,type,1);
            JToken q=null;
            var planStates=plan["states"];
            if(planStates!=null)
            {
                foreach(var x in planStates)
                    if((string)x["state"]==state && (string)x["reason"]==null){ q=x; break; }
            }
            if(q==null || Math.Floor(BuildingViews.Room(world,s,type)+1e-9)<1) return null;
            string price=Math.Floor(((double?)q["cost"]??0)+.5).ToString("N0",CultureInfo.InvariantCulture);
            return WalkLeverOwned("build",$"Build 1 {WhyName("buildings",type)} in {WhyState(s)}",WalkBuildCmd(type,state),
                state,cost:$"£{price} from the Government Construction budget",time:$"about {(string)q["weeks"]??"?"} weeks to build",
                side:"the new levels need workers and inputs, and run costs a week",type:type,size:1);
        }

        IEnumerable<JObject> WalkRoutes(int s,int g) => (NativeWorld.RouteView(w["trade"]?["routes"],good:g,state:s) as JArray??new JArray()).OfType<JObject>();

        JArray WalkActions(int s,int g,bool glut)
        {
            var acts=new JArray();
            if(!WalkMine(s) || g<0) return acts;
            string state=WalkState(s),good=WalkGood(g),name=WhyName("goods",good),place=WhyState(s);
            string nid=null;
            bool nidDone=false;
            bool Match(JToken o)
            {
                if((string)o["state"]!=state || (string)o["good"]!=good) return false;
                string nation=(string)o["nation"];
                if(!nidDone){ nid=(string)Row("nations",me)["id"]; nidDone=true; }
                return nation==nid;
            }
            if(glut)
            {
                int i=WalkCell(s,g);
                var markets=w["markets"];
                double qtyWeek=Math.Floor(Get(markets,"supply",i)-Get(markets,"demand",i));
                if(qtyWeek>=1)
                {
                    bool ordered=false;
                    if(w["nations"]["storeOrders"] is JArray orders)
                        foreach(var o in orders)
                            if(Match(o)){ ordered=true; break; }
                    if(!ordered)
                        acts.Add(WalkLeverOwned("store",$"Buy the {name} surplus into the treasury store in {place} ({qtyWeek} a week)",
                            WalkStoreCmd(state,good,qtyWeek),state,good,cost:"the treasury pays the going price for the surplus",
                            side:"the treasury holds the stock; it can stop the order any time",size:qtyWeek));
                }
                return acts;
            }
            var build=WalkBuild(s,g);
            if(build!=null) acts.Add(build);
            bool Has(string kind)
            {
                if(!(w["trade"]?["overrides"] is JArray ov)) return false;
                foreach(var x in ov)
                    if(Match(x) && (string)x["kind"]==kind) return true;
                return false;
            }
            if(!Has("guarantee"))
                acts.Add(WalkLeverOwned("guarantee",$"Guarantee {name} supply in {place}",WalkOverrideCmd("guarantee",state,good),state,good,
                    "the treasury pays the gap between the cost of landed goods and the price here (Food guarantee line)",
                    "a few weeks: the route steps up a quarter a week",$"draws {name} from your other states that have a surplus, so it can starve them"));
            double leaving=0;
            if(NativeWorld.RouteView(w["trade"]?["routes"],good:g,state:s) is JArray routes)
            {
                foreach(var tok in routes)
                {
                    if(!(tok is JObject r)) continue;
                    if((int)r["src"]==s && (int)r["good"]==g && (double?)r["flow"]>0 && !WalkFlag(r["blocked"]) && !WalkMine((int)r["dst"]))
                        leaving+=(double)r["flow"];
                }
            }
            if(leaving>0 && !Has("export_ban"))
                acts.Add(WalkLeverOwned("export_ban",$"Ban {name} export from {place} ({WalkNumber(leaving)} a week leaves)",
                    WalkOverrideCmd("export_ban",state,good),state,good,side:$"{name} makers' income in {place} falls",size:leaving));
            return acts;
        }

        static JToken WalkFirstNeed(JToken needs,int end)
        {
            foreach(var row in needs)
                if((int)row["s"]==end && (double)row["levels"]>0) return row;
            return null;
        }

        JObject WalkFreight(int s,int src)
        {
            var view=new JObject();
            new TransportViews().Read(world,me,"ui/freight",view);
            var needs=view["needs"];
            if(needs==null) throw new ArgumentNullException("source");
            var x=WalkFirstNeed(needs,s) ?? WalkFirstNeed(needs,src);
            if(x==null) return null;
            string state=(string)x["state"],type=(string)x["build"];
            double size=(double)x["levels"];
            return WalkLeverOwned("build",$"Build {size} {x["buildName"]} in {x["name"]}",WalkBuildCmd(type,state,size),
                state,cost:"Government Construction budget",time:"months to build",
                side:"the carriers need workers; the leg stays crowded until it opens",
                note:$"freight turns {WalkNumber((double)x["goods"])} goods a week away",type:type,size:size);
        }
    }
}
```