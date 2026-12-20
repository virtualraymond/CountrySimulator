# NativeEvents.Harvest.cs (act)

- C# file: `Unity/Assets/Simulation/Native/NativeEvents.Harvest.cs`
- JavaScript reference: `core/events/harvest.js`
- Model: claude-opus-5-5 (high effort); 13428 tokens in, 15882 out, about $0.37
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## Changes

These handlers run per event card, not per tick, so every gain below is per call. Only the multi-state `SeedLoans` path does work that grows with input size. All estimates are unmeasured.

1. **Hoisting and caching in `SeedLoans`** (hot-path restructuring / caching). The original repeats about 15 lookups for every state:
   - the households token and the household count, through two `Column` calls;
   - the cash, incomeAcc, treasury and treasuryOut columns;
   - the cottagers profession index, found through LINQ plus `ToList`;
   - the `politics.queue` array.

   These are now resolved once, lazily, at the point where the original first evaluates them. Expected about 2–4× on `SeedLoans` across many states.
2. **Cottagers-index lookup** (allocations). `Values<string>().ToList().IndexOf` becomes a single `foreach` over the same `Values<string>()` sequence. It still scans to the end, so conversion errors are thrown exactly as before. This removes the list allocation and copy. Expected about 2× on that lookup, and it now runs at most once per call.
3. **Cottagers-target payment** (specialise the common case). When the cottagers index is valid, all weights are 0 except one weight of 1, and the total is 1. So `amount*(1/1)` is exactly `amount`, and the other shares are ±0 or NaN, which the original already skips. The code now pays only the target directly. This removes the weights array and the loop over every profession. Expected 3–10× on `PayHouseholds` in the seed-loan path.
4. **Weights buffer in the heads path** (allocations). The heads-weighted path now uses a reused `[ThreadStatic]` buffer instead of `new double[count]`. When `count<=0` it still allocates `new double[count]`, so the original `IndexOutOfRange` and `Overflow` exceptions still happen. Expected about 1.2× and no garbage per call.
5. **Flood relief (H08 B)** (hoisting). The households token and the household count are computed once for the three `HarvestIncome` calls instead of three times. This saves about 6 JSON lookups and 2 `Column` calls. Expected about 1.3× on that branch.
6. **H02 seed loans** (allocations). The `new[]{state}` array and the boxed `IEnumerable` enumerator are replaced by a direct single-state path. Arrays passed to `SeedLoans` from other callers are now iterated with an index loop instead of an interface enumerator. Small gain, no allocation.
7. **H08/H09 C works columns** (allocations). The two temporary key arrays and their `foreach` loops are unrolled into direct calls, in the same order. `id=="H09"` is now evaluated once. Small gain.

I did not hoist the per-element `Value(w,h,"heads",…)` call into a direct column read. Its semantics live in another file (defaults, column types), so replacing it could change results. That would be the next step once `Value` can be inlined.

## Risks

- **Changes 1 and 5** assume that `w.Column`, `JToken` indexers and `Scalar.Integer` are pure. They must give the same results when evaluated again within one call.
  - The interleaved work only writes cash, incomeAcc, treasury and treasuryOut values, and appends to `politics.queue`. None of that changes column lengths, `nStates`, `profIds` or the queue reference.
  - Exceptions are still thrown at the same first point as in the original.
- **Change 3** is exact under IEEE arithmetic: weight/total is 1.0 and the other shares are ±0 or NaN.
- **Change 4** assumes `Value` does not call back into `PayHouseholds`.
- No public signatures change. The original `HarvestIncome(NativeWorld,int,string,int)` and `PayHouseholds` overloads are kept for other partial files.

