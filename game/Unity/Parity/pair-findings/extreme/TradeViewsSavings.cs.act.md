# TradeViewsSavings.cs (act)

- C# file: `Unity/Assets/Simulation/Native/TradeViewsSavings.cs`
- JavaScript reference: `ui/screens/trade.js`
- Model: claude-opus-5-5 (high effort); 39205 tokens in, 9490 out, about $0.35
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## Changes

1. **Per-(leg, good) cache of the road/rail saving.** Area: algorithmic complexity / caching.
   - The original called `GetLeg`, two `Own` checks, two `LegUnits` and two `ServicePrice` for every leg of every route.
   - The result depends only on the leg and the good: `bulk` and `freight` come from the good, the price from `edge.From`. So it is now worked out once per distinct (leg, good) pair and then read from an array.
   - Busy legs are shared by hundreds of routes, so most iterations become a few array reads.
   - Estimated 3–10× on the main loop (unmeasured).
2. **Per-leg eligibility cache.** Area: algorithmic complexity / caching.
   - The `closed`, `Own(From)`, `Own(To)`, `IsNaN(Rail)` and `RailCapacity` checks are evaluated once per leg and stored as a byte state.
   - Legs that fail are skipped at once on every later route.
   - Estimated 1.5–3× on top of change 1 (unmeasured).
3. **`Dictionary<int,Saving>` replaced by a leg-indexed array plus an insertion-order list.** Area: data layout.
   - Removes a hash lookup per accepted leg visit.
   - The list keeps the dictionary's insertion order, so ties sort the same way.
   - Estimated 1.2–1.5× on the accumulation step (unmeasured).
4. **LINQ `OrderByDescending().Take(5)` and `.Take(3).Select()` replaced by stable manual top-k insertion.** Area: allocations / hot-path.
   - Avoids the sort buffers, closures and enumerators.
   - Order is identical to LINQ's stable descending sort: same `double.CompareTo` semantics, including NaN, and ties in insertion order.
   - Small gain, roughly 1.05× overall (unmeasured).
5. **Hoisted `path.Legs` into a local.** Area: hot-path.
   - Avoids repeated property access inside the loop.
   - Negligible gain (unmeasured).

## Risks

- **Changes 1 and 2 assume these calls are pure** for the lifetime of one `Savings()` call: `graph.LegUnits`, `graph.GetLeg`, `costs.ServicePrice`, `Own`, `closed[l]` and `book.RailCapacity[l]`. That means the same inputs give the same result and there are no side effects anyone observes.
  - If any of them has side effects or changes state between calls, call counts and side effects would differ.
  - Accumulated values stay identical: each `diff` is the same double `road - rail`, and `flow * diff * 52` is evaluated in the same order.
  - Exceptions are still raised at the first occurrence, as before.
  - Goods with `g < 0` bypass the cache and use the original path.
- All other changes: none.

```csharp
using System;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed partial class TradeViews
    {
        sealed partial class Report
        {
            sealed class Saving
            {
                public int Leg, Routes;
                public double Annual;
                public readonly Dictionary<int,double> Contributions = new Dictionary<int,double>();
            }

            // Per (leg, good) cached outcome: State 0 = unknown, 1 = saves Diff, 2 = no saving.
            struct PairInfo
            {
                public byte State;
                public double Diff;
            }

            JArray Savings()
            {
                if (Recipes.Shared(t).ServiceIndex("railfreight") < 0 || book.ServicePrice == null) return new JArray();
                var graph = new RouteUnits(t);
                var costs = new RouteCosts(t,graph,book);
                var closed = w.State["legs"]?["closed"] is JObject marker ? w.Column<byte>(marker) : null;

                // Leg-indexed state (grown on demand): 0 unknown, 1 eligible, 2 not eligible.
                int cap = 256;
                byte[] legState = new byte[cap];
                PairInfo[][] legPairs = new PairInfo[cap][];
                Saving[] legRow = new Saving[cap];
                var rows = new List<Saving>();   // insertion order (matches Dictionary enumeration order)

                foreach (var route in TradeRows.Get(w))
                {
                    double flow=route.Flow;
                    if(flow<=0 || route.Path.Legs==null) continue;
                    var path=route.Path;
                    int g=path.Good, freight=graph.ClassAt(g);
                    double bulk=graph.BulkAt(g);
                    var modes=path.LegMode ?? path.Modes;
                    var legs=path.Legs;
                    for(int i=0;i<legs.Length;i++)
                    {
                        int l=legs[i];
                        if(l<0 || i>=modes.Length || modes[i]!=RouteUnits.Road) continue;

                        if(l>=cap)
                        {
                            int n=Math.Max(l+1,cap*2);
                            Array.Resize(ref legState,n);
                            Array.Resize(ref legPairs,n);
                            Array.Resize(ref legRow,n);
                            cap=n;
                        }

                        byte s=legState[l];
                        if(s==0)
                        {
                            bool ok = !(closed?[l]>0);
                            if(ok)
                            {
                                var e0=graph.GetLeg(l);
                                ok = Own(e0.From) && Own(e0.To) && !double.IsNaN(e0.Rail) && !(book.RailCapacity?[l]>0);
                            }
                            s = ok ? (byte)1 : (byte)2;
                            legState[l]=s;
                        }
                        if(s!=1) continue;

                        double diff;
                        if(g>=0)
                        {
                            var pairs=legPairs[l];
                            if(pairs==null || g>=pairs.Length)
                            {
                                int n=pairs==null ? Math.Max(g+1,16) : Math.Max(g+1,pairs.Length*2);
                                Array.Resize(ref pairs,n);
                                legPairs[l]=pairs;
                            }
                            if(pairs[g].State==0)
                            {
                                double d=PairDiff(graph,costs,l,bulk,freight);
                                pairs[g].Diff=d;
                                pairs[g].State=double.IsNaN(d) ? (byte)2 : (byte)1;
                            }
                            if(pairs[g].State!=1) continue;
                            diff=pairs[g].Diff;
                        }
                        else
                        {
                            diff=PairDiff(graph,costs,l,bulk,freight);
                            if(double.IsNaN(diff)) continue;
                        }

                        var row=legRow[l];
                        if(row==null) { row=new Saving { Leg=l }; legRow[l]=row; rows.Add(row); }
                        double value=flow*diff*52;
                        row.Annual+=value; row.Routes++;
                        row.Contributions.TryGetValue(g,out double old);
                        row.Contributions[g]=old+value;
                    }
                }

                // Stable descending top 5 by Annual (same ordering as OrderByDescending(...).Take(5)).
                var top=new Saving[5];
                int topN=0;
                for(int r=0;r<rows.Count;r++)
                {
                    var x=rows[r];
                    int pos=topN;
                    for(int j=0;j<topN;j++)
                        if(top[j].Annual.CompareTo(x.Annual)<0) { pos=j; break; }
                    if(pos>=5) continue;
                    int last=topN<5 ? topN : 4;
                    for(int j=last;j>pos;j--) top[j]=top[j-1];
                    top[pos]=x;
                    if(topN<5) topN++;
                }

                var result=new JArray();
                var gk=new int[3];
                var gv=new double[3];
                for(int r=0;r<topN;r++)
                {
                    var row=top[r];
                    var edge=graph.GetLeg(row.Leg);
                    string from=NativeRoutes.End(t,edge.From);
                    string to=NativeRoutes.End(t,edge.To);

                    // Stable descending top 3 contributions (insertion order on ties).
                    int cn=0;
                    foreach(var p in row.Contributions)
                    {
                        int pos=cn;
                        for(int j=0;j<cn;j++)
                            if(gv[j].CompareTo(p.Value)<0) { pos=j; break; }
                        if(pos>=3) continue;
                        int last=cn<3 ? cn : 2;
                        for(int j=last;j>pos;j--) { gk[j]=gk[j-1]; gv[j]=gv[j-1]; }
                        gk[pos]=p.Key; gv[pos]=p.Value;
                        if(cn<3) cn++;
                    }
                    var goodsArr=new JArray();
                    for(int j=0;j<cn;j++) goodsArr.Add(goods[gk[j]]["good"]);

                    result.Add(new JObject { ["leg"]=row.Leg, ["from"]=from, ["to"]=to,
                        ["perYear"]=row.Annual, ["routes"]=row.Routes,
                        ["goods"]=goodsArr
                    });
                }
                return result;
            }

            // road - rail for one leg and good, or NaN when the railway would not save (same tests as before).
            static double PairDiff(RouteUnits graph, RouteCosts costs, int l, double bulk, int freight)
            {
                var edge=graph.GetLeg(l);
                double road=graph.LegUnits(l,RouteUnits.Road,1,bulk,freight)*costs.ServicePrice(edge.From,RouteUnits.Road);
                double rail=graph.LegUnits(l,RouteUnits.Rail,1,bulk,freight)*costs.ServicePrice(edge.From,RouteUnits.Rail);
                if(!(road>rail) || double.IsInfinity(road)) return double.NaN;
                return road-rail;
            }
        }
    }
}
```