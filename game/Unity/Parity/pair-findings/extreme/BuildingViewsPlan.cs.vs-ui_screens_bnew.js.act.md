# BuildingViewsPlan.cs (act)

- C# file: `Unity/Assets/Simulation/Native/BuildingViewsPlan.cs`
- JavaScript reference: `ui/screens/bnew.js`
- Model: claude-opus-5-5 (high effort); 9389 tokens in, 26432 out, about $0.57
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## Changes

Note on the reference: `bnew.js` is the UI page that only reads the construction queue. It does not implement `CompletePlan` or `Projects`. The current C# behaviour is therefore the reference, and every change below keeps it, including which exceptions are thrown.

1. **Per-state site scan replaced by a bucketed index** (algorithmic complexity, data layout). Before, `Projects` scanned every site once for each owned state, which is O(owned states × sites). Now sites are bucketed by state once, lazily on the first call, filtered by the plan's type, in original array order. Each state then visits only its own sites.
   - The index is rebuilt if the `sites` array reference or its count changes.
   - Each bucketed site has its `state` and `type` re-checked before use.
   - If building the index throws (malformed data), the code falls back to the original scan, so the same exception is raised at the same point.
   - Estimated ~10–50× on the project part of the plan for nations with many states (unmeasured).
2. **Per-state queue scan replaced by per-state sums** (algorithmic complexity, allocations). Before, `q["queued"]` ran a LINQ `Where`/`Sum` over the whole queue for every owned state. Now one pass builds per-state sums, adding in queue order starting from 0, so the floating-point results are identical.
   - `(string)id` is still evaluated only when a type-matching entry exists, as before.
   - Any exception while indexing (null or malformed queue) falls back to the original LINQ expression.
   - Estimated ~5–30× on that step (unmeasured).
3. **`builtByType` / `built` accumulation moved off JObject** (data layout, allocations). Before, each building did a JObject get and set, allocated a new JValue, and re-read `t["states"][s]["id"]`. Now the loop uses a `Dictionary` plus an insertion-order list and a per-state id cache. The JObject is built once at the end with the same property order and the same `0+levels` summation. Null keys still throw `ArgumentNullException` from a JObject, as before. Estimated ~2–4× on that loop (unmeasured).
4. **`Nation(w,s)==n` cached per state inside the eligible and built loops** (hot-path caching). Each cache is used only within one loop, where nothing else runs between calls. A fresh cache is used after `Investors`. States outside the table range are not cached. Estimated ~1.5–2× on those loops (unmeasured).
5. **LINQ and closures removed for eligible, active, materials and lead lookup** (allocations). Manual loops now handle `eligible`, the `active` nudges, the materials array and the grouped-lead search (previously `FirstOrDefault` with a lambda). Evaluation order, short-circuiting and sequential `Sum` semantics are unchanged. A null `buildings` collection still throws `ArgumentNullException("source")`. Estimated 1.1–1.5× (unmeasured).
6. **Invariant `t["states"]` hoisted, and `site["got"]` read once per site** (hoisting). Small gain (unmeasured).

The original `Projects(w,n,s,type,history,out building)` overload is kept unchanged in behaviour, in case other partial files call it.

## Risks

- **Change 1:** this assumes the helpers called between states (`Choice`, `Check`, `ProjectCost`, `Forecast`, `Cancellation`, `Shortages`, `LegSize`, `LinesOn`) do not reassign an existing site's `state` or `type`, or replace sites while keeping the array count. Sites moved away are caught by the re-check; sites moved *into* a state would be missed. Separately, if a helper mutated the `sites` array during iteration, the original throws "collection modified" and the new code would not.
- **Change 4:** this assumes `Nation(w,s)` is deterministic while nothing else runs, i.e. it is a pure read.
- **Changes 2, 3, 5, 6:** none.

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

        // Sites of one type bucketed by state index, in sites-array order. Built from pure reads only.
        sealed class PlanSiteIndex
        {
            public JArray Source;
            public int Count;
            public bool Failed;
            public List<JObject>[] ByState;
        }

        // Queue sizes of one type summed per state id, in queue order.
        sealed class PlanQueueIndex
        {
            public bool Failed;
            public bool Any;
            public readonly Dictionary<string,double> Sums=new Dictionary<string,double>();
            public bool HasNull;
            public double NullSum;

            public double Sum(JToken id)
            {
                if(!Any) return 0;
                string k=(string)id;
                if(k==null) return HasNull?NullSum:0;
                return Sums.TryGetValue(k,out var v)?v:0;
            }
        }

        static PlanSiteIndex IndexSites(JArray src,string type,int stateCount)
        {
            var ix=new PlanSiteIndex { Source=src,Count=src?.Count??0 };
            if(src==null) return ix;
            try
            {
                List<JObject>[] by=null;
                foreach(var tok in src)
                {
                    var site=(JObject)tok;
                    int st=(int)site["state"];
                    if((uint)st>=(uint)stateCount) continue;
                    if((string)site["type"]!=type) continue;
                    by??=new List<JObject>[stateCount];
                    (by[st]??=new List<JObject>()).Add(site);
                }
                ix.ByState=by;
            }
            catch(Exception) { ix.Failed=true; ix.ByState=null; }
            return ix;
        }

        static PlanQueueIndex IndexQueue(JToken queue,string type)
        {
            var ix=new PlanQueueIndex();
            if(queue==null) { ix.Failed=true; return ix; }
            try
            {
                foreach(var a in queue)
                {
                    if((string)a["type"]!=type) continue;
                    string st=(string)a["state"];
                    double sz=(double)a["size"];
                    ix.Any=true;
                    if(st==null) { ix.HasNull=true; ix.NullSum+=sz; }
                    else { ix.Sums.TryGetValue(st,out var cur); ix.Sums[st]=cur+sz; }
                }
            }
            catch(Exception) { ix.Failed=true; }
            return ix;
        }

        static bool Owned(NativeWorld w,int s,int n,sbyte[] cache)
        {
            if((uint)s>=(uint)cache.Length) return Nation(w,s)==n;
            sbyte c=cache[s];
            if(c==0) { c=Nation(w,s)==n?(sbyte)1:(sbyte)2; cache[s]=c; }
            return c==1;
        }

        static void ThrowNullKey()
        {
            // Same exception the JObject indexer raises for a null property name.
            var _=new JObject()[(string)null];
        }

        static JArray Projects(NativeWorld w,int n,int s,string type,ConstructionViews history,out double building)
        {
            bool rail=type=="railway" && NativeConstruction.LinesOn(w);
            return ScanSites(w,n,s,type,history,rail,out building);
        }

        static JArray ScanSites(NativeWorld w,int n,int s,string type,ConstructionViews history,bool rail,out double building)
        {
            var projects=new JArray();
            double total=0;
            foreach(JObject site in w.State["sites"] as JArray ?? new JArray())
            {
                if((int)site["state"]!=s || (string)site["type"]!=type) continue;
                AddSite(w,n,site,rail,projects,history,ref total);
            }
            building=total;
            return projects;
        }

        static JArray Projects(NativeWorld w,int n,int s,string type,ConstructionViews history,ref PlanSiteIndex index,int stateCount,out double building)
        {
            bool rail=type=="railway" && NativeConstruction.LinesOn(w);
            var src=w.State["sites"] as JArray;
            if(index==null || !ReferenceEquals(index.Source,src) || (src?.Count??0)!=index.Count) index=IndexSites(src,type,stateCount);
            if(index.Failed) return ScanSites(w,n,s,type,history,rail,out building);
            var projects=new JArray();
            double total=0;
            List<JObject> list=index.ByState!=null && (uint)s<(uint)index.ByState.Length?index.ByState[s]:null;
            if(list!=null)
            {
                for(int i=0;i<list.Count;i++)
                {
                    var site=list[i];
                    if((int)site["state"]!=s || (string)site["type"]!=type) continue;
                    AddSite(w,n,site,rail,projects,history,ref total);
                }
            }
            building=total;
            return projects;
        }

        static void AddSite(NativeWorld w,int n,JObject site,bool rail,JArray projects,ConstructionViews history,ref double building)
        {
            if(Flag(site,"done") || Flag(site,"abandoned")) return;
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
                foreach(var p in projects)
                {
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
            var mat=site["mat"] as JObject ?? new JObject();
            var got=site["got"];
            var materials=new JArray();
            foreach(var p in mat.Properties())
                materials.Add(new JObject { ["good"]=p.Name,["total"]=p.Value,["got"]=(double?)got?[p.Name]??0 });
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
            var stateTable=t["states"];
            int stateCount=stateTable.Count;
            PlanSiteIndex siteIndex=null;
            PlanQueueIndex queueIndex=null;
            for(int s=0;s<stateCount;s++) if(Nation(w,s)==n)
            {
                var id=stateTable[s]["id"];
                var q=row==null?new JObject { ["reason"]=f==null?"no_fiscal":"unknown_type",["cost"]=null,
                    ["weeks"]=null,["leg"]=null,["end"]=null,["materials"]=new JArray() }:ConstructionViews.Choice(w,n,s,row);
                q.Remove("room"); q.Remove("type");
                q["state"]=id;
                double crew=(double?)(row?["build"] as JObject)?["crewWeeks"]??(double?)row?["buildLabourWeeks"]??0;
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
                queueIndex??=IndexQueue(plan["queue"],type);
                q["queued"]=queueIndex.Failed
                    ?plan["queue"].Where(a=>(string)a["type"]==type && (string)a["state"]==(string)id).Sum(a=>(double)a["size"])
                    :queueIndex.Sum(id);
                q["projects"]=Projects(w,n,s,type,history,ref siteIndex,stateCount,out double building);
                q["building"]=building;
                q["outcome"]=null;
                states.Add(q);
            }
            var allBuildings=w.State["buildings"];
            if(allBuildings==null) throw new ArgumentNullException("source");
            var eligible=new List<JToken>();
            var ownedCache=new sbyte[stateCount];
            foreach(var b in allBuildings)
                if((string)b["type"]==type && !Flag(b,"closed") && Owned(w,(int)b["state"],n,ownedCache)) eligible.Add(b);
            var active=new JArray();
            foreach(var x in f?["nudges"] as JArray??new JArray())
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
            var builtCache=new sbyte[stateCount];
            var ids=new string[stateCount];
            var idKnown=new bool[stateCount];
            var typeOrder=new List<string>();
            var typeVals=new List<double>();
            var typeIdx=new Dictionary<string,int>();
            var builtSums=new Dictionary<string,double>();
            foreach(var b in w.State["buildings"])
            {
                int s=(int)b["state"];
                if(Has(b["into"]) || !Owned(w,s,n,builtCache)) continue;
                string kind=(string)b["type"];
                string id;
                if((uint)s<(uint)stateCount)
                {
                    if(!idKnown[s]) { ids[s]=(string)stateTable[s]["id"]; idKnown[s]=true; }
                    id=ids[s];
                }
                else id=(string)stateTable[s]["id"];
                double levels=(double?)b[Flag(b,"plot") || kind=="plots"?"built":"levels"]??0;
                if(kind==null) ThrowNullKey();
                if(typeIdx.TryGetValue(kind,out int k)) typeVals[k]=typeVals[k]+levels;
                else { typeIdx[kind]=typeOrder.Count; typeOrder.Add(kind); typeVals.Add(0d+levels); }
                if(kind==type)
                {
                    if(id==null) ThrowNullKey();
                    if(builtSums.TryGetValue(id,out var cur)) builtSums[id]=cur+levels;
                    else builtSums[id]=0d+levels;
                }
            }
            var byType=new JObject();
            for(int i=0;i<typeOrder.Count;i++) byType[typeOrder[i]]=typeVals[i];
            plan["builtByType"]=byType;
            foreach(var state in states)
            {
                string sk=(string)state["state"];
                if(sk==null) ThrowNullKey();
                state["built"]=builtSums.TryGetValue(sk,out var v)?v:0;
            }
        }
    }
}
```