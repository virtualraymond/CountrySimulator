# NativeLabourPrices.cs (act)

- C# file: `Unity/Assets/Simulation/Native/NativeLabourPrices.cs`
- JavaScript reference: `core/market/curve.js`
- Model: claude-opus-5-5 (high effort); 5672 tokens in, 8116 out, about $0.18
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

1. **Changes**

1. **Allocations / hot path (Scale, bloc lookup):** `diplo["blocs"].FirstOrDefault(lambda)` is replaced by a direct loop. A `JArray` is walked by index; any other token keeps the enumerator. This removes the closure, the delegate and the LINQ call. A null source still throws `ArgumentNullException("source")`, as LINQ did. Estimated 1.2–1.5x on `Scale` when the nation is in a union (unmeasured).
2. **Short-circuit (Scale):** the type checks for `tenements`, `university` and `government_offices` now run before the `buildings` table `Find`. Those types no longer pay for the lookup and group-string extraction. The return value is unchanged because the group is only read when the type is none of the three. Estimated 1.1–1.3x on `Scale` for those buildings (unmeasured).
3. **Hoisting (Scale, `Has`):** `t.Has("techs")`, `t["techs"]` and its `Count` are looked up once instead of up to twice per tech. `w.State["nations"]["tech"]` is still only read when a tech is found, so any exceptions happen at the same point. Estimated 1.05–1.15x on `Scale` (unmeasured).
4. **Hot path (Price, outputs):** `b["soldAvg"] as JObject` and `b["held"] as JObject` are read once per call instead of once per output. Each flow's index is computed once instead of twice; the `s*NG` / `s*NK` products are precomputed (integer arithmetic, same results). `YieldApplies` is cached in a local. Estimated 1.05–1.2x on `Price` for multi-output recipes (unmeasured).
5. **Hot path (Price, inputs):** the per-iteration `shortage` test is replaced by two specialised loops. Costs are accumulated in the same order with the same arithmetic. Estimated about 1.02–1.05x (unmeasured).
6. **Not done:** the largest remaining cost is `new WagePrices(w)` on every `SalesShare` / `ExpectedWeek` call. Making it cached or lazily built could change when column snapshots are taken, and when errors are raised. It could also break other `partial NativeLabour` files that read its fields. I left it unchanged (see Risks).

2. **Risks**

- **Change 2:** behaviour changes only if `NativeData.Tables(...).Find("buildings", type)` throws or has side effects for those three types. It is expected to be a pure lookup.
- **Change 6 (not applied):** caching `WagePrices` per world/tick, or constructing its columns lazily, would likely be the order-of-magnitude win for callers in loops. It needs callers in other files to pass a shared instance, and confirmation that `NumericColumn` construction is side-effect- and error-free.
- Changes 1, 3, 4 and 5 are intended to be behaviour-identical: same values, same evaluation order and the same exceptions.

3. **Optimised file**

