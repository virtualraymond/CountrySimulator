# NativeWorksOrders.cs (act)

- C# file: `Unity/Assets/Simulation/Native/NativeWorksOrders.cs`
- JavaScript reference: `core/ai/works.js`
- Model: claude-opus-5-5 (high effort); 8794 tokens in, 9692 out, about $0.23
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## Changes

1. **FillGovernment, best-selection scan (hot-path restructuring).** The predicate is reordered to `(best==null || c.Return>bestReturn) && Eligible(c)`, and the best return is cached in a local. `Eligible` is now skipped for every candidate that cannot beat the current best. The selection is the same: the first eligible candidate with a strictly greater return wins, so ties and NaN behave as before. Estimated 2–5× on the selection loop, which runs once per built level over all choices (unmeasured).
2. **FillGovernment, staff repricing (algorithmic / index).** A per-state index of `choices` is built once, lazily, the first time a level is built with `Profession>=0`. The loop is static: no items are added or removed, and each list keeps the original relative order. Each built level then touches only that state's candidates instead of scanning every choice. This turns O(choices) per iteration into O(choices in that state). Estimated 1.2–2× on that pass (unmeasured).
3. **Build, LINQ removal (allocations).** `Any` and `Count` with capturing lambdas become plain loops. This removes the closure and enumerator allocations and keeps the `Any` short-circuit. `Band(w,n)` is still evaluated first, so the order of evaluation is unchanged. Small gain, about 1.1× for `Build` (unmeasured).
4. **Nudge, allocations.**
   - The LINQ `Where`/`Select` that builds `mine` becomes a loop. Evaluation still interleaves per item, so any exceptions happen in the same order.
   - The default full-subsidy array becomes a single static array, copied into the `HashSet` as before.
   - The candidate fill becomes an indexed `for` loop.

   Small gain, about 1.05–1.1× (unmeasured).

Not changed:
- **Book reprice loop, fusing.** Fusing it with the staff loop, as the JS does, could change results if `Staff` objects are shared between bids and `Update` reads them.
- **Book reprice loop, grouping.** Grouping by `Book`, or caching key-overlap adjacency, assumes `Book` and `Keys` never change during `Update`. That cannot be verified from this file.
- **Sites/goods lookups in Nudge.** These are already deduplicated per type, so the gain is negligible.

## Risks

- **Change 1** assumes `NativeInvestment.Eligible(c)` and the `Bid.Return` getter have no side effects, which holds for a predicate and a getter. If `Eligible` mutated state, calling it less often would change behaviour.
- **Change 2** assumes `Bid.State` does not change during the loop. Only `Staff`, `Project.Room` and `Book`/`Report` are mutated, and `Update(c.Report)` is assumed not to reassign `State`.
- **Changes 3 and 4:** none.

```csharp
using System;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeWorks
    {
        static readonly string[] WorksOrdersDefaultFullSubsidy={"wagonyard","railway","port"};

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
            // Preserve argument evaluation order: Band, queue scan, site count, capacity.
            var band=Band(w,n);
            bool queued=false;
            foreach(var q in Items(f["queue"]))
            {
                if(Scalar.Integer(q["nation"])==n) { queued=true; break; }
            }
            int govSites=0;
            foreach(var x in Items(w.State["sites"]))
            {
                if(Government(x) && Owner(w,Scalar.Integer(x["state"]))==n) govSites++;
            }
            var order=WorksOrders.Build(band,queued,govSites,
                NativeInvestment.CapacityFor(w,n).Points,rail.HasValue,project.Whole,
                project.Max.HasValue,staff.Profession>=0,
                Scalar.Real(result["score"]),Scalar.Real(result["bar"]),project.Scale,
                c.Return,c.Hurdle,project.Max??double.PositiveInfinity,project.Room??double.PositiveInfinity,
                staff.Profession>=0?staff.PerCap:0,staff.Free,size);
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
            {
                if(Scalar.Integer(x["nation"])==n) mine.Add(Scalar.Text(x["type"]));
            }
            var full=new HashSet<string>((f["fullSubsidy"]?[n] as JArray)?.Values<string>()??WorksOrdersDefaultFullSubsidy);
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
                foreach(var x in Items(w.State["sites"]))
                {
                    if(!Active(x) || x["retool"] is JObject || Scalar.OptionalInteger(x["owner"])!=n || (Scalar.OptionalInteger(x["ownerType"])??3)!=3) continue;
                    string type=Scalar.Text(x["type"]);
                    if(!seen.Add(type)) continue;
                    int g=t["goods"].IndexOf(Scalar.Text(t.Find("buildings",type)?["output"])??"");
                    if(g>=0) licences.Add((Id(type),At(w,floor,n*t["goods"].Count+g)));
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
            int count=choices.Count;
            // Per-state index of choices (original relative order kept); built lazily on first staff update.
            Dictionary<int,List<NativeInvestment.Bid>> byState=null;
            while(gap>1e-9)
            {
                NativeInvestment.Bid best=null;
                double bestReturn=0;
                for(int i=0;i<count;i++)
                {
                    var c=choices[i];
                    if(best!=null)
                    {
                        double r=c.Return;
                        if(!(r>bestReturn) || !NativeInvestment.Eligible(c)) continue;
                        best=c; bestReturn=r;
                    }
                    else if(NativeInvestment.Eligible(c))
                    {
                        best=c; bestReturn=c.Return;
                    }
                }
                if(best==null)break;
                int state=best.State;
                string type=best.Type;
                var args=new JObject { ["state"]=t["states"][state]["id"],["type"]=type,["size"]=1 };
                if(NativeConstruction.Check(w,n,args)!=null) { best.Project.Room=0; continue; }
                var q=new JObject { ["state"]=state,["type"]=type,["size"]=1 };
                int index=NativeConstruction.StartOrder(w,reasons,scratch,n,q,1);
                gap-=NativeServices.SitePlan(w,(JObject)x["sites"][index]);
                BuildReason(w,reasons,n,args,new JArray(Factor("expected_return",best.Return),
                    Factor("hurdle",best.Hurdle)));
                var st=best.Staff;
                double shared=Math.Max(0,st.PerCap-(st.Free-st.Pool));
                if(st.Profession>=0)
                {
                    if(byState==null)
                    {
                        byState=new Dictionary<int,List<NativeInvestment.Bid>>();
                        for(int i=0;i<count;i++)
                        {
                            var c=choices[i];
                            if(!byState.TryGetValue(c.State,out var list)) byState[c.State]=list=new List<NativeInvestment.Bid>();
                            list.Add(c);
                        }
                    }
                    if(byState.TryGetValue(state,out var same))
                    {
                        int prof=st.Profession;
                        for(int i=0;i<same.Count;i++)
                        {
                            var c=same[i];
                            if(c.Staff.Profession==prof)c.Staff.Free-=st.PerCap;
                            else if(c.Staff.Pool!=0)c.Staff.Free-=shared;
                            if(c.Staff.Pool!=0)c.Staff.Pool-=shared;
                        }
                    }
                }
                if(best.Book!=null)
                {
                    best.Book.Add(state,type,1);
                    for(int i=0;i<count;i++)
                    {
                        var c=choices[i];
                        if(c.Book==best.Book && c.Keys.Overlaps(best.Keys))c.Update(c.Report);
                    }
                }
                best.Project.Room-=1;
            }
        }
    }
}
```