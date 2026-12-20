# NativeFirmsSale.cs (act)

- C# file: `Unity/Assets/Simulation/Native/NativeFirmsSale.cs`
- JavaScript reference: `core/finance/firms.js`
- Model: claude-opus-5-5 (high effort); 30712 tokens in, 10514 out, about $0.33
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## Changes

Ranked from largest to smallest expected gain. All speedups are estimates and unmeasured.

1. **Caching (unit build cost per building):** `HeldPrice` and the price pass of `SellHeldTo` called `UnitBuildCost` once for every share. All of those calls use the same type and state, and nothing changes the world between them. The cost is now computed once per building, and only when the first share needs it. With k held shares this does roughly k× less of the most expensive work. Expect about 1× for one share and k× for k shares (unmeasured).
2. **Hoisting (`UnitBuildCost`):** `Price(g)` re-read `w.State["markets"]["pe"]` and re-parsed `w.State["dims"]["nGoods"]` on every call. That happens once per good returned by `NativeServices.PointQty`, and once per material. The two goods tables (`rows` and `index`) were also looked up again on every call. All four are now read lazily on first use and then reused. Because the reads happen at the same first-use point, a missing token still throws at the same place as before. Expect about 1.3–2× on the service and material path (unmeasured).
3. **Allocations (LINQ removal):** the `OfType`/`Where`/`Sum`/`Select`/`ToArray` chains in `HeldPrice`, `SellHeld`, `SellHeldTo` and `PriceOf` are replaced with plain loops. This removes the iterator and delegate allocations. Summation stays in the same order, so floating-point results are bit-identical. Expect about 1.1–1.3× on these methods (unmeasured).
4. **Repeated lookup (`PrivatizationPrice`):** this method looked up the buildings row, then `UnitBuildCost` looked it up again. The row now goes to a private `UnitBuildCostOf` helper. Expect about 1.05× (unmeasured).

Kept on purpose:
- The wage term is still computed even when the construction price later overrides it, so any error it raises still happens.
- `Debts(w,h)` is still enumerated twice in `SellHeldTo`, as before. It may be lazy, so it is not turned into a list.
- `Multi(bd)` is still called each time it was called before.

## Risks

- **Change 1:** this assumes `UnitBuildCost` is a pure function, which the JS reference supports. It is only called fewer times within one pricing pass. It is not cached across iterations of `SellHeld`, where sales happen in between.
- **Change 2:** this assumes `NativeServices.PointQty` does not replace the `markets.pe` token while its results are being read. The JS reads the same array throughout.
- **Changes 3–4:** none.
- **Not done (needs other files):** a cross-call cache of unit cost per (type, state), invalidated when prices or wages change, would give a much larger gain. It needs hooks in the market and labour code, so it is left out.

```csharp
using System;
using System.Collections.Generic;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeFirms
    {
        static int Professions(NativeWorld w) => Math.Max(1,(w.Data["professions"]?["rows"] as JArray)?.Count??0);
        public static double UnitBuildCost(NativeWorld w,string type,int s,bool atBase=false) =>
            UnitBuildCostOf(w,Row(w,"buildings",type),s,atBase);
        static double UnitBuildCostOf(NativeWorld w,JToken row,int s,bool atBase)
        {
            if (row==null) return 0;
            // lazily hoisted tokens: read once at first use (same point an error would have been raised before)
            JToken pe=null; int nG=0; bool peInit=false;
            JToken goodsRows=null, goodsIndex=null;
            double Price(int g)
            {
                if (atBase)
                {
                    if (goodsRows==null) goodsRows=w.Data["goods"]["rows"];
                    return D(goodsRows[g],"basePrice",1);
                }
                if (!peInit) { pe=w.State["markets"]["pe"]; nG=Scalar.Integer(w.State["dims"]["nGoods"]); peInit=true; }
                return Col(w,pe,s*nG+g);
            }
            double PriceOf(string good)
            {
                if (goodsIndex==null) goodsIndex=w.Data["goods"]["index"];
                return Scalar.OptionalInteger(goodsIndex[good]) is int g ? Price(g) : 0;
            }
            int hands=Scalar.OptionalInteger(w.Data["professions"]?["index"]?["hands"])??0;
            double cp=(Has(w.Data["methods"])?13:1)*Col(w,w.State["labour"]["wage"],s*Professions(w)+hands);
            if (!(row["build"] is JObject build))
                return D(row,"buildLabourWeeks")*cp+(D(row,"buildIron")!=0?D(row,"buildIron")*PriceOf("iron"):0);
            if (NativeServices.ServiceOf(w)>=0)
            {
                cp=atBase?0:NativeServices.CpPrice(w,s);
                if (!(cp>0))
                {
                    cp=0;
                    foreach (var (g,q) in NativeServices.PointQty(w,s)) cp+=q*Price(g);
                }
            }
            double cost=D(build,"crewWeeks")*cp;
            if (build["materials"] is JArray mats) foreach (var m in mats) cost+=D(m,"qty")*PriceOf(Scalar.Text(m["good"]));
            return cost;
        }
        public static double PrivatizationPrice(NativeWorld w,JObject bd)
        {
            string type=Scalar.Text(bd["type"]);
            var row=Row(w,"buildings",type);
            double pts=D(row?["build"],"crewWeeks");
            double per=UnitBuildCostOf(w,row,Scalar.Integer(bd["state"]),true)*D(bd,"capacity")/Levels(bd);
            return .25*per*(pts>0 && pts<100?100/pts:1);
        }
        public static double BasePrice(NativeWorld w,JObject bd) => PrivatizationPrice(w,bd)*500/250;
        static (double debt,double price) PriceOf(NativeWorld w,JObject bd,JObject h)
        {
            double debt=0;
            foreach (var l in Debts(w,h)) debt+=Owed(l);
            double replacement=D(bd,"capacity")*(D(h,"lv")/Levels(bd))*UnitBuildCost(w,Scalar.Text(bd["type"]),Scalar.Integer(bd["state"]));
            return (debt,Math.Max(0,Math.Min(debt,replacement)));
        }
        /// <summary>PriceOf(...).price with the building's unit build cost computed once (lazily) per pass.</summary>
        static double SalePrice(NativeWorld w,JObject bd,JObject h,ref double unit,ref bool haveUnit)
        {
            double debt=0;
            foreach (var l in Debts(w,h)) debt+=Owed(l);
            double cap=D(bd,"capacity");
            double frac=D(h,"lv")/Levels(bd);
            if (!haveUnit) { unit=UnitBuildCost(w,Scalar.Text(bd["type"]),Scalar.Integer(bd["state"])); haveUnit=true; }
            double replacement=cap*frac*unit;
            return Math.Max(0,Math.Min(debt,replacement));
        }
        public static double HeldPrice(NativeWorld w,int b)
        {
            var bd=Building(w,b);
            double sum=0, unit=0; bool haveUnit=false;
            foreach (var t in NormShares(w,bd))
                if (t is JObject h && Has(h["heldBy"])) sum+=SalePrice(w,bd,h,ref unit,ref haveUnit);
            return sum;
        }
        public static bool SellHeld(NativeWorld w,JArray reasons,JObject scratch,int b)
        {
            var bd=Building(w,b); bool any=false;
            var shares=(JArray)bd["shares"];
            var held=new List<JObject>(shares.Count);
            foreach (var t in shares) if (t is JObject s && Has(s["heldBy"])) held.Add(s);
            for (int i=0;i<held.Count;i++)
            {
                var h=held[i];
                if (!shares.Contains(h)) continue;
                var (debt,price)=PriceOf(w,bd,h);
                if (debt<=0)
                {
                    h.Remove("heldBy"); h.Remove("heldSince"); h["loanIds"]=new JArray();
                    SyncOwner(bd,Week(w)); any=true; continue;
                }
                int n=Host(w,bd);
                if (price<=0 || Col(w,w.State["nations"]["ownersCash"],n)<price) continue;
                var r=NativeInvestment.HeldReturn(w,reasons,scratch,b,price,D(h,"lv")/Levels(bd));
                if (r==null || !(D(r,"ret")>D(r,"need"))) continue;
                SellHeldTo(w,reasons,scratch,b,3,n,price,h); any=true;
            }
            return any;
        }
        public static void SellHeldTo(NativeWorld w,JArray reasons,JObject scratch,int b,int type,int id,double price,JObject sh=null)
        {
            var bd=Building(w,b); var shares=NormShares(w,bd);
            JObject[] targets;
            if (sh!=null) targets=new[]{sh};
            else
            {
                var list=new List<JObject>();
                foreach (var t in shares) if (t is JObject h0 && Has(h0["heldBy"])) list.Add(h0);
                if (list.Count==0) foreach (var t in shares) if (t is JObject h1) list.Add(h1);
                targets=list.ToArray();
            }
            var prices=new double[targets.Length];
            double unit=0; bool haveUnit=false;
            for (int k=0;k<targets.Length;k++) prices[k]=SalePrice(w,bd,targets[k],ref unit,ref haveUnit);
            double total=0;
            for (int k=0;k<prices.Length;k++) total+=prices[k];
            for (int k=0;k<targets.Length;k++)
            {
                var h=targets[k]; var loans=Debts(w,h);
                double part=targets.Length==1?price:total>0?price*prices[k]/total:price/targets.Length;
                double debt=0, lost=0;
                foreach (var l in loans) debt+=Owed(l);
                NativeMoney.Pay(w,type,id,1,b,part);
                if (Multi(bd)) h["cash"]=D(h,"cash")+part;
                foreach (var loan in loans)
                {
                    double owed=Owed(loan), back=debt>0?Math.Min(owed,part*owed/debt):0;
                    if (back>0)
                    {
                        NativeFinance.BankOp(w,reasons,scratch,Scalar.Integer(loan["bank"]),2,1,b,back,loan);
                        if (Multi(bd)) h["cash"]=D(h,"cash")-back;
                    }
                    if (owed-back>1e-9)
                    {
                        NativeFinance.WriteOff(w,reasons,scratch,loan,owed-back,"foreclosed");
                        lost+=owed-back;
                    }
                }
                var note=Note(w,reasons,"bank",Scalar.OptionalInteger(h["heldBy"])??Host(w,bd),"sold",bd,part,
                    new JArray(Factor("book",D(h,"book")),Factor("price",part),Factor("debt",debt),Factor("written_off",lost)));
                note.Property("because").AddBeforeSelf(new JProperty("to",Actor(w,type==3?"owners":"nation",id)));
                h["loanIds"]=new JArray(); h.Remove("heldBy"); h.Remove("heldSince");
                h["missedMonths"]=0; h["arrearsWeek"]=-1; h["type"]=type; h["id"]=id; h["book"]=part;
            }
            BuildingMetrics.Put(bd,BuildingMetrics.Field.LossWeeks,0); SyncOwner(bd,Week(w));
        }
    }
}
```