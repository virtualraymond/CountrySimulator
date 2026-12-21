# NativeAiSchedule.cs (act)

- C# file: `Unity/Assets/Simulation/Native/NativeAiSchedule.cs`
- JavaScript reference: `core/ai/index.js`
- Model: claude-opus-5-5 (high effort); 10423 tokens in, 9156 out, about $0.22
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## 1. Changes

The scheduler already runs in linear time: the JS `later.some(...)` scan was already replaced by a hash set in the C# version. There is no order-of-magnitude gain available inside this file. The real cost is in the desk delegates, `Value(...)` and the JToken-backed columns, which all live in other files. The gains below are constant-factor savings on scheduler overhead only. All estimates are unmeasured.

1. **Deferred index is now a per-nation bitmask (data layout / hashing).** `HashSet<(int,string)>` hashed and compared a string on every calendar job and every deferral. It is replaced by `ushort[] mask` indexed by nation, with one bit per known desk id. Unknown desk keys never entered the set, because they return at `cost<0` first, so they map to id -1 and are never "contained". Estimate: about 3–10x faster on the dedupe check and deferral insert, and one fewer hash-set allocation and resize per week (unmeasured).
2. **Desk key is resolved to an integer once per job (hot-path restructuring).** The key used to be string-switched twice per job, once for the cost and once for the run. It is now switched once; the cost and run steps branch on that integer. The original string is still passed to `politicalCost` and `political`. Estimate: about 1.5–2x on per-job dispatch overhead (unmeasured).
3. **Lead-change loop hoisting (hoist invariants).** Each change used to make four `w.Column<…>(a[…])` lookups, two `Scalar.Integer(s["week"])` conversions and an `s["alerts"]` lookup with cast.
   - The columns and the alerts array are now fetched lazily, at exactly the point where the first change first used them, so first-call and error ordering is unchanged. They are reused afterwards.
   - The week is converted once. That conversion is evaluated in the same position it had as the first argument to `DeskCalendar.Build`.
   - Estimate: about 2–4x on the lead-change loop (unmeasured).
4. **Week integer reused for `leadSince` (avoid repeated conversion).** This is the same pure conversion of the same unchanged token, so the stored value is identical. Estimate: minor (unmeasured).

Left out on purpose:
- Hoisting `a["autoBudget"]` / `a["autoBuild"]` out of the `Auto` lambdas. `DeskCalendar.Build` might evaluate its callbacks lazily, interleaved with desk runs that could replace those tokens.
- Caching `lead["dials"]` and `lead["index"]`. `D(n)` is called lazily after desks have run.

## 2. Risks

- **Change 3 assumes `NativeWorld.Column<T>(JToken)` returns a `T[]` that is the live, stable backing array.** This is strongly implied by `flags.Length`, `flags[n]` being captured in a lambda, and by writes through the returned value persisting. If `Column<T>` returns a different type, the hoisted locals need that type instead. No behavioural change is expected.
- **Changes 1 and 2: none.** Unknown or null desk keys still call `D(n)` before returning, exactly as before. Queued jobs still bypass the index. Deferral order and `JobQueue` contents are identical.

## 3. Optimised file

