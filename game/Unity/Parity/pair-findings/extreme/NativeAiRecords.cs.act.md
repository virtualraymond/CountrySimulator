# NativeAiRecords.cs (act)

- C# file: `Unity/Assets/Simulation/Native/NativeAiRecords.cs`
- JavaScript reference: `core/ai/index.js`
- Model: claude-opus-5-5 (high effort); 10503 tokens in, 16492 out, about $0.37
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## Changes

Ranked by expected gain. All speedups are estimates and have not been measured.

1. **Month-end states loop: hoist column resolution** (hot-path restructuring / data layout).
   - Before: every state did several JToken string-keyed lookups plus `w.Column(...)` resolution: `s["states"]["nation"]`, and in quarter months also `s["households"]["jobless"]` and `["labour"]`.
   - After: each column is resolved once and the loop only calls `NumberAt`.
   - The households columns are still resolved only when the original would have touched them: in a labour quarter, and only if at least one state has a valid nation. A short pre-scan finds that.
   - Estimate: ~3–6× on this loop's per-state overhead.
2. **Weekly nation loop: hoist JToken and column lookups** (hot-path restructuring / data layout).
   - Before: each nation re-resolved `a["spendRing"]`, `a["spend52"]`, `s["flows"]["treasuryOut"]`, `c["rate"]`, `c["on"]` and often `a["stuck"]`. That is about 6 dictionary lookups and 3–5 column resolutions per nation per week.
   - After: these are resolved once, only when `nn>0` (exactly when the original resolved them).
   - `a["stuck"]` is fetched lazily at the first nation that takes the "not stuck" branch. The loop is split into two copies to do this, so that column is never requested if the original wouldn't request it.
   - Estimate: ~4–8× on this loop.
3. **States × goods inner loop: precomputed traded-good list** (hot-path restructuring / data layout).
   - A compact index array of non-service goods, with their base prices, removes the per-cell `services[g]` branch.
   - The sum is kept in a local accumulator, added in the same order with the same divisions. No reciprocal multiply is used, so the floating-point result is identical.
   - `cells[n]` is incremented by the traded-good count once per state, which gives the same integer.
   - Estimate: ~1.3–2× on the O(states × goods) loop.
4. **Ring indices hoisted** (hot-path restructuring). `date.Week%13`, `date.Week%52`, `m%16`, `m%4` and the "previous" ring slots are computed once instead of per nation. Estimate: ~1.05×.
5. **Conditional allocations** (allocations). `jobs` and `workforce` are allocated only in labour quarters, saving two `double[nn]` allocations in most month ends. Estimate: small, less GC.
6. **`Central`: fewer allocations** (allocations).
   - The three `new[]{...}` key arrays are now static readonly, saving 3 allocations per call.
   - The `q` JArray is held in a local instead of being looked up and cast through `p["q"]`.
   - JObject property order is unchanged.
   - Estimate: ~1.05–1.1× on `Central`'s own overhead (it is dominated by `CentralDesk.Run`).

## Risks

- **Changes 1 and 2, malformed saves only.** Column resolution now happens before the loop instead of at its first use inside the loop. If a present-but-invalid column token makes `w.Column` throw, the exception is raised slightly earlier. In the weekly loop that can be before the first nation's spend rings are written, so the exception type or timing may differ. For well-formed state, values, write order and outputs are identical.
- **Changes 3–6:** none.
- **Left out on purpose:** the quarterly/monthly per-nation lookups (`banks.gold`, `central.gold`, `loansRing`, `ringHead`, `Override`) are kept exactly as before. They are cold, and hoisting them would change exception timing relative to the `priceRing`/`goldRing` writes.

```csharp
using System;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeAi
    {
        static readonly string[] RecordsCentralDeskKeys={"rateTarget","rate","manual"};
        static readonly string[] RecordsAiDeskKeys={"stuckWeeks","stuck","limMonth"};
        static readonly string[] RecordsBankDeskKeys={"failures","noFailUntil"};

        static bool RecordsFieldPresent(JToken field) => field!=null && field.Type!=JTokenType.Null;

        static double Value(NativeWorld w,JToken field,int i) => field==null || field.Type==JTokenType.Null ? 0 :
            NativeWorld.NumberAt(w.Column(field), i);

        static void Records(NativeWorld w)
        {
            var s=w.State;
            var a=s["ai"];
            var c=s["central"] as JObject;
            var date=new GameDate(Scalar.Integer(s["week"]),Scalar.Integer(s["startYear"]));
            var tables=NativeData.Tables(w.Data);
            int nn=tables["nations"].Count, ng=tables["goods"].Count, ns=tables["states"].Count;
            a["spendWeeks"]=Math.Min(13,(Scalar.OptionalInteger(a["spendWeeks"]) ?? 12)+1);
            var stuckWeeks=w.Column<short>(a["stuckWeeks"]);
            if(nn>0)
            {
                var spendRing=w.Column<double>(a["spendRing"]);
                var spend52=w.Column<double>(a["spend52"]);
                var outField=s["flows"]["treasuryOut"];
                bool hasOut=RecordsFieldPresent(outField);
                var outCol=hasOut?w.Column(outField):default;
                var rateField=c?["rate"];
                bool hasRate=RecordsFieldPresent(rateField);
                var rateCol=hasRate?w.Column(rateField):default;
                var onField=c?["on"];
                bool hasOn=RecordsFieldPresent(onField);
                var onCol=hasOn?w.Column(onField):default;
                var stuckField=a["stuck"];
                int r13=date.Week%13, r52=date.Week%52;
                int n=0;
                // phase 1: until the first nation that resets 'stuck' (the stuck column is only fetched when needed)
                for(;n<nn;n++)
                {
                    double spent=hasOut?NativeWorld.NumberAt(outCol,n):0;
                    spend52[52*n+r52]=spent;
                    spendRing[13*n+r13]=spent;
                    double rate=hasRate?NativeWorld.NumberAt(rateCol,n):0;
                    double on=hasOn?NativeWorld.NumberAt(onCol,n):0;
                    if(on!=0 && (rate<=.02+1e-12 || rate>=.10-1e-12))
                    {
                        if(stuckWeeks[n]<32000) stuckWeeks[n]++;
                    }
                    else { stuckWeeks[n]=0; break; }
                }
                if(n<nn)
                {
                    var stuck=w.Column<byte>(stuckField);
                    stuck[n]=0;
                    for(n++;n<nn;n++)
                    {
                        double spent=hasOut?NativeWorld.NumberAt(outCol,n):0;
                        spend52[52*n+r52]=spent;
                        spendRing[13*n+r13]=spent;
                        double rate=hasRate?NativeWorld.NumberAt(rateCol,n):0;
                        double on=hasOn?NativeWorld.NumberAt(onCol,n):0;
                        if(on!=0 && (rate<=.02+1e-12 || rate>=.10-1e-12))
                        {
                            if(stuckWeeks[n]<32000) stuckWeeks[n]++;
                        }
                        else { stuckWeeks[n]=0; stuck[n]=0; }
                    }
                }
            }
            if(!date.MonthEnd) return;
            int month=date.Month;
            int m=date.Year*12+month;
            bool quarter=month%3==2;
            bool labour=quarter && s["labour"] is JObject;
            var sums=new double[nn];
            var cells=new int[nn];
            var jobs=labour?new double[nn]:null;
            var workforce=labour?new double[nn]:null;
            var prices=w.Column<double>(s["markets"]["pe"]);
            var goodsTable=tables["goods"];
            var tradeIdx=new int[ng];
            var tradeBase=new double[ng];
            int nt=0;
            for(int g=0;g<ng;g++)
            {
                double basePrice=Scalar.OptionalReal(goodsTable[g]["basePrice"]) ?? 1;
                if(!MarketOrder.ServiceSlot(tables,g))
                {
                    tradeIdx[nt]=g;
                    tradeBase[nt]=basePrice;
                    nt++;
                }
            }
            if(ns>0)
            {
                var nationField=s["states"]["nation"];
                bool hasNation=RecordsFieldPresent(nationField);
                var nationCol=hasNation?w.Column(nationField):default;
                bool anyValid=false;
                if(labour)
                {
                    for(int i=0;i<ns;i++)
                    {
                        double nv=hasNation?NativeWorld.NumberAt(nationCol,i):0;
                        int n=(int)nv;
                        if(n>=0 && n<nn) { anyValid=true; break; }
                    }
                }
                JToken jobField=null, labField=null;
                if(anyValid)
                {
                    jobField=s["households"]["jobless"];
                    labField=s["households"]["labour"];
                }
                bool hasJob=anyValid && RecordsFieldPresent(jobField);
                var jobCol=hasJob?w.Column(jobField):default;
                bool hasLab=anyValid && RecordsFieldPresent(labField);
                var labCol=hasLab?w.Column(labField):default;
                for(int i=0;i<ns;i++)
                {
                    double nv=hasNation?NativeWorld.NumberAt(nationCol,i):0;
                    int n=(int)nv;
                    if(n<0 || n>=nn) continue;
                    if(labour)
                    {
                        double jv=hasJob?NativeWorld.NumberAt(jobCol,i):0;
                        jobs[n]+=jv;
                        double lv=hasLab?NativeWorld.NumberAt(labCol,i):0;
                        workforce[n]+=lv;
                    }
                    if(nt>0)
                    {
                        int off=i*ng;
                        double sum=sums[n];
                        for(int k=0;k<nt;k++)
                            sum+=prices[off+tradeIdx[k]]/tradeBase[k];
                        sums[n]=sum;
                        cells[n]+=nt;
                    }
                }
            }
            var pr=w.Column<double>(a["priceRing"]);
            var gr=w.Column<double>(a["goldRing"]);
            var q=w.Column<double>(a["qIn"]);
            int r16=m%16, r4=m%4, p16=(m+4)%16, p4=(m+1)%4;
            for(int n=0;n<nn;n++)
            {
                double price=pr[n*16+r16]=cells[n]>0?sums[n]/cells[n]:1;
                double gold=gr[n*4+r4]=Value(w,s["banks"]?["gold"],n)+Value(w,c?["gold"],n);
                if(!quarter) continue;
                int head=Scalar.OptionalInteger(c?["ringHead"]) ?? 0;
                double prev=pr[n*16+p16], oldGold=gr[n*4+p4];
                q[n*4]=prev>0?price/prev-1:0;
                q[n*4+1]=CentralBank.LendGrowth(Value(w,c?["loansRing"],n*13+head),
                    Value(w,c?["loansRing"],n*13+(head+1)%13));
                q[n*4+2]=Scalar.OptionalReal(Override(a,n)?["jobless"]) ?? (!labour?.06:workforce[n]>0?jobs[n]/workforce[n]:0);
                q[n*4+3]=oldGold>0?Math.Max(0,1-gold/oldGold):0;
            }
        }

        static int Central(NativeWorld w,JArray reasons,int n,JObject d)
        {
            var s=w.State;
            var a=s["ai"];
            var c=s["central"] as JObject;
            var date=new GameDate(Scalar.Integer(s["week"]),Scalar.Integer(s["startYear"]));
            var techs=w.Data["techs"];
            int tech=Scalar.OptionalInteger(techs?["index"]?["T-44"]) ?? -1;
            var qArr=new JArray();
            var p=new JObject { ["enabled"]=c!=null && Value(w,s["nations"]["banking"],n)==3,
                ["limit"]=tech>=0 && Value(w,s["nations"]["tech"],n*((JArray)techs["rows"]).Count+tech)==1,
                ["week"]=date.Week, ["month"]=date.Month, ["year"]=date.Year, ["monthEnd"]=date.MonthEnd,
                ["q"]=qArr, ["overrides"]=Override(a,n), ["gold"]=Value(w,s["nations"]["standard"],n)==2,
                ["r"]=d["r"], ["stance"]=d["stance"], ["factor"]=Value(w,c?["limitFactor"],n) };
            var qIn=a["qIn"];
            for(int i=0;i<4;i++) qArr.Add(Value(w,qIn,n*4+i));
            foreach(string k in RecordsCentralDeskKeys) p[k]=Value(w,c?[k],n);
            foreach(string k in RecordsAiDeskKeys) p[k]=Value(w,a[k],n);
            foreach(string k in RecordsBankDeskKeys) p[k]=Value(w,s["banks"]?[k],n);
            var result=CentralDesk.Run(p);
            foreach(JObject effect in result["effects"])
            {
                if(effect["month"]!=null) { w.Column<int>(a["limMonth"])[n]=Scalar.Integer(effect["month"]); continue; }
                if(effect["command"]!=null) Issue(w,n,Scalar.Text(effect["command"]),(JObject)effect["args"]);
                if(Scalar.Text(effect["act"])=="rate_stuck") w.Column<byte>(a["stuck"])[n]=1;
                Reason(w,reasons,n,"central",Scalar.Text(effect["act"]),effect);
            }
            return Scalar.Integer(result["units"]);
        }
    }
}
```