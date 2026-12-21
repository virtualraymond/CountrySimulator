# NativeCurrency.Weekly.cs (act)

- C# file: `Unity/Assets/Simulation/Native/NativeCurrency.Weekly.cs`
- JavaScript reference: `core/finance/currency.js`
- Model: claude-opus-5-5 (high effort); 20063 tokens in, 13170 out, about $0.34
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## Note on the reference

`core/finance/currency.js` does not define any of the functions in this file. The C# file contains `RecordGdp`, `RecordWeek`, `DefaultTest`, `MonthlyBonds` and `WeeklyBonds`, and none of them have a counterpart in that JavaScript. I could not check these functions against the JS, so the current C# behaviour is the reference for every change below. Nothing below changes values, write order, floating-point order or which exception is thrown and when.

## Changes

1. **RecordGdp: good "kind" lookups moved out of the nation loop** (hot-path restructuring / data layout). The old code ran `Scalar.Text(w.Data["goods"]["rows"][g]["kind"])` and `w.Data["services"]==null` for every good of every nation. That is count×goods chains of JToken dictionary lookups. A `bool[] skip` is now built once, the first time any nation reaches the goods loop. Estimated 5–20× on the quarterly GDP pass (unmeasured).
2. **RecordWeek: column handles and fiscal tokens cached per pass** (hot-path / data layout). `Values(w,"resSum"|"resRing"|"revAvg"|"outAvg"|"revenueYear"|"outputYear")` was resolved again on every write, for every nation. The `s["fiscal"]`, `flows["taxWeek"]` and `flows["levyWeek"]` lookups were also repeated per nation. All are now fetched lazily at the first point the old code fetched them, then reused. Repeated `Num` reads of the same value inside one expression are now read once. Estimated 2–3× on the weekly per-nation loop (unmeasured).
3. **RecordGdp: other loop-invariant JToken lookups hoisted** (hot-path). This covers `markets?["base"] is JObject`, `markets["base"]`, `markets["price"]`, `Values(w,"gdpQ")`, `Values(w,"pxQ")`, `w.Data["nations"]["rows"]` and `w.Data["states"]["index"]`. Each is fetched lazily or was already evaluated earlier, so first-evaluation points are unchanged. `a/b` is computed once instead of three times. Estimated 1.5–2× on the remaining nation loop (unmeasured).
4. **`weeks.Any(x=>x>=0)` replaced by a plain loop** (allocations). This removes a delegate, an enumerator and interface dispatch that ran every week. The null check from `Any` is kept. Estimated 3–5× on that check, a small absolute saving (unmeasured).
5. **`Enumerable.Repeat(-1,n).ToArray()` replaced by a filled `int[]`** (allocations). Only runs when the ring is (re)built. Estimated 2–4× on that path (unmeasured).
6. **Index offsets hoisted in the totals loop** (micro). `i*goods` and `n*goods` are computed once per row. Estimated a few percent (unmeasured).
7. **WeeklyBonds: `w.Data["nations"]["rows"]` fetched once lazily** (micro). Saves two lookups per nation. Estimated a few percent (unmeasured).

## Risks

- **Changes 1–3: the caching of `Values(w,name)` and of hoisted tokens assumes two things.**
  - `Values` returns the same array for the same name while the nations columns are not reassigned. Nothing between the cached calls reassigns them.
  - `Get`, `Num` and `Scalar.Text` are pure reads.
  
  Both are defined in other partial files I cannot see. If either assumption is false, results could differ.
- **Bond loop and `MonthlyBonds` were deliberately left uncached.** `PayHolder`, `RedeemBond`, `Issue` and `DefaultOn` could rebuild columns.
- **Bigger structural change not made.** The larger gain would be to resolve `Get`/`Num`/`Set` columns to typed `double[]` handles once per stage. That needs knowledge of, or changes to, the helpers in other files.

```csharp
using System;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeCurrency
    {
        static bool AnyNonNegative(int[] weeks)
        {
            if(weeks==null) throw new ArgumentNullException("source");
            for(int i=0;i<weeks.Length;i++) if(weeks[i]>=0) return true;
            return false;
        }

        static bool[] BuildGoodSkip(NativeWorld w,int goods)
        {
            var skip=new bool[goods<0?0:goods];
            if(goods<=0) return skip;
            var rows=w.Data["goods"]["rows"];
            bool noServices=w.Data["services"]==null;
            for(int g=0;g<goods;g++)
            {
                string kind=Scalar.Text(rows[g]["kind"]);
                skip[g]=noServices && (kind=="freight" || kind=="service");
            }
            return skip;
        }

        static void RecordGdp(NativeWorld w)
        {
            var s=w.State; var nat=s["nations"]; var markets=s["markets"];
            int week=Date(w).Week,count=Count(w),goods=Scalar.Integer(s["dims"]["nGoods"]),states=Scalar.Integer(s["dims"]["nStates"]);
            if(!(nat["gdpQ"] is JObject) || w.Column(nat["gdpQ"]).Length!=count*5)
            {
                nat["gdpQ"]=w.AddColumn(new double[count*5]); nat["pxQ"]=w.AddColumn(new double[count*5]);
                var ring=new int[count*5];
                for(int i=0;i<ring.Length;i++) ring[i]=-1;
                nat["wkQ"]=w.AddColumn(ring);
            }
            var weeks=w.Column<int>(nat["wkQ"]);
            if(week%13!=0 && AnyNonNegative(weeks)) return;
            var totals=new double[count*goods];
            bool hasBase=markets?["base"] is JObject;
            if(hasBase && markets["demand"] is JObject field)
            {
                var owners=w.Column<int>(s["states"]["nation"]);
                var orders=w.Column<double>(field);
                for(int i=0;i<states;i++)
                {
                    int n=owners[i];
                    if((uint)n>=(uint)count) continue;
                    int dst=n*goods, src=i*goods;
                    for(int g=0;g<goods;g++) totals[dst+g]+=orders[src+g];
                }
            }
            JToken baseTok=hasBase?markets["base"]:null;
            JToken priceTok=hasBase?markets["price"]:null;
            double[] gdpQ=null, pxQ=null;
            JToken nationRows=null, stateIndex=null;
            bool[] skip=null;
            int ringSlot=week/13%5;
            for(int n=0;n<count;n++)
            {
                int slot=n*5+ringSlot;
                weeks[slot]=week;
                if(gdpQ==null) gdpQ=Values(w,"gdpQ");
                gdpQ[slot]=Num(w,"outputYear",n);
                if(pxQ==null) pxQ=Values(w,"pxQ");
                pxQ[slot]=0;
                if(nationRows==null) nationRows=w.Data["nations"]["rows"];
                var capital=Scalar.Text(nationRows[n]["capital"]);
                if(capital==null || !hasBase) continue;
                if(stateIndex==null) stateIndex=w.Data["states"]["index"];
                int? state=Scalar.OptionalInteger(stateIndex[capital]);
                if(!state.HasValue) continue;
                if(skip==null) skip=BuildGoodSkip(w,goods);
                double a=0,b=0;
                int off=n*goods, cellBase=state.Value*goods;
                for(int g=0;g<goods;g++)
                {
                    double t=totals[off+g];
                    if(t<=0 || skip[g]) continue;
                    int cell=cellBase+g;
                    double basis=Get(w,baseTok,cell),price=Get(w,priceTok,cell);
                    if(basis<=0 || price<=0) continue;
                    a+=price*t; b+=basis*t;
                }
                if(b>0)
                {
                    double r=a/b;
                    if(!double.IsNaN(r) && !double.IsInfinity(r)) pxQ[slot]=r;
                }
            }
        }

        static void RecordWeek(NativeWorld w)
        {
            var s=w.State; var nat=s["nations"]; var flows=s["flows"];
            int count=Count(w), slot=Date(w).Week%52;
            var output=new double[count]; var reserves=new double[count];
            var owners=w.Column(s["states"]["nation"]);
            foreach(var bd in s["buildings"])
            {
                int n=NativeWorld.IntegerAt(owners,BuildingMetrics.StateOf(bd));
                if(bd["acct"] is JObject acct) output[n]+=WeeklyAccount.Read(acct,WeeklyAccount.Field.Revenue)-WeeklyAccount.Read(acct,WeeklyAccount.Field.Inputs);
                reserves[n]+=Reserves(bd);
            }
            nat["ringWeeks"]=Math.Min(52,Scalar.Integer(nat["ringWeeks"])+1);
            nat["resWeeks"]=Math.Min(52,Scalar.Integer(nat["resWeeks"])+1);
            bool fiscalChecked=false, useTax=false;
            JObject taxes=null; JToken levy=null;
            double[] resSum=null, resRing=null, revAvg=null, outAvg=null, revenueYear=null, outputYear=null;
            for(int n=0;n<count;n++)
            {
                int i=n*52+slot;
                double revenue=Num(w,"tariffWeek",n);
                if(!fiscalChecked)
                {
                    fiscalChecked=true;
                    if(s["fiscal"] is JObject && flows["taxWeek"] is JObject t)
                    {
                        useTax=true; taxes=t; levy=flows["levyWeek"];
                    }
                }
                if(useTax)
                {
                    revenue=Get(w,levy,n);
                    int tb=n*6;
                    for(int j=0;j<6;j++) revenue+=Get(w,taxes,tb+j);
                }
                if(resSum==null) resSum=Values(w,"resSum");
                resSum[n]+=reserves[n]-Num(w,"resRing",i);
                if(resRing==null) resRing=Values(w,"resRing");
                resRing[i]=reserves[n];
                if(Num(w,"avgSet",n)!=0)
                {
                    if(revAvg==null) revAvg=Values(w,"revAvg");
                    revAvg[n]+=(revenue-Num(w,"revAvg",n))/13;
                    if(outAvg==null) outAvg=Values(w,"outAvg");
                    outAvg[n]+=(output[n]-Num(w,"outAvg",n))/13;
                }
                else
                {
                    if(revAvg==null) revAvg=Values(w,"revAvg");
                    double ry=Num(w,"revenueYear",n);
                    revAvg[n]=ry>0?ry/52:revenue;
                    if(outAvg==null) outAvg=Values(w,"outAvg");
                    double oy=Num(w,"outputYear",n);
                    outAvg[n]=oy>0?oy/52:output[n];
                    Set(w,nat["avgSet"],n,1);
                }
                if(revenueYear==null) revenueYear=Values(w,"revenueYear");
                revenueYear[n]=52*Num(w,"revAvg",n);
                if(outputYear==null) outputYear=Values(w,"outputYear");
                outputYear[n]=52*Num(w,"outAvg",n);
            }
            RecordGdp(w);
            if(!(nat["serviceBreach"] is JObject))
            {
                var breach=new byte[count];
                for(int n=0;n<count;n++)
                    if(Num(w,"debt",n)>0 && Num(w,"lastDefault",n,-1)>=0 &&
                       Bonds.MustDefault(Num(w,"serviceYear",n),Num(w,"revenueYear",n),true)) breach[n]=1;
                nat["serviceBreach"]=w.AddColumn(breach);
            }
        }

        static void DefaultTest(NativeWorld w,JArray reasons,JObject scratch,int n)
        {
            if(!(w.State["fiscal"] is JObject f) || Get(w,f["auto"],n)!=0)
            {
                DefaultOn(w,reasons,scratch,n,"reschedule");
                return;
            }
            if(Get(w,f["defaultOpen"],n)>=0) return;
            Set(w,f["defaultOpen"],n,Date(w).Week); Set(w,f["forced"],n,1);
            var card=NativeEvents.Open(w,reasons,scratch,new JObject { ["event"]="M09", ["nation"]=n, ["stage"]="default" });
            if(card==null) return;
            Alert(w,new JObject { ["kind"]="default-card", ["nation"]=Id(w,n), ["card"]=card["id"] });
            Alert(w,new JObject { ["kind"]="forced-budget", ["nation"]=Id(w,n) });
        }

        static void MonthlyBonds(NativeWorld w,JArray reasons,JObject scratch)
        {
            var nat=w.State["nations"];
            for(int n=0;n<Count(w);n++)
            {
                double rev=Num(w,"revenueYear",n),output=Num(w,"outputYear",n),debt=Num(w,"debt",n);
                Values(w,"premium")[n]=PremiumOf(w,n);
                if(InSpell(w,n) && debt<=.9*LimitOf(w,n)+1e-9 && Num(w,"treasury",n)>=0)
                {
                    Set(w,nat["spell"],n,0);
                    Explain(w,reasons,n,"default_end",debt,new JObject {
                        ["debt"]=debt,["credit_limit"]=LimitOf(w,n),["treasury"]=Num(w,"treasury",n),
                        ["weeks"]=Date(w).Week-Num(w,"spellWeek",n)
                    });
                }
                bool crisis=output>0 && debt/output>.8;
                if(crisis && Num(w,"taxCrisis",n)==0) Alert(w,new JObject { ["kind"]="tax-crisis", ["nation"]=Id(w,n),
                    ["debt"]=debt, ["output"]=output, ["debt_output"]=debt/output });
                Set(w,nat["taxCrisis"],n,crisis?1:0);
                bool failed=debt>0 && (w.State["fiscal"] is JObject || rev>0) &&
                    Bonds.MustDefault(Num(w,"serviceYear",n),rev,Num(w,"unpaid",n)==0);
                Set(w,nat["unpaid"],n,0);
                if(!failed) Set(w,nat["serviceBreach"],n,0);
                else if(Num(w,"serviceBreach",n)==0 && !InSpell(w,n)) DefaultTest(w,reasons,scratch,n);
            }
        }

        public static void WeeklyBonds(NativeWorld w,JArray reasons,JObject scratch)
        {
            var s=w.State; var nat=s["nations"]; var date=Date(w);
            if(!((s["credit"] as JObject)?["bonds"] is JArray bonds)) return;
            EnsureBook(w);
            RecordWeek(w);
            Array.Clear(Values(w,"serviceYear"),0,Count(w));
            foreach(JObject bond in bonds)
            {
                double face=Scalar.Real(bond["face"]), rate=Scalar.Real(bond["rate"]);
                if(!(face>0)) continue;
                int n=Scalar.Integer(bond["issuer"]),start=Scalar.Integer(bond["start"]),term=Scalar.Integer(bond["term"]);
                if(start!=date.Week) PayHolder(w,bond,rate/52*face,6,reasons,scratch);
                if(term>0 && date.Week>=start+term) RedeemBond(w,bond,face,reasons,scratch);
                else Values(w,"serviceYear")[n]+=face*(rate+(term>0 && !(s["fiscal"] is JObject)?52d/term:0));
            }
            Prune(bonds);
            // Issuers share the same credit market. Each sale uses the balances left by its predecessors.
            JToken nationRows=null;
            for(int n=0;n<Count(w);n++)
            {
                if(nationRows==null) nationRows=w.Data["nations"]["rows"];
                if(Scalar.OptionalFlag(nationRows[n]["playable"])==false) continue;
                double gap=-Num(w,"treasury",n);
                if(gap>1e-9 && !InSpell(w,n))
                {
                    Issue(w,reasons,scratch,n,gap);
                    double debt=Num(w,"debt",n),limit=LimitOf(w,n),unsold=-Num(w,"treasury",n);
                    if(unsold>1e-9 && debt>=limit-1e-9*Math.Max(1,Math.Abs(limit)))
                    {
                        Set(w,nat["spell"],n,1); Set(w,nat["spellWeek"],n,date.Week);
                        Explain(w,reasons,n,"default_spell",unsold,new JObject {
                            ["short"]=gap,["unsold"]=unsold,["debt"]=debt,
                            ["credit_limit"]=double.IsInfinity(limit)?(double?)null:limit,
                            ["cause"]=debt>=limit-1e-9?"credit_limit":"no_buyer"
                        });
                        if(debt>0) DefaultOn(w,reasons,scratch,n,"reschedule");
                        Alert(w,new JObject { ["kind"]="forced-budget", ["nation"]=Id(w,n) });
                    }
                }
                bool carry=Num(w,"treasury",n)<-1e-9 && !InSpell(w,n);
                if(carry && !(nat["carry"] is JObject)) nat["carry"]=w.AddColumn(new byte[Count(w)]);
                if(nat["carry"] is JObject) Set(w,nat["carry"],n,carry?1:0);
            }
            if(date.MonthEnd) MonthlyBonds(w,reasons,scratch);
        }
    }
}
```