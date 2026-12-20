# BudgetViews.History.cs (act)

- C# file: `Unity/Assets/Simulation/Native/BudgetViews.History.cs`
- JavaScript reference: `ui/screens/money/budget.js`
- Model: claude-opus-5-5 (high effort); 35147 tokens in, 35977 out, about $0.86
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## Changes

1. **Hand-built JSON instead of reflection-based `JObject.FromObject`** (allocations / hot path).
   - `History` used to serialise up to 13 anonymous objects per call through `JsonSerializer`: the result, every change candidate, the advice block, each cost row and the suggestion.
   - It now builds the `JObject`, `JArray` and `JValue` tokens directly, in the same property order and with the same token types (Float, Integer as boxed `int`, Boolean, String, Null).
   - Only the four winning change rows and two winning cost rows are ever materialised.
   - This path runs only when `JsonConvert.DefaultSettings == null`, the only global input `FromObject` reads. Otherwise the untouched original code runs (`HistoryReference`).
   - Estimated ~10–30× on the JSON-building part of `History`, more under IL2CPP (unmeasured).
2. **Invariant hoisting in `Unit`** (hot-path restructuring / data layout). This is the state × profession loop.
   - Per-iteration `JObject` string lookups are hoisted. That covers `states.nation`, `collect`, `stateTaxMult`, `bureau.d`, `wage`, `coOwnS`, `crewPeas`, `pop`, `pop.n`, the household columns and `Data.methods`.
   - `Count(w,"nStates")` was evaluated on every loop test and is now evaluated once.
   - The per-nation reads (`farmTaxMult`, `bureau.d`) and the `pop.on` conversion are cached lazily at their first original use point, so exception timing is preserved.
   - Estimated 1.5–3× on `Unit`, depending on how much of `V` is token work (unmeasured).
3. **Top-k selection instead of `List<JObject>` + `OrderByDescending` + `Take`** (algorithmic / allocations).
   - Change rows: a stable top-4 pass over at most 24 plain structs.
   - Costs: a stable top-2 pass over 18 doubles instead of `Range` / `Where` / `OrderBy` / `Take` / `Select`.
   - Ties keep the earliest index, so ordering is identical to the stable LINQ sort.
   - Estimated ~5–10× for this block (unmeasured).
4. **`recent` window by index instead of `Skip().ToArray()`; levy and mint read once** (allocations / caching).
   - `Mean` becomes a closure-free method.
   - The levy and mint reads are reused for `mean4`; addition order is unchanged: `((t+levy)+mint)-s`.
   - Estimated ~2× for this block (unmeasured).
5. **`Sample` / `Slice` without LINQ** (allocations). Each read now fills one array directly with `(double)(float)V(...)`, instead of the `Range` / `Select` / `ToArray` chain followed by a second `Select` / `ToArray` copy. Estimated ~3–5× for sample capture (unmeasured).
6. **Small allocation removals** (allocations).
   - The tax-slot `new[]{0,1,3}` and the tech array in `TaxOpen` are now static.
   - `.Sum()` and `.Any()` are replaced by sequential loops. This is the same left-to-right summation; Mono and .NET do not vectorise `double` sums.
   - The archetype lookup uses a plain `foreach` instead of a `FirstOrDefault` lambda.
   - Small gain, ~1.1–1.3× locally (unmeasured).

## Risks

- **JSON fast path:** it matches only when `JsonConvert.DefaultSettings` is null. That is checked at runtime, with an automatic fallback to the original code, so I expect no difference.
- **Hoisted reads in `Unit` and `History`:** these assume `V`, `N`, `Count`, `Week` and `NativeLabour.Workers` are side-effect-free reads that do not mutate `w.State` or `w.Data` during the call. That holds for accessors of this kind, but I could not see their source.
- **`samples` indexing:** it is read by index instead of through `Skip`. This assumes indexer order equals enumeration order, which is true for `List<T>`; the original code already relies on the indexer for `previous`.

```csharp
using System;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed partial class BudgetViews
    {
        static readonly string[] TaxKeys={"head","land","duty","profit","income","tariffs"};
        static readonly string[] TaxLabels={"Head tax","Land tax","Duties","Profit tax","Income tax","Tariffs"};
        static readonly string[] LineKeys={"admin","education","health","police","subsidies","infra","state_works","relief","works",
            "interest","repay","food_guarantee","export_subsidy","politics","buyout","bank_rescue","licences","embassies"};
        static readonly string[] LineLabels={"Administration","Universities and trade schools","Health","Police","Subsidies",
            "Infrastructure","Government Construction","Relief payments","Works programme","Interest on bonds","Debt repayment",
            "Food guarantees","Subventions","Politics: campaigns, patronage, press, settlements",
            "Nationalisation: compensation to private owners","Bank rescues","Patent licences","Embassies"};
        static readonly string[] TaxOpenTechs={"S-AD1","S-AD1","T-28","T-36","T-42"};
        static readonly int[] HistTaxSlots={0,1,3};

        static double[] Slice(NativeWorld w,JToken field,int n,int width)
        {
            if(width<0) throw new ArgumentOutOfRangeException("count");
            var r=new double[width]; int b=n*width;
            for(int i=0;i<width;i++) r[i]=V(w,field,b+i);
            return r;
        }
        static bool TaxOpen(NativeWorld w,int n,int i)=>w.Data["techs"]!=null?
            Knows(w,n,TaxOpenTechs[i]):
            V(w,w.State["fiscal"]["testTech"],5*n+i,i<3?1:0)==1;
        sealed class Sample
        {
            public readonly int week;
            public readonly double? ratio;
            public readonly double treasury,pool;
            public readonly double[] tax,spend;
            public Sample(NativeWorld w,int n)
            {
                double output=N(w,"outputYear",n);
                ratio=output>0?(float)(N(w,"debt",n)/output):(double?)null;
                week=Week(w); treasury=(float)N(w,"treasury",n); pool=(float)N(w,"ownersCash",n);
                tax=ReadF(w,"taxWeek",n,6); spend=ReadF(w,"spendWeek",n,18);
            }
            static double[] ReadF(NativeWorld w,string key,int n,int count)
            {
                JToken field=w.State["flows"][key];
                var r=new double[count]; int b=n*count;
                for(int i=0;i<count;i++) r[i]=(double)(float)V(w,field,b+i);
                return r;
            }
        }
        static double Unit(NativeWorld w,int n,int t)
        {
            if(t!=0 && t!=1) return 0;
            var s=w.State; var f=s["fiscal"]; var h=s["households"]; var l=s["labour"]; var p=s["politics"] as JObject;
            int np=w.Column(l["wp"]).Length;
            int Prof(string id)=>(int?)w.Data["professions"]?["index"]?[id]??-1;
            int co=Prof("cottagers"),fm=Prof("farmers"),hands=Math.Max(0,Prof("hands"));
            double since=V(w,f["onWeek"],5*n+t);
            double ramp=since<0?1:Math.Min(1,.6+.4*(Week(w)-since)/52);
            double total=0;
            int nStates=Count(w,"nStates");
            if(nStates<=0) return total;
            // hoisted token lookups (f, l, s and w.Data are proven string-indexable by the reads above)
            JToken nation=s["states"]["nation"];
            JToken collect=f["collect"], wage=l["wage"], coOwnS=l["coOwnS"], crewPeas=l["crewPeas"];
            JToken stateMult=p?["stateTaxMult"], farmTok=p?["farmTaxMult"], bureauTok=(s["bureau"] as JObject)?["d"];
            bool noMethods=w.Data["methods"]==null;
            bool hObj=h is JObject;
            JToken hAdults=hObj?h["adults"]:null, hPop=hObj?h["pop"]:null, hEmployed=hObj?h["employed"]:null, hHeads=hObj?h["heads"]:null;
            var pop=s["pop"] as JObject; JToken popN=pop?["n"]; int popOn=-1;
            bool farmSet=false,burSet=false; double farm=1,bur=0;
            for(int i=0;i<nStates;i++)
            {
                if(V(w,nation,i)!=n) continue;
                double e=Math.Min(V(w,collect,i)*V(w,stateMult,i,1),ramp);
                if(t==1)
                {
                    if(!farmSet){ farm=V(w,farmTok,n,1); farmSet=true; }
                    e*=farm;
                }
                if(!burSet){ bur=1-V(w,bureauTok,n); burSet=true; }
                e*=bur;
                double unit=V(w,wage,i*np+hands)/28.8;
                if(noMethods)
                {
                    if(t==0) total+=e*(unit*V(w,hObj?hAdults:h["adults"],i,V(w,hObj?hPop:h["pop"],i)));
                    continue;
                }
                if(t==1)
                {
                    if(co>=0) total+=e*(Math.Max(0,NativeLabour.Workers(w,i,co)-V(w,coOwnS,i)-V(w,crewPeas,i))/52);
                    if(fm>=0) total+=e*(V(w,hObj?hEmployed:h["employed"],i*np+fm)/52);
                    continue;
                }
                for(int j=0;j<np;j++)
                {
                    if(j==co || j==fm) continue;
                    int g=i*np+j;
                    if(popOn<0) popOn=(bool?)pop?["on"]==true?1:0;
                    double adults=popOn==1?V(w,popN,g*3+1)+V(w,popN,g*3+2):V(w,hObj?hHeads:h["heads"],g);
                    if(adults>0) total+=e*(unit*adults);
                }
            }
            return total;
        }

        struct HistChange
        {
            public string label;
            public bool tax, used;
            public double first, last, d;
        }
        static double HistSum(double[] a)
        {
            if(a==null) throw new ArgumentNullException("source");
            double sum=0;
            for(int i=0;i<a.Length;i++) sum+=a[i];
            return sum;
        }
        static JToken HistJ(double? v)=>v.HasValue?(JToken)new JValue(v.Value):JValue.CreateNull();
        double? HistMean4(NativeWorld w,double[] now,bool income,int rs,int rl)
        {
            if(rl<4 || samples[rs+rl-4].week!=Week(w)-3) return null;
            double sum=HistSum(now);
            for(int i=rl-4;i<rl-1;i++)
            {
                var sm=samples[rs+i];
                double[] a=income?sm.tax:sm.spend;
                for(int k=0;k<a.Length;k++) sum+=a[k];
            }
            return sum/4;
        }

        JObject History(NativeWorld w,int n,double[] tax,double[] spend)
        {
            if(JsonConvert.DefaultSettings!=null) return HistoryReference(w,n,tax,spend);
            var f=w.State["fiscal"]; var flows=w.State["flows"];
            int count=samples.Count;
            var previous=count>=2?samples[count-2]:null;
            int rs=Math.Max(0,count-9), rl=count-rs;
            double? t4=HistMean4(w,tax,true,rs,rl),s4=HistMean4(w,spend,false,rs,rl);
            double cost=HistSum(spend), taxSum=HistSum(tax);
            double levy=V(w,flows["levyWeek"],n), mint=V(w,flows["mintWeek"],n);
            double bal=taxSum+levy+mint-cost, cash=N(w,"treasury",n);
            string arch=(string)w.Data["nations"]["rows"][n]["archetype"];
            JToken rows=w.Data["archetypes"]?["rows"]; JToken arow=null;
            if(rows!=null) foreach(JToken x in rows) if((string)x["id"]==arch){ arow=x; break; }
            double factor=(double?)arow?["cashBand"]??1;
            double lo=13*factor,hi=26*factor;
            double? weeks=cost>0?cash/cost:(double?)null;
            double bandBase=s4??cost;
            double lowCash=lo*bandBase, highCash=hi*bandBase;
            double? mean4=t4.HasValue && s4.HasValue?t4.Value+levy+mint-s4.Value:(double?)null;
            double loss=V(w,flows["treasuryDepositLoss"],n);
            double? cashChange=cash-previous?.treasury;
            double? poolChange=N(w,"ownersCash",n)-previous?.pool;
            var trs=new JArray();
            foreach(var x in samples) trs.Add(new JValue(x.treasury));
            var result=new JObject();
            result.Add("lo",new JValue(lo));
            result.Add("hi",new JValue(hi));
            result.Add("weeks",HistJ(weeks));
            result.Add("lowCash",new JValue(lowCash));
            result.Add("highCash",new JValue(highCash));
            result.Add("mean4",HistJ(mean4));
            result.Add("loss",new JValue(loss));
            result.Add("balance",new JValue(bal));
            result.Add("treasury",trs);
            result.Add("cashChange",HistJ(cashChange));
            result.Add("poolChange",HistJ(poolChange));
            if(bal>=0) return result;
            var off=new JArray(); var atMax=new JArray(); bool raisable=false;
            bool hasSug=false; string sugKey=null,sugLabel=null; double sugTo=0,sugGain=0; bool sugCovers=false;
            JToken fOn=f["on"]; JToken fRate=f["rate"];
            foreach(int i in HistTaxSlots)
            {
                string label=TaxLabels[i]; int index=n*5+i;
                if(V(w,fOn,index)==0) { if(TaxOpen(w,n,i)) off.Add(label); continue; }
                double rate=V(w,fRate,index), max=i==0?1.5:i==1?1:.2;
                if(rate>=max-1e-9) { atMax.Add(label); continue; }
                raisable=true;
                double unit=Unit(w,n,i),step=i==3?.005:.05;
                if(unit<=0) continue;
                double to=Math.Floor(Math.Min(max,Math.Ceiling((rate-bal/unit)/step-1e-9)*step)*1e4+.5)/1e4;
                double gain=(to-rate)*unit;
                if(to>rate+1e-9 && (!hasSug || gain>sugGain))
                {
                    hasSug=true; sugKey=TaxKeys[i]; sugLabel=label; sugTo=to; sugGain=gain; sugCovers=gain>=-bal-.005;
                }
            }
            var changesArr=new JArray();
            if(rl>0)
            {
                Sample r0=samples[rs], rLast=samples[rs+rl-1];
                double[] ft=r0.tax, lt=rLast.tax;
                double[] fs=r0.spend, ls=rLast.spend;
                var cand=new HistChange[ft.Length+fs.Length]; int nc=0;
                for(int i=0;i<ft.Length;i++)
                {
                    double d=lt[i]-ft[i];
                    if(Math.Abs(d)>1e-6) cand[nc++]=new HistChange{label=TaxLabels[i],tax=true,first=ft[i],last=lt[i],d=d};
                }
                for(int i=0;i<fs.Length;i++)
                {
                    double d=ls[i]-fs[i];
                    if(Math.Abs(d)>1e-6) cand[nc++]=new HistChange{label=LineLabels[i],tax=false,first=fs[i],last=ls[i],d=d};
                }
                int picks=Math.Min(4,nc);
                for(int k=0;k<picks;k++)
                {
                    int best=-1; double bestAbs=0;
                    for(int j=0;j<nc;j++)
                    {
                        if(cand[j].used) continue;
                        double a=Math.Abs(cand[j].d);
                        if(best<0 || a>bestAbs){ best=j; bestAbs=a; }
                    }
                    cand[best].used=true;
                    var c=cand[best];
                    var o=new JObject();
                    o.Add("label",new JValue(c.label));
                    o.Add("side",new JValue(c.tax?"tax":"spend"));
                    o.Add("first",new JValue(c.first));
                    o.Add("last",new JValue(c.last));
                    o.Add("d",new JValue(c.d));
                    changesArr.Add(o);
                }
            }
            int b1=-1,b2=-1;
            for(int i=0;i<18;i++)
            {
                double v=spend[i];
                if(!(v>0)) continue;
                if(b1<0 || v>spend[b1]){ b2=b1; b1=i; }
                else if(b2<0 || v>spend[b2]) b2=i;
            }
            var costsArr=new JArray();
            if(b1>=0)
            {
                var o=new JObject(); o.Add("label",new JValue(LineLabels[b1])); o.Add("share",new JValue(spend[b1]/cost)); costsArr.Add(o);
            }
            if(b2>=0)
            {
                var o=new JObject(); o.Add("label",new JValue(LineLabels[b2])); o.Add("share",new JValue(spend[b2]/cost)); costsArr.Add(o);
            }
            bool cuttable=false;
            for(int i=0;i<spend.Length && i<8;i++) if(spend[i]>0){ cuttable=true; break; }
            JToken sug;
            if(hasSug)
            {
                var so=new JObject();
                so.Add("key",new JValue(sugKey));
                so.Add("label",new JValue(sugLabel));
                so.Add("to",new JValue(sugTo));
                so.Add("gain",new JValue(sugGain));
                so.Add("covers",new JValue(sugCovers));
                sug=so;
            }
            else sug=JValue.CreateNull();
            var advice=new JObject();
            advice.Add("changes",changesArr);
            advice.Add("costs",costsArr);
            advice.Add("elapsed",new JValue((object)Math.Max(0,rl-1)));
            advice.Add("off",off);
            advice.Add("atMax",atMax);
            advice.Add("raisable",new JValue(raisable));
            advice.Add("cuttable",new JValue(cuttable));
            advice.Add("suggestion",sug);
            result["advice"]=advice;
            return result;
        }

        // Original serializer-based path, used only when JsonConvert.DefaultSettings is set (so FromObject honours it exactly).
        JObject HistoryReference(NativeWorld w,int n,double[] tax,double[] spend)
        {
            var f=w.State["fiscal"]; var flows=w.State["flows"];
            var previous=samples.Count>=2?samples[samples.Count-2]:null;
            var recent=samples.Skip(Math.Max(0,samples.Count-9)).ToArray();
            double Balance(double t,double s)=>t+V(w,flows["levyWeek"],n)+V(w,flows["mintWeek"],n)-s;
            double? Mean(bool income)
            {
                if(recent.Length<4 || recent[recent.Length-4].week!=Week(w)-3) return null;
                double sum=(income?tax:spend).Sum();
                for(int i=recent.Length-4;i<recent.Length-1;i++) foreach(double value in income?recent[i].tax:recent[i].spend) sum+=value;
                return sum/4;
            }
            double? t4=Mean(true),s4=Mean(false);
            double cost=spend.Sum(),bal=Balance(tax.Sum(),cost),cash=N(w,"treasury",n);
            string arch=(string)w.Data["nations"]["rows"][n]["archetype"];
            double factor=(double?)w.Data["archetypes"]?["rows"]?.FirstOrDefault(x=>(string)x["id"]==arch)?["cashBand"]??1;
            double lo=13*factor,hi=26*factor;
            var result=JObject.FromObject(new {lo,hi,weeks=cost>0?cash/cost:(double?)null,lowCash=lo*(s4??cost),highCash=hi*(s4??cost),
                mean4=t4.HasValue && s4.HasValue?Balance(t4.Value,s4.Value):(double?)null,
                loss=V(w,flows["treasuryDepositLoss"],n),balance=bal,treasury=samples.Select(x=>x.treasury),
                cashChange=cash-previous?.treasury,poolChange=N(w,"ownersCash",n)-previous?.pool});
            if(bal>=0) return result;
            var off=new JArray(); var atMax=new JArray(); bool raisable=false;
            JObject suggestion=null;
            foreach(int i in new[]{0,1,3})
            {
                string label=TaxLabels[i]; int index=n*5+i;
                if(V(w,f["on"],index)==0) { if(TaxOpen(w,n,i)) off.Add(label); continue; }
                double rate=V(w,f["rate"],index), max=i==0?1.5:i==1?1:.2;
                if(rate>=max-1e-9) { atMax.Add(label); continue; }
                raisable=true;
                double unit=Unit(w,n,i),step=i==3?.005:.05;
                if(unit<=0) continue;
                double to=Math.Floor(Math.Min(max,Math.Ceiling((rate-bal/unit)/step-1e-9)*step)*1e4+.5)/1e4;
                double gain=(to-rate)*unit;
                if(to>rate+1e-9 && (suggestion==null || gain>(double)suggestion["gain"]))
                    suggestion=JObject.FromObject(new {key=TaxKeys[i],label,to,gain,covers=gain>=-bal-.005});
            }
            var changes=new List<JObject>();
            if(recent.Length>0) foreach(bool income in new[]{true,false})
            {
                var first=income?recent[0].tax:recent[0].spend;
                var last=income?recent.Last().tax:recent.Last().spend;
                for(int i=0;i<first.Length;i++)
                {
                    double d=last[i]-first[i];
                    if(Math.Abs(d)>1e-6) changes.Add(JObject.FromObject(new {label=(income?TaxLabels:LineLabels)[i],
                        side=income?"tax":"spend",first=first[i],last=last[i],d}));
                }
            }
            result["advice"]=JObject.FromObject(new {
                changes=changes.OrderByDescending(x=>Math.Abs((double)x["d"])).Take(4),
                costs=Enumerable.Range(0,18).Where(i=>spend[i]>0).OrderByDescending(i=>spend[i]).Take(2)
                    .Select(i=>new {label=LineLabels[i],share=spend[i]/cost}),
                elapsed=Math.Max(0,recent.Length-1),off,atMax,raisable,cuttable=spend.Take(8).Any(x=>x>0),suggestion
            });
            return result;
        }
    }
}
```