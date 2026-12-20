# BuildingViewsOffers.cs (act)

- C# file: `Unity/Assets/Simulation/Native/BuildingViewsOffers.cs`
- JavaScript reference: `ui/screens/building.js`
- Model: claude-opus-5-5 (high effort); 36090 tokens in, 13338 out, about $0.41
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## Changes

The JS file you supplied is UI markup and has no counterpart to `Offers`, so the current C# behaviour is the reference. Every change keeps the same values, the same order of side-effecting calls and the same arithmetic order. All speedup figures are estimates and unmeasured.

1. **Algorithmic / hot-path (owner loop):** `effects.Sum(e=>e.amount)` ran once per foreign owner. It now runs once, the first time a foreign owner needs it, and the result is reused. It is the same deterministic sum over the same list. Expected: about 2–5× on the loop when there are several foreign owners (unmeasured).
2. **Allocations / data layout (owner sort):** the `Where().OrderBy().ThenByDescending().ThenBy().ToList()` chain is replaced by one filtering pass into a struct array. The struct caches `loans`, `lv` and `id`, so each JSON token is read and cast once instead of up to four times. This removes about 6 enumerator, closure and buffer allocations. Expected: about 3–6× for this section (unmeasured).
   - The sort is an insertion sort for small counts, with an `Array.Sort` fallback for large ones.
   - The comparer ends with an original-index tie-break, so the order is exactly the stable LINQ order.
3. **Data layout (per-owner totals):** `Dictionary<int,(double,double)>` plus the `order` list become three flat arrays with a linear id search. There are few distinct owners, so this avoids hashing and two allocations. Expected: about 1.5–2× for this part (unmeasured).
4. **Allocations (sale share lookup):** `shares.FirstOrDefault(lambda)` becomes an indexed loop. This removes the closure, the delegate and the boxed `JArray` enumerator. It evaluates the same tokens in the same order and stops at the same element. Expected: about 1.5–2× for the lookup (unmeasured).
5. **Allocations (loans):** `sh["loanIds"] as JArray ?? new JArray()` no longer allocates an empty `JArray`, and the loop uses indexing instead of an interface enumerator. Expected: small, about 1.2× for this part (unmeasured).
6. **Allocations (economy tables):** the three per-call `new[]{...}[econ]` lookup arrays are now `static readonly`. They are indexed in the same order, so an out-of-range `econ` still throws the same exception before `BasePrice` is called. Expected: small (unmeasured).
7. **Allocations (`count`):** `owners.Sum(lambda)` becomes a sequential loop over the cached levels, starting at 0d in the same order, which matches `Enumerable.Sum`. Expected: small (unmeasured).
8. **Hot-path (`politics` check):** the `x["politics"] is JObject` result is cached once and reused. Expected: negligible (unmeasured).

## Risks

- **Change 1:** the sum is still computed only when a foreign owner is present, and it is converted to `double` exactly as the original ternary did. No behaviour change.
- **Change 2:** sort keys are computed for every filtered owner, even when there is only one, as the Mono and .NET `OrderedEnumerable` does. A malformed `id` therefore throws at the same point.
- **Changes 1, 2, 8:** cached `lv`, `id` and `politics` values assume `At`, `Bloc`, `BasePrice`, `Effects` and `LoanById` do not modify building or state JSON during this call. The original also reads these values once per use. `sh["loanIds"]` is still re-read in the loan loop, as before.
- **Not changed, needs other files:** the bigger gains would be an indexed `LoanById`, which is probably a scan in `NativeFirms`, and typed share records instead of `JToken` shares. Both require changes to other files.

```csharp
using System;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed partial class BuildingViews
    {
        static readonly string[] OffersEconNames={"Traditional Order","Market Economy","Mixed Economy","Command Economy"};
        static readonly double[] OffersEconCost={1d,0,0,-.5};
        static readonly double[] OffersEconPool={.1,0,.5,0};

        struct OffersOwner
        {
            public JToken Share;
            public bool Loans;
            public double Lv;
            public int Id;
            public int Index;
        }

        sealed class OffersOwnerComparer : IComparer<OffersOwner>
        {
            public static readonly OffersOwnerComparer Instance=new OffersOwnerComparer();
            public int Compare(OffersOwner a,OffersOwner b) => CompareOwners(in a,in b);
        }

        static int CompareOwners(in OffersOwner a,in OffersOwner b)
        {
            int c=a.Loans.CompareTo(b.Loans);
            if(c!=0) return c;
            c=b.Lv.CompareTo(a.Lv);
            if(c!=0) return c;
            c=a.Id.CompareTo(b.Id);
            if(c!=0) return c;
            return a.Index.CompareTo(b.Index);
        }

        static void Offers(NativeWorld w,int n,JObject b,JObject copy)
        {
            var x=w.State;
            var shares=b["shares"] as JArray;
            if(shares==null || shares.Count<2)
            {
                double levels=(double?)b["levels"]??0;
                if(levels<=0) levels=Math.Max(1,Math.Ceiling(Math.Max((double?)b["built"]??0,(double?)b["capacity"]??0)-1e-6));
                shares=new JArray(new JObject { ["type"]=(int?)b["ownerType"]??3,["id"]=(int?)b["ownerNation"]??n,
                    ["lv"]=levels,["loanIds"]=b["loanIds"]??new JArray(),["heldBy"]=Flag(b,"bankHeld")?b["heldBy"]:null });
            }
            int shareCount=shares.Count;
            string type=(string)b["type"];
            if((double?)b["capacity"]>0 && !(type is "construction" or "railway" or "port" or "wagons" or "wagonyard" or
                "canal" or "levee" or "harbour"))
            {
                JToken share=null;
                for(int i=0;i<shareCount;i++)
                {
                    var sh=shares[i];
                    if((int)sh["type"]==4 && (int)sh["id"]==n && !Has(sh["heldBy"])) { share=sh; break; }
                }
                double levels=(double?)share?["lv"]??0;
                bool forced=At(w,x["lawFx"]?["privatize"],n)>0;
                bool blocked=!(x["politics"] is JObject) || At(w,x["lawFx"]?["privateInvest"],n,1)==0;
                double price=levels>0?NativeFirms.PrivatizationPrice(w,b):0;
                string wait=levels<=0?"":share["loanIds"]?.HasValues==true && levels==1?"The last level secures a loan.":
                    !(BuildingMetrics.Read(b,BuildingMetrics.Field.Revenue)>BuildingMetrics.Read(b,BuildingMetrics.Field.Cost))?"Waiting for a profit.":
                    price<=0 || At(w,x["nations"]["ownersCash"],n)<price?"Waiting for investment funds.":"";
                copy["sale"]=new JObject { ["levels"]=levels,["price"]=price,["wait"]=wait,["forced"]=forced,
                    ["blocked"]=blocked,["on"]=!blocked && (forced || (int?)b["saleNation"]==n) };
            }
            if(!(x["politics"] is JObject)) return;

            // filter (same predicate order as the LINQ Where), then keys, then a stable sort
            OffersOwner[] owners=null;
            int cnt=0;
            for(int i=0;i<shareCount;i++)
            {
                var sh=shares[i];
                if((int)sh["type"]!=3 || Has(sh["heldBy"])) continue;
                double lvv=(double)sh["lv"];
                if(!(lvv>0)) continue;
                if(owners==null) owners=new OffersOwner[shareCount-i];
                owners[cnt]=new OffersOwner { Share=sh,Lv=lvv,Index=cnt };
                cnt++;
            }
            if(cnt==0) return;
            for(int i=0;i<cnt;i++) owners[i].Loans=owners[i].Share["loanIds"]?.HasValues==true;
            for(int i=0;i<cnt;i++) owners[i].Id=(int)owners[i].Share["id"];
            if(cnt>1)
            {
                if(cnt<=24)
                {
                    for(int i=1;i<cnt;i++)
                    {
                        var key=owners[i];
                        int j=i-1;
                        while(j>=0 && CompareOwners(in owners[j],in key)>0) { owners[j+1]=owners[j]; j--; }
                        owners[j+1]=key;
                    }
                }
                else Array.Sort(owners,0,cnt,OffersOwnerComparer.Instance);
            }

            int econ=(int)At(w,x["nations"]["econ"],n,1);
            var lines=new JArray();
            double count=0;
            for(int i=0;i<cnt;i++) count+=owners[i].Lv;
            var offer=new JObject { ["levels"]=count,["code"]=econ==1?"law":null,["perLevel"]=0,["total"]=0,
                ["unpaid"]=econ==3,["lines"]=lines };
            copy["nat"]=offer;
            if(econ==1) return;
            string name=OffersEconNames[econ];
            double cost=OffersEconCost[econ], pool=OffersEconPool[econ], basis=NativeFirms.BasePrice(w,b);
            var effects=Effects(w,n,"natNonMember").ToList();
            var members=Bloc(w,n)?["members"]?.Values<int>().ToList()??new List<int>();

            var ordIds=new int[cnt];
            var ordLv=new double[cnt];
            var ordPay=new double[cnt];
            int distinct=0;
            bool reduced=false;
            bool haveCutSum=false;
            double cutSum=0;
            double debt=0,one=0,left=1;
            for(int i=0;i<cnt;i++)
            {
                var sh=owners[i].Share;
                int m=owners[i].Id;
                int slot=-1;
                for(int s=0;s<distinct;s++) if(ordIds[s]==m) { slot=s; break; }
                if(slot<0) { slot=distinct++; ordIds[slot]=m; ordLv[slot]=0; ordPay[slot]=0; }
                double lv=owners[i].Lv;
                double cut;
                if(m!=n && !members.Contains(m))
                {
                    if(!haveCutSum) { cutSum=effects.Sum(e=>e.amount); haveCutSum=true; }
                    cut=cutSum;
                }
                else cut=0;
                reduced|=cut!=0;
                double price=basis*((1+cost)*(1+cut)),loans=0;
                if(sh["loanIds"] is JArray ids)
                {
                    int nl=ids.Count;
                    for(int j=0;j<nl;j++)
                    {
                        var loan=NativeFirms.LoanById(w,ids[j]);
                        loans+=((double?)loan?["principal"]??0)+((double?)loan?["arrears"]??0);
                    }
                }
                debt+=loans;
                double k=Math.Min(lv,left);
                one+=Math.Max(0,k*price-(k==lv?loans:0));
                left-=k;
                ordLv[slot]=ordLv[slot]+lv;
                ordPay[slot]=ordPay[slot]+Math.Max(0,lv*price-loans);
            }
            double total=0;
            for(int s=0;s<distinct;s++) total+=ordPay[s];
            offer["perLevel"]=one;
            offer["total"]=total;
            void Line(string label,double value,string fmt="money",int? nation=null)
            {
                var line=new JObject { ["label"]=label,["value"]=value,["fmt"]=fmt };
                if(nation!=null) line["nation"]=nation;
                lines.Add(line);
            }
            Line("Price per level: half its build cost (500 a construction point)",basis);
            if(cost!=0) Line("Economic System: "+name,cost,"pct");
            if(reduced) foreach(var effect in effects) Line(effect.text+" (levels owned outside the bloc)",effect.amount,"pct");
            if(debt>0) Line("Bank loans the state takes over (cut from the compensation)",-debt);
            Line($"Total for {count} level"+(count==1?"":"s"),total);
            if(total>0 && pool!=0) Line($"Returned to the owners' investment pool ({name})",pool,"pct");
            for(int s=0;s<distinct;s++)
            {
                int m=ordIds[s];
                double lv=ordLv[s];
                Line("Owners"+(m!=n?" abroad":"")+" turned radical",.01*Math.Min(lv,20)*(econ==3?.25:1),"pct",m);
                if(m!=n) Line("Relations with the owners' nation",-lv,"add",m);
            }
        }
    }
}
```