```csharp
using System;
using System.Collections.Generic;
using Ledger.Simulation.Markets;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeLabour
    {
        static double Scale(NativeWorld w,JObject b)
        {
            double levels=Scalar.OptionalReal(b["levels"])??0;
            string type=Scalar.Text(b["type"]);
            if(levels<=1 || type=="construction" || Flag(b["plot"])) return 1;
            var t=NativeData.Tables(w.Data);
            if(type!="tenements" && type!="university" && type!="government_offices")
            {
                string group=Scalar.Text(t.Find("buildings",type)?["group"])??"";
                if(!group.StartsWith("Mines",StringComparison.Ordinal) && !group.StartsWith("Land",StringComparison.Ordinal) &&
                    !group.StartsWith("Works",StringComparison.Ordinal)) return 1;
            }
            int n=Nation(w,Scalar.Integer(b["state"])),cap=20;
            if(n>=0)
            {
                if(t.Has("techs"))
                {
                    var techs=t["techs"];
                    int count=techs.Count;
                    int k1=techs.IndexOf("P-45");
                    bool has45=k1>=0 && At(w,w.State["nations"]["tech"],n*count+k1)==1;
                    int k2=techs.IndexOf("P-51");
                    bool has51=k2>=0 && At(w,w.State["nations"]["tech"],n*count+k2)==1;
                    cap+=(has45?10:0)+(has51?20:0);
                }
                var diplo=w.State["diplo"] as JObject;
                int leader=(int)At(w,diplo?["union"],n,-1);
                if(leader>=0)
                {
                    var blocs=diplo["blocs"];
                    if(blocs==null) throw new ArgumentNullException("source");
                    JToken bloc=null;
                    if(blocs is JArray arr)
                    {
                        for(int i=0,c=arr.Count;i<c;i++)
                        {
                            var x=arr[i];
                            if(Scalar.Integer(x["leader"])==leader){bloc=x;break;}
                        }
                    }
                    else
                    {
                        foreach(var x in (IEnumerable<JToken>)blocs)
                        {
                            if(Scalar.Integer(x["leader"])==leader){bloc=x;break;}
                        }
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
                NG=Scalar.Integer(state["dims"]["nGoods"]);
                var services=state["services"] as JObject;
                NK=services?["pe"] is JObject pe ? w.Column(pe).Length/Scalar.Integer(state["dims"]["nStates"]) : 0;
                Goods=new NativeWorld.NumericColumn(w,state["markets"]?["pe"]);
                Services=new NativeWorld.NumericColumn(w,services?["pe"]);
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
            bool yield=r.YieldApplies;
            double fertility=1;
            if(yield)
            {
                var row=prices.States[s];
                fertility=prices.Fertility.At(s,Scalar.OptionalReal(row["farmYield"])??Scalar.OptionalReal(row["fertility"])??1);
            }
            double rev=0,cost=0,low=1;
            int baseG=s*prices.NG,baseK=s*prices.NK;
            sold=0;bool any=false;
            JObject soldAvg=null,held=null;
            if(sales){soldAvg=b["soldAvg"] as JObject;held=b["held"] as JObject;}
            foreach(var f in r.Outputs)
            {
                bool svc=f.IsService;
                int idx=(svc?baseK:baseG)+f.Index;
                double mult=svc?1:prices.Output.At(idx);
                double qty=f.PerCapacity*mult;
                if(yield) qty*=fertility;
                rev+=qty*(svc?prices.Services.At(idx):prices.Goods.At(idx));
                if(!sales || svc) { sold=1;continue; }
                double full=f.PerCapacity*cap*scale*mult;
                if(yield) full*=fertility;
                if(!(full>0))continue;
                any=true;
                var g=prices.Items[f.Index];string id=Scalar.Text(g["id"]);
                if(!(NativeWorld.Shelf.Read(soldAvg,id) is double sale)) { sold=1;continue; }
                double cover=PriceCurve.ForGood(id,Scalar.Text(g["spoil"]),Scalar.OptionalReal(g["spoilWeek"])??0,Scalar.OptionalReal(g["cover"])??0).Cover;
                double heldQ=NativeWorld.Shelf.Read(held,id)??0;
                double plan=Math.Max(0,Math.Min(full,(double)sale+(cover*(double)sale-heldQ)/4));
                sold=Math.Max(sold,plan/full);
            }
            sold=any ? Math.Min(1,sold) : 1;
            if(!shortage)
            {
                foreach(var f in r.Inputs)
                {
                    bool svc=f.IsService;
                    int idx=(svc?baseK:baseG)+f.Index;
                    cost+=f.PerCapacity*(svc?prices.Services.At(idx):prices.Goods.At(idx));
                }
            }
            else
            {
                foreach(var f in r.Inputs)
                {
                    if(f.PerCapacity<=0)continue;
                    bool svc=f.IsService;
                    int idx=(svc?baseK:baseG)+f.Index;
                    double fill=svc?prices.ServiceFill.At(idx,1):prices.Fill.At(idx,1);
                    fill=Math.Max(0,Math.Min(1,fill));low=Math.Min(low,fill);
                    cost+=fill*f.PerCapacity*(svc?prices.Services.At(idx):prices.Goods.At(idx));
                }
                rev*=.5+.5*low;
            }
            foreach(var f in r.Running)
            {
                bool svc=f.IsService;
                int idx=(svc?baseK:baseG)+f.Index;
                cost+=f.PerCapacity*(svc?prices.Services.At(idx):prices.Goods.At(idx));
            }
            rev*=scale;cost*=scale;
            for(int i=0;i<lines.Length;i++){var x=lines[i];cost+=x.PerCap*wage*x.Ladder;}
            return (rev*cap,cost*cap);
        }
    }
}
```