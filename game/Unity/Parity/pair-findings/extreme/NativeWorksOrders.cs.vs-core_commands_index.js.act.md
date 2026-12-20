# NativeWorksOrders.cs (act)

- C# file: `Unity/Assets/Simulation/Native/NativeWorksOrders.cs`
- JavaScript reference: `core/commands/index.js`
- Model: claude-opus-5-5 (high effort); 10586 tokens in, 7023 out, about $0.18
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

The JavaScript you supplied (`core/commands/index.js`) has no counterpart to this file. It holds the player command handlers. It does not contain the AI works-order logic: build, nudge, fill-government. So I treated the current C# as the behavioural reference and kept every call, its evaluation order and every short-circuit unchanged. No change here is measured; all speedups are estimates.

## 1. Changes

1. **Allocations / hot path, `Build`:** I replaced the `Items(sites).Count(lambda)` and `Items(queue).Any(lambda)` calls with plain `foreach` loops. This removes the closure and delegate allocations and the delegate call per site.
   - The arguments `Band`, then queued, then government-site count, then capacity points are now computed into locals first, in the same order C# used for the call arguments.
   - `Any` keeps its early exit through `break`.
   - Estimated ~1.2–1.5× on this setup (unmeasured).
2. **Allocations, `Nudge`, `mine` set:** I replaced the `Where(...).Select(...)` chain and its two closures with a loop that calls `HashSet.Add` directly. Each element still reads `nation` first, then `type` only when it matches, exactly as the lazy pipeline did. Estimated ~1.3× for building the set (unmeasured).
3. **Hoisting, `Nudge`, licence loop:** I moved the `t["goods"]` lookup and its `Count` out of the per-site loop. They are read once, and only when the `floor` object exists. The per-site call order (`Active`, `retool`, owner, `ownerType`, `seen.Add`, `Find`, `IndexOf`, `Id`, `At`) is unchanged. Estimated ~1.05–1.1× for the loop (unmeasured).
4. **Allocations, `Nudge`, candidate fill:** I switched to an indexed `for` over the `List` and dropped the separate counter. Gain is negligible (<1.05×, unmeasured).
5. **Hoisting, `FillGovernment`:** I cached `t["states"]` and `x["sites"]` once instead of on every iteration of the while loop. Estimated <1.05× (unmeasured).

Bigger changes I considered and left out, because they could change results:
- A priority queue for the best-bid selection in `FillGovernment`.
- Fusing the staff-update and book-update loops in `FillGovernment`.
- Replacing `goods.IndexOf` with a precomputed dictionary.

`Eligible`, `Update` and `Book.Add` can each change `Return` or eligibility of other bids through hidden state. The equality semantics of `IndexOf` are also not visible from this file. None of these can be proven order-identical here.

## 2. Risks

- none for the changes above. Every one keeps the same calls, in the same order, with the same short-circuiting.
- Not done, would need other files: a heap for `FillGovernment`'s best-bid search, which today is O(iterations × bids).
  - It would require `NativeInvestment.Bid` to expose when `Return` or eligibility changes, so the heap can be updated incrementally.
  - Ties must still resolve to the first bid with the greatest `Return`, as now.
- Not done, would need other files: a goods name→index map cached in `NativeData.Tables`. This needs confirmation that the table's `IndexOf` uses ordinal string equality and returns the first match.

## 3. Optimised file

