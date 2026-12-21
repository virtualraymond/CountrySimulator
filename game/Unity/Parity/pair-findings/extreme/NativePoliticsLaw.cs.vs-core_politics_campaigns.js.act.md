# NativePoliticsLaw.cs (act)

- C# file: `Unity/Assets/Simulation/Native/NativePoliticsLaw.cs`
- JavaScript reference: `core/politics/campaigns.js`
- Model: claude-opus-5-5 (high effort); 11174 tokens in, 10023 out, about $0.25
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## Changes

1. **Confidence aggregation in `Enact` (lg 13): hot-path restructuring / data layout.** `Scalar.Real(pin["city"][s])` used to run for every `(state, population)` cell. That is two JToken lookups plus a conversion inside the innermost loop. Now `pin["city"]` is looked up once. The per-state city value is read once per owned state, at the same point in the first iteration as before, so evaluation order and any exceptions are unchanged. The inner loop now only does arithmetic and column reads. **Estimated 3–10× on that loop (unmeasured).**
2. **Tariff clearing in `ChangeMirror` (lg 1, step 0): hot-path restructuring / allocations.** The old code built `side+"Wk"` with a string concat, did a dictionary lookup and resolved the column for every positive tariff cell. Now the loop scans to the first positive cell and resolves the `Wk` column only then, exactly when the original first touched it. That column is reused for the rest of the nation's goods range, and the loop bound is computed once. **Estimated 2–5× on that loop when tariffs are set (unmeasured).**
3. **`aimed` / `warPts` filtering: allocations.** The LINQ `Where` (iterator plus closure) is replaced by plain loops that `Add` into a new `JArray`. This keeps the same token cloning, the same order and the same "replace only after the full pass" behaviour. **Estimated 1.2–2× for that step; token cloning still dominates (unmeasured).**
4. **Per-call array allocations: allocations.** `new[]{"tariffImp","tariffExp"}` and the two tech-id arrays are now static readonly. The `tech=="S-SEC1"` string comparison is replaced by an index check, since `S-SEC1` is only ever index 0 of the police list. **Small, roughly 5–20% of `ChangeMirror` for lg 19/20 (unmeasured).**
5. **`BudgetAct` opposition sum: hoisting.** The `clout` column was resolved on every qualifying group. Now it is resolved once, at the first qualifying group, which is the same point the original first needed it. The `cabinet` mask is read once as before. **Small, roughly 1.5–3× on the 8-iteration loop (unmeasured).**
6. **`Factor` local function: allocations.** It is now `static`, which guarantees no closure. **Negligible.**

**Not done (would need other files):**
* A per-nation list of owned states, maintained in `NativeWorld`, would remove the O(nStates) owner scan in `Enact`.
* Storing `promises`, `aimed` and `warPts` as typed arrays instead of `JArray` would avoid token cloning when the arrays are rebuilt.

## Risks

- **Column lookups:** changes 2 and 5 call `w.Column…` fewer times. This assumes `Column` is a pure lookup that returns the same backing storage on every call, which the existing code already relies on by writing through it. No other behavioural change is expected: values, floating-point order, exception points and output order are all preserved.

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
        static readonly string[] TariffWkSides={"tariffImpWk","tariffExpWk"};
        static readonly string[] PoliceTechs={"S-SEC1","S-SEC2"};
        static readonly string[] HomeTechs={"S-AD7","S-AD8","S-SEC3","S-ST6","S-SEC4"};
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
                for(int sd=0;sd<TariffSides.Length;sd++)if(nat[TariffSides[sd]] is JObject)
                {
                    var values=w.Column<sbyte>(nat[TariffSides[sd]]);
                    int start=n*goods,end=(n+1)*goods;
                    int i=start;
                    while(i<end && !(values[i]>0))i++;
                    if(i<end)
                    {
                        values[i]=0;
                        var wk=w.Column<int>(nat[TariffWkSides[sd]]);
                        wk[i]=-1000000;
                        for(i++;i<end;i++)if(values[i]>0)
                        {
                            values[i]=0;wk[i]=-1000000;
                        }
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
                string id=lg==19?"police":"home_affairs";
                if(!(state["security"][id] is JObject))state["security"][id]=new JObject{
                    ["level"]=new JArray(new int[count]),["size"]=new JArray(new int[count])};
                var s=state["security"][id];
                int cap=lg==19&&step>=2?2:0;
                var techs=lg==19?PoliceTechs:HomeTechs;
                for(int k=0;k<techs.Length;k++)
                    if(w.Data["techs"]==null||!(nat["tech"] is JObject)||HasTech(w,n,techs[k]))cap+=lg==19&&k==0?2:1;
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
                        var cityArr=pin["city"];
                        int ns=owner.Length;
                        for(int s=0;s<ns;s++)if(NativeWorld.IntegerAt(owner, s)==n)
                        {
                            int j0=s*np,j1=(s+1)*np;
                            if(j0<j1)
                            {
                                double h=headCounts.At(j0);heads+=h;
                                double cs=Scalar.Real(cityArr[s]);
                                city+=cs*h;lit+=literacy.At(j0)*h;
                                for(int j=j0+1;j<j1;j++)
                                {
                                    h=headCounts.At(j);heads+=h;city+=cs*h;lit+=literacy.At(j)*h;
                                }
                            }
                        }
                        static double Factor(double x)=>Math.Min(1,Math.Max(.05,x));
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
            var keep=new JArray();
            bool breaks=how=="campaign"||how=="decree";
            foreach(var pr in p["promises"])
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
            int g=0;
            while(g<8 && !((mask&(1<<g))!=0 && TaxPositions[tax*8+g]<0))g++;
            if(g<8)
            {
                var clout=w.Column<double>(p["clout"]);
                opp+=clout[n*8+g];
                for(g++;g<8;g++)if((mask&(1<<g))!=0 && TaxPositions[tax*8+g]<0)opp+=clout[n*8+g];
            }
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