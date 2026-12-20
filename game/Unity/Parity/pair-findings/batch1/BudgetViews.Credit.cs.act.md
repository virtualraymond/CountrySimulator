# BudgetViews.Credit.cs (act)

- C# file: `Unity/Assets/Simulation/Native/BudgetViews.Credit.cs`
- JavaScript reference: `ui/screens/money/debt.js`
- Model: claude-opus-5-5 (high effort); 14317 tokens in, 18162 out, about $0.42
- Prompt: first version (performance, allocation-light)
- Result: candidate not applied and not parity-checked.

---

1. **Changes**

- **`BankEvents`, null `reasons`:** a null check replaces the `reasons??new JArray()` allocation. The trimming after the loop still runs either way.
- **`BankEvents`, reasons loop:** an indexed `for` loop replaces the enumerator-based `foreach`. Same order.
- **`BankEvents`, nation index:** `w.Data["nations"]["index"]` is looked up once, on first need, instead of once per reason.
- **`BankEvents`, `cut_share`:** `FirstOrDefault` over `because` is now a plain loop that breaks on the first match. No LINQ iterator or delegate.
- **`BankEvents`, pin pruning:** `Week(w)-52` is computed once, and only when there are pins, instead of once per pin.
- **`Crisis`, card and gold:** `w.State["central"]` is looked up once for both reads.
- **`Crisis`, fail condition:** the repeated `protect<=0 && capital<0` test is computed once.
- **`Crisis`, household cash:** each state's nation (`V(...)`) is looked up once per run of groups in that state, instead of once per group. Integer division and summation order are unchanged.
- **`Crisis`, `states.nation` column:** the token is fetched lazily and reused in the household and building loops.
- **`Crisis`, sites:** `as JArray??new JArray()` becomes a type test plus an indexed loop, so there is no allocation.
- **`Crisis`, two scenarios:** `foreach(bool b in new[]{true,false})` becomes a two-pass `for` loop with the same order and key insertion order. No array is allocated.
- **`Crisis`, shared terms:** values that do not depend on the bailout flag (`d`, `need`, `recap`, `max(0,treasury)`) are computed once. The arithmetic is identical.
- **`Growth`:** `Take/Skip/Sum` are replaced by manual loops with the same summation order and the same short-circuit when the first sum is not positive.
- **`CreditDetail`, rows:** `rows[i]` is cached, and `N(w,"outputYear",i)` is read once instead of twice.
- **`CreditDetail`, neighbour objects:** `JObject.FromObject(new{...})`, which is reflection plus a serializer per row, is replaced by a directly built `JObject`. Property order and evaluation order are the same.
- **`CreditDetail`, top five:** `OrderByDescending(...).Take(5)` over a temporary `JArray` becomes a bounded stable top-5 insertion. It uses the same `double.CompareTo` ordering and keeps ties in original order. This drops the temporary array and its deep clones.
- **`CreditDetail`, last failure:** `failures.LastOrDefault(lambda)` per bank is now a forward loop. The bank's nation index is computed once per bank, still lazily, so the exception behaviour on an empty list is preserved.
- **`CreditDetail`, other LINQ:** `pins.Where` and `samples.FirstOrDefault` become plain loops. The latter now runs only when its result is used (`samples.Count>=4`).
- **`CreditDetail`, credit lookup:** `result["credit"]` is looked up once.
- **Not changed, `Growth` vs the JS:** the JS `growthOf` treats non-finite values as 0, but the C# `Growth` does not. I left this alone because these samples are not the JS series, and changing it would alter current outputs. Please confirm separately whether it should match.

2. **Risks**

- **`FromObject` replacement, global settings:** if the game sets `JsonConvert.DefaultSettings` (for example `NullValueHandling.Ignore`, custom double converters or a naming resolver), the old code honoured it and the new code does not.
- **`FromObject` replacement, `Phases` type:** the new code assumes `Phases` holds strings. If an entry is `null`, it is stored as a String-typed null instead of a Null-typed one; both serialise as `null`. If `Phases` is not a string array, this line needs adjusting.
- **Hoisted pure lookups:** this covers `Week`, `V`, `N`, the nation index and `central`. They are assumed to have no side effects. Only the order in which exceptions are raised on malformed data could differ.
- **Everything else:** none.

3. **Optimised file**

```csharp
using System;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed partial class BudgetViews
    {
        readonly JArray pins=new JArray(),failures=new JArray();
        void BankEvents(NativeWorld w,JArray reasons)
        {
            if(reasons!=null)
            {
                JToken nationIndex=null; bool haveIndex=false;
                for(int ri=0;ri<reasons.Count;ri++)
                {
                    var r=reasons[ri];
                    if((string)r["kind"]!="bank") continue;
                    var actor=r["actor"]?["id"];
                    var entry=new JObject {["week"]=r["week"]};
                    if(actor?.Type==JTokenType.Integer) entry["index"]=actor;
                    else if(actor!=null)
                    {
                        if(!haveIndex){ nationIndex=w.Data["nations"]["index"]; haveIndex=true; }
                        if(nationIndex[(string)actor] is JToken index) entry["index"]=index;
                    }
                    switch((string)r["act"])
                    {
                        case "panic": case "crisis": entry["kind"]=r["act"]; pins.Add(entry); break;
                        case "fail":
                            JToken cut=null;
                            var because=r["because"];
                            if(because!=null)
                                foreach(var x in because)
                                    if((string)x["factor"]=="cut_share"){ cut=x["value"]; break; }
                            if(cut!=null) entry["cut"]=cut;
                            failures.Add(entry);
                            break;
                    }
                }
            }
            if(pins.Count>0)
            {
                var limit=Week(w)-52;
                for(int i=pins.Count-1;i>=0;i--) if((int)pins[i]["week"]<limit) pins.RemoveAt(i);
            }
            while(failures.Count>200) failures.RemoveAt(0);
        }
        static JObject Crisis(NativeWorld w,int n,double reserveRatio)
        {
            var result=new JObject();
            if(B(w,"panic",n)==0) return result;
            var central=w.State["central"];
            if(V(w,central["card"],n)!=0) return result;
            double reserves=Reserves(w,n),capital=B(w,"capital",n),deposits=B(w,"deposits",n);
            result["lend"]=new JArray(Info("need","Reserves to 1.2 × the requirement","life-ring",
                CentralBank.LolrNeed(reserves,deposits,reserveRatio,capital),"money"),
                Info("held","Central bank gold","gold",V(w,central["gold"],n),"money"));
            result["suspend_gold"]=new JArray(Info("kept","Vault metal kept","gold",reserves,"money"));
            double protect=B(w,"noFailUntil",n)-Week(w),cash=0;
            double owners=N(w,"ownersCash",n),treasury=N(w,"treasury",n);
            bool failing=protect<=0 && capital<0;
            if(failing)
            {
                var s=w.State; var groups=w.Column<double>(s["households"]["cash"]);
                int np=groups.Length/Count(w,"nStates");
                JToken stateNation=null;
                bool haveState=false; int lastState=0; bool inNation=false;
                for(int i=0;i<groups.Length;i++)
                {
                    int st=i/np;
                    if(!haveState || st!=lastState)
                    {
                        if(stateNation==null) stateNation=s["states"]["nation"];
                        inNation=V(w,stateNation,st)==n;
                        lastState=st; haveState=true;
                    }
                    if(inNation) cash+=Math.Max(0,groups[i]);
                }
                cash+=Math.Max(0,owners); cash+=Math.Max(0,treasury);
                foreach(var bd in s["buildings"])
                {
                    if(stateNation==null) stateNation=s["states"]["nation"];
                    if(V(w,stateNation,(int)bd["state"])==n) cash+=Math.Max(0,(double)bd["cash"]);
                }
                if(s["sites"] is JArray sites)
                    for(int i=0;i<sites.Count;i++)
                    {
                        var site=sites[i];
                        if((int)site["nation"]==n) cash+=Math.Max(0,(double)site["cash"]);
                    }
            }
            double d=Math.Max(0,deposits),need=failing?(.016*d-capital)/1.016:0;
            double recap=Math.Min(need,Math.Min(Math.Max(0,owners),d));
            double posTreasury=Math.Max(0,treasury);
            for(int pass=0;pass<2;pass++)
            {
                bool bailout=pass==0;
                double rescued=bailout?Math.Min(need-recap,Math.Min(posTreasury,d-recap)):0;
                double eligible=Math.Max(0,cash-recap-rescued),gap=need-recap-rescued;
                double cut=Math.Min(gap,.30*Math.Min(d-recap-rescued,eligible)),share=eligible>0?cut/eligible:0;
                var lines=new JArray(Info("recap","Private owners pay","coin",recap,"money"),
                    Info("rescue","Treasury bailout","treasury",rescued,"money"),
                    Info("loss","Treasury deposits lost","broken-bank",Math.Max(0,treasury-rescued)*share,"money"),
                    Info("cut","All deposit losses","coin",cut,"money"),
                    Info("share","Share lost per holder","coin",share,"pct"));
                if(protect>0) lines.Add(Info("protected","Weeks until another failure is possible","timer",protect,"qty"));
                if(gap>cut) lines.Add(Info("gap","Capital still needed","warning",(gap-cut)*1.016,"money"));
                result[bailout?"bailout":"fail"]=lines;
            }
            return result;
        }
        double? Growth(Func<Sample,double> get)
        {
            int count=samples.Count;
            if(count<26) return null;
            double first=0; int k=0;
            foreach(var s in samples)
            {
                first+=get(s);
                if(++k==13) break;
            }
            if(!(first>0)) return null;
            double last=0; int skip=count-13; k=0;
            foreach(var s in samples)
            {
                if(k++<skip) continue;
                last+=get(s);
            }
            return last/first-1;
        }
        void CreditDetail(NativeWorld w,int n,JObject result,double reserveRatio)
        {
            var rows=(JArray)w.Data["nations"]["rows"];
            var top=new JObject[5]; var topSize=new double[5]; int topCount=0;
            for(int i=0;i<rows.Count;i++)
            {
                var row=rows[i];
                if((bool?)row["playable"]==false || i==n || row["capital"]?.Type!=JTokenType.String) continue;
                var outY=N(w,"outputYear",i);
                if(outY<=0) continue;
                double par=N(w,"par",i);
                double size=outY*(par>0?par:1);
                var obj=new JObject{
                    ["id"]=row["id"],
                    ["name"]=row["name"]??row["id"],
                    ["size"]=size,
                    ["phase"]=Phases[(int)B(w,"phase",i)],
                    ["conf"]=B(w,"conf",i),
                    ["panic"]=B(w,"panic",i)!=0,
                    ["rate"]=NativeFinance.BankRateOf(w,i),
                    ["strain"]=Math.Max(0,B(w,"strainUntil",i)-Week(w))};
                // stable descending top-5 (same ordering as OrderByDescending with Comparer<double>.Default)
                int pos=topCount;
                while(pos>0 && topSize[pos-1].CompareTo(size)<0) pos--;
                if(pos<5)
                {
                    int end=topCount<5?topCount:4;
                    for(int k=end;k>pos;k--){ top[k]=top[k-1]; topSize[k]=topSize[k-1]; }
                    top[pos]=obj; topSize[pos]=size;
                    if(topCount<5) topCount++;
                }
            }
            JToken nationIndex=null; bool haveIndex=false;
            foreach(var bank in result["banks"])
            {
                JToken last=null;
                bool haveTarget=false; int target=0;
                for(int k=0;k<failures.Count;k++)
                {
                    var x=failures[k];
                    int? idx=(int?)x["index"];
                    if(!haveTarget)
                    {
                        if(!haveIndex){ nationIndex=w.Data["nations"]["index"]; haveIndex=true; }
                        target=(int)nationIndex[(string)bank["id"]];
                        haveTarget=true;
                    }
                    if(idx==target) last=x;
                }
                if(last!=null) bank["last"]=last;
            }
            var pinOut=new JArray();
            for(int k=0;k<pins.Count;k++)
            {
                var x=pins[k];
                if((string)x["kind"]=="crisis" || (int?)x["index"]==n) pinOut.Add(x);
            }
            result["pins"]=pinOut;
            var nb=new JArray();
            for(int k=0;k<topCount;k++) nb.Add(top[k]);
            result["neighbours"]=nb;
            result["cards"]=Crisis(w,n,reserveRatio);
            result["displayRate"]=NativeFinance.BankRateOf(w,n)+N(w,"premium",n);
            var credit=result["credit"];
            credit["target"]=B(w,"confTarget",n);
            if(w.State["central"]["rateRule"] is JObject rule) credit["rule"]=V(w,rule,n);
            result["taxGrowth"]=Growth(x=>x.tax.Sum());
            result["interestGrowth"]=Growth(x=>x.spend[9]);
            if(samples.Count<4) result["oldRatio"]=null;
            else
            {
                Sample first=null;
                foreach(var x in samples) if(x.ratio.HasValue){ first=x; break; }
                if(first!=null) result["oldRatio"]=first.ratio;
            }
        }
    }
}
```