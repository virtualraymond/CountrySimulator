# BudgetViews.Credit.cs (act)

- C# file: `Unity/Assets/Simulation/Native/BudgetViews.Credit.cs`
- JavaScript reference: `ui/screens/money/debt.js`
- Model: claude-opus-5-5 (high effort); 14631 tokens in, 28848 out, about $0.64
- Prompt: extreme performance, ranked by estimated speedup
- Result: candidate not applied and not parity-checked.

---

## 1. Changes

Ranked by expected gain. All speedups are estimates and have not been measured.

1. **`CreditDetail` neighbours — data layout and allocations.** `JObject.FromObject(new{...})` used reflection-based serialization for every nation row. Each row is now built directly as a `JObject` with the same properties in the same order. The top 5 are kept in a stable insertion buffer, which replaces `OrderByDescending().Take(5)` and the clone into a second `JArray`. Estimated 10–50× on this block.
2. **`CreditDetail` last failure per bank — algorithmic complexity.** `failures.LastOrDefault(pred)` scanned every failure for every bank. On each predicate call it also re-ran the JSON path `w.Data["nations"]["index"][id]` and the cast. Now there is one forward pass over the failures into a `Dictionary<int,JToken>` (last one wins), so each bank costs one lookup. The evaluation order matches the forward `LastOrDefault` used by Mono/.NET Framework. Estimated up to ~200× on this block (O(banks·failures) → O(banks+failures)).
3. **`Crisis` household cash — hoisting and caching.** `s["states"]["nation"]` was resolved through two JSON string lookups, and `V()` was called, for every household group. The token is now hoisted. The groups are walked in contiguous blocks of `np` per state, with one nation check per state. The result goes into a reused per-thread `sbyte` cache that the buildings loop also uses. Summation order is unchanged. Estimated 5–20×, scaling with groups per state.
4. **`BankEvents` trimming — algorithmic complexity.** `Week(w)` was called on every prune iteration; it is now evaluated once. Repeated `JArray.RemoveAt` (O(n) each) becomes a single compaction when many items go. `failures.RemoveAt(0)` in a loop becomes one rebuild when the overflow is large. The JSON path to the nation index map is cached per call. Estimated 2–10× on this method when there is a backlog; little change otherwise.
5. **`Growth` — allocations and LINQ.** `Take/Skip/Sum` are replaced by one enumeration that stops early when the first 13 weeks sum to ≤0 or NaN. Mono's `Skip` walked the whole list without index access. Addition order is the same, so the floating-point result is identical. Estimated about 2×.
6. **Small LINQ removals — allocations.** Removed the closures and enumerators in `pins.Where`, `because.FirstOrDefault`, `samples.FirstOrDefault`, `reasons ?? new JArray()`, `sites ?? new JArray()` and `new[]{true,false}`. The `oldRatio` search now only runs when its result is used. Small gain, mostly less GC pressure.

## 2. Risks

- **Neighbour `phase` type (compile-time):** the direct `["phase"]=Phases[...]` needs an implicit `JToken` conversion for the element type of `Phases`. A `string`, which is almost certainly what it is, works. If `Phases` holds enums, wrap the value in `JToken.FromObject(...)` there.
- **Global Json.NET settings:** `FromObject` honoured `JsonConvert.DefaultSettings` (for example `NullValueHandling.Ignore` with a missing `id`). The direct build always writes the property. Output is identical unless the project sets such global settings.
- **Purity assumptions:** `V`, `B`, `N`, `Week`, `Count` and `NativeFinance.BankRateOf` are assumed pure (no side effects).
  - Values are unchanged under this assumption.
  - `Week`/`V`/the index-map path are called fewer times.
  - Some calls move slightly earlier.
  - Only the order of exceptions on malformed data (for example a non-numeric `week`) could differ.
- **Pruning event sequence:** `pins` and `failures` end with the same contents and order. The sequence of `JArray` collection-changed events during pruning differs, which only matters if something subscribes to them.
- **Deliberately not changed:** C# `Growth` does not zero non-finite samples the way JS `growthOf` does. Fixing that would change results, so it is left as is.

## 3. Optimised file

```csharp
using System;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed partial class BudgetViews
    {
        readonly JArray pins=new JArray(),failures=new JArray();

        [ThreadStatic] static sbyte[] creditNationScratch;

        static sbyte[] CreditNationScratch(int size)
        {
            var b=creditNationScratch;
            if(b==null || b.Length<size){ b=new sbyte[Math.Max(size,16)]; creditNationScratch=b; }
            else Array.Clear(b,0,size);
            return b;
        }

        // nation-of-state check with a per-call cache (0 unknown, 1 mine, 2 not mine); out-of-range indices go straight to V
        static bool NationIs(NativeWorld w,JToken col,int st,int n,sbyte[] cache,int limit)
        {
            if(st>=0 && st<limit)
            {
                var c=cache[st];
                if(c!=0) return c==1;
                bool m=V(w,col,st)==n;
                cache[st]=(sbyte)(m?1:2);
                return m;
            }
            return V(w,col,st)==n;
        }

        static void RebuildKeeping(JArray arr,int from)
        {
            int c=arr.Count;
            var keep=new JToken[c-from];
            for(int i=from;i<c;i++) keep[i-from]=arr[i];
            arr.Clear();
            for(int i=0;i<keep.Length;i++) arr.Add(keep[i]);
        }

        void BankEvents(NativeWorld w,JArray reasons)
        {
            if(reasons!=null)
            {
                JToken nationIndex=null;
                foreach(var r in reasons)
                {
                    if((string)r["kind"]!="bank") continue;
                    var actor=r["actor"]?["id"];
                    var entry=new JObject {["week"]=r["week"]};
                    if(actor?.Type==JTokenType.Integer) entry["index"]=actor;
                    else if(actor!=null)
                    {
                        if(nationIndex==null) nationIndex=w.Data["nations"]["index"];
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
            int pc=pins.Count;
            if(pc>0)
            {
                var cutoff=Week(w)-52;
                bool[] drop=null; int dropped=0;
                try
                {
                    for(int i=pc-1;i>=0;i--)
                        if((int)pins[i]["week"]<cutoff)
                        {
                            if(drop==null) drop=new bool[pc];
                            drop[i]=true; dropped++;
                        }
                }
                finally
                {
                    if(dropped>0)
                    {
                        if(dropped<=4)
                        {
                            for(int i=pc-1;i>=0;i--) if(drop[i]) pins.RemoveAt(i);
                        }
                        else
                        {
                            var keep=new JToken[pc-dropped]; int k=0;
                            for(int i=0;i<pc;i++) if(!drop[i]) keep[k++]=pins[i];
                            pins.Clear();
                            for(int i=0;i<k;i++) pins.Add(keep[i]);
                        }
                    }
                }
            }
            int excess=failures.Count-200;
            if(excess>0)
            {
                if(excess<=8) { while(failures.Count>200) failures.RemoveAt(0); }
                else RebuildKeeping(failures,excess);
            }
        }

        static JObject Crisis(NativeWorld w,int n,double reserveRatio)
        {
            var result=new JObject();
            if(B(w,"panic",n)==0 || V(w,w.State["central"]["card"],n)!=0) return result;
            double reserves=Reserves(w,n),capital=B(w,"capital",n),deposits=B(w,"deposits",n);
            result["lend"]=new JArray(Info("need","Reserves to 1.2 × the requirement","life-ring",
                CentralBank.LolrNeed(reserves,deposits,reserveRatio,capital),"money"),
                Info("held","Central bank gold","gold",V(w,w.State["central"]["gold"],n),"money"));
            result["suspend_gold"]=new JArray(Info("kept","Vault metal kept","gold",reserves,"money"));
            double protect=B(w,"noFailUntil",n)-Week(w),cash=0;
            double owners=N(w,"ownersCash",n),treasury=N(w,"treasury",n);
            bool canFail=protect<=0 && capital<0;
            if(canFail)
            {
                var s=w.State; var groups=w.Column<double>(s["households"]["cash"]);
                int len=groups.Length;
                int nStates=Count(w,"nStates");
                int np=len/nStates;
                var nationCol=s["states"]["nation"];
                int limit=nStates>0?nStates:0;
                var cache=CreditNationScratch(limit);
                if(np>0)
                {
                    for(int i=0;i<len;)
                    {
                        int st=i/np;
                        int end=(st+1)*np; if(end>len) end=len;
                        if(NationIs(w,nationCol,st,n,cache,limit)) { for(;i<end;i++) cash+=Math.Max(0,groups[i]); }
                        else i=end;
                    }
                }
                else
                {
                    for(int i=0;i<len;i++) if(V(w,nationCol,i/np)==n) cash+=Math.Max(0,groups[i]);
                }
                cash+=Math.Max(0,owners); cash+=Math.Max(0,treasury);
                foreach(var bd in s["buildings"]) if(NationIs(w,nationCol,(int)bd["state"],n,cache,limit)) cash+=Math.Max(0,(double)bd["cash"]);
                if(s["sites"] is JArray sites)
                    foreach(var site in sites) if((int)site["nation"]==n) cash+=Math.Max(0,(double)site["cash"]);
            }
            for(int k=0;k<2;k++)
            {
                bool bailout=k==0;
                double d=Math.Max(0,deposits),need=canFail?(.016*d-capital)/1.016:0;
                double recap=Math.Min(need,Math.Min(Math.Max(0,owners),d));
                double rescued=bailout?Math.Min(need-recap,Math.Min(Math.Max(0,treasury),d-recap)):0;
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
            int tail=count-13,i=0;
            double first=0,last=0;
            foreach(var x in samples)
            {
                if(i<13)
                {
                    first+=get(x);
                    if(i==12 && !(first>0)) return null;
                }
                else if(i>=tail) last+=get(x);
                i++;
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
                if((bool?)row["playable"]==false || i==n || row["capital"]?.Type!=JTokenType.String || N(w,"outputYear",i)<=0) continue;
                double par=N(w,"par",i);
                var idTok=row["id"];
                var nameTok=row["name"]??row["id"];
                double size=N(w,"outputYear",i)*(par>0?par:1);
                var o=new JObject{["id"]=idTok,["name"]=nameTok,["size"]=size,
                    ["phase"]=Phases[(int)B(w,"phase",i)],["conf"]=B(w,"conf",i),
                    ["panic"]=B(w,"panic",i)!=0,["rate"]=NativeFinance.BankRateOf(w,i),
                    ["strain"]=Math.Max(0,B(w,"strainUntil",i)-Week(w))};
                // stable descending top-5 (same order as OrderByDescending(size).Take(5))
                int p=topCount;
                while(p>0 && size.CompareTo(topSize[p-1])>0) p--;
                if(p<5)
                {
                    int lastSlot=topCount<5?topCount:4;
                    for(int j=lastSlot;j>p;j--){ top[j]=top[j-1]; topSize[j]=topSize[j-1]; }
                    top[p]=o; topSize[p]=size;
                    if(topCount<5) topCount++;
                }
            }
            int fc=failures.Count;
            Dictionary<int,JToken> lastByIndex=null;
            JToken nationIndex=null;
            foreach(var bank in result["banks"])
            {
                if(fc==0) continue;
                int target;
                if(lastByIndex==null)
                {
                    lastByIndex=new Dictionary<int,JToken>();
                    var f0=failures[0];
                    int? i0=(int?)f0["index"];
                    if(nationIndex==null) nationIndex=w.Data["nations"]["index"];
                    target=(int)nationIndex[(string)bank["id"]];
                    if(i0.HasValue) lastByIndex[i0.Value]=f0;
                    for(int j=1;j<fc;j++)
                    {
                        var x=failures[j];
                        int? ix=(int?)x["index"];
                        if(ix.HasValue) lastByIndex[ix.Value]=x;
                    }
                }
                else
                {
                    if(nationIndex==null) nationIndex=w.Data["nations"]["index"];
                    target=(int)nationIndex[(string)bank["id"]];
                }
                JToken last;
                if(lastByIndex.TryGetValue(target,out last)) bank["last"]=last;
            }
            var pinOut=new JArray();
            foreach(var x in pins) if((string)x["kind"]=="crisis" || (int?)x["index"]==n) pinOut.Add(x);
            result["pins"]=pinOut;
            var nb=new JArray();
            for(int k=0;k<topCount;k++) nb.Add(top[k]);
            result["neighbours"]=nb;
            result["cards"]=Crisis(w,n,reserveRatio);
            result["displayRate"]=NativeFinance.BankRateOf(w,n)+N(w,"premium",n);
            result["credit"]["target"]=B(w,"confTarget",n);
            if(w.State["central"]["rateRule"] is JObject rule) result["credit"]["rule"]=V(w,rule,n);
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