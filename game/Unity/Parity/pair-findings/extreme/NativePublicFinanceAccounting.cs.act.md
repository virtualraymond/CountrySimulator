# NativePublicFinanceAccounting.cs (act)

- C# file: `Unity/Assets/Simulation/Native/NativePublicFinanceAccounting.cs`
- JavaScript reference: `core/fiscal/budget.js`
- Model: claude-opus-5-5 (high effort); 16099 tokens in, 22902 out, about $0.52
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## Changes

Ranked by expected gain. All estimates are unmeasured.

1. **`Close`: per-nation column lookups hoisted out of the loop** (hot-path restructuring / allocations). The old `Annual` call ran twice per nation and each time built 4 strings (`prefix+"Set"` etc.) and did 4 JObject or column lookups. All 8 columns are now resolved once per week. The `levyWeek`/`taxWeek` sources are also resolved once and read by index, so 16 lookups, 8 string allocations and about 14 `At` resolutions per nation become plain array accesses. Estimated **~5–15× for the weekly close loop**.
2. **`Unemployment`: the three `Unemp` sources are resolved once per call and `D(f,"uRing")` is hoisted** (data layout / hoisting). `uOverride`, `labour` and `jobless` are resolved lazily, in the same order the original first touched them. Previously each district did up to 3 `State[group][key]` lookups plus a `w.Column` call each time. Estimated **~3–6×**.
3. **`Month`, `AvgU`, `TaxWeek`: the ring or column source is resolved once per call instead of once per element** (data layout). `w.State[...][key]` and `w.Column(...)` previously ran up to 51, 12 and 6 times per call. Per-element results are unchanged, including the out-of-range and null cases and `+0`/`-0` behaviour. Estimated **~2–8× per call**, depending on how expensive `w.Column` is.
4. **`InterestWeek`: indexed loop, empty-`JArray` allocation removed, `face` parsed once** (allocations). The JToken enumerator is no longer boxed, no throwaway `new JArray()` is created when bonds are missing, and one `b["face"]` lookup and parse is saved per matching bond. Summation order and arithmetic (`rate/52*face`) are unchanged. Estimated **~1.3–2×**.
5. **`Obligations`: `D(f,"need")` hoisted out of the inner loop and `week%4` hoisted** (hoisting). This removes 8·nn column resolutions per week. Estimated **~1.5–2×**.
6. **`RevenueLimit`: LINQ `Any` with its capturing lambda replaced by an indexed loop with the same short-circuit order; `D(f,"level")` hoisted out of the 7-line loop; month-end key array made `static readonly`** (allocations / closures). This runs only at month end. Estimated **<1.2× overall**, but removes per-nation allocations.

All existing private and public members are kept with unchanged signatures (`At`, `TaxWeek`, `Month`, `Annual`, `obligations`, …), since other `partial` files may use them. New helpers have distinctive names (`AcctReader`) to avoid clashes with members in other partial files.

## Risks

- **Hoisting `w.Column(...)`, `w.Column<T>(...)` and `D(f,…)` out of loops** assumes they return the same live array, or a stable cached view, and have no side effects on other keys while the hoisted scope runs. This matches every use in this file, where results are written through and read back by other code. If `w.Column(JObject)` instead returned a fresh snapshot each call, behaviour would still be identical, because nothing writes those sources inside the hoisted scopes.
- **Exception ordering on malformed state only.** When nn > 0, columns are now resolved at the top of `Obligations`, `Unemployment` and `Close` rather than at the first iteration. If two different lookups were both corrupt, the exception thrown could differ. Valid state is unaffected.
- **Existing C# behaviour is preserved exactly**, including where it is structured differently from the JS (for example, `RevenueLimit` computes revenue before the partial-default checks). Nothing was changed to align it further.

## Optimised file

```csharp
using System;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativePublicFinance
    {
        static double At(NativeWorld w,string group,string key,int i,double missing=0)=>
            w.State[group]?[key] switch
            {
                JArray list when i>=0 && i<list.Count => Scalar.OptionalReal(list[i])??missing,
                JObject column => NativeWorld.NumberAt(w.Column(column), i),
                _ => missing
            };

        // Resolves State[group][key] once; the returned reader gives exactly At(w,group,key,i,missing) for any i
        // as long as the source is not replaced meanwhile.
        static Func<int,double> AcctReader(NativeWorld w,string group,string key,double missing)
        {
            switch(w.State[group]?[key])
            {
                case JArray list:
                    return i=>(i>=0 && i<list.Count)?(Scalar.OptionalReal(list[i])??missing):missing;
                case JObject column:
                {
                    var c=w.Column(column);
                    return i=>NativeWorld.NumberAt(c,i);
                }
                default:
                    return _=>missing;
            }
        }

        public static bool Capped(NativeWorld w,int n)=>
            Scalar.OptionalFlag(w.Data["nations"]["rows"][n]["playable"])==false ||
            At(w,"nations","spell",n)==1 || At(w,"nations","carry",n)==1;
        public static double WasteOf(NativeWorld w,int n)=>At(w,"bureau","d",n);
        public static double LevelOf(NativeWorld w,int n,int line)=>At(w,"fiscal","level",n*18+line);
        public static double Unemp(NativeWorld w,int s)
        {
            double value=At(w,"fiscal","uOverride",s,-1);
            if(value>=0) return value;
            double total=At(w,"households","labour",s);
            return total>0?Math.Min(1,Math.Max(0,At(w,"households","jobless",s)/total)):0;
        }
        public static double AvgU(NativeWorld w,int n,int k)
        {
            int c=(int)At(w,"fiscal","uCount",n),m=Math.Min(Math.Min(k,c),12);
            double total=0;
            if(m>0)
            {
                int b=n*12;
                switch(w.State["fiscal"]?["uRing"])
                {
                    case JArray list:
                        for(int j=1;j<=m;j++)
                        {
                            int x=b+(c-j)%12;
                            total+=(x>=0 && x<list.Count)?(Scalar.OptionalReal(list[x])??0d):0d;
                        }
                        break;
                    case JObject column:
                    {
                        var col=w.Column(column);
                        for(int j=1;j<=m;j++) total+=NativeWorld.NumberAt(col,b+(c-j)%12);
                        break;
                    }
                    default:
                        for(int j=1;j<=m;j++) total+=0d;
                        break;
                }
            }
            return m>0?total/m:0;
        }
        static double TaxWeek(NativeWorld w,int n)
        {
            double t=At(w,"flows","levyWeek",n);
            int b=n*6;
            switch(w.State["flows"]?["taxWeek"])
            {
                case JArray list:
                    for(int i=0;i<6;i++)
                    {
                        int x=b+i;
                        t+=(x>=0 && x<list.Count)?(Scalar.OptionalReal(list[x])??0d):0d;
                    }
                    break;
                case JObject column:
                {
                    var col=w.Column(column);
                    for(int i=0;i<6;i++) t+=NativeWorld.NumberAt(col,b+i);
                    break;
                }
                default:
                    for(int i=0;i<6;i++) t+=0d;
                    break;
            }
            return t;
        }
        public static double InterestWeek(NativeWorld w,int n)
        {
            double t=0;
            if(!(w.State["credit"]?["bonds"] is JArray bonds)) return t;
            for(int i=0;i<bonds.Count;i++)
            {
                var b=bonds[i];
                if(Scalar.Integer(b["issuer"])!=n) continue;
                double face=Scalar.Real(b["face"]);
                if(face>0) t+=Scalar.Real(b["rate"])/52*face;
            }
            return t;
        }
        static double Month(NativeWorld w,int n,int weeks,string key,double current,int start)
        {
            int week=Scalar.Integer(w.State["week"]);
            if(start>=weeks) return current;
            int b=n*52;
            switch(w.State["fiscal"]?[key])
            {
                case JArray list:
                    for(int j=start;j<weeks;j++)
                    {
                        int x=b+(week-j+52)%52;
                        current+=(x>=0 && x<list.Count)?(Scalar.OptionalReal(list[x])??0d):0d;
                    }
                    break;
                case JObject column:
                {
                    var col=w.Column(column);
                    for(int j=start;j<weeks;j++) current+=NativeWorld.NumberAt(col,b+(week-j+52)%52);
                    break;
                }
                default:
                    for(int j=start;j<weeks;j++) current+=0d;
                    break;
            }
            return current;
        }
        public static double MonthTax(NativeWorld w,int n,int monthWeeks)=>Month(w,n,monthWeeks,"taxRing",TaxWeek(w,n),1);
        public static double MonthInterest(NativeWorld w,int n,int monthWeeks)=>Month(w,n,monthWeeks,"intRing",InterestWeek(w,n),1);

        sealed partial class Week
        {
            static readonly int[] obligations={4,11,12,13,14,15,16,17};
            static readonly string[] monthKeysToClear={"spendMonth","lineMonth","siteMonth"};
            void Obligations()
            {
                var ring=D(f,"obl4",32*nn);
                if(nn<=0) return;
                var need=D(f,"need");
                int slot=week%4;
                var obl=obligations;
                for(int n=0;n<nn;n++)
                {
                    int nb=n*32,ni=n*18;
                    for(int k=0;k<8;k++)
                    {
                        int b=nb+k*4,i=ni+obl[k];
                        ring[b+slot]=V(fl,"spendWeek",i);
                        need[i]=(ring[b]+ring[b+1]+ring[b+2]+ring[b+3])/4;
                    }
                }
            }
            void Unemployment(System.Collections.Generic.List<int>[] districts)
            {
                var count=w.Column<int>(f["uCount"]);
                if(nn<=0) return;
                var uRing=D(f,"uRing");
                Func<int,double> over=null,labour=null,jobless=null;
                for(int n=0;n<nn;n++)
                {
                    double weight=0,total=0;
                    foreach(int s in districts[n])
                    {
                        double force=Math.Max(0,V(h,"labour",s));
                        weight+=force;
                        double u=(over??=AcctReader(w,"fiscal","uOverride",-1))(s);
                        if(!(u>=0))
                        {
                            double lab=(labour??=AcctReader(w,"households","labour",0))(s);
                            u=lab>0?Math.Min(1,Math.Max(0,(jobless??=AcctReader(w,"households","jobless",0))(s)/lab)):0;
                        }
                        total+=force*u;
                    }
                    uRing[n*12+count[n]%12]=weight>0?total/weight:0;
                    count[n]++;
                }
            }
            JObject Reason(int n,string act,double amount,params (string name,double? value)[] factors)
            {
                var because=new JArray();
                foreach(var a in factors) because.Add(new JObject{["factor"]=a.name,["value"]=a.value});
                var r=new JObject{["week"]=week,["kind"]="budget",["actor"]=new JObject{["type"]="nation",["id"]=tables["nations"][n]["id"]},
                    ["act"]=act,["amount"]=amount,["because"]=because};
                reasons.Add(r);
                return r;
            }
            double Buffer(int n)=>V(f,"keep",n)*V(f,"spendMonth",n)/(date.WeekOfMonth+1);
            void Repay(int n)
            {
                double Room()=>Math.Max(0,V(nat,"treasury",n)-Buffer(n));
                double debt=V(nat,"debt",n),pace=V(f,"pace",n),amount=0;
                if(V(f,"forced",n)==0 && debt>0)
                {
                    if(V(f,"auto",n)!=0)
                    {
                        double avg=AvgU(w,n,12);
                        if(avg<.05 && V(f,"works",n)==0) amount=Math.Min(pace*debt,Room());
                        byte on=(byte)(amount>0?1:0);
                        if(V(f,"repaying",n)!=on)
                        {
                            w.Column<byte>(f["repaying"])[n]=on;
                            double output=V(nat,"outputYear",n);
                            Reason(n,on>0?"repay_start":"repay_stop",amount,
                                ("debt_output",output>0?debt/output:(double?)null),("unemployment_avg12",avg),("pace",pace));
                        }
                    }
                    else if(pace>0) amount=Math.Min(pace*debt,Room());
                }
                void Pay(double value)
                {
                    if(value>0) BookSpend(w,n,10,NativeCurrency.RedeemEarly(w,reasons,scratch,n,value));
                }
                Pay(amount);
                double order=V(f,"repayOrder",n);
                D(f,"repayOrder")[n]=0;
                if(order>0 && V(f,"forced",n)==0 && V(nat,"debt",n)>0)
                    Pay(Math.Min(order,Math.Min(Room(),V(nat,"debt",n))));
            }
            void RevenueLimit(int n,bool partialDefault)
            {
                int weeks=date.WeekOfMonth+1;
                double r=Month(w,n,weeks,"taxRing",0,0);
                double s=V(f,"spendMonth",n),p=Math.Max(0,V(f,"lineMonth",n)-V(f,"siteMonth",n)),q=Math.Max(0,s-p);
                if(partialDefault)
                {
                    double from=V(nat,"spellWeek",n,-1),debt=V(nat,"debt",n);
                    if(V(nat,"spell",n)!=1 || debt<=0 || from<0 || from>week-weeks+1 || !(q>r+1e-9)) return;
                    if(state["credit"]?["defaults"] is JArray defaults)
                    {
                        for(int i=0;i<defaults.Count;i++)
                        {
                            var d=defaults[i];
                            if(Scalar.Integer(d["nation"])==n && Scalar.Text(d["kind"])=="partial" && Scalar.Integer(d["week"])>=from) return;
                        }
                    }
                    Reason(n,"spell_over_revenue",q-r,("revenue",r),("paid_first",q),("debt",debt));
                    NativeCurrency.DefaultOn(w,reasons,scratch,n,"partial");
                    return;
                }
                if(!Capped(w,n)) return;
                bool nb=Scalar.OptionalFlag(tables["nations"][n]["playable"])==false;
                double t=V(nat,"treasury",n),low=nb && t>0?V(state["ai"],"bandLo",n,Buffer(n)):0;
                double available=r+(t<0?t:nb?Math.Max(0,t-low):0);
                if(s<=available || s<=0 || p<=0) return;
                double k=Math.Min(1,Math.Max(0,available-q)/p);
                var level=D(f,"level");
                int bl=n*18;
                for(int l=0;l<=7;l++) if(l!=6) level[bl+l]*=k;
                Reason(n,"revenue_cap",k,("revenue",r),("spending",s),("lines_0_7",p),("paid_first",q),("treasury",t));
            }
            void Annual(int n,string prefix,string year,double value)
            {
                var set=w.Column<byte>(f[prefix+"Set"]);
                var avg=D(f,prefix+"Avg");
                var total=D(f,year);
                D(f,prefix+"Ring")[n*52+week%52]=value;
                if(set[n]!=0) avg[n]+=(value-avg[n])/13;
                else { avg[n]=total[n]>0?total[n]/52:value; set[n]=1; }
                total[n]=52*avg[n];
            }
            void Close(double[] interest)
            {
                if(nn>0)
                {
                    var levy=AcctReader(w,"flows","levyWeek",0);
                    var tax=AcctReader(w,"flows","taxWeek",0);
                    var taxSet=w.Column<byte>(f["taxSet"]);
                    var taxAvg=D(f,"taxAvg");
                    var taxYear=D(f,"taxYear");
                    var taxRing=D(f,"taxRing");
                    var intSet=w.Column<byte>(f["intSet"]);
                    var intAvg=D(f,"intAvg");
                    var intYear=D(f,"interestYear");
                    var intRing=D(f,"intRing");
                    int slot=week%52;
                    for(int n=0;n<nn;n++)
                    {
                        double tv=levy(n);
                        int tb=n*6;
                        for(int i=0;i<6;i++) tv+=tax(tb+i);
                        int ri=n*52+slot;
                        taxRing[ri]=tv;
                        if(taxSet[n]!=0) taxAvg[n]+=(tv-taxAvg[n])/13;
                        else { taxAvg[n]=taxYear[n]>0?taxYear[n]/52:tv; taxSet[n]=1; }
                        taxYear[n]=52*taxAvg[n];

                        double iv=interest[n];
                        intRing[ri]=iv;
                        if(intSet[n]!=0) intAvg[n]+=(iv-intAvg[n])/13;
                        else { intAvg[n]=intYear[n]>0?intYear[n]/52:iv; intSet[n]=1; }
                        intYear[n]=52*intAvg[n];
                    }
                }
                if(date.MonthEnd)
                {
                    EnsureMonth(w);
                    for(int n=0;n<nn;n++) RevenueLimit(n,true);
                    for(int n=0;n<nn;n++) RevenueLimit(n,false);
                    var keys=monthKeysToClear;
                    for(int i=0;i<keys.Length;i++) Array.Clear(D(f,keys[i]),0,nn);
                }
                if(date.WeekOfYear==51)
                {
                    Array.Copy(D(f,"interestYear"),D(f,"interestPrev"),nn);
                    Array.Copy(D(f,"taxYear"),D(f,"taxPrev"),nn);
                }
            }
        }
    }
}
```