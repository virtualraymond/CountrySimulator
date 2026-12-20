# NativePoliticsLaw.cs (act)

- C# file: `Unity/Assets/Simulation/Native/NativePoliticsLaw.cs`
- JavaScript reference: `core/politics/laws.js`
- Model: claude-opus-5-5 (high effort); 11912 tokens in, 9643 out, about $0.24
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## Changes

1. **Enact, promise rebuild: skip the rebuild when no promise is affected.** Area: allocations / short-circuit. A first pass, which stops at the first match, checks whether any promise has the same `nation` and `lg`. In the common case none does. The original then still copied every promise into a new `JArray`, and Newtonsoft deep-clones a token that already has a parent. Now the original array is kept and nothing is cloned. The skip only applies when `promises` is a `JArray`. Any other token type still goes through the original replacement path. When a promise does match, the original loop runs unchanged. Estimate (unmeasured): about 10–100× on that section in the common case, proportional to the promise count and size.
2. **Enact, Franchise confidence loop: look up the state's city share once per state.** Area: hoisting / data access. `Scalar.Real(pin["city"][s])` used to run once per (state × profession) and now runs once per owned state. It is only evaluated when `np > 0`, so it is evaluated exactly when the original would first have needed it. `pin["city"]` is looked up once. The multiplication `c*h` is unchanged, so the floating-point results are identical. Estimate (unmeasured): about 2–4× on that loop.
3. **ChangeMirror, `aimed` and `warPts` filters: plain loops instead of LINQ.** Area: allocations. This removes the `Where` iterator, the closure and the delegate. The result is the same: same order, and items are cloned on add exactly as before. Estimate (unmeasured): about 1.3–2× on those filters.
4. **ChangeMirror, tariff reset: fewer allocations.** Area: allocations.
   - The `{"tariffImp","tariffExp"}` array is now static.
   - `side+"Wk"` was a string concatenation per positive cell; it is now a precomputed constant.
   - Estimate (unmeasured): about 1.2–2× on that loop.
5. **ChangeMirror, security caps: tech lists and invariant test hoisted.** Area: allocations / hoisting.
   - The tech-list arrays are now static.
   - The `techs`/`tech` check does not change during the loop, so it is computed once. When it is true, `HasTech` is still never called, as before.
   - Estimate (unmeasured): small, about 1.1×.
6. **Promises loop: `how` compared once.** Area: hoisting. The `how=="campaign"||how=="decree"` result is computed once instead of per broken promise. Estimate (unmeasured): negligible.
7. **`System.Linq` removed.** No LINQ remains in this file.

## Risks

- **Change 1:** in the no-match case, `p["promises"]` keeps its original `JArray` instance instead of being replaced by a fresh clone with identical content.
  - The saved JSON and all values are identical.
  - Only code that holds a reference to the old array and relies on it being detached would see a difference.
  - If that is a concern, delete the `if(!touched)return;` guard; everything else stays valid.
- **Changes 2–7:** none. Lookup order, exception points and floating-point order are preserved.
- **Not done (needs knowledge of other files):** caching the `w.Column<T>` results for `clout` and `tariff*Wk`, or replacing JToken state with typed arrays. This would require knowing the return type and cost of `NativeWorld.Column<T>`.

