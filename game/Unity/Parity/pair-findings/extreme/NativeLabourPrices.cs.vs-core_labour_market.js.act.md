# NativeLabourPrices.cs (act)

- C# file: `Unity/Assets/Simulation/Native/NativeLabourPrices.cs`
- JavaScript reference: `core/labour/market.js`
- Model: claude-opus-5-5 (high effort); 38568 tokens in, 21218 out, about $0.58
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## Changes

Ranked from largest to smallest expected gain. All speedups are estimates and unmeasured.

1. **Per-good metadata cache in the sales path** (caching / data layout). Each goods row's `id` and its `PriceCurve.ForGood(...).Cover` are now cached per row of `Data.goods.rows`, in an array indexed by good. Before, every sold output did 4 JSON lookups plus a `ForGood` call on every `Price` call. The cover is computed lazily, only at the point where the original computed it, so calls and exceptions happen in the same order. Each cached slot checks that its row is still the same object, which guards against a row being replaced. Estimate: about 1.3–2× on `SalesShare` and other `sales=true` calls; larger if `ForGood` allocates.
2. **`Scale` table-derived caches** (hash lookups / caching). Two things are cached per data object: whether a building type is eligible for scaling (the `Find("buildings")` group lookup plus the type and `StartsWith` checks), and the indices of techs `P-45` and `P-51`. The tech cache removes two linear `IndexOf` scans per call. `At(...)` is still evaluated in the original order and under the original conditions, and `techs.Count` is still read live. Estimate: about 1.3–2× on `Scale`, which runs on every `Price` call.
3. **LINQ `FirstOrDefault` with a capturing lambda replaced by a direct loop** (allocations). This removes the closure, the delegate and the enumerator allocation; a `JArray` gets an indexed loop. A null `blocs` still throws `ArgumentNullException("source")`, as LINQ did. Estimate: one to three fewer allocations per call, about 5–10% of `Scale`.
4. **Hot-path restructuring in `Price`** (hoisting). Three things change:
   - `s*NG` and `s*NK` are computed once per call.
   - Each flow's index is computed once and shared by its output-multiplier and price lookups.
   - `b["soldAvg"]` and `b["held"]` are read once per call instead of once per output.
   - The `!shortage` branch is split out of the input loop.

   The floating-point expressions are kept exactly as written. Estimate: 5–15% of `Price`.
5. **`WagePrices` constructor** (hoisting). `state["dims"]` and `services["pe"]` are looked up once each, with the same evaluation order and the same exception points. Estimate: under 5% of construction.

Not done, because behaviour could change without changes to other files:
- **Reusing one `WagePrices` across the `SalesShare` / `ExpectedWeek` calls in a week.** This needs an invalidation hook in `NativeWorld` for when market or service columns change.
- **A sold-only path for `SalesShare` that skips the input, running-goods and wage loops.** This is only safe if `NumericColumn.At` can never throw on an index; I can't confirm that from this file.

## Risks

- **Change 1:** if game data mutates a goods row's `spoil`, `spoilWeek` or `cover` fields in place, the cached cover would be stale. Replacing the row object is detected. This also assumes `PriceCurve.ForGood` is a pure function of its arguments.
- **Change 2:** if a `buildings` row's `group`, or the `techs` table, is mutated in place on the same `w.Data` object, the cached results would be stale. Loading new data as a new object is safe. If `w.Data` turns out to be a value type, the cache never hits; results stay correct, only slower.
- **Changes 3–5:** none.

