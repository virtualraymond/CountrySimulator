# NativeInvestmentRail.cs (act)

- C# file: `Unity/Assets/Simulation/Native/NativeInvestmentRail.cs`
- JavaScript reference: `core/trade/rail.js`
- Model: claude-opus-5-5 (high effort); 7547 tokens in, 7030 out, about $0.17
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## Changes

1. **Algorithmic complexity: pipeline scan.** The original loop walks every entry of `w.State["sites"]` for every connected leg, and for each entry re-runs `Live`, `Scalar.Text` and `Scalar.OptionalInteger` on JTokens. That is O(legs × sites) token parsing. The new code scans `sites` once, the first time any leg reaches the pipeline step. It keeps only the live railway sites with an integer leg, as `(leg, token)` in site order. Each leg then walks that short list.
   - Additions per leg happen in the same order, with the same `Real(size)/size*capacity` expression, so the result is unchanged.
   - `Scalar.Real` is still evaluated only for matching sites, at the same point as before.
   - Estimated 5–50× for this function when there are many sites (unmeasured).
2. **Hoisting: `Col(w, legs["want"])`.** This ran once per leg and can materialise a column array each time. It is now read lazily once, at the first leg that reaches the gap step. Estimated 2–10× on the per-leg cost if `Col` converts (unmeasured).
3. **Hoisting / data access: JObject lookups.** `legs["closed"]` and `legs["passBuilt"]` were string-keyed lookups on every leg. They are now read once, in the first loop iteration. Doing it inside the first iteration means a malformed `legs` throws at the same point as before. Estimated 1.1–1.3× per leg (unmeasured).
4. **Hoisting: arithmetic.** Loop-invariant `cost*(1+need*duration)` is computed once. `exp/denominator`, `size*gap/capacity`, `size*Math.Max(1,gap/capacity)` and `edge.From==s?0:1` are each computed once per leg instead of twice. The expressions are identical, so the doubles are bit-identical. Small gain, about 1.05× (unmeasured).
5. **Allocations: LINQ removal.** `FirstOrDefault` with a capturing lambda becomes a plain first-match loop with the same `?.PerCapacity ?? 0` semantics. This removes the closure and enumerator allocation each call. Small gain (unmeasured).

Not done (would need other files): caching the railway bulk-per-level per `Recipes` instance, and an incremental per-leg site index maintained by the site code. Both need ownership or invalidation knowledge from other files.

## Risks

- **Change 1:** this assumes `Priority(...)`, called inside the loop, does not add or alter entries in `w.State["sites"]` while the loop runs. The original re-read the sites for every leg. If `Priority` did mutate sites, later legs could see different pipelines.
- **Change 2:** this assumes `Col(w, ...)` is pure and that `legs.want` is not changed by `Priority` during the loop. It also assumes `Col` returns `double[]`. If it returns another indexable type, the local's declared type must be changed to match; this is a compile issue, not a behaviour one.
- **Change 3:** none, as long as JObject indexers have no side effects.
- **Changes 4 and 5:** none.

```csharp
using System;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeInvestment
    {
        static bool RailCandidates(NativeWorld w,GameTables t,Recipes recipes,int s,JObject row,Recipe r,
            double conf,double need,double cost,double signal,double duration,List<Bid> output,ForecastBook book,bool report,bool deferred,ref double[] railCapacity)
        {
            int service=recipes.ServiceIndex("railfreight");
            var basic=recipes.ForType("railway");
            double perCap=0;
            foreach(var a in basic.Outputs)
                if(a.IsService && a.Index==service){ perCap=(a?.PerCapacity)??0; break; }
            double capacity=perCap/.0125;
            if(!(capacity>0)) return false;
            var legs=w.State["legs"]; var graph=Markets(w).Units;
            var current=railCapacity??=NativeRoutes.Book(w).RailCapacity;
            double margin=Margin(w,recipes,s,r,1),revenue=0;
            foreach(var a in r.Outputs) revenue+=Output(w,s,r,a)*ItemPrice(w,s,a);

            double denom=cost*(1+need*duration);

            // lazily resolved, so any exception surfaces at the same point as the original per-leg reads
            bool legsRead=false;
            JToken closedTok=null,passTok=null,wantTok=null;
            double[] want=null; bool wantRead=false;
            List<(int leg,JToken site)> railSites=null;

            foreach(int l in graph.Connected(s))
            {
                var edge=graph.GetLeg(l);
                if(!legsRead){ closedTok=legs["closed"]; passTok=legs["passBuilt"]; wantTok=legs["want"]; legsRead=true; }
                if(At(w,closedTok,l)!=0) continue;
                double terrain=At(w,passTok,l)>0 && Yes(t["legs"][l]["needsPass"])?3.5:edge.Rail;
                double size=edge.Length*terrain;
                if(!(size>0)) continue;

                if(railSites==null)
                {
                    railSites=new List<(int,JToken)>();
                    foreach(var site in w.State["sites"] as JArray??new JArray())
                    {
                        if(!(Live(site) && Scalar.Text(site["type"])=="railway")) continue;
                        int? lg=Scalar.OptionalInteger(site["leg"]);
                        if(lg.HasValue) railSites.Add((lg.Value,site));
                    }
                }
                double pipeline=0;
                for(int i=0;i<railSites.Count;i++)
                {
                    var rs=railSites[i];
                    if(rs.leg==l) pipeline+=Scalar.Real(rs.site["size"])/size*capacity;
                }

                if(!wantRead){ want=Col(w,wantTok); wantRead=true; }
                double gap=want[l]-current[l]-pipeline;
                if(!(gap>0)) continue;
                double f=Math.Min(1,gap/capacity);
                double exp=52*f*margin*conf;
                double ret=exp/denom;
                double maxSize=size*gap/capacity;
                double scale=size*Math.Max(1,gap/capacity);
                int end=edge.From==s?0:1;
                var bid=new Bid { ScanOrder=output.Count,
                    Display=deferred?new NativeInvestmentAudit.Entry():null,
                    State=s,Type="railway",Signal=signal,Leg=l,End=end,
                    Staff=(-1,0,double.PositiveInfinity,0),Hurdle=need,Return=ret,
                    Project=new PrivateQuotes.Project { Cost=cost,Exp=exp,Time=duration,Employment=1,
                        Max=maxSize,Scale=scale }
                };
                if(report) bid.Report=new JObject { ["state"]=s, ["type"]="railway", ["leg"]=l, ["end"]=end,
                    ["maxSize"]=maxSize, ["perUnit"]=new JObject { ["exp"]=exp, ["cost"]=cost,
                    ["ret"]=ret, ["raw"]=exp/cost, ["rev"]=f*revenue, ["bal"]=f*margin, ["signal"]=signal,
                    ["T"]=duration, ["coming"]=0, ["trend"]=0, ["hurdle"]=need }, ["scale"]=scale,
                    ["place"]=new JObject { ["newLine"]=false, ["imports"]=true, ["buys"]=0, ["makes"]=0,
                    ["staff"]=new JObject { ["prof"]=-1, ["perCap"]=0, ["free"]=double.PositiveInfinity } } };
                if(book!=null) bid.Priority=Priority(book,s,Crew(row),r,exp,f,bid.Report,bid.Display);
                output.Add(bid);
            }
            return true;
        }
    }
}
```