```csharp
using System;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeEvents
    {
        static int HouseholdCount(NativeWorld w,JToken h)
            => w.Column(h["cash"]).Length/Scalar.Integer(w.State["dims"]["nStates"]);

        static double HarvestIncome(NativeWorld w,int state,string profession,int weeks)
        {
            var h=w.State["households"];
            int count=HouseholdCount(w,h);
            return HarvestIncome(w,h,count,state,profession,weeks);
        }

        static double HarvestIncome(NativeWorld w,JToken h,int count,int state,string profession,int weeks)
        {
            if(!(w.Data["professions"]?["index"]?[profession] is JToken p)) return 0;
            int i=state*count+Scalar.Integer(p);
            double heads=Value(w,h,"heads",i);
            return heads>0?weeks*heads*(Value(w,h,"incomeLast",i)/heads):0;
        }

        struct PayCtx
        {
            public bool Ready, TargetReady;
            public int Count, Target;
            public JToken H;
            public double[] Cash, Income, Treasury, Flow;
        }

        [ThreadStatic] static double[] s_payWeights;

        static double[] RentWeights(int count)
        {
            var b=s_payWeights;
            if(b==null||b.Length<count) { b=new double[Math.Max(count,16)]; s_payWeights=b; }
            return b;
        }

        static void PayInit(NativeWorld w,ref PayCtx c)
        {
            var s=w.State; var h=s["households"];
            var cash=w.Column<double>(h["cash"]);
            int count=cash.Length/Scalar.Integer(s["dims"]["nStates"]);
            var income=w.Column<double>(h["incomeAcc"]);
            var treasury=w.Column<double>(s["nations"]["treasury"]);
            var flow=s["flows"]?["treasuryOut"] is JObject marker?w.Column<double>(marker):null;
            c.H=h; c.Cash=cash; c.Count=count; c.Income=income; c.Treasury=treasury; c.Flow=flow;
            c.Ready=true;
        }

        static int CottagersIndex(JToken s)
        {
            var ids=((JArray)s["labour"]["profIds"]).Values<string>();
            int found=-1,k=0;
            foreach(string v in ids)
            {
                if(found<0 && v=="cottagers") found=k;
                k++;
            }
            return found;
        }

        // Treasury transfers use household group order, including the fallback
        // to the first group if a state has no positive population.
        static void PayHouseholds(NativeWorld w,int n,int state,double amount,bool cottagers)
        {
            var c=default(PayCtx);
            PayCore(w,ref c,n,state,amount,cottagers);
        }

        static void PayCore(NativeWorld w,ref PayCtx c,int n,int state,double amount,bool cottagers)
        {
            if(!c.Ready) PayInit(w,ref c);
            int count=c.Count,offset=state*count;
            int target=-1;
            if(cottagers)
            {
                if(!c.TargetReady) { c.Target=CottagersIndex(w.State); c.TargetReady=true; }
                target=c.Target;
            }
            var cash=c.Cash; var income=c.Income; var treasury=c.Treasury; var flow=c.Flow;
            if(target>=0 && target<count)
            {
                // weights: 1 at target, 0 elsewhere, total 1 -> only the target gets amount*(1/1) == amount.
                double part=amount;
                if(!(part>0)) return;
                int i=offset+target;
                treasury[n]-=part;
                cash[i]+=part;
                if(flow!=null) flow[n]+=part;
                income[i]+=part;
                return;
            }
            double[] weights=count>0?RentWeights(count):new double[count];
            var h=c.H;
            double total=0;
            for(int p=0;p<count;p++)
            {
                double wt=Math.Max(0,Value(w,h,"heads",offset+p));
                weights[p]=wt;
                total+=wt;
            }
            if(total<=0) { weights[0]=1; total=1; }
            for(int p=0;p<count;p++)
            {
                double part=amount*(weights[p]/total);
                if(!(part>0)) continue;
                treasury[n]-=part;
                cash[offset+p]+=part;
                if(flow!=null) flow[n]+=part;
                income[offset+p]+=part;
            }
        }

        struct SeedRun
        {
            public double Lent;
            public bool HasCount, HasQueue;
            public int Count;
            public JToken H;
            public JArray Queue;
            public PayCtx Pay;
        }

        static void SeedStep(NativeWorld w,JObject p,int n,int state,ref SeedRun r)
        {
            if(!r.HasCount) { var h=w.State["households"]; r.Count=HouseholdCount(w,h); r.H=h; r.HasCount=true; }
            double amount=HarvestIncome(w,r.H,r.Count,state,"cottagers",2);
            if(!(amount>0)) return;
            PayCore(w,ref r.Pay,n,state,amount,true);
            r.Lent+=amount;
            if(!r.HasQueue) { r.Queue=(JArray)p["queue"]; r.HasQueue=true; }
            r.Queue.Add(new JObject { ["kind"]="seedRepay",["nation"]=n,["state"]=state,
                ["perWeek"]=amount/156,["weeks"]=156 });
        }

        static void SeedMod(NativeWorld w,JObject p,int n,int modState,string code)
        {
            ((JArray)p["mods"]).Add(new JObject { ["nation"]=n,["state"]=modState,["field"]="outMult",
                ["cls"]=0,["mult"]=1.05,["until"]=Scalar.Integer(w.State["week"])+52,["code"]=code });
        }

        public static double SeedLoans(NativeWorld w,int n,IEnumerable<int> states,int modState,string code)
        {
            if(!(w.State["politics"] is JObject p)) return 0;
            var run=new SeedRun();
            if(states is int[] arr)
            {
                for(int k=0;k<arr.Length;k++) SeedStep(w,p,n,arr[k],ref run);
            }
            else
            {
                foreach(int state in states) SeedStep(w,p,n,state,ref run);
            }
            SeedMod(w,p,n,modState,code);
            return run.Lent;
        }

        static double SeedLoansOne(NativeWorld w,int n,int state,int modState,string code)
        {
            if(!(w.State["politics"] is JObject p)) return 0;
            var run=new SeedRun();
            SeedStep(w,p,n,state,ref run);
            SeedMod(w,p,n,modState,code);
            return run.Lent;
        }

        static partial void HarvestChoice(NativeWorld w,JObject card,JArray reasons,JObject scratch,string choice,ref bool applied)
        {
            int state=Scalar.Integer(card["unit"]),n=Scalar.Integer(card["nation"]);
            string id=Scalar.Text(card["event"]);
            applied=true;
            if(id=="H02") { SeedLoansOne(w,n,state,state,id); return; }
            var s=w.State; var f=s["fiscal"];
            int nations=Scalar.Integer(s["dims"]["nNations"]),states=Scalar.Integer(s["dims"]["nStates"]);
            bool Missing(JToken root,string key,int count) => !(root[key] is JObject marker)||w.Column(marker).Length!=count;
            void Budget(string act,double amount,params JObject[] factors) => reasons.Add(new JObject {
                ["week"]=s["week"],["kind"]="budget",["actor"]=new JObject { ["type"]="nation",["id"]=NationId(w,n) },
                ["act"]=act,["where"]=new JObject { ["state"]=state },["amount"]=amount,["because"]=new JArray(factors) });
            if(choice=="C")
            {
                if(!(f["queue"] is JArray)) f["queue"]=new JArray();
                if(!(f["projects"] is JArray)) f["projects"]=new JArray();
                if(Missing(f,"statePaid",nations)) f["statePaid"]=w.AddColumn(new double[nations]);
                if(Missing(f,"stateStarted",nations)) f["stateStarted"]=w.AddColumn(new int[nations]);
                if(Missing(f,"levee",states)) f["levee"]=w.AddColumn(new byte[states]);
                if(Missing(f,"irrigation",states)) f["irrigation"]=w.AddColumn(new byte[states]);
                if(Missing(f,"worksPaused",nations)) f["worksPaused"]=w.AddColumn(new byte[nations]);
                if(Missing(f,"worksAutoPause",nations)) f["worksAutoPause"]=w.AddColumn(new byte[nations]);
                bool h09=id=="H09";
                string kind=h09?"irrigation":"levee";
                int weeks=h09?52:26;
                const double full=28.8/52;
                double wage=Value(w,f,"wf",state);
                double cost=(h09?300000:100000)*(wage>0?wage:full)/full;
                ((JArray)f["projects"]).Add(new JObject { ["nation"]=n,["state"]=state,["kind"]=kind,
                    ["weeks"]=weeks,["perWeek"]=cost/weeks,["cost"]=cost });
                Budget(kind,cost,Factor("weeks",weeks),Factor("wage_farmhand",wage));
                return;
            }
            double loss=1-Value(w,s["harvest"],"dMult",state,1);
            var hh=s["households"];
            int hcount=HouseholdCount(w,hh);
            double farm=HarvestIncome(w,hh,hcount,state,"cottagers",1)+HarvestIncome(w,hh,hcount,state,"hands",1)+HarvestIncome(w,hh,hcount,state,"farmers",1);
            double amount=.5*loss*13*farm;
            if(!(amount>0)) return;
            PayHouseholds(w,n,state,amount,false);
            var flows=s["flows"];
            if(Missing(flows,"spendState",states)) flows["spendState"]=w.AddColumn(new double[states]);
            if(Missing(f,"lineMonth",nations))
            {
                f["lineMonth"]=w.AddColumn(new double[nations]);
                f["siteMonth"]=w.AddColumn(new double[nations]);
            }
            w.Column<double>(flows["spendWeek"])[18*n+7]+=amount;
            w.Column<double>(flows["spendState"])[state]+=amount;
            w.Column<double>(f["spendTotal"])[18*n+7]+=amount;
            w.Column<double>(f["spendMonth"])[n]+=amount;
            w.Column<double>(f["lineMonth"])[n]+=amount;
            Budget("flood_relief",amount,Factor("loss",loss),Factor("farm_income_week",amount/Math.Max(1e-12,.5*loss*13)));
        }
    }
}
```