# BudgetViews.History.cs (act)

- C# file: `Unity/Assets/Simulation/Native/BudgetViews.History.cs`
- JavaScript reference: `ui/screens/money/budget.js`
- Model: claude-opus-5-5 (high effort); 34833 tokens in, 22660 out, about $0.59
- Prompt: first version (performance, allocation-light)
- Result: candidate not applied and not parity-checked.

---

1. **Changes**
- `TaxOpen`: the tech-id array is now a static field (`TaxTechs`), so a new array is no longer allocated on every call.
- `Slice`: `Enumerable.Range/Select/ToArray` is replaced by a plain loop with the same evaluation order and values.
- `Sample`: `Read` fills one array directly with `(double)(float)V(...)`. This drops the intermediate `Slice` array and the second LINQ array.
- `Unit`: the JSON lookups that never change are done once before the state loop. These are `collect`, `stateTaxMult`, `farmTaxMult`, `bureau.d`, `wage`, `coOwnS`, `crewPeas`, `states.nation`, `pop`, the `methods` check and `Count(w,"nStates")`.
- `Unit`: `households.*`, `pop.on` and `pop.n` are cached the first time the original code would read them. Any exception therefore still happens at the same point. All `V` calls and their order are unchanged.
- `History`: the `samples.Skip(...).ToArray()` copy is replaced by an offset and length over `samples`.
- Sums: `Sum()` is replaced by a sequential loop starting at 0. That is the same additions in the same order as `Enumerable.Sum`.
- The archetype lookup uses a `foreach` instead of `FirstOrDefault`. It walks the same enumerator with the same predicate.
- `foreach(int i in new[]{0,1,3})` now uses a static array, and `new[]{true,false}` is now a two-pass loop. Neither allocates any more.
- "What changed": the candidates are first ranked with a stable top-4 insertion, which matches `OrderByDescending(...).Take(4)` including ties. Only the 4 survivors are turned into JObjects, so there are at most 4 `JObject.FromObject` calls instead of up to 24.
- `costs`: a stable top-2 selection replaces `Where/OrderByDescending/Take/Select`. It produces the same anonymous objects, values and order.
- `cuttable`: a loop replaces `Take(8).Any(...)`.

2. **Risks**
- Hoisting the JSON lookups and `Count` assumes `V`, `Count`, `Week` and `NativeLabour.Workers` do not change the state JSON or `nStates` during the call. They are read-only accessors.
- `costs` is now computed before serialization rather than during it. This only matters if `spend` has fewer than 18 entries: the same `IndexOutOfRangeException` would then be thrown slightly earlier.
- `changes` and `costs` are now backed by arrays instead of LINQ iterators. The JSON is identical unless global serializer settings use `TypeNameHandling`.
- I deliberately left all other `JObject.FromObject` calls, and the read-back of `suggestion["gain"]`, unchanged. Replacing them could change output if the project sets global serializer settings.

3.
```csharp
using System;
using System.Collections.Generic;
using System.Linq;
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
        static readonly string[] TaxTechs={"S-AD1","S-AD1","T-28","T-36","T-42"};
        static readonly int[] SuggestTaxes={0,1,3};
        static double[] Slice(NativeWorld w,JToken field,int n,int width)
        {
            var a=new double[width];
            for(int i=0;i<width;i++) a[i]=V(w,field,n*width+i);
            return a;
        }
        static double Total(double[] a)
        {
            double s=0;
            for(int i=0;i<a.Length;i++) s+=a[i];
            return s;
        }
        static T[] EmptyOf<T>(T sample)=>Array.Empty<T>();
        static IEnumerable<T> Seq<T>(T[] a)=>a;
        static bool TaxOpen(NativeWorld w,int n,int i)=>w.Data["techs"]!=null?
            Knows(w,n,TaxTechs[i]):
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
                double[] Read(string key,int count)
                {
                    var field=w.State["flows"][key];
                    var a=new double[count];
                    for(int i=0;i<count;i++) a[i]=(double)(float)V(w,field,n*count+i);
                    return a;
                }
                tax=Read("taxWeek",6); spend=Read("spendWeek",18);
            }
        }
        struct Change
        {
            public bool income;
            public int idx;
            public double first,last,d,key;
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
            JToken nation=nStates>0?s["states"]["nation"]:null;
            JToken collect=f["collect"];
            JToken stateMult=p?["stateTaxMult"];
            JToken farmMult=p?["farmTaxMult"];
            JToken bureauD=(s["bureau"] as JObject)?["d"];
            JToken wage=l["wage"];
            JToken coOwnS=l["coOwnS"], crewPeas=l["crewPeas"];
            bool noMethods=w.Data["methods"]==null;
            var pop=s["pop"] as JObject;
            JToken hAdults=null,hPop=null,hEmployed=null,hHeads=null,popN=null;
            bool popOnKnown=false,popOn=false;
            for(int i=0;i<nStates;i++)
            {
                if(V(w,nation,i)!=n) continue;
                double e=Math.Min(V(w,collect,i)*V(w,stateMult,i,1),ramp);
                if(t==1) e*=V(w,farmMult,n,1);
                e*=1-V(w,bureauD,n);
                double unit=V(w,wage,i*np+hands)/28.8;
                if(noMethods)
                {
                    if(t==0) total+=e*(unit*V(w,hAdults??(hAdults=h["adults"]),i,V(w,hPop??(hPop=h["pop"]),i)));
                    continue;
                }
                if(t==1)
                {
                    if(co>=0) total+=e*(Math.Max(0,NativeLabour.Workers(w,i,co)-V(w,coOwnS,i)-V(w,crewPeas,i))/52);
                    if(fm>=0) total+=e*(V(w,hEmployed??(hEmployed=h["employed"]),i*np+fm)/52);
                    continue;
                }
                for(int j=0;j<np;j++)
                {
                    if(j==co || j==fm) continue;
                    int g=i*np+j;
                    if(!popOnKnown)
                    {
                        popOn=(bool?)pop?["on"]==true;
                        if(popOn) popN=pop["n"];
                        popOnKnown=true;
                    }
                    double adults=popOn?V(w,popN,g*3+1)+V(w,popN,g*3+2):V(w,hHeads??(hHeads=h["heads"]),g);
                    if(adults>0) total+=e*(unit*adults);
                }
            }
            return total;
        }
        JObject History(NativeWorld w,int n,double[] tax,double[] spend)
        {
            var f=w.State["fiscal"]; var flows=w.State["flows"];
            int sampleCount=samples.Count;
            var previous=sampleCount>=2?samples[sampleCount-2]:null;
            int rs=Math.Max(0,sampleCount-9), rn=sampleCount-rs;
            double Balance(double t,double s)=>t+V(w,flows["levyWeek"],n)+V(w,flows["mintWeek"],n)-s;
            double? Mean(bool income)
            {
                if(rn<4 || samples[rs+rn-4].week!=Week(w)-3) return null;
                double sum=Total(income?tax:spend);
                for(int i=rn-4;i<rn-1;i++)
                {
                    var r=samples[rs+i];
                    double[] arr=income?r.tax:r.spend;
                    for(int k=0;k<arr.Length;k++) sum+=arr[k];
                }
                return sum/4;
            }
            double? t4=Mean(true),s4=Mean(false);
            double cost=Total(spend),bal=Balance(Total(tax),cost),cash=N(w,"treasury",n);
            string arch=(string)w.Data["nations"]["rows"][n]["archetype"];
            JToken archRows=w.Data["archetypes"]?["rows"];
            JToken archRow=null;
            if(archRows!=null)
                foreach(JToken x in archRows)
                    if((string)x["id"]==arch) { archRow=x; break; }
            double factor=(double?)archRow?["cashBand"]??1;
            double lo=13*factor,hi=26*factor;
            var result=JObject.FromObject(new {lo,hi,weeks=cost>0?cash/cost:(double?)null,lowCash=lo*(s4??cost),highCash=hi*(s4??cost),
                mean4=t4.HasValue && s4.HasValue?Balance(t4.Value,s4.Value):(double?)null,
                loss=V(w,flows["treasuryDepositLoss"],n),balance=bal,treasury=samples.Select(x=>x.treasury),
                cashChange=cash-previous?.treasury,poolChange=N(w,"ownersCash",n)-previous?.pool});
            if(bal>=0) return result;
            var off=new JArray(); var atMax=new JArray(); bool raisable=false;
            JObject suggestion=null;
            for(int si=0;si<SuggestTaxes.Length;si++)
            {
                int i=SuggestTaxes[si];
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
            // stable top-4 by |d| descending (matches OrderByDescending(...).Take(4))
            int nTop=0;
            Change[] top=null;
            if(rn>0)
            {
                top=new Change[4];
                var r0=samples[rs]; var rl=samples[rs+rn-1];
                for(int side=0;side<2;side++)
                {
                    bool income=side==0;
                    var first=income?r0.tax:r0.spend;
                    var last=income?rl.tax:rl.spend;
                    for(int i=0;i<first.Length;i++)
                    {
                        double d=last[i]-first[i];
                        if(!(Math.Abs(d)>1e-6)) continue;
                        double key=Math.Abs(d);
                        int pos=nTop;
                        while(pos>0 && key>top[pos-1].key) pos--;
                        if(pos>=4) continue;
                        int end=nTop<4?nTop:3;
                        for(int k=end;k>pos;k--) top[k]=top[k-1];
                        top[pos]=new Change{income=income,idx=i,first=first[i],last=last[i],d=d,key=key};
                        if(nTop<4) nTop++;
                    }
                }
            }
            JObject[] changeObjs=nTop==0?Array.Empty<JObject>():new JObject[nTop];
            for(int k=0;k<nTop;k++)
            {
                var c=top[k];
                changeObjs[k]=JObject.FromObject(new {label=(c.income?TaxLabels:LineLabels)[c.idx],
                    side=c.income?"tax":"spend",first=c.first,last=c.last,d=c.d});
            }
            IEnumerable<JObject> changesOut=changeObjs;
            // stable top-2 spending lines (matches Where/OrderByDescending/Take(2))
            int ca=-1,cbi=-1;
            for(int i=0;i<18;i++)
            {
                double v=spend[i];
                if(!(v>0)) continue;
                if(ca<0 || v>spend[ca]) { cbi=ca; ca=i; }
                else if(cbi<0 || v>spend[cbi]) cbi=i;
            }
            var c0=ca>=0?new {label=LineLabels[ca],share=spend[ca]/cost}:null;
            var costArr=ca<0?EmptyOf(c0):cbi<0?new[]{c0}:new[]{c0,new {label=LineLabels[cbi],share=spend[cbi]/cost}};
            bool cuttable=false;
            for(int i=0;i<8 && i<spend.Length;i++) if(spend[i]>0) { cuttable=true; break; }
            result["advice"]=JObject.FromObject(new {
                changes=changesOut,
                costs=Seq(costArr),
                elapsed=Math.Max(0,rn-1),off,atMax,raisable,cuttable,suggestion
            });
            return result;
        }
    }
}
```