```csharp
using System;
using System.Linq;
using System.Collections.Generic;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeAi
    {
        public delegate int TreasuryDeskRun(NativeWorld w,JArray reasons,JObject scratch,int n,JObject d,string mode);
        public delegate int PoliticsDeskRun(NativeWorld w,JArray reasons,JObject scratch,int n,string desk,JObject d);
        public delegate int WorksDeskRun(NativeWorld w,JArray reasons,JObject scratch,int n,JObject d);
        public delegate void AutoDeskRun(NativeWorld w,JArray reasons,JObject scratch,int n,JObject d);

        // Never mutate a queue after publication. Save exports and legacy
        // delegate runs retain the original JSON shape and occurrence order.
        internal sealed class JobQueue : List<(int Nation,string Desk,JToken Original)>
        {
            internal JArray Export()
            {
                var jobs=new JArray();
                foreach(var job in this)
                    jobs.Add(job.Original??new JObject { ["n"]=job.Nation,["desk"]=job.Desk });
                return jobs;
            }
        }

        internal static void Schedule(NativeWorld w,JArray reasons,JObject scratch,TreasuryDeskRun treasury,
            PoliticsDeskRun politicalCost,PoliticsDeskRun political,WorksDeskRun worksCost,WorksDeskRun works,AutoDeskRun auto)
        {
            var s=w.State;
            if(!(s["ai"] is JObject a)) return;
            scratch.RemoveAnnotations<HostIndex>();
            var lead=Setup(w);
            Records(w);
            var flags=w.Column<byte>(a["isAI"]);
            var nations=w.Data["nations"]["rows"];
            bool Auto(JToken flag,int i)=>flag is JArray list ? Scalar.Integer(list[i])!=0 : Value(w,flag,i)!=0;
            int week=Scalar.Integer(s["week"]);
            var plan=DeskCalendar.Build(week,flags.Length,n=>flags[n]!=0,
                n=>Scalar.OptionalFlag(nations[n]["playable"])==false,
                n=>Auto(a["autoBudget"],n),
                n=>Auto(a["autoBuild"],n));
            sbyte[] leadPrevCol=null,leadCol=null;
            int[] leadSinceCol=null;
            JArray alerts=null;
            foreach(var change in lead["changes"])
            {
                int n=Scalar.Integer(change["n"]);
                var prevCol=leadPrevCol??=w.Column<sbyte>(a["leadPrev"]);
                var curCol=leadCol??=w.Column<sbyte>(a["lead"]);
                prevCol[n]=curCol[n];
                curCol[n]=unchecked((sbyte)Scalar.Integer(change["group"]));
                (leadSinceCol??=w.Column<int>(a["leadSince"]))[n]=week;
                var alert=new JObject { ["week"]=s["week"] };
                foreach(var field in ((JObject)change["alert"]).Properties()) alert.Add(field.Name,field.Value);
                (alerts??=(JArray)s["alerts"]).Add(alert);
            }
            var cache=new JObject[flags.Length];
            // The live desks read these settings. Keep an independent copy
            // for callers that supply their own delegates in standalone checks.
            JObject D(int n)
            {
                if(cache[n]!=null)return cache[n];
                var dial=(JObject)lead["dials"][Scalar.Integer(lead["index"][n])];
                return cache[n]=w.LiveAccounts ? dial : (JObject)dial.DeepClone();
            }
            // Desk ids: 0 treasury, 1 central, 2 trade_watch, 3 trade_review, 4 works,
            // 5 crisis, 6 cabinet, 7 blocs, 8 movements, 9 nationalize; -1 unknown.
            static int DeskId(string key)=>key switch
            {
                "treasury"=>0,
                "central"=>1,
                "trade_watch"=>2,
                "trade_review"=>3,
                "works"=>4,
                "crisis"=>5,
                "cabinet"=>6,
                "blocs"=>7,
                "movements"=>8,
                "nationalize"=>9,
                _=>-1
            };
            int units=0;
            var later=new JobQueue();
            // Per-nation bitmask of desks deferred this week (replaces a (nation,desk) hash set).
            var deferredMask=new ushort[flags.Length];
            const int limit=DeskCalendar.Plan.Limit;
            void Job(int n,string key,bool queued,JToken original=null)
            {
                if(n<0 || n>=flags.Length || flags[n]==0) return;
                int id=DeskId(key);
                if(!queued && id>=0 && (deferredMask[n]&(1<<id))!=0)return;
                var d=D(n);
                if(id<0) return;
                int cost;
                if(id<=2) cost=1;
                else if(id==3) cost=ReviewCost(w,n,d);
                else if(id==4) cost=worksCost(w,reasons,scratch,n,d);
                else cost=politicalCost(w,reasons,scratch,n,key,d);
                if(cost<0) return;
                if((queued && later.Count>0) || units+cost>limit)
                {
                    // Preserve every queued occurrence and its original order.
                    // Only new calendar jobs are checked against the index.
                    deferredMask[n]|=(ushort)(1<<id);
                    later.Add((n,key,original));
                    return;
                }
                switch(id)
                {
                    case 0: units+=treasury(w,reasons,scratch,n,d,"normal"); break;
                    case 1: units+=Central(w,reasons,n,d); break;
                    case 2: units+=Trade(w,reasons,scratch,n,d,true); break;
                    case 3: units+=Trade(w,reasons,scratch,n,d,false); break;
                    case 4: units+=works(w,reasons,scratch,n,d); break;
                    default: units+=political(w,reasons,scratch,n,key,d); break;
                }
            }
            var queue=a["deferred"];
            a["deferred"]=new JArray();
            if(queue.Annotation<JobQueue>() is JobQueue prior)
                foreach(var job in prior)Job(job.Nation,job.Desk,true,job.Original);
            else foreach(var job in queue)
                Job(Scalar.Integer(job["n"]),Scalar.Text(job["desk"]),true,job);
            foreach(var job in plan.Jobs)Job(job.Nation,job.Desk,false);
            foreach(int n in plan.Unclaimed)
            {
                units+=treasury(w,reasons,scratch,n,D(n),"unclaimed");
                units+=political(w,reasons,scratch,n,"crisis",D(n));
            }
            foreach(int n in plan.Budgets) units+=treasury(w,reasons,scratch,n,D(n),"auto");
            foreach(int n in plan.Works)
            {
                if(!Auto(a["autoBudget"],n)) treasury(w,reasons,scratch,n,D(n),"preview");
                auto(w,reasons,scratch,n,D(n));
            }
            scratch.RemoveAnnotations<HostIndex>();
            if(w.LiveAccounts)a["deferred"].AddAnnotation(later);
            else a["deferred"]=later.Export();
            a["units"]=units;
        }
    }
}
```