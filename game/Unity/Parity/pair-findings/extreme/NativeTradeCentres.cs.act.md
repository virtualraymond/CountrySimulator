# NativeTradeCentres.cs (act)

- C# file: `Unity/Assets/Simulation/Native/NativeTradeCentres.cs`
- JavaScript reference: `core/trade/centre.js`
- Model: claude-opus-5-5 (high effort); 6677 tokens in, 10303 out, about $0.23
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## Changes

1. **Per-nation `PerLevel` cache in `EnsureCentres` and `Month`** (algorithmic + data layout). The original looks up `diplo.union` and scans every bloc with LINQ once per state or building. The new code computes the value lazily once per nation for each call and stores it in a `double[]` indexed by nation. The first evaluation for each nation happens at the same point as before, so any exception is raised in the same place. Work drops from O(states × blocs) to O(nations × blocs). Estimated 3–10× on these two functions in bloc-heavy worlds (unmeasured).
2. **Centre production-method lookup done once** (algorithmic + hot-path hoist). The original ran a LINQ `Where/OrderByDescending/ThenBy/FirstOrDefault` sort over all method rows for every missing centre. The new code does one lazy single-pass selection: true `start` first, then lowest `order`, and the first row wins ties, which is the same result as LINQ's stable sort. It is computed on the first missing centre, then reused. On a new game, where every state is missing, this goes from O(states × M log M) to O(M). Estimated 10–100× on `EnsureCentres` for new games (unmeasured).
3. **`HasPrinciple`: LINQ `Any` with closure replaced by an indexed loop** (allocations). There is no closure or enumerator allocation. Iteration order and short-circuiting are identical, and a null `blocs` still throws `ArgumentNullException`. Estimated 1.5–2× on uncached `PerLevel` calls (unmeasured).
4. **Indexed `for` loops over `JArray` instead of `foreach` enumerators in `EnsureCentres` and `Month`** (allocations). `Month` falls back to the original `foreach` if `buildings` is not a `JArray`, so cast and exception behaviour is unchanged. Estimated around 5–10% on the scan loops (unmeasured).
5. **`Share`: `b["levels"]` token read once instead of twice** (micro, fewer dictionary lookups). Estimated <5% (unmeasured).

Considered and left out: hoisting the `w.State["fiscal"]` and `labour.wage` checks out of the `EnsureCentres` loop. `Share`, `BuildingMetrics.Put` or `EnsureStaff` could in principle change those values mid-loop, and the gain would be negligible.

## Risks

- **Change 1:** this assumes nothing called inside the loops changes `diplo.union`, `diplo.blocs` or a nation's leader during one call. Those calls are `Share`/`SoleOwner.Restore`, `BuildingMetrics.Put`, `NativeLabour.EnsureStaff` and `NewCentre`. They are not expected to touch diplomacy, but those files were not visible to confirm it.
- **Change 2:** results are identical. The only difference is malformed method rows: if both `start` and `order` keys would throw on different rows, the exception raised first may come from a different row than with LINQ's key-evaluation order. It also assumes `w.Data` (tables) does not change while `EnsureCentres` runs.
- **Changes 3–5:** none.

