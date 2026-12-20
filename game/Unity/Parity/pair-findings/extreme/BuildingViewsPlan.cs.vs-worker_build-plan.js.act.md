# BuildingViewsPlan.cs (act)

- C# file: `Unity/Assets/Simulation/Native/BuildingViewsPlan.cs`
- JavaScript reference: `worker/build-plan.js`
- Model: claude-opus-5-5 (high effort); 8605 tokens in, 22134 out, about $0.48
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## Changes

1. **Site bucketing by state** (algorithmic complexity, est. 5–30× on the projects part for nations with many states; unmeasured). The old code scanned all `sites` and cast every `site["state"]` once per owned state, which is O(states × sites). Now the first `Projects` call does the same full scan in the same order, with the same casts, filters and processing, and records each site in a per-state bucket. Later states only visit their own bucket. The original `Projects` signature is kept and forwards to the new path with no index.
2. **Queue pre-filter** (hoisting and repeated casts, est. 2–5× on the `queued` sums; unmeasured). `plan["queue"]` used to be fully cast-filtered per state by `type` through a LINQ `Where`/`Sum` closure. Now it is filtered once on the first state, and that state's sum is built in the same pass in the original per-entry order. Later states compare cached strings only. The sum is still a sequential `0.0 + …` in queue order.
3. **No LINQ, closures or enumerators in the per-site path** (allocations, est. 1.3–2× per site; unmeasured):
   - `projects.FirstOrDefault(lambda)` is now an index loop with the same order and short-circuit.
   - `Properties().Select(...)` with `new JArray(IEnumerable)` is now a direct `First`/`Next` walk with `Add`.
   - `site["got"]` is looked up once per site instead of once per material.
4. **Built-by-type tallies in dictionaries** (data layout, est. 1.5–3× on that loop; unmeasured). Accumulation now uses `Dictionary<string,double>` plus first-seen key order, instead of a JObject get/set and `JValue` allocation per building. The JObject is emitted once with the same key order and values.
5. **No LINQ for `eligible`, `active` and `weekly`** (allocations, small; unmeasured). These are manual loops. Evaluation order, JArray cloning of parented tokens, the sequential double sum, and the `ArgumentNullException` on a null source are all unchanged.
6. **Invariant hoists** (hot-path, small; unmeasured):
   - `t["states"]` is read once.
   - `crew` is computed lazily once, on the first owned state, so a nation with no states still never evaluates it.
   - `(string)id` is still only evaluated when the original would evaluate it.

## Risks