```csharp
using System;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeWorks
    {
        static void Build(NativeWorld w,JArray reasons,int n,NativeInvestment.Bid c,JObject result)
        {
            if(w.State["fiscal"] is not JObject f) return;
            var t=NativeData.Tables(w.Data);
            var project=c.Project;
            var staff=c.Staff;
            int? rail=c.Leg;
            double size=1;
            if(rail is int l)
            {
                var leg=RouteUnits.For(t).GetLeg(l);
                bool built=Scalar.OptionalFlag(t["legs"][l]["needsPass"])==true && At(w,w.State["legs"]["passBuilt"],l)>0;
                double factor=built?3.5:leg.Rail;
                if(factor>0 && leg.Length>0) size=leg.Length*factor;
            }
            // Arguments evaluated in the same left-to-right order as the original call.
            var band=Band(w,n);
            bool queued=false;
            foreach(var q in Items(f["queue"]))
                if(Scalar.Integer(q["nation"])==n) { queued=true; break; }
            int govSites=0;
            foreach(var x in Items(w.State["sites"]))
                if(Government(x) && Owner(w,Scalar.Integer(x["state"]))==n) govSites++;
            var points=NativeInvestment.CapacityFor(w,n).Points;
            bool hasProf=staff.Profession>=0;
            var order=WorksOrders.Build(band,queued,govSites,points,rail.HasValue,project.Whole,
                project.Max.HasValue,hasProf,
                Scalar.Real(result["score"]),Scalar.Real(result["bar"]),project.Scale,
                c.Return,c.Hurdle,project.Max??double.PositiveInfinity,project.Room??double.PositiveInfinity,
                hasProf?staff.PerCap:0,staff.Free,size);
            if(!order.Size.HasValue) return;
            var args=new JObject { ["state"]=t["states"][c.State]["id"],["type"]=c.Type,["size"]=order.Size.Value };
            if(rail.HasValue) args["leg"]=t["legs"][rail.Value]["id"];
            if(NativeConstruction.Check(w,n,args)!=null || !NativeAi.Issue(w,n,"state_build",args)) return;
            BuildReason(w,reasons,n,args,new JArray(Factor("benefit_ratio",result["score"]),Factor("bar",result["bar"]),
                Factor("cost_unit",project.Cost)));
        }

        static void Nudge(NativeWorld w,JArray reasons,int n,JObject d,List<NativeInvestment.Bid> all,JObject scratch)
        {
            if(w.State["fiscal"] is not JObject f) return;
            var t=NativeData.Tables(w.Data);
            var types=new List<WorksOrders.Industry>();
            var ids=new Dictionary<string,int>();
            var mine=new HashSet<string>();
            foreach(var x in Items(f["nudges"]))
                if(Scalar.Integer(x["nation"])==n) mine.Add(Scalar.Text(x["type"]));
            var full=new HashSet<string>((f["fullSubsidy"]?[n] as JArray)?.Values<string>()??new[]{"wagonyard","railway","port"});
            int Id(string type)
            {
                if(ids.TryGetValue(type,out int i)) return i;
                ids[type]=i=types.Count;
                types.Add(new WorksOrders.Industry { Name=type,Weight=Weight(w,d,type),Active=mine.Contains(type),Full=full.Contains(type) });
                return i;
            }
            int count=all.Count;
            var candidates=new WorksOrders.Candidate[count];
            for(int k=0;k<count;k++)
            {
                var c=all[k];
                candidates[k]=new WorksOrders.Candidate { Type=Id(c.Type),Hurdle=c.Hurdle,
                    Return=c.Return,Signal=c.Signal };
            }
            foreach(var b in NativeAi.Hosts(w,scratch).Firms[n])
            {
                if(!ids.TryGetValue(BuildingMetrics.KindOf(b),out int id) || Flag(b["closed"]) ||
                    Owner(w,BuildingMetrics.StateOf(b))!=n || (Scalar.OptionalInteger(b["ownerType"])??3)!=3) continue;
                var type=types[id];
                type.Revenue+=Math.Max(0,WeeklyAccount.Optional(b["acct"],WeeklyAccount.Field.Revenue)??0);
                types[id]=type;
            }
            var licences=new List<(int,double)>();
            var seen=new HashSet<string>();
            if((w.State["ai"]["tw"] as JObject)?["floor"] is JObject floor)
            {
                var goods=t["goods"];
                int goodsCount=goods.Count;
                int baseIndex=n*goodsCount;
                foreach(var x in Items(w.State["sites"]))
                {
                    if(!Active(x) || x["retool"] is JObject || Scalar.OptionalInteger(x["owner"])!=n || (Scalar.OptionalInteger(x["ownerType"])??3)!=3) continue;
                    string type=Scalar.Text(x["type"]);
                    if(!seen.Add(type)) continue;
                    int g=goods.IndexOf(Scalar.Text(t.Find("buildings",type)?["output"])??"");
                    if(g>=0) licences.Add((Id(type),At(w,floor,baseIndex+g)));
                }
            }
            foreach(var proposal in WorksOrders.Nudge(Band(w,n),Spend(w,n),types,candidates,licences))
            {
                var args=WorksOrderWire.Arguments(proposal);
                if(Scalar.Text(NativeOrders.CheckNudge(w,n,args)["code"])!=null || !NativeAi.Issue(w,n,"nudge",args)) continue;
                NativeAi.Reason(w,reasons,n,"works","nudge",new JObject {
                    ["target"]=new JObject { ["type"]="building",["id"]=args["type"] },
                    ["amount"]=proposal.Subsidy ? .05 : -.05, ["because"]=WorksOrderWire.Factors(proposal) });
                break;
            }
        }

        public static int Run(NativeWorld w,JArray reasons,JObject scratch,int n,JObject d)
        {
            if(w.State["invest"] is not JObject) return 1;
            var all=NativeInvestment.WorksBids(w,reasons,scratch,n);
            var result=Score(w,n,d,all,NativeAi.Hosts(w,scratch).States[n].ToArray());
            Project(w,reasons,scratch,n,"construction");
            int index=Scalar.Integer(result["index"]);
            if(index>=0) Build(w,reasons,n,all[index],result);
            Project(w,reasons,scratch,n,"bureaucracy");
            Project(w,reasons,scratch,n,"freight");
            Nudge(w,reasons,n,d,all,scratch);
            return Scalar.Integer(result["units"]);
        }

        public static void FillGovernment(NativeWorld w,JArray reasons,JObject scratch,int n)
        {
            var x=w.State;
            var t=NativeData.Tables(w.Data);
            if(x["fiscal"] is not JObject || x["invest"] is not JObject || Scalar.OptionalInteger(x["setup"]?["player"])!=n ||
                At(w,x["ai"]?["autoBuild"],n)==0 || Scalar.OptionalFlag(t["nations"][n]["playable"])==false || Paused(w,n)) return;
            double cash=At(w,x["nations"]["treasury"],n), spend=Spend(w,n);
            if(cash<13*spend*Scalar.Real(NativeAi.Dials(w,n)["B"]) || cash< -1e-9) return;
            double gap=NativePublicServices.GovernmentGap(w,n);
            if(!(gap>1e-9)) return;
            var choices=NativeInvestment.WorksBids(w,reasons,scratch,n,true);
            choices.RemoveAll(b=>!b.Project.Whole || b.Leg.HasValue || !(b.Project.Room>=1));
            var states=t["states"];
            int count=choices.Count;
            while(gap>1e-9)
            {
                NativeInvestment.Bid best=null;
                for(int k=0;k<count;k++)
                {
                    var c=choices[k];
                    if(NativeInvestment.Eligible(c) && (best==null || c.Return>best.Return))best=c;
                }
                if(best==null)break;
                int state=best.State;
                string type=best.Type;
                var args=new JObject { ["state"]=states[state]["id"],["type"]=type,["size"]=1 };
                if(NativeConstruction.Check(w,n,args)!=null) { best.Project.Room=0; continue; }
                var q=new JObject { ["state"]=state,["type"]=type,["size"]=1 };
                int index=NativeConstruction.StartOrder(w,reasons,scratch,n,q,1);
                gap-=NativeServices.SitePlan(w,(JObject)x["sites"][index]);
                BuildReason(w,reasons,n,args,new JArray(Factor("expected_return",best.Return),
                    Factor("hurdle",best.Hurdle)));
                var st=best.Staff;
                double shared=Math.Max(0,st.PerCap-(st.Free-st.Pool));
                if(st.Profession>=0)
                    for(int k=0;k<count;k++)
                    {
                        var c=choices[k];
                        if(c.State!=state)continue;
                        if(c.Staff.Profession==st.Profession)c.Staff.Free-=st.PerCap;
                        else if(c.Staff.Pool!=0)c.Staff.Free-=shared;
                        if(c.Staff.Pool!=0)c.Staff.Pool-=shared;
                    }
                if(best.Book!=null)
                {
                    best.Book.Add(state,type,1);
                    for(int k=0;k<count;k++)
                    {
                        var c=choices[k];
                        if(c.Book==best.Book && c.Keys.Overlaps(best.Keys))c.Update(c.Report);
                    }
                }
                best.Project.Room-=1;
            }
        }
    }
}
```

Notes on `FillGovernment`:
- I deliberately did not hoist `x["sites"]`. `StartOrder` may replace that array, so it is still read fresh after each start.
- `st` is still read through `best.Staff` exactly as before. If `Staff` is a struct, the original copy semantics are kept unchanged.
- `choices.Count` is fixed after `RemoveAll`, because nothing in the loop adds or removes bids. That makes the indexed loops equivalent to the original `foreach`.