```csharp
using System;
using System.Collections.Concurrent;
using System.Runtime.CompilerServices;
using System.Threading;
using Ledger.Simulation.Markets;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeLabour
    {
        // ---------------------------------------------------------------- static-table caches (keyed on the data object)

        sealed class ScaleMeta
        {
            internal readonly ConcurrentDictionary<string,bool> Eligible=new ConcurrentDictionary<string,bool>(StringComparer.Ordinal);
            internal TechSlots Techs;
        }

        sealed class TechSlots
        {
            internal readonly bool Has;
            internal readonly int K45,K51;
            internal TechSlots(bool has,int k45,int k51){Has=has;K45=k45;K51=k51;}
        }

        static readonly ConditionalWeakTable<object,ScaleMeta> scaleMetas=new ConditionalWeakTable<object,ScaleMeta>();
        static readonly ConditionalWeakTable<object,ScaleMeta>.CreateValueCallback newScaleMeta=_=>new ScaleMeta();

        static ScaleMeta ScaleMetaOf(object data)
        {
            if(data==null) return null;
            if(scaleMetas.TryGetValue(data,out var m)) return m;
            return scaleMetas.GetValue(data,newScaleMeta);
        }

        sealed class GoodMeta
        {
            sealed class Box { internal readonly double V; internal Box(double v){V=v;} }
            internal readonly JToken Row;
            internal readonly string Id;
            Box cover;
            internal GoodMeta(JToken row){Row=row;Id=Scalar.Text(row["id"]);}
            internal double Cover()
            {
                var c=Volatile.Read(ref cover);
                if(c!=null) return c.V;
                double v=PriceCurve.ForGood(Id,Scalar.Text(Row["spoil"]),Scalar.OptionalReal(Row["spoilWeek"])??0,Scalar.OptionalReal(Row["cover"])??0).Cover;
                Volatile.Write(ref cover,new Box(v));
                return v;
            }
        }

        sealed class GoodsMeta
        {
            internal readonly GoodMeta[] Slots;
            internal GoodsMeta(int n){Slots=new GoodMeta[n];}
        }

        static readonly ConditionalWeakTable<JArray,GoodsMeta> goodsMetas=new ConditionalWeakTable<JArray,GoodsMeta>();
        static readonly ConditionalWeakTable<JArray,GoodsMeta>.CreateValueCallback newGoodsMeta=k=>new GoodsMeta(k.Count);

        static GoodMeta GoodOf(JToken items,int index)
        {
            if(items is JArray arr)
            {
                int n=arr.Count;
                if((uint)index<(uint)n)
                {
                    if(!goodsMetas.TryGetValue(arr,out var gm)) gm=goodsMetas.GetValue(arr,newGoodsMeta);
                    JToken row=arr[index];
                    var slots=gm.Slots;
                    if(slots.Length==n)
                    {
                        var m=Volatile.Read(ref slots[index]);
                        if(m!=null && ReferenceEquals(m.Row,row)) return m;
                        m=new GoodMeta(row);
                        Volatile.Write(ref slots[index],m);
                        return m;
                    }
                    return new GoodMeta(row);
                }
            }
            return new GoodMeta(items[index]);
        }

        // ---------------------------------------------------------------- scale

        static double Scale(NativeWorld w,JObject b)
        {
            double levels=Scalar.OptionalReal(b["levels"])??0;
            string type=Scalar.Text(b["type"]);
            if(levels<=1 || type=="construction" || Flag(b["plot"])) return 1;
            var t=NativeData.Tables(w.Data);
            var meta=ScaleMetaOf(w.Data);
            bool eligible;
            if(type==null || meta==null || !meta.Eligible.TryGetValue(type,out eligible))
            {
                string group=Scalar.Text(t.Find("buildings",type)?["group"])??"";
                eligible=!(type!="tenements" && type!="university" && type!="government_offices" &&
                    !group.StartsWith("Mines",StringComparison.Ordinal) && !group.StartsWith("Land",StringComparison.Ordinal) &&
                    !group.StartsWith("Works",StringComparison.Ordinal));
                if(type!=null && meta!=null) meta.Eligible.TryAdd(type,eligible);
            }
            if(!eligible) return 1;
            int n=Nation(w,Scalar.Integer(b["state"])),cap=20;
            if(n>=0)
            {
                TechSlots ts=meta!=null ? Volatile.Read(ref meta.Techs) : null;
                if(ts==null)
                {
                    bool has=t.Has("techs");
                    int k45=-1,k51=-1;
                    if(has){k45=t["techs"].IndexOf("P-45");k51=t["techs"].IndexOf("P-51");}
                    ts=new TechSlots(has,k45,k51);
                    if(meta!=null) Volatile.Write(ref meta.Techs,ts);
                }
                bool h45=ts.Has && ts.K45>=0 && At(w,w.State["nations"]["tech"],n*t["techs"].Count+ts.K45)==1;
                bool h51=ts.Has && ts.K51>=0 && At(w,w.State["nations"]["tech"],n*t["techs"].Count+ts.K51)==1;
                cap+=(h45?10:0)+(h51?20:0);
                var diplo=w.State["diplo"] as JObject;
                int leader=(int)At(w,diplo?["union"],n,-1);
                if(leader>=0)
                {
                    JToken blocs=diplo["blocs"];
                    if(blocs==null) throw new ArgumentNullException("source");
                    JToken bloc=null;
                    if(blocs is JArray arr)
                    {
                        for(int i=0;i<arr.Count;i++)
                        {
                            var x=arr[i];
                            if(Scalar.Integer(x["leader"])==leader){bloc=x;break;}
                        }
                    }
                    else
                    {
                        foreach(var x in blocs)
                            if(Scalar.Integer(x["leader"])==leader){bloc=x;break;}
                    }
                    if(Scalar.OptionalInteger((bloc?["principles"] as JObject)?["transport"])>=3) cap+=10;
                }
            }
            return 1+.01*(Math.Min(levels,cap)-1);
        }

        public static double SalesShare(NativeWorld w,JObject bd)
        {
            Price(w,bd,Staff(w,bd),Scalar.OptionalReal(bd["wage"])??0,false,true,out double sold);
            return sold;
        }

        public static JObject ExpectedWeek(NativeWorld w,JObject bd,double? wage=null)
        {
            var x=Price(w,bd,Staff(w,bd),wage??Scalar.Real(bd["wage"]),false,false,out _);

            return new JObject { ["rev"]=x.Revenue, ["cost"]=x.Cost };
        }

        sealed class WagePrices
        {
            internal readonly NativeWorld.NumericColumn Goods,Services,Output,Fertility,ServiceFill,Fill;
            internal readonly int NG,NK;
            internal readonly JToken States,Items;
            internal WagePrices(NativeWorld w)
            {
                var state=w.State;
                var dims=state["dims"];
                NG=Scalar.Integer(dims["nGoods"]);
                var services=state["services"] as JObject;
                var servicesPe=services?["pe"];
                NK=servicesPe is JObject pe ? w.Column(pe).Length/Scalar.Integer(dims["nStates"]) : 0;
                Goods=new NativeWorld.NumericColumn(w,state["markets"]?["pe"]);
                Services=new NativeWorld.NumericColumn(w,servicesPe);
                Output=new NativeWorld.NumericColumn(w,state["mods"]?["output"]);
                Fertility=new NativeWorld.NumericColumn(w,state["states"]?["fertility"]);
                ServiceFill=new NativeWorld.NumericColumn(w,services?["fill"]);
                Fill=new NativeWorld.NumericColumn(w,(state["invest"] as JObject)?["fillLast"]);
                States=w.Data["states"]?["rows"];Items=w.Data["goods"]?["rows"];
            }
        }

        static (double Revenue,double Cost) Price(NativeWorld w,JObject b,JobLine[] lines,double wage,bool shortage,bool sales,out double sold,WagePrices prices=null,Recipe method=null)
        {
            prices??=new WagePrices(w);
            var r=method??Method(w,b);int s=Scalar.Integer(b["state"]);
            double cap=Scalar.Real(b["capacity"]),scale=Scale(w,b);
            bool yieldApplies=r.YieldApplies;
            double fertility=1;
            if(yieldApplies)
            {
                var row=prices.States[s];
                fertility=prices.Fertility.At(s,Scalar.OptionalReal(row["farmYield"])??Scalar.OptionalReal(row["fertility"])??1);
            }
            int sNG=s*prices.NG,sNK=s*prices.NK;
            double rev=0,cost=0,low=1;
            sold=0;bool any=false;
            JObject soldAvg=null,held=null;bool shelves=false;
            foreach(var f in r.Outputs)
            {
                bool svc=f.IsService;
                int i=(svc?sNK:sNG)+f.Index;
                double mult=svc?1:prices.Output.At(i);
                double qty=f.PerCapacity*mult;
                if(yieldApplies) qty*=fertility;
                rev+=qty*(svc?prices.Services:prices.Goods).At(i);
                if(!sales || svc) { sold=1;continue; }
                double full=f.PerCapacity*cap*scale*mult;
                if(yieldApplies) full*=fertility;
                if(!(full>0))continue;
                any=true;
                var gm=GoodOf(prices.Items,f.Index);
                if(!shelves){soldAvg=b["soldAvg"] as JObject;held=b["held"] as JObject;shelves=true;}
                if(!(NativeWorld.Shelf.Read(soldAvg,gm.Id) is double sale)) { sold=1;continue; }
                double cover=gm.Cover();
                double heldQ=NativeWorld.Shelf.Read(held,gm.Id)??0;
                double plan=Math.Max(0,Math.Min(full,(double)sale+(cover*(double)sale-heldQ)/4));
                sold=Math.Max(sold,plan/full);
            }
            sold=any ? Math.Min(1,sold) : 1;
            if(!shortage)
            {
                foreach(var f in r.Inputs)
                {
                    bool svc=f.IsService;
                    cost+=f.PerCapacity*(svc?prices.Services:prices.Goods).At((svc?sNK:sNG)+f.Index);
                }
            }
            else
            {
                foreach(var f in r.Inputs)
                {
                    if(f.PerCapacity<=0)continue;
                    bool svc=f.IsService;
                    int i=(svc?sNK:sNG)+f.Index;
                    double fill=(svc?prices.ServiceFill:prices.Fill).At(i,1);
                    fill=Math.Max(0,Math.Min(1,fill));low=Math.Min(low,fill);
                    cost+=fill*f.PerCapacity*(svc?prices.Services:prices.Goods).At(i);
                }
                rev*=.5+.5*low;
            }
            foreach(var f in r.Running)
            {
                bool svc=f.IsService;
                cost+=f.PerCapacity*(svc?prices.Services:prices.Goods).At((svc?sNK:sNG)+f.Index);
            }
            rev*=scale;cost*=scale;
            foreach(var x in lines) cost+=x.PerCap*wage*x.Ladder;
            return (rev*cap,cost*cap);
        }
    }
}
```