```csharp
using System;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativePolitics
    {
        static readonly string[] MirrorFields="econ tariffLevel standard banking hours combination poorRelief landReform immigration education press publicSpending smoke franchise patents housing healthSystem bureaucracy churchState policing internalSecurity".Split(' ');
        static readonly int[] TaxPositions={0,1,0,-1,-2,-1,0,0,1,1,0,1,-2,1,0,0,0,0,0,-1,-1,0,0,0,-2,0,0,1,0,1,0,0,-1,-1,0,2,0,1,0,0};
        static readonly string[] TaxKeys={"head","land","duty","profit","income"};
        static readonly string[] TariffSides={"tariffImp","tariffExp"};
        static readonly string[] TariffWeekSides={"tariffImpWk","tariffExpWk"};
        static readonly string[] PoliceTechs={"S-SEC1","S-SEC2"};
        static readonly string[] HomeAffairsTechs={"S-AD7","S-AD8","S-SEC3","S-ST6","S-SEC4"};
        static void PutNumber(NativeWorld w,JToken field,int i,int value)
        {
            var a=w.Column(field);NativeWorld.SetNumber(a, i, value);
        }
        static void ChangeMirror(NativeWorld w,int n,int lg,int step)
        {
            var state=w.State;var nat=state["nations"];string key=MirrorFields[lg];
            int count=Scalar.Integer(state["dims"]["nNations"]);
            if(lg>=4)
            {
                if(!(nat[key] is JObject)||w.Column(nat[key]).Length!=count)nat[key]=w.AddColumn(new byte[count]);
                if(lg==10)
                {
                    if(!(nat["pressFree"] is JObject)||w.Column(nat["pressFree"]).Length!=count)nat["pressFree"]=w.AddColumn(new byte[count]);
                    PutNumber(w,nat["pressFree"],n,step==3?1:0);
                }
            }
            if(lg==2)
            {
                if(!(nat[key] is JObject)||!((state["continent"] as JObject)?["bullion"] is JObject b))return;
                double par=w.Column<double>(nat["par"])[n];
                if(step!=3)w.Column<double>(nat["metalPar"])[n]=step==0?par/Scalar.Real(b["silverPrice"]):par;
                w.Column<double>(b["parNoted"])[n]=par;
            }
            if(lg==3 && state["central"] is JObject central && central["on"] is JObject on)PutNumber(w,on,n,step==3?1:0);
            if(!(nat[key] is JObject))return;
            PutNumber(w,nat[key],n,step);
            if(lg==1 && step==0)
            {
                int goods=Scalar.Integer(state["dims"]["nGoods"]);
                for(int t=0;t<TariffSides.Length;t++)
                {
                    string side=TariffSides[t];
                    if(!(nat[side] is JObject))continue;
                    string wkKey=TariffWeekSides[t];
                    var values=w.Column<sbyte>(nat[side]);
                    int end=(n+1)*goods;
                    for(int i=n*goods;i<end;i++)if(values[i]>0)
                    {
                        values[i]=0;w.Column<int>(nat[wkKey])[i]=-1000000;
                    }
                }
                if(state["ai"] is JObject ai && ai["aimed"] is JArray aims)
                {
                    var kept=new JArray();
                    foreach(var x in aims)if(Scalar.OptionalInteger(x["n"])!=n)kept.Add(x);
                    ai["aimed"]=kept;
                }
                if(state["diplo"] is JObject d && d["warPts"] is JArray pts)
                {
                    var kept=new JArray();
                    foreach(var x in pts)if(Scalar.OptionalInteger(x["importer"])!=n)kept.Add(x);
                    d["warPts"]=kept;
                }
            }
            if(lg==19||lg==20)
            {
                if(!(state["security"] is JObject))state["security"]=new JObject();
                var security=state["security"];
                string id=lg==19?"police":"home_affairs";
                if(!(security[id] is JObject))security[id]=new JObject{
                    ["level"]=new JArray(new int[count]),["size"]=new JArray(new int[count])};
                var s=security[id];
                int cap=lg==19&&step>=2?2:0;
                bool all=w.Data["techs"]==null||!(nat["tech"] is JObject);
                var techs=lg==19?PoliceTechs:HomeAffairsTechs;
                for(int t=0;t<techs.Length;t++)
                {
                    string tech=techs[t];
                    if(all||HasTech(w,n,tech))cap+=tech=="S-SEC1"?2:1;
                }
                s["level"][n]=step==0?0:Math.Max(1,Math.Min(Math.Min(5,cap),Scalar.Integer(s["level"][n])));
                if(step==0)s["size"][n]=0;
            }
        }
        public static void Enact(NativeWorld w,JArray reasons,JObject scratch,int n,int lg,int step,string how,JArray because=null)
        {
            int week=Scalar.Integer(w.State["week"]),i=n*21+lg;var p=w.State["politics"];
            var laws=w.Column<byte>(p["law"]);int old=laws[i];laws[i]=(byte)step;
            if(lg==13 && old!=step)
            {
                if(p["confidence"] is JObject)
                {
                    double value=1;
                    if(week>0&&step!=0)
                    {
                        var pin=scratch["politicsPin"] as JObject??Gather(w);
                        var headCounts=new NativeWorld.NumericColumn(w,pin["heads"]);
                        var literacy=new NativeWorld.NumericColumn(w,pin["lit"]);
                        double heads=0,city=0,lit=0;int np=Scalar.Integer(pin["nP"]);
                        var owner=w.Column(w.State["states"]["nation"]);
                        int nS=owner.Length;
                        if(np>0)
                        {
                            var cityTok=pin["city"];
                            for(int s=0;s<nS;s++)if(NativeWorld.IntegerAt(owner, s)==n)
                            {
                                double c=Scalar.Real(cityTok[s]);
                                int end=(s+1)*np;
                                for(int j=s*np;j<end;j++)
                                {
                                    double h=headCounts.At(j);heads+=h;city+=c*h;lit+=literacy.At(j)*h;
                                }
                            }
                        }
                        double Factor(double x)=>Math.Min(1,Math.Max(.05,x));
                        if(heads>0)value=Math.Min(1,Factor(city/heads/.25)*Factor(lit/heads/.5)*(laws[n*21+17]==3?1.1:1));
                    }
                    w.Column<double>(p["confidence"])[n]=value;
                    w.Column<double>(p["confidenceRelief"])[n]=w.Column<double>(p["reliefNow"])[n]=value<.8?1-value:0;
                    w.Column<int>(p["reliefEnd"])[n]=week+1040;
                }
                if(step==0)ClearElection(w,n);
            }
            RefreshGovernment(w,true,n);
            ChangeMirror(w,n,lg,step);w.Column<int>(p["since"])[i]=week;
            if(old!=step)LawMethods(w,reasons,scratch,n);
            string nation=Scalar.Text(w.Data["nations"]["rows"][n]["id"]),law=Scalar.Text(LawRows(w)[LawRow(w,lg,step)]["id"]);
            var factors=new JArray(new JObject{["factor"]="how",["value"]=how});
            if(because!=null)foreach(var x in because)factors.Add(x);
            reasons.Add(new JObject { ["week"]=week, ["kind"]="law", ["actor"]=new JObject { ["type"]="nation", ["id"]=nation },
                ["act"]="enact", ["target"]=new JObject { ["type"]="law", ["id"]=law }, ["amount"]=step, ["because"]=factors });
            ((JArray)w.State["alerts"]).Add(new JObject { ["week"]=week, ["kind"]="law-enacted", ["nation"]=nation, ["law"]=law, ["how"]=how });
            var promises=p["promises"];
            if(promises is JArray)
            {
                bool touched=false;
                foreach(var pr in promises)
                    if(Scalar.Integer(pr["nation"])==n&&Scalar.Integer(pr["lg"])==lg){touched=true;break;}
                if(!touched)return;
            }
            bool breaks=how=="campaign"||how=="decree";
            var keep=new JArray();
            foreach(var pr in promises)
            {
                if(Scalar.Integer(pr["nation"])!=n||Scalar.Integer(pr["lg"])!=lg){keep.Add(pr);continue;}
                if(Scalar.Integer(pr["step"])==step)continue;
                if(breaks)((JArray)p["memory"]).Add(new JObject { ["nation"]=n,
                    ["group"]=Scalar.Integer(pr["group"]), ["value"]=-4, ["until"]=week+260, ["code"]="promise_broken" });
                else keep.Add(pr);
            }
            p["promises"]=keep;
        }
        public static string BudgetAct(NativeWorld w,JArray reasons,JObject scratch,int n,int tax)
        {
            if(!(w.State["politics"] is JObject p)||tax<0)return "pass";
            int mask=w.Column<byte>(p["cabinet"])[n];double opp=0;
            int baseIdx=tax*8;
            for(int g=0;g<8;g++)if((mask&(1<<g))!=0 && TaxPositions[baseIdx+g]<0)opp+=w.Column<double>(p["clout"])[n*8+g];
            if(opp<=.5)return "pass";
            int week=Scalar.Integer(w.State["week"]);string nation=Scalar.Text(w.Data["nations"]["rows"][n]["id"]);
            if(p["campaign"][n] is JObject)
                ((JArray)w.State["alerts"]).Add(new JObject { ["week"]=week, ["kind"]="command-rejected", ["command"]="budgetAct",
                    ["code"]="busy", ["nation"]=nation });
            else
            {
                NewCampaign(w,n,"tax:"+TaxKeys[tax],1)["half"]=1;
                reasons.Add(new JObject { ["week"]=week, ["kind"]="law", ["actor"]=new JObject { ["type"]="nation",
                    ["id"]=nation }, ["act"]="campaign", ["target"]=new JObject { ["type"]="tax", ["id"]=TaxKeys[tax] },
                    ["amount"]=opp, ["because"]=new JArray { new JObject { ["factor"]="opposition", ["value"]=opp } } });
            }
            return "campaign";
        }
    }
}
```