- **Site bucketing** assumes that `Choice`, `Check`, `Cancellation`, `Forecast`, `Shortages` and `LegSize` do not reassign an existing site's `state` between states. The bucket is rebuilt by a full original-order rescan whenever the `sites` array reference or its count changes. The remaining difference is narrow: if one of those calls added sites during a bucketed (non-first) state, the original would throw "collection modified" and the new code would not. This is believed never to happen in read-only plan code.
- **Not done:** merging the `eligible` and `builtByType` building scans into one pass. That would move exceptions and side effects ahead of `Investors(...)`, so it was left out.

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
        readonly ConstructionViews history;
        readonly bool local;
        public BuildingViews(ConstructionViews construction=null)
        {
            history=construction??new ConstructionViews();
            local=construction==null;
        }

        public void Record(NativeWorld w,int n,JObject scratch,JArray reasons)
        {
            if(local) history.Record(w,n,scratch,reasons);
        }

        // Per-state buckets of w.State["sites"], filled during the first full (original-order) scan.
        sealed class PlanSiteIndex
        {
            JArray source;
            int count=-1;
            bool ready;
            readonly Dictionary<int,List<JObject>> byState=new Dictionary<int,List<JObject>>();

            public bool Valid(JArray sites)=>ready && ReferenceEquals(sites,source) && (sites?.Count??0)==count;
            public void Begin() { ready=false; byState.Clear(); }
            public void Add(int state,JObject site)
            {
                if(!byState.TryGetValue(state,out var list)) { list=new List<JObject>(); byState[state]=list; }
                list.Add(site);
            }
            public void End(JArray sites) { source=sites; count=sites?.Count??0; ready=true; }
            public List<JObject> Get(int s)=>byState.TryGetValue(s,out var list)?list:null;
        }

        static JArray Projects(NativeWorld w,int n,int s,string type,ConstructionViews history,out double building)
            =>ProjectsIndexed(w,n,s,type,history,null,out building);

        static JArray ProjectsIndexed(NativeWorld w,int n,int s,string type,ConstructionViews history,PlanSiteIndex index,out double building)
        {
            bool rail=type=="railway" && NativeConstruction.LinesOn(w);
            var projects=new JArray();
            double total=0;
            var sites=w.State["sites"] as JArray;
            if(index!=null && index.Valid(sites))
            {
                var list=index.Get(s);
                if(list!=null)
                {
                    for(int i=0;i<list.Count;i++)
                    {
                        var site=list[i];
                        if((string)site["type"]!=type || Flag(site,"done") || Flag(site,"abandoned")) continue;
                        AddPlanSite(w,n,site,rail,history,projects,ref total);
                    }
                }
            }
            else
            {
                index?.Begin();
                if(sites!=null)
                {
                    foreach(JObject site in sites)
                    {
                        int st=(int)site["state"];
                        index?.Add(st,site);
                        if(st!=s || (string)site["type"]!=type || Flag(site,"done") || Flag(site,"abandoned")) continue;
                        AddPlanSite(w,n,site,rail,history,projects,ref total);
                    }
                }
                index?.End(sites);
            }
            building=total;
            return projects;
        }

        static void AddPlanSite(NativeWorld w,int n,JObject site,bool rail,ConstructionViews history,JArray projects,ref double building)
        {
            bool gov=(int?)site["ownerType"]==4 && (string)site["purpose"]=="state";
            bool priority=Flag(site,"priority");
            int leg=(int?)site["leg"]??-1;
            double size=(double)site["size"];
            bool group=gov && !Has(site["retool"]) && leg<0 && size==1 && !((double?)site["sizeAll"]>1);
            var cancel=ConstructionViews.Cancellation(w,n,site);
            building+=size/(rail && leg>=0?NativeConstruction.LegSize(w,leg):1);
            JToken lead=null;
            if(group)
            {
                for(int i=0;i<projects.Count;i++)
                {
                    var p=projects[i];
                    if(p["levels"]!=null && (bool)p["priority"]==priority) { lead=p; break; }
                }
            }
            if(lead!=null)
            {
                lead["levels"]=(int)lead["levels"]+1;
                if(cancel!=null) { cancel["levels"]=lead["levels"]; lead["cancel"]=cancel; }
                return;
            }
            var project=history.Forecast(site);
            if(group) { project["levels"]=1; project["priority"]=priority; }
            project["cancel"]=cancel;
            project["shortages"]=ConstructionViews.Shortages(w,site);
            project["public"]=gov;
            project["stalled"]=Flag(site,"stall");
            if(site["stuck"]!=null) project["stuck"]=site["stuck"];
            project["limit"]=52;
            double weeks=(double?)site["crewWeeks"]??0;
            project["work"]=weeks>0?(double?)site["workDone"]/weeks:null;
            project["cp"]=weeks>0?new JObject { ["bought"]=(double?)site["cpLast"]??0,["own"]=(double?)site["ownLast"]??0 }:null;
            var materials=new JArray();
            if(site["mat"] is JObject mat)
            {
                var got=site["got"];
                for(JToken c=mat.First;c!=null;c=c.Next)
                {
                    var p=(JProperty)c;
                    materials.Add(new JObject { ["good"]=p.Name,["total"]=p.Value,["got"]=(double?)got?[p.Name]??0 });
                }
            }
            project["materials"]=materials;
            projects.Add(project);
        }

        static void CompletePlan(NativeWorld world,int n,string type,int size,JObject plan,BuildingViews reader)
        {
            // Rail checks can upgrade a legacy rail cache. Keep inspection isolated.
            var w=NativeInvestment.ReportFork(world);
            var t=NativeData.Tables(w.Data);
            var row=t.Find("buildings",type);
            var history=reader?.history??new ConstructionViews();
            var states=new JArray();
            var f=w.State["fiscal"] as JObject;
            var stateRows=t["states"];
            double? crewCache=null;
            List<KeyValuePair<string,JToken>> queueOfType=null;
            var siteIndex=new PlanSiteIndex();
            for(int s=0;s<stateRows.Count;s++) if(Nation(w,s)==n)
            {
                var id=stateRows[s]["id"];
                var q=row==null?new JObject { ["reason"]=f==null?"no_fiscal":"unknown_type",["cost"]=null,
                    ["weeks"]=null,["leg"]=null,["end"]=null,["materials"]=new JArray() }:ConstructionViews.Choice(w,n,s,row);
                q.Remove("room"); q.Remove("type");
                q["state"]=id;
                if(crewCache==null) crewCache=(double?)(row?["build"] as JObject)?["crewWeeks"]??(double?)row?["buildLabourWeeks"]??0;
                double crew=crewCache.Value;
                if(crew<=0 || size<=0) { q["cost"]=null; q["materials"]=new JArray(); }
                if(crew<=0) q["weeks"]=null;
                if(size!=1 && row!=null)
                {
                    q["reason"]=f==null?"no_fiscal":NativeConstruction.Check(w,n,new JObject { ["type"]=type,["state"]=id,["size"]=size });
                    if(Has(q["cost"]))
                    {
                        double scale=Has(q["leg"])?NativeConstruction.LegSize(w,(int)q["leg"]):1;
                        q["cost"]=NativeInvestment.ProjectCost(w,type,s,size*scale);
                        foreach(var m in q["materials"]) m["qty"]=(double)m["qty"]*size;
                    }
                }
                double queued=0;
                string sid=null;
                bool sidReady=false;
                if(queueOfType==null)
                {
                    var src=plan["queue"];
                    if(src==null) throw new ArgumentNullException("source");
                    queueOfType=new List<KeyValuePair<string,JToken>>();
                    foreach(var a in src)
                    {
                        if((string)a["type"]!=type) continue;
                        string st=(string)a["state"];
                        queueOfType.Add(new KeyValuePair<string,JToken>(st,a));
                        if(!sidReady) { sid=(string)id; sidReady=true; }
                        if(st==sid) queued+=(double)a["size"];
                    }
                }
                else if(queueOfType.Count>0)
                {
                    sid=(string)id;
                    for(int i=0;i<queueOfType.Count;i++)
                    {
                        var e=queueOfType[i];
                        if(e.Key==sid) queued+=(double)e.Value["size"];
                    }
                }
                q["queued"]=queued;
                q["projects"]=ProjectsIndexed(w,n,s,type,history,siteIndex,out double building);
                q["building"]=building;
                q["outcome"]=null;
                states.Add(q);
            }
            var buildings=w.State["buildings"];
            if(buildings==null) throw new ArgumentNullException("source");
            var eligible=new List<JToken>();
            foreach(var b in buildings)
                if((string)b["type"]==type && !Flag(b,"closed") && Nation(w,(int)b["state"])==n) eligible.Add(b);
            var active=new JArray();
            if(f?["nudges"] is JArray nudges)
                foreach(var x in nudges)
                    if((int)x["nation"]==n && (string)x["kind"]=="licence") active.Add(x);
            if(f!=null && Subsidies(w,n).Values<string>().Contains(type)) active.Add(new JObject { ["kind"]="subsidy",["type"]=type });
            plan["states"]=states;
            plan["week"]=w.State["week"];
            plan["type"]=type;
            plan["size"]=size;
            var effects=new JArray();
            string key=type=="port"?"portCost":type is "wagonyard" or "railway"?"carrierCost":null;
            if(key!=null) foreach(var e in Effects(w,n,key)) effects.Add(e.text);
            foreach(var e in Effects(w,n,"buildSpeed")) effects.Add(e.text);
            plan["principles"]=effects;
            double weekly=0;
            for(int i=0;i<eligible.Count;i++)
                weekly+=-Math.Min(0,WeeklyAccount.Optional(eligible[i]["acct"],WeeklyAccount.Field.Profit)??0);
            plan["subsidy"]=new JObject { ["reason"]=f==null?"no_fiscal":row==null?"unknown_type":null,["active"]=active,
                ["eligible"]=eligible.Count,["weekly"]=weekly };
            plan["receipt"]=null;
            plan["investors"]=Investors(w,n,type,row);
            if(reader==null) return;
            var byTypeSum=new Dictionary<string,double>();
            var byTypeOrder=new List<string>();
            var built=new Dictionary<string,double>();
            foreach(var b in w.State["buildings"])
            {
                int s=(int)b["state"];
                if(Has(b["into"]) || Nation(w,s)!=n) continue;
                string kind=(string)b["type"],id=(string)stateRows[s]["id"];
                double levels=(double?)b[Flag(b,"plot") || kind=="plots"?"built":"levels"]??0;
                if(byTypeSum.TryGetValue(kind,out double cur)) byTypeSum[kind]=cur+levels;
                else { byTypeSum.Add(kind,0+levels); byTypeOrder.Add(kind); }
                if(kind==type)
                {
                    if(built.TryGetValue(id,out double had)) built[id]=had+levels;
                    else built.Add(id,0+levels);
                }
            }
            var byType=new JObject();
            for(int i=0;i<byTypeOrder.Count;i++) byType[byTypeOrder[i]]=byTypeSum[byTypeOrder[i]];
            plan["builtByType"]=byType;
            foreach(var state in states) state["built"]=built.TryGetValue((string)state["state"],out double v)?v:0;
        }
    }
}
```