```csharp
using System;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeTrade
    {
        const string Centre="trade_centre";
        static int Leader(NativeWorld w,int n) => n>=0 && w.State["diplo"]?["union"] is JObject u?At(w,u,n):-1;

        static bool HasPrinciple(NativeWorld w,int leader,string principle)
        {
            if(leader<0) return false;
            var blocs=(JArray)w.State["diplo"]["blocs"];
            if(blocs==null) throw new ArgumentNullException("source");
            for(int i=0;i<blocs.Count;i++)
            {
                var b=blocs[i];
                if(Scalar.Integer(b["leader"])==leader && Scalar.OptionalInteger(b["principles"]?[principle])>0) return true;
            }
            return false;
        }

        public static double PerLevel(NativeWorld w,int n)
        {
            int leader=Leader(w,n);
            return 4800*(1+(n>=0 && leader==n?.25:0)+(HasPrinciple(w,leader,"external_trade")?.25:0));
        }

        // Per-call lazy cache: PerLevel depends only on the nation and diplomacy state, which the callers do not change.
        // Values are always >= 4800, so 0 marks "not yet computed".
        static double PerLevelCached(NativeWorld w,int n,ref double[] cache)
        {
            if(n<0) return PerLevel(w,n);
            if(cache==null) cache=new double[Math.Max(16,n+1)];
            else if(n>=cache.Length) Array.Resize(ref cache,Math.Max(cache.Length*2,n+1));
            double v=cache[n];
            if(v==0) { v=PerLevel(w,n); cache[n]=v; }
            return v;
        }

        static double[] Carried(NativeWorld w)
        {
            var units=new double[Scalar.Integer(w.State["dims"]["nStates"])];
            foreach(var route in TradeRows.Get(w))
            {
                double q=route.Avg??route.Flow;
                if(!(q>0)) continue;
                int src=route.Src,dst=route.Dst;
                if(src>=0) units[src]+=q;
                if(dst>=0) units[dst]+=q;
            }
            return units;
        }

        static int Levels(double size) => Math.Max(1,(int)Math.Ceiling(size-1e-6));
        static bool Open(JToken b) => BuildingMetrics.KindOf(b)==Centre && Scalar.OptionalFlag(b["closed"])!=true;
        static bool Enabled(NativeWorld w) => w.Data["buildings"]?["index"]?[Centre]!=null;

        // Trade centres always have a single share held by local owners.
        static void Share(JObject b)
        {
            NativeFirms.SoleOwner.Restore(b,b);
            var share=(b["shares"] as JArray)?.First as JObject ?? new JObject();
            share["type"]=b["ownerType"];
            share["id"]=b["ownerNation"];
            var levels=b["levels"];
            share["lv"]=(Scalar.OptionalInteger(levels)??0)>0?Scalar.Integer(levels):Levels(Math.Max(Scalar.OptionalReal(b["built"])??0,Scalar.Real(b["capacity"])));
            NativeWorld.Put(share,"book",Scalar.OptionalReal(b["book"])??0);
            NativeWorld.Put(share,"cash",Scalar.OptionalReal(b["cash"])??0);
            share["loanIds"]=b["loanIds"]??new JArray();
            share["missedMonths"]=b["missedMonths"]??0;
            share["arrearsWeek"]=b["arrearsWeek"]??-1;
            if(Scalar.OptionalFlag(b["bankHeld"])==true) share["heldBy"]=b["heldBy"]; else share.Remove("heldBy");
            b["shares"]=new JArray(share);
        }

        // Same result as Where(building==Centre).OrderByDescending(start).ThenBy(order).FirstOrDefault(): stable, first wins ties.
        static JToken CentreMethod(NativeWorld w)
        {
            var rows=w.Data["methods"]?["rows"] as JArray ?? new JArray();
            JToken best=null;
            bool bestStart=false;
            int bestOrder=0;
            for(int i=0;i<rows.Count;i++)
            {
                var m=rows[i];
                if(Scalar.Text(m["building"])!=Centre) continue;
                bool start=Scalar.OptionalFlag(m["start"])??false;
                int order=Scalar.OptionalInteger(m["order"])??0;
                if(best==null || (start && !bestStart) || (start==bestStart && order<bestOrder))
                {
                    best=m; bestStart=start; bestOrder=order;
                }
            }
            return best;
        }

        static JObject NewCentre(NativeWorld w,int state,double capacity,ref JToken method,ref bool methodDone)
        {
            if(!methodDone) { method=CentreMethod(w); methodDone=true; }
            // Fixed centres have no construction crew or construction materials.
            return new JObject { ["id"]=Id(w,"states",state)+":"+Centre, ["type"]=Centre, ["method"]=Scalar.Text(method?["id"]),
                ["state"]=state, ["capacity"]=capacity, ["built"]=capacity, ["levels"]=Levels(capacity), ["run"]=1, ["cash"]=0,
                ["held"]=new JObject(), ["outAvg"]=new JObject(), ["soldAvg"]=new JObject(), ["inStock"]=new JObject(),
                ["inFill"]=new JArray(), ["short"]=false, ["emptyMonths"]=0, ["sales"]=(double?)null, ["runNoted"]=1,
                ["coverMonth"]=0, ["lossMonth"]=0, ["acct"]=new JObject { ["made"]=0, ["sold"]=0, ["mainSold"]=0, ["revenue"]=0,
                ["wages"]=0, ["inputs"]=0, ["profit"]=0, ["dividend"]=0, ["retained"]=0, ["svc"]=0 }, ["vintage"]=-1,
                ["ownerNation"]=Nation(w,state), ["ownerType"]=3, ["book"]=0, ["loanIds"]=new JArray(), ["arrearsWeek"]=-1,
                ["missedMonths"]=0, ["lossWeeks"]=0, ["mothballed"]=false, ["closed"]=false };
        }

        public static int EnsureCentres(NativeWorld w)
        {
            if(!Enabled(w)) return 0;
            var buildings=(JArray)w.State["buildings"];
            var units=Carried(w);
            var byState=new JObject[units.Length];
            int count=buildings.Count;
            for(int k=0;k<count;k++)
            {
                var b=(JObject)buildings[k];
                if(Open(b)) byState[BuildingMetrics.StateOf(b)]??=b;
            }
            double[] per=null;
            JToken method=null;
            bool methodDone=false;
            int added=0;
            for(int i=0;i<units.Length;i++)
            {
                var b=byState[i];
                int n=Nation(w,i);
                if(b==null)
                {
                    b=NewCentre(w,i,units[i]/PerLevelCached(w,n,ref per),ref method,ref methodDone);
                    buildings.Add(b);
                    if(w.State["fiscal"] is JObject) BuildingMetrics.Put(b,BuildingMetrics.Field.Profit,0);
                    added++;
                }
                b["ownerType"]=3;
                b["ownerNation"]=n;
                b.Remove("purpose");
                b["mothballed"]=false;
                b["hold"]=false;
                if((Scalar.OptionalReal(b["moth"])??0)!=0) b["moth"]=0;
                if(w.State["fiscal"] is JObject) BuildingMetrics.Put(b,BuildingMetrics.Field.Cap,1);
                Share(b);
                if(byState[i]==null && w.State["labour"]?["wage"] is JObject) NativeLabour.EnsureStaff(w,b);
            }
            return added;
        }

        static void SizeCentre(NativeWorld w,JObject b,double[] units,ref double[] per)
        {
            if(!Open(b)) return;
            int s=BuildingMetrics.StateOf(b);
            double cap=Scalar.Real(b["capacity"]),need=units[s]/PerLevelCached(w,Nation(w,s),ref per);
            double next=need>cap?need:need<cap*.9?need/.9:cap;
            if(next==cap) return;
            NativeWorld.Put(b,"capacity",next);
            NativeWorld.Put(b,"built",next);
            b["levels"]=Levels(next);
            Share(b);
        }

        public static void Month(NativeWorld w,JArray reasons,JObject scratch)
        {
            if(Enabled(w))
            {
                var units=Carried(w);
                double[] per=null;
                var all=w.State["buildings"];
                if(all is JArray arr)
                {
                    for(int k=0;k<arr.Count;k++) SizeCentre(w,(JObject)arr[k],units,ref per);
                }
                else
                {
                    foreach(JObject b in all) SizeCentre(w,b,units,ref per);
                }
            }
            if(!(w.State["trade"]?["book"] is JObject book)) return;
            var ring=w.TradeValues(book["ring"]);
            var month=w.TradeValues(book["month"]);
            ring.RollMonth(month,new GameDate(Scalar.Integer(w.State["week"])).Month,D(w,book,"year"));
        }
    }
}
```