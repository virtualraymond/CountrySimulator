# NativeInvestmentRail.cs (act)

- C# file: `Unity/Assets/Simulation/Native/NativeInvestmentRail.cs`
- JavaScript reference: `core/finance/investment.js`
- Model: claude-opus-5-5 (high effort); 68031 tokens in, 8649 out, about $0.45
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## Changes

1. **Pipeline lookup by leg (algorithmic).** The original scans every site in `w.State["sites"]` for every connected leg, which is O(legs × sites) of JToken reads (`Live`, `Text`, `OptionalInteger`). The new code makes one pass and builds a `leg → sites` index the first time any leg needs it. Each leg then walks only its own sites, in the original site order, so the floating-point sum `Real(size)/size*capacity` is accumulated in the same order. `Scalar.Real(site["size"])` is still read lazily, only for the same sites the original read. Estimated 5–50× on this method when there are many sites (unmeasured).
2. **`Col(w, legs["want"])` hoisted (hot-path, allocations).** It was converted once per qualifying leg; it is now converted once per call, lazily, at the first leg that reaches the gap test. If `Col` materialises an array this removes O(legs × nLegs) work and allocation. Estimated 2–20× on that part (unmeasured).
3. **JToken lookups cached (data layout).** The string-keyed lookups `legs["closed"]`, `legs["passBuilt"]` and `t["legs"]` were repeated per leg. Each is now cached lazily at the first point the original would have evaluated it, so null and throw behaviour is unchanged. Estimated 1.1–1.5× (unmeasured).
4. **LINQ removed (allocations).** `FirstOrDefault` with a capturing lambda is replaced by a plain loop with the same first-match semantics and the same `?.PerCapacity ?? 0` result. Removes a closure and enumerator allocation per call; small gain (unmeasured).
5. **Repeated expressions computed once (hot-path).** `ret`, `maxSize`, `scale` and `end` were each computed twice. Results are bit-identical because they are the same expressions. `Crew(row)` is also cached lazily on first use. Estimated under 1.1× (unmeasured).

## Risks

- **Changes 1–3:** these assume `Live`, `Scalar.Text`, `Scalar.OptionalInteger`, `Col` and `At` are pure. They also assume `Priority(...)` does not change `w.State["sites"]` or `legs["want"]` during the loop. The JavaScript reference counterpart (`productionPriority`) is read-only. If any of these mutates world state, cached values could go stale.
- **Change 1:** the leg is matched with `is int k`. This compiles and behaves the same for `int?` or `int` return types of `OptionalInteger`. It would not compile if `OptionalInteger` returns `long?`, which the name makes unlikely.
- **Change 5:** caching `Crew(row)` assumes it is pure. It reads only `row`.
- None of these changes alter output for valid inputs. Exceptions on malformed data occur at the same evaluation point as in the original.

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
                if(a.IsService && a.Index==service){ perCap=a?.PerCapacity??0; break; }
            double capacity=perCap/.0125;
            if(!(capacity>0)) return false;
            var legs=w.State["legs"]; var graph=Markets(w).Units;
            var current=railCapacity??=NativeRoutes.Book(w).RailCapacity;
            double margin=Margin(w,recipes,s,r,1),revenue=0;
            foreach(var a in r.Outputs) revenue+=Output(w,s,r,a)*ItemPrice(w,s,a);

            // Lazily resolved per-call caches (evaluated at the same first point the original would evaluate them).
            JToken closedTok=null,passTok=null,legRows=null;
            bool haveClosed=false,havePass=false,haveRows=false,haveWant=false,haveCrew=false;
            var wantCol=false?Col(w,legs["want"]):default;
            var crew=false?Crew(row):default;
            Dictionary<int,List<JToken>> railSites=null;

            foreach(int l in graph.Connected(s))
            {
                var edge=graph.GetLeg(l);
                if(!haveClosed){ closedTok=legs["closed"]; haveClosed=true; }
                if(At(w,closedTok,l)!=0) continue;
                if(!havePass){ passTok=legs["passBuilt"]; havePass=true; }
                double terrain;
                if(At(w,passTok,l)>0)
                {
                    if(!haveRows){ legRows=t["legs"]; haveRows=true; }
                    terrain=Yes(legRows[l]["needsPass"])?3.5:edge.Rail;
                }
                else terrain=edge.Rail;
                double size=edge.Length*terrain;
                if(!(size>0)) continue;

                if(railSites==null)
                {
                    railSites=new Dictionary<int,List<JToken>>();
                    if(w.State["sites"] is JArray arr)
                        foreach(var site in arr)
                            if(Live(site) && Scalar.Text(site["type"])=="railway" && Scalar.OptionalInteger(site["leg"]) is int k)
                            {
                                if(!railSites.TryGetValue(k,out var lst)){ lst=new List<JToken>(); railSites.Add(k,lst); }
                                lst.Add(site);
                            }
                }
                double pipeline=0;
                if(railSites.TryGetValue(l,out var onLeg))
                    for(int i=0;i<onLeg.Count;i++)
                        pipeline+=Scalar.Real(onLeg[i]["size"])/size*capacity;

                if(!haveWant){ wantCol=Col(w,legs["want"]); haveWant=true; }
                double gap=wantCol[l]-current[l]-pipeline;
                if(!(gap>0)) continue;
                double f=Math.Min(1,gap/capacity);
                double exp=52*f*margin*conf;
                double ret=exp/(cost*(1+need*duration));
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
                if(book!=null)
                {
                    if(!haveCrew){ crew=Crew(row); haveCrew=true; }
                    bid.Priority=Priority(book,s,crew,r,exp,f,bid.Report,bid.Display);
                }
                output.Add(bid);
            }
            return true;
        }
    }
}
```