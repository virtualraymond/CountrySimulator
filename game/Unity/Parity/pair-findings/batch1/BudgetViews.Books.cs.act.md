# BudgetViews.Books.cs (act)

- C# file: `Unity/Assets/Simulation/Native/BudgetViews.Books.cs`
- JavaScript reference: `ui/screens/money/budget.js`
- Model: claude-opus-5-5 (high effort); 36020 tokens in, 23097 out, about $0.61
- Prompt: first version (performance, allocation-light)
- Result: candidate not applied and not parity-checked.

---

## Changes
- **StateBooks, tax-office fallback:** the old code rescanned every building once per state, which is O(states × buildings). It now groups buildings by state in one lazy pass and keeps each state's original order. The `cap +=` terms are added one by one in the same sequence, so the floating-point result is unchanged. If a building's `state` cast throws, that exception is captured and rethrown at the point where the old scan would have reached it.
- **StateBooks, tax-office `per`:** the `jobsPerLevel` / `methods` lookup is now done once, on first use, instead of for every matching state.
- **StateBooks, hoisted counts and tokens:** `Count(w,"nStates")` and `s["states"]["nation"]` are read once. The `f` / `flows` field tokens (`on`, `tariffState`, `capBonus`, `collect`, `taxState`, `spendState`, `wasteState`, `owedState`) are read once before the loop. These are plain `JObject` lookups, and the code above them has already proved both objects are indexable.
- **StateBooks, lazy caches:** `w.Data["states"]["rows"]` and `N(w,"tariffLevel",n)` are cached on first use. The first evaluation happens at the same point as before.
- **StateBooks, small allocations:** the `new[]{1,2,0,3,5}` array built on every loop pass is now a static array. `duties.Count(lambda)` is replaced by a plain loop that keeps LINQ's `ArgumentNullException("source")` for a null array.
- **Levies:** the key array built per nudge is now static. `s["states"]["nation"]` and `w.Data["states"]["rows"]` are cached lazily in the nudge and building loops.
- **Outlook:** `Week(w)` is read once in the runs-out branch.
- **Budget:** the literal arrays (works keys, band ids and min/max, duty goods, pressure names and effects) are now static. This removes the arrays created per call and per lambda call.
- **Left out on purpose:**
  - `JObject.FromObject(new {...})` is not replaced by hand-built objects. Its output depends on `JsonConvert.DefaultSettings` (null handling, naming, converters), which I cannot see.
  - The second `spendWeek.Sum()` call is kept. Reusing the first result is only safe if `StateBooks` can never change that array, and the saving is negligible.
- **Not fixed (existing differences from the JS, kept so the output does not change):**
  - The relief text says "jobless and low paid" where the JS says "or".
  - `Line` has no NaN/negative guard (the JS has `!(f >= 0)`).
  - `Outlook` has no finite-value checks or `null` result.

## Risks
- The hoists and caches of `Count`, `V`, `N`, `Week` and `BuildingMetrics.Read` assume these are pure reads of the world state, as their use suggests. If any of them had side effects, calling them fewer times would change behaviour.

```csharp
using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Runtime.ExceptionServices;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed partial class BudgetViews
    {
        static readonly int[] BooksTaxNeed={1,2,0,3,5};
        static readonly string[] BooksNudgeKeys={"id","kind","type","building","rate"};
        static readonly string[] BooksFiscalKeys={"works","worksPaused","worksAutoPause","forced","pace"};
        static readonly string[] BooksBandIds={"lower","middle","upper"};
        static readonly double[] BooksBandMin={0,.03,.05};
        static readonly double[] BooksBandMax={.05,.1,.2};
        static readonly string[] BooksDutyGoods={"sugar","tea","coffee","tobacco","liquor","wine"};
        static readonly string[] BooksPressureNames={"Very low","Low","Medium","High","Very high"};
        static readonly int[] BooksPressureEffects={10,5,0,-10,-20};

        static string Percent(double v)=>Math.Floor(100*v+.5)+"%";
        static JObject Line(int i,double value)
        {
            string key=LineKeys[i],effect="",tone="neutral";
            bool under=value<1-1e-9;
            string Run(string name)=>name+(value<=0?" are shut: no money to run them":under?" run at "+Percent(value)+" at most":" run in full")
                +(value>1+1e-9?"; staff get a "+Percent(value-1)+" pay bonus":"");
            switch(key)
            {
                case "admin": case "education":
                    tone=under?(value>0?"warn":"neg"):"neutral";
                    effect=i==0?Run("Tax offices and ministries"):Run("Universities and trade schools")+"; research at "+Percent(.5+.5*Math.Min(1,value))+" speed";
                    break;
                case "infra":
                    string Loss(double d)=>Percent(1-Math.Pow(1-d*(1-value),12));
                    tone=under?"neg":"neutral";
                    effect=under?$"Unkept: telegraphs lose about {Loss(.004)} of capacity a year, railways and ports {Loss(.0025)}":"Railways, ports and telegraphs kept up in full";
                    break;
                case "relief":
                    tone=value<.5?"warn":"neutral";
                    effect=value>0?$"Pays {Percent(value)} of the welfare owed to the jobless and low paid":"No welfare paid to the jobless and low paid";
                    break;
                case "subsidies": effect="Pays the whole weekly loss of every building type you subsidise. The level does not change it: stop a subsidy in the breakdown below"; break;
            }
            return JObject.FromObject(new {key,label=LineLabels[i],effect,tone});
        }

        static string Note(double collect,double cap,double need)
        {
            string Fixed(double x)=>x.ToString("F1",CultureInfo.InvariantCulture);
            string P(double x)=>x*100<10 && x*100>=.05?Fixed(x*100)+"%":Percent(x);
            if(need<=0) return $"Collection {P(collect)}: no tax is on here that needs tax offices.";
            if(cap>=need-1e-9) return $"Collection {P(collect)}, the highest: tax offices give {Fixed(cap)} points, the taxes on need {Fixed(need)}.";
            return $"Collection {P(collect)} of 95% possible: tax offices give {Fixed(cap)} points of the {Fixed(need)} the taxes on need. Each point short costs {P(.35/need)} of every tax here.";
        }

        // Same result and exception as Enumerable.Count(duties, x => x > 0).
        static int BooksCountPositive(double[] values)
        {
            if(values==null) throw new ArgumentNullException("source");
            int c=0;
            for(int i=0;i<values.Length;i++) if(values[i]>0) c++;
            return c;
        }

        // Buildings grouped by state index, original order kept. A failing state cast stops the grouping and is
        // returned as a fault, rethrown by the caller where the original per-state scan would have met it.
        static List<JToken>[] BooksGroupByState(JToken buildings,int nStates,out ExceptionDispatchInfo fault)
        {
            var groups=new List<JToken>[nStates];
            fault=null;
            foreach(var bd in buildings)
            {
                int st;
                try { st=(int)bd["state"]; }
                catch(Exception e) { fault=ExceptionDispatchInfo.Capture(e); break; }
                if(st>=0 && st<nStates) (groups[st]??=new List<JToken>()).Add(bd);
            }
            return groups;
        }

        static JObject StateBooks(NativeWorld w,int n,double taxTotal,double spendTotal,double[] duties)
        {
            var s=w.State; var f=s["fiscal"]; var flows=s["flows"];
            if(flows["taxState"]==null && flows["spendState"]==null && f["collect"]==null) return null;
            var rows=new JArray();
            double bookedTax=0,bookedSpend=0;
            double baseNeed=V(w,f["stamp"],2*n+1)>0?1:0;
            var on=f["on"];
            for(int k=0;k<5;k++)
                if(V(w,on,5*n+k)!=0) baseNeed+=k==2?BooksCountPositive(duties):BooksTaxNeed[k];
            var cc=(s["progress"] as JObject)?["svc"]?["collectCap"];
            var idx=(int?)w.Data["buildings"]?["index"]?["tax_offices"];
            int nStates=Count(w,"nStates");
            JToken nation=nStates>0?s["states"]["nation"]:null;
            JToken tariffState=f["tariffState"],capBonus=f["capBonus"],collectTok=f["collect"];
            JToken taxState=flows["taxState"],spendState=flows["spendState"],wasteState=flows["wasteState"],owedState=flows["owedState"];
            JToken stateRows=null;
            double tariffLevel=0; bool tariffKnown=false;
            double per=0; bool perKnown=false;
            List<JToken>[] offices=null; ExceptionDispatchInfo officesFault=null;
            for(int i=0;i<nStates;i++)
            {
                if(V(w,nation,i)!=n) continue;
                var state=(stateRows??=w.Data["states"]["rows"])[i];
                if(!tariffKnown) { tariffLevel=N(w,"tariffLevel",n); tariffKnown=true; }
                double need=baseNeed+(tariffLevel>0 && V(w,tariffState,i)!=0?1:0);
                double cap=V(w,cc,i);
                if(cc==null && idx.HasValue)
                {
                    if(!perKnown)
                    {
                        double jobs=(double?)w.Data["buildings"]["rows"][idx.Value]["jobsPerLevel"]??0;
                        per=w.Data["methods"]!=null || jobs<=0?1:jobs;
                        perKnown=true;
                    }
                    if(offices==null) offices=BooksGroupByState(s["buildings"],nStates,out officesFault);
                    var list=offices[i];
                    if(list!=null)
                        foreach(var bd in list)
                            if((string)bd["type"]=="tax_offices" && (bool?)bd["closed"]!=true && (bool?)bd["mothballed"]!=true)
                                cap+=(double)bd["capacity"]/per*(BuildingMetrics.Read(bd,BuildingMetrics.Field.Run)??0);
                    officesFault?.Throw();
                }
                cap+=V(w,capBonus,i);
                double collect=V(w,collectTok,i), tax=V(w,taxState,i),spend=V(w,spendState,i);
                bookedTax+=tax; bookedSpend+=spend;
                rows.Add(JObject.FromObject(new {s=i,id=state["id"],name=state["name"]??state["id"],tax,spend,
                    waste=V(w,wasteState,i),owed=V(w,owedState,i),collect,cap,need,note=Note(collect,cap,need)}));
            }
            return JObject.FromObject(new {rows,rest=new {tax=Math.Max(0,taxTotal-bookedTax),spend=Math.Max(0,spendTotal-bookedSpend)}});
        }
        static JObject Levies(NativeWorld w,int n)
        {
            var s=w.State; var f=s["fiscal"];var date=Date(w); int quarter=4*date.Year+date.Month/3;
            var stamp=new JArray(); var nudges=new JArray(); var subsidised=new JArray();
            for(int i=0;i<2;i++)
            {
                string tech=i==0?"T-31":"T-36";
                stamp.Add(JObject.FromObject(new {kind=i==0?"shares":"building",rate=V(w,f["stamp"],2*n+i,i==0?.01:0),max=i==0?.05:.1,
                    open=w.Data["techs"]==null?i==1:Knows(w,n,tech),tech,quarter=V(w,f["stampQ"],2*n+i,-1)==quarter,collected=V(w,f["levyTotal"],3*n+i)}));
            }
            JToken Type(string type)=>(int?)w.Data["buildings"]["index"][type] is int index?w.Data["buildings"]["rows"][index]:null;
            JToken stateRows=null, nation=null;
            foreach(var x in f["nudges"] as JArray??new JArray())
            {
                if((int)x["nation"]!=n) continue;
                var row=new JObject();
                foreach(string key in BooksNudgeKeys) if(x[key]!=null) row[key]=x[key];
                row["state"]=(int?)x["state"]>=0?(stateRows??=w.Data["states"]["rows"])[(int)x["state"]]["id"]:null;
                row["until"]=(double?)x["until"]>=1e8?null:x["until"];
                nudges.Add(row);
            }
            foreach(var bd in s["buildings"])
            {
                int state=(int)bd["state"];
                if((bool?)bd["subsidised"]!=true || V(w,nation??=s["states"]["nation"],state)!=n) continue;
                string type=(string)bd["type"]; var t=Type(type); var place=(stateRows??=w.Data["states"]["rows"])[state];
                double level=(double?)t?["levelSize"]??0;
                if(level<=0) level=t?["output"]?.Type==JTokenType.String?.1*Math.Max(0,(double?)bd["built"]??(double?)bd["capacity"]??0):1;
                subsidised.Add(JObject.FromObject(new {id=bd["id"],type,typeName=(string)t?["name"]??type,state=place["id"],
                    stateName=(string)place["name"]??"",level,paid=(double?)bd["subsidyWeek"]??0}));
            }
            var types=(f["fullSubsidy"] as JArray)?[n] as JArray??new JArray("wagonyard","railway","port");
            return JObject.FromObject(new {on=true,stamp,licenceTotal=V(w,f["levyTotal"],3*n+2),subsidyTotal=V(w,f["subsidyTotal"],n),
                subsidyTypes=types.Select(x=>new {type=x,typeName=Type((string)x)?["name"]??x}),subsidised,nudges,limits=new {rateMax=.1,licences=1}});
        }
        static JObject Outlook(NativeWorld w,int n,double spending)
        {
            double treasury=N(w,"treasury",n),bal=N(w,"revenueYear",n)/52-spending;
            if(bal<0 && treasury>0 && treasury/-bal<260)
            {
                int now=Week(w);
                int weeks=(int)Math.Floor(treasury/-bal),at=now+weeks;
                string month=CultureInfo.InvariantCulture.DateTimeFormat.AbbreviatedMonthNames[at%52*12/52];
                return JObject.FromObject(new {kind="runs-out",weeks,when=month+" "+(Date(w).Year-now/52+at/52)});
            }
            return JObject.FromObject(new {kind="cash",in5=treasury+260*bal});
        }
        void Budget(NativeWorld w,int n,JObject view)
        {
            var s=w.State; var f=s["fiscal"]; var flows=s["flows"];
            var taxWeek=Slice(w,flows["taxWeek"],n,6); var spendWeek=Slice(w,flows["spendWeek"],n,18);
            var duty=Slice(w,f["duty"],n,Count(w,"nGoods")); var level=Slice(w,f["level"],n,18);
            var fiscal=JObject.FromObject(new {cap=1+.25*N(w,"publicSpending",n),open=Enumerable.Range(0,5).Select(i=>TaxOpen(w,n,i)),
                autoBudget=V(w,(s["ai"] as JObject)?["autoBudget"],n),taxWeek,spendWeek,on=Slice(w,f["on"],n,5),
                rate=Slice(w,f["rate"],n,5),band=Slice(w,f["band"],n,3),duty,level});
            foreach(string k in BooksFiscalKeys) fiscal[k]=V(w,f[k],n);
            view["fiscal"]=fiscal;
            var held=((s["invest"] as JObject)?["held"] as JArray)?[n] as JObject;
            if(held!=null) { held=(JObject)held.DeepClone(); held["why"]??=JValue.CreateNull(); }
            var books=JObject.FromObject(new {assetRate=NativeFinance.BankRateOf(w,n)+N(w,"premium",n),funding=BuildingViews.Plan(w,n,null),
                week=Week(w),growth=.03,hot=B(w,"phase",n)==2,returnsKnown=true,history=History(w,n,taxWeek,spendWeek),
                states=StateBooks(w,n,taxWeek.Sum(),spendWeek.Sum(),duty),forecast=Outlook(w,n,spendWeek.Sum()),coming=Coming(w,n),
                mint=V(w,flows["mintWeek"],n),levy=V(w,flows["levyWeek"],n),levies=Levies(w,n),
                lines=Enumerable.Range(0,18).Select(i=>Line(i,level[i])),
                bands=BooksBandIds.Select((band,i)=>new {band,min=BooksBandMin[i],max=BooksBandMax[i]}),
                duties=BooksDutyGoods.Select(good=>new {good,min=0,max=.5}),
                finance=Debt(w,n),pool=N(w,"ownersCash",n),held,types=Returns(w,n),sites=Sites(w,n)});
            if(s["politics"] is JObject p && p["taxPressure"]!=null)
            {
                int tier=(int)V(w,p["taxPressure"],n);
                books["pressure"]=BooksPressureNames[tier];
                books["effect"]=BooksPressureEffects[tier];
                books["legitimacy"]=V(w,p["legitimacy"],n);
            }
            view["books"]=books;
        }
    }
}
```