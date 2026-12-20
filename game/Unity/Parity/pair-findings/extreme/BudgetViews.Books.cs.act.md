# BudgetViews.Books.cs (act)

- C# file: `Unity/Assets/Simulation/Native/BudgetViews.Books.cs`
- JavaScript reference: `ui/screens/money/budget.js`
- Model: claude-opus-5-5 (high effort); 36334 tokens in, 30947 out, about $0.76
- Prompt: extreme performance, ranked by estimated speedup
- Result: candidate not applied and not parity-checked.

---

## Changes

1. **Algorithmic: `StateBooks` tax-office capacity.** The original rescans every building in the save once per state of the nation, which is O(states × buildings). The new code builds a per-state bucket of buildings once, lazily, at the first state that needs it, during the same pass the original made for that state. Later states read only their own bucket. Est. **10–100× on `StateBooks`** when `collectCap` is absent (e.g. 50 states × 5,000 buildings), unmeasured.
   - The first pass casts every `state` and runs the full tax-office test for the first state's buildings in building order, exactly like the original's first iteration. Later buckets keep building order.
   - So `cap` gets the same additions in the same order, `BuildingMetrics.Read` is called in the same sequence, and the same exceptions occur in the same order.
2. **Allocations / serialization: `JObject.FromObject` removed** in `StateBooks` (every state row plus the wrapper), `Levies` (stamp, subsidised and subsidy-type rows, wrapper), `Line` (18 per view) and `Outlook`. Each `FromObject` call serializes an anonymous object by reflection and deep-copies any `JArray` or `JToken` inside it. The new code builds the `JObject`s directly. Est. **3–10× on row construction**, unmeasured.
   - Values are created as `new JValue((object)x)`, the same path `JTokenWriter` takes. Ints stay boxed ints, a null string becomes a `Null` token, and doubles and bools are unchanged.
   - Tokens taken from the data are cloned on add, matching the copy the serializer made.
3. **Hot-path hoisting in `StateBooks`.**
   - `Count(w,"nStates")` was re-evaluated on every loop test; it is now read once.
   - The token lookups (`s["states"]["nation"]`, the `flows`/`f` sub-tokens, `w.Data["states"]["rows"]`) and the invariant `N(w,"tariffLevel",n)` and `jobsPerLevel`/`per` values are read once. They are computed lazily at the point where the original first evaluates them, so failure timing is unchanged.
   - Est. 1.5–3× on the per-state loop overhead, unmeasured.
4. **Caching in `Levies`.** A per-call cache maps building type to its type row, because many subsidised buildings share a type. The nation and state-rows tokens are fetched once, lazily. Est. 1.5–2× on the subsidised loop, unmeasured.
5. **Allocations: static arrays.** Literal arrays rebuilt on every call or iteration are now `static readonly`: the tax-need table, nudge keys, fiscal keys, band names/min/max, duty goods, and pressure names/effects. Est. small (<5%), unmeasured.
6. **Repeated work in `Budget`.** `spendWeek.Sum()` was computed twice; it now runs once, as a plain loop with LINQ's sequential order. To keep evaluation order exact, the members of `books` are evaluated into locals in their original order, so the sums still run after `History(...)`. Est. negligible to small, unmeasured.

## Risks

- **Change 2:** the output equals what `JObject.FromObject` produced with Json.NET's default serializer. It would differ only if the project sets a global `JsonConvert.DefaultSettings` with a renaming contract resolver or custom converters. No such setting is visible from this file.
- **Changes 3–4:** they assume `Count`, `N`, `V`, `Week`, `Date` and `BuildingMetrics.Read` are pure reads that do not change world state. This matches how they are used; if any has side effects, call counts are lower than before.

## Optimised file

```csharp
using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed partial class BudgetViews
    {
        static readonly int[] BooksTaxNeed={1,2,0,3,5};
        static readonly string[] BooksNudgeKeys={"id","kind","type","building","rate"};
        static readonly string[] BooksFiscalKeys={"works","worksPaused","worksAutoPause","forced","pace"};
        static readonly string[] BooksBandNames={"lower","middle","upper"};
        static readonly double[] BooksBandMin={0,.03,.05};
        static readonly double[] BooksBandMax={.05,.1,.2};
        static readonly string[] BooksDutyGoods={"sugar","tea","coffee","tobacco","liquor","wine"};
        static readonly string[] BooksPressureNames={"Very low","Low","Medium","High","Very high"};
        static readonly int[] BooksPressureEffect={10,5,0,-10,-20};

        // Same token JTokenWriter creates for a serialized primitive (boxed value, Null type for null).
        static JValue BooksVal(object v)=>new JValue(v);

        static double BooksSum(double[] a)
        {
            if(a==null) throw new ArgumentNullException("source");
            double sum=0;
            for(int i=0;i<a.Length;i++) sum+=a[i];
            return sum;
        }

        static double BooksAddTaxOffice(double cap,JToken bd,double per)
        {
            if((string)bd["type"]=="tax_offices" && (bool?)bd["closed"]!=true && (bool?)bd["mothballed"]!=true)
                cap+=(double)bd["capacity"]/per*(BuildingMetrics.Read(bd,BuildingMetrics.Field.Run)??0);
            return cap;
        }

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
            string label=LineLabels[i];
            var o=new JObject();
            o.Add("key",BooksVal(key));
            o.Add("label",BooksVal(label));
            o.Add("effect",BooksVal(effect));
            o.Add("tone",BooksVal(tone));
            return o;
        }

        static string Note(double collect,double cap,double need)
        {
            string Fixed(double x)=>x.ToString("F1",CultureInfo.InvariantCulture);
            string P(double x)=>x*100<10 && x*100>=.05?Fixed(x*100)+"%":Percent(x);
            if(need<=0) return $"Collection {P(collect)}: no tax is on here that needs tax offices.";
            if(cap>=need-1e-9) return $"Collection {P(collect)}, the highest: tax offices give {Fixed(cap)} points, the taxes on need {Fixed(need)}.";
            return $"Collection {P(collect)} of 95% possible: tax offices give {Fixed(cap)} points of the {Fixed(need)} the taxes on need. Each point short costs {P(.35/need)} of every tax here.";
        }

        static JObject StateBooks(NativeWorld w,int n,double taxTotal,double spendTotal,double[] duties)
        {
            var s=w.State; var f=s["fiscal"]; var flows=s["flows"];
            if(flows["taxState"]==null && flows["spendState"]==null && f["collect"]==null) return null;
            var rows=new JArray();
            double bookedTax=0,bookedSpend=0;
            double baseNeed=V(w,f["stamp"],2*n+1)>0?1:0;
            var onTok=f["on"];
            for(int k=0;k<5;k++)
                if(V(w,onTok,5*n+k)!=0) baseNeed+=k==2?duties.Count(x=>x>0):BooksTaxNeed[k];
            var cc=(s["progress"] as JObject)?["svc"]?["collectCap"];
            var idx=(int?)w.Data["buildings"]?["index"]?["tax_offices"];
            int nStates=Count(w,"nStates");
            // f and flows are known to be objects here (string-indexed above), so these lookups cannot fail.
            JToken tariffState=f["tariffState"],capBonus=f["capBonus"],collectTok=f["collect"];
            JToken taxState=flows["taxState"],spendState=flows["spendState"],wasteState=flows["wasteState"],owedState=flows["owedState"];
            JToken nationTok=nStates>0?s["states"]["nation"]:null;
            JToken stateRows=null;
            bool tariffKnown=false,tariffOn=false;
            bool perKnown=false; double per=0;
            List<JToken>[] byState=null;
            for(int i=0;i<nStates;i++)
            {
                if(V(w,nationTok,i)!=n) continue;
                stateRows??=w.Data["states"]["rows"];
                var state=stateRows[i];
                if(!tariffKnown){ tariffOn=N(w,"tariffLevel",n)>0; tariffKnown=true; }
                double need=baseNeed+(tariffOn && V(w,tariffState,i)!=0?1:0);
                double cap=V(w,cc,i);
                if(cc==null && idx.HasValue)
                {
                    if(!perKnown)
                    {
                        double jobs=(double?)w.Data["buildings"]["rows"][idx.Value]["jobsPerLevel"]??0;
                        per=w.Data["methods"]!=null || jobs<=0?1:jobs;
                        perKnown=true;
                    }
                    if(byState==null)
                    {
                        // First visit: same pass as the original (all states cast, this state's offices added in order);
                        // later states' buildings are bucketed in building order.
                        byState=new List<JToken>[nStates];
                        foreach(var bd in s["buildings"])
                        {
                            int st=(int)bd["state"];
                            if(st==i) cap=BooksAddTaxOffice(cap,bd,per);
                            else if(st>i && st<nStates) (byState[st]??=new List<JToken>()).Add(bd);
                        }
                    }
                    else
                    {
                        var list=byState[i];
                        if(list!=null)
                            for(int b=0;b<list.Count;b++) cap=BooksAddTaxOffice(cap,list[b],per);
                    }
                }
                cap+=V(w,capBonus,i);
                double collect=V(w,collectTok,i), tax=V(w,taxState,i),spend=V(w,spendState,i);
                bookedTax+=tax; bookedSpend+=spend;
                var row=new JObject();
                row.Add("s",BooksVal(i));
                row.Add("id",state["id"]);
                row.Add("name",state["name"]??state["id"]);
                row.Add("tax",BooksVal(tax));
                row.Add("spend",BooksVal(spend));
                row.Add("waste",BooksVal(V(w,wasteState,i)));
                row.Add("owed",BooksVal(V(w,owedState,i)));
                row.Add("collect",BooksVal(collect));
                row.Add("cap",BooksVal(cap));
                row.Add("need",BooksVal(need));
                row.Add("note",BooksVal(Note(collect,cap,need)));
                rows.Add(row);
            }
            var rest=new JObject();
            rest.Add("tax",BooksVal(Math.Max(0,taxTotal-bookedTax)));
            rest.Add("spend",BooksVal(Math.Max(0,spendTotal-bookedSpend)));
            var result=new JObject();
            result.Add("rows",rows);
            result.Add("rest",rest);
            return result;
        }
        static JObject Levies(NativeWorld w,int n)
        {
            var s=w.State; var f=s["fiscal"];var date=Date(w); int quarter=4*date.Year+date.Month/3;
            var stamp=new JArray(); var nudges=new JArray(); var subsidised=new JArray();
            for(int i=0;i<2;i++)
            {
                string tech=i==0?"T-31":"T-36";
                var o=new JObject();
                o.Add("kind",BooksVal(i==0?"shares":"building"));
                o.Add("rate",BooksVal(V(w,f["stamp"],2*n+i,i==0?.01:0)));
                o.Add("max",BooksVal(i==0?.05:.1));
                o.Add("open",BooksVal(w.Data["techs"]==null?i==1:Knows(w,n,tech)));
                o.Add("tech",BooksVal(tech));
                o.Add("quarter",BooksVal(V(w,f["stampQ"],2*n+i,-1)==quarter));
                o.Add("collected",BooksVal(V(w,f["levyTotal"],3*n+i)));
                stamp.Add(o);
            }
            Dictionary<string,JToken> typeCache=null;
            JToken Type(string type)
            {
                if(type==null) return (int?)w.Data["buildings"]["index"][type] is int i0?w.Data["buildings"]["rows"][i0]:null;
                typeCache??=new Dictionary<string,JToken>();
                if(typeCache.TryGetValue(type,out var hit)) return hit;
                var t=(int?)w.Data["buildings"]["index"][type] is int index?w.Data["buildings"]["rows"][index]:null;
                typeCache[type]=t;
                return t;
            }
            foreach(var x in f["nudges"] as JArray??new JArray())
            {
                if((int)x["nation"]!=n) continue;
                var row=new JObject();
                foreach(string key in BooksNudgeKeys) if(x[key]!=null) row[key]=x[key];
                row["state"]=(int?)x["state"]>=0?w.Data["states"]["rows"][(int)x["state"]]["id"]:null;
                row["until"]=(double?)x["until"]>=1e8?null:x["until"];
                nudges.Add(row);
            }
            JToken nationTok=null; bool nationKnown=false; JToken stateRows=null;
            foreach(var bd in s["buildings"])
            {
                int state=(int)bd["state"];
                if((bool?)bd["subsidised"]!=true) continue;
                if(!nationKnown){ nationTok=s["states"]["nation"]; nationKnown=true; }
                if(V(w,nationTok,state)!=n) continue;
                string type=(string)bd["type"]; var t=Type(type);
                stateRows??=w.Data["states"]["rows"];
                var place=stateRows[state];
                double level=(double?)t?["levelSize"]??0;
                if(level<=0) level=t?["output"]?.Type==JTokenType.String?.1*Math.Max(0,(double?)bd["built"]??(double?)bd["capacity"]??0):1;
                var o=new JObject();
                o.Add("id",bd["id"]);
                o.Add("type",BooksVal(type));
                o.Add("typeName",BooksVal((string)t?["name"]??type));
                o.Add("state",place["id"]);
                o.Add("stateName",BooksVal((string)place["name"]??""));
                o.Add("level",BooksVal(level));
                double paid=(double?)bd["subsidyWeek"]??0;
                o.Add("paid",BooksVal(paid));
                subsidised.Add(o);
            }
            var types=(f["fullSubsidy"] as JArray)?[n] as JArray??new JArray("wagonyard","railway","port");
            double licenceTotal=V(w,f["levyTotal"],3*n+2), subsidyTotal=V(w,f["subsidyTotal"],n);
            var subsidyTypes=new JArray();
            foreach(var x in types)
            {
                var o=new JObject();
                o.Add("type",x);
                o.Add("typeName",Type((string)x)?["name"]??x);
                subsidyTypes.Add(o);
            }
            var limits=new JObject();
            limits.Add("rateMax",BooksVal(.1));
            limits.Add("licences",BooksVal(1));
            var res=new JObject();
            res.Add("on",BooksVal(true));
            res.Add("stamp",stamp);
            res.Add("licenceTotal",BooksVal(licenceTotal));
            res.Add("subsidyTotal",BooksVal(subsidyTotal));
            res.Add("subsidyTypes",subsidyTypes);
            res.Add("subsidised",subsidised);
            res.Add("nudges",nudges);
            res.Add("limits",limits);
            return res;
        }
        static JObject Outlook(NativeWorld w,int n,double spending)
        {
            double treasury=N(w,"treasury",n),bal=N(w,"revenueYear",n)/52-spending;
            if(bal<0 && treasury>0 && treasury/-bal<260)
            {
                int weeks=(int)Math.Floor(treasury/-bal),at=Week(w)+weeks;
                string month=CultureInfo.InvariantCulture.DateTimeFormat.AbbreviatedMonthNames[at%52*12/52];
                string when=month+" "+(Date(w).Year-Week(w)/52+at/52);
                var r=new JObject();
                r.Add("kind",BooksVal("runs-out"));
                r.Add("weeks",BooksVal(weeks));
                r.Add("when",BooksVal(when));
                return r;
            }
            var c=new JObject();
            c.Add("kind",BooksVal("cash"));
            c.Add("in5",BooksVal(treasury+260*bal));
            return c;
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
            // Members evaluated in the original order; the sums run after History, as before, and spendWeek is summed once.
            var assetRate=NativeFinance.BankRateOf(w,n)+N(w,"premium",n);
            var funding=BuildingViews.Plan(w,n,null);
            var week=Week(w);
            var hot=B(w,"phase",n)==2;
            var history=History(w,n,taxWeek,spendWeek);
            double taxSum=BooksSum(taxWeek), spendSum=BooksSum(spendWeek);
            var states=StateBooks(w,n,taxSum,spendSum,duty);
            var forecast=Outlook(w,n,spendSum);
            var coming=Coming(w,n);
            var mint=V(w,flows["mintWeek"],n);
            var levy=V(w,flows["levyWeek"],n);
            var levies=Levies(w,n);
            var books=JObject.FromObject(new {assetRate,funding,
                week,growth=.03,hot,returnsKnown=true,history,
                states,forecast,coming,
                mint,levy,levies,
                lines=Enumerable.Range(0,18).Select(i=>Line(i,level[i])),
                bands=BooksBandNames.Select((band,i)=>new {band,min=BooksBandMin[i],max=BooksBandMax[i]}),
                duties=BooksDutyGoods.Select(good=>new {good,min=0,max=.5}),
                finance=Debt(w,n),pool=N(w,"ownersCash",n),held,types=Returns(w,n),sites=Sites(w,n)});
            if(s["politics"] is JObject p && p["taxPressure"]!=null)
            {
                int tier=(int)V(w,p["taxPressure"],n);
                books["pressure"]=BooksPressureNames[tier];
                books["effect"]=BooksPressureEffect[tier];
                books["legitimacy"]=V(w,p["legitimacy"],n);
            }
            view["books"]=books;
        }
    }
}
```