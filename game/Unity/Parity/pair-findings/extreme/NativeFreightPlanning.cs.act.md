# NativeFreightPlanning.cs (act)

- C# file: `Unity/Assets/Simulation/Native/NativeFreightPlanning.cs`
- JavaScript reference: `core/trade/traders.js`
- Model: claude-opus-5-5 (high effort); 70818 tokens in, 15384 out, about $0.59
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## 1. Changes

Ranked by expected gain, largest first. All speedups are estimates and unmeasured.

1. **Per-route JSON column lookups moved out of the guaranteed-target loop in `Targets()`** (area: hot-path restructuring / data layout).
   - Before: every guaranteed route did `markets["localWait"]`, `A(...)` and, on the fallback path, `A(markets["demand"])` and `A(markets["fill"])`.
   - After: these are resolved at most once per pass, lazily at the first guaranteed route.
   - Expected gain: about 2–20× on that phase if `A()` converts or copies columns, which would make the old loop O(routes × column size). If `A()` is already cached, the gain is only constant factor (dictionary lookups removed).
   - Each column is still fetched just before its first index, in the original order. Which exception fires, and when, therefore stays the same.

2. **Per-cell overseas column lookups moved out of the region-cell loop in `Targets()`** (area: hot-path restructuring / data layout).
   - Covers `normal`, `price`, `side`, `purse`, `normalPurse`, `ref`, `cycle` and `inbound`. Each was looked up and converted once per region cell; now once per pass, lazily, in the original order.
   - Expected gain: about 2–10× on the region-cell setup.

3. **Sparse reset of the dense cell maps in `Cells.Begin()`** (area: algorithmic complexity).
   - Before: both maps were cleared in full, O(S·G + |abroad|), on each of the two passes.
   - After: `Index` records every slot it writes, and `Begin` zeroes only those, O(cells touched).
   - The maps are private and `Index` is their only writer, so the maps are in the same state afterwards.
   - Expected gain: about 1.1–2× on map reset, small in absolute terms.

4. **Integer floor division replaces `(int)Math.Floor((double)key/G)`** (area: hot-path micro).
   - The results are identical for all int keys with G > 0. The double quotient of a non-multiple can never round onto an integer at these magnitudes.
   - Expected gain: about 1.05×, negligible.

Considered and left out:
- **Reusing the `dense` and `sequence` buffers.** `ImportNeeds.Allocate` and `FlowPlanning.Allocate` might keep a reference to them; I can't check that from this file.
- **Caching `ImportNeeds.Cover` and `FlowPlanning.Prices`.** These live in other files.

## 2. Risks

- **Changes 1 and 2:** these assume `A()` and `w.Column<>()` return the same contents each time within one pass. Nothing in either loop writes to `markets`, the overseas object or those arrays. `Offer`/`Bid` only receive values. So results should be unchanged. If `A()` had observable side effects meant to repeat per call (logging, counters), those would now happen once.
- **Change 3:** depends on `domestic` and `abroad` being written only by `Index`. Both are private and that holds here.
- **Bigger structural win needing other files:** replacing the per-pass `A(...)`/`JToken` column access with typed columns resolved once per week in the Planner. This needs changes in the files that define `A`, `markets` and `inventory`.

## 3. Optimised file

```csharp
using System;
using System.Collections.Generic;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeFreight
    {
        sealed partial class Planner
        {
            // The existing native planning kernels accept compact, first-touch
            // cell indices. Keep insertion order explicit across runtimes.
            internal sealed class Cells
            {
                // The same two passes run in sequence. Reuse their dense cell map
                // and value buffers, never a price, order or allocation result.
                int[] domestic=Array.Empty<int>(),abroad=Array.Empty<int>();
                // Every map slot Index wrote since the last Begin (signed keys), so
                // Begin clears only those instead of both whole maps.
                int[] touched=Array.Empty<int>();
                int touchedCount;
                internal readonly List<int> Keys=new List<int>();
                internal ImportNeeds.Route[] Needs;
                internal ImportNeeds.Cell[] Imports;
                internal FlowPlanning.Route[] Targets;
                internal FlowPlanning.Cell[] FlowCells;
                internal double[] Rates,Pipe,Need,Landed,Flows,Waiting,Orders,Margin,Basis,Anchor,Extra;
                internal bool[] Prior;
                internal int[] Guarantees,Sort;
                internal FreightCapacity.Route[] CapacityRows;
                internal double[] Paid;
                internal List<int>[] Countries;
                internal readonly NativeTraders.FreightOrders Freight=new NativeTraders.FreightOrders();
                internal readonly Dictionary<string,TradeRow> Arrivals=new Dictionary<string,TradeRow>();
                internal readonly Dictionary<string,double> Queued=new Dictionary<string,double>();
                internal readonly List<int> Plan=new List<int>(),Solo=new List<int>();

                internal static T[] Reset<T>(ref T[] rows,int count)
                {
                    if(rows==null || rows.Length<count)
                        rows=new T[Math.Max(count,(rows?.Length??0)*2)];
                    else Array.Clear(rows,0,count);
                    return rows;
                }

                internal Cells Begin(int size)
                {
                    // Only Index writes the maps, and it records every slot it sets.
                    var dom=domestic; var abr=abroad; var t=touched;
                    for(int i=0;i<touchedCount;i++)
                    {
                        int key=t[i];
                        if(key<0) abr[~key]=0;
                        else dom[key]=0;
                    }
                    touchedCount=0;
                    if(domestic.Length<size)domestic=new int[size];
                    Keys.Clear();
                    return this;
                }
                public int Index(int key)
                {
                    int slot=key<0 ? ~key : key;
                    if(key<0 && slot>=abroad.Length)
                        Array.Resize(ref abroad,Math.Max(slot+1,Math.Max(64,abroad.Length*2)));
                    var map=key<0 ? abroad : domestic;
                    int seen=map[slot];
                    if(seen!=0)return seen-1;
                    if(touchedCount==touched.Length)
                        Array.Resize(ref touched,Math.Max(64,touched.Length*2));
                    touched[touchedCount++]=key;
                    Keys.Add(key);
                    map[slot]=Keys.Count;
                    return Keys.Count-1;
                }
            }

            void Needs()
            {
                Array.Copy(basis,anchor,rows.Length);
                var cells=workspace.Begin(S*G);
                var routes=Cells.Reset(ref cells.Needs,rows.Length);
                var dense=new int[plan.Count+solo.Count];
                plan.CopyTo(dense); solo.CopyTo(dense,plan.Count);
                bool domestic=false;
                foreach(int k in dense)
                {
                    int src=rows[k].Src,dst=rows[k].Dst,g=rows[k].Good;
                    ref var r=ref routes[k];
                    r.Src=src<0 ? -1 : cells.Index(src*G+g);
                    r.Dst=dst<0 ? -1 : cells.Index(dst*G+g);
                    r.Base=basis[k]; r.Previous=rows[k].Anchor;
                    if(dst<0) continue;
                    domestic=true;
                    r.Landed=landed[k]; r.Lag=graph.LagOf(paths[k]);
                }
                if(!domestic) return;
                var spare=A(inventory["spare"]);
                var local=markets["localWanted"]??markets["buyLocal"];
                var own=A(inventory["own"]); var gap=A(inventory["gap"]);
                var makers=B(inventory["makers"]); var average=A(markets["flowAvg"]);
                var wanted=local is JObject ? A(local) : null;
                var cover=ImportNeeds.Cover(tables);
                var keys=cells.Keys;
                int count=keys.Count;
                var data=Cells.Reset(ref cells.Imports,count);
                for(int j=0;j<count;j++)
                {
                    int c=keys[j];
                    ref var cell=ref data[j];
                    cell.Index=c; cell.Head=-1; cell.Maker=makers[c]!=0;
                    cell.Spare=cell.Original=spare[c];
                    cell.Need=gap[c]-Math.Max(0,shelf[c]-cover[c%G]*average[c])/8;
                    cell.Local=(wanted?[c]??0)-own[c]; cell.Pipe=pipe[c];
                }
                ImportNeeds.Allocate(routes,data,order,dense);
                for(int j=0;j<count;j++)
                {
                    ref var changed=ref data[j];
                    if(changed.Spare!=changed.Original)spare[changed.Index]=changed.Spare;
                }
                foreach(int k in dense)
                {
                    ref var r=ref routes[k];
                    if(r.Dst<0) continue;
                    anchor[k]=r.Anchor;
                    extra[k]=data[r.Dst].Pipe-data[r.Dst].Wanted;
                    if(r.Seed) rows[k].FirstOrder = r.First;
                }
            }

            void Targets()
            {
                var cells=workspace.Begin(S*G);
                var sequence=new int[solo.Count+order.Length];
                solo.CopyTo(sequence); order.CopyTo(sequence,solo.Count);
                var routes=Cells.Reset(ref cells.Targets,rows.Length);
                // Guaranteed-route columns: resolved once, at the first guaranteed
                // route, in the original lookup order (nothing below writes them).
                bool waitRead=false,useWait=false;
                double[] waitCol=null,demandCol=null,fillCol=null;
                for(int k=0;k<rows.Length;k++)
                {
                    var r=rows[k];
                    int src=rows[k].Src,dst=rows[k].Dst,g=rows[k].Good;
                    ref var route=ref routes[k];
                    route.Src=cells.Index(src*G+g); route.Dst=cells.Index(dst*G+g);
                    route.Kept=Kept(r); route.Blocked=Blocked(r); route.Guaranteed=guarantees[k]>=0;
                    route.New=route.Kept && r.Age==0 && r.Margin>0;
                    if(route.Kept) { route.Margin=margin[k]; route.Conv=r.Conv; }
                    route.Flow=flows[k]; route.Waiting=waitingQty[k];
                    route.Anchor=anchor[k]; route.Extra=extra[k];
                    route.Seed=r.SeedAnchor; route.First=r.FirstOrder;
                    if(dst<0) route.Average=r.Avg52;
                    if(src<0 || dst<0) route.Cost=r.CostUnit;
                    if(!route.Guaranteed) continue;
                    int i=dst*G+g;
                    double b=basis[k];
                    if(!waitRead)
                    {
                        waitRead=true;
                        if(markets["localWait"] is JObject wait){ useWait=true; waitCol=A(wait); }
                    }
                    double unfilled;
                    if(useWait) unfilled=waitCol[i];
                    else
                    {
                        demandCol??=A(markets["demand"]);
                        double d=demandCol[i];
                        fillCol??=A(markets["fill"]);
                        unfilled=d*(1-fillCol[i]);
                    }
                    route.Target=b+unfilled;
                }
                var bullion=w.State["continent"]?["bullion"];
                double gold=Scalar.OptionalReal(bullion?["goldStock"])??0,start=Scalar.OptionalReal(bullion?["goldStock0"])??0;
                double growth=gold>0 && start>0 ? gold/start : 1;
                var o=w.State["continent"]?["overseas"];
                var keys=cells.Keys;
                int count=keys.Count;
                var data=Cells.Reset(ref cells.FlowCells,count);
                var bases=A(markets["base"]); var averages=A(markets["flowAvg"]); var prices=A(markets["pe"]);
                double[] shipments=null;
                // Overseas columns: each resolved once, just before its first use,
                // in the same order the per-cell lookups ran (nothing writes them here).
                double[] regionNormal=null,regionPrice=null,purses=null,normalPurses=null,refs=null,cycles=null,inbounds=null;
                bool sideRead=false;
                var sides=false ? w.Column<sbyte>(o["side"]) : default;
                for(int j=0;j<count;j++)
                {
                    int key=keys[j];
                    // floor(key / G) in integers: identical to Math.Floor of the double quotient.
                    int end=key>=0 ? key/G : (key-G+1)/G,g=key-end*G;
                    ref var cell=ref data[j];
                    cell.Good=g;
                    if(end>=0)
                    {
                        cell.Base=bases[key]; cell.Avg=averages[key];
                        cell.Shelf=shelf[key]; cell.Price=prices[key];
                        continue;
                    }
                    int region=~end,i=region*G+g;
                    cell.Region=true;
                    regionNormal??=A(o["normal"]);
                    double normal=regionNormal[i];
                    regionPrice??=A(o["price"]);
                    double price=regionPrice[i];
                    cell.Offer(normal,price);
                    if(!sideRead){ sides=w.Column<sbyte>(o["side"]); sideRead=true; }
                    if(sides[i]!=1) continue;
                    shipments??=A(o["shipped"]);
                    double shipped=0;
                    int h0=i*52;
                    for(int h=0;h<52;h++) shipped+=shipments[h0+h];
                    purses??=A(o["purse"]);
                    double purse=purses[region];
                    normalPurses??=A(o["normalPurse"]);
                    double normalPurse=normalPurses[region]*growth;
                    refs??=A(o["ref"]);
                    double reference=refs[i];
                    cycles??=A(o["cycle"]);
                    double cycle=cycles[i];
                    inbounds??=A(o["inbound"]);
                    double inbound=inbounds[i];
                    cell.Bid(normal,price,purse,normalPurse,reference,cycle,inbound,shipped);
                }
                // Solo decisions set direction flags before any open booking.
                // Each remaining range owns disjoint (endpoint, good) cells.
                var curves=FlowPlanning.Prices(tables);
                int offset=solo.Count;
                FlowPlanning.Allocate(curves,data,routes,sequence,offset,0,offset);
                EachGood(g=>FlowPlanning.Allocate(curves,data,routes,sequence,offset,
                    offset+starts[g],offset+starts[g+1]));
                for(int k=0;k<rows.Length;k++)
                {
                    var r=rows[k];
                    ref var route=ref routes[k];
                    var result=route.Result(data);
                    r.SeedAnchor = result.Seed;
                    r.Anchor = route.Anchor;
                    r.Target = route.Target;
                    r.Flow = flows[k]=result.Flow;
                    if(rows[k].Dst<0) r.Avg52 = result.Average;
                    r.Age=r.Age+1;
                    if (result.Unship)
                    {
                        int i=(rows[k].Nation*S+rows[k].Src)*G+rows[k].Good;
                        w.TradeValues(trade["held"])[i]+=waitingQty[k];
                        Reason(k,"unship",waitingQty[k],r.Blocked);
                        waitingQty[k]=0;
                        r.Waiting=0; r.Unpaid = 0;
                    }
                    r.Order = orders[k]=result.Order;
                }
            }
        }
    }
}
```