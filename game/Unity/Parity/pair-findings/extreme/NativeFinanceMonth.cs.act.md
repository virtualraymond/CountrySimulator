# NativeFinanceMonth.cs (act)

- C# file: `Unity/Assets/Simulation/Native/NativeFinanceMonth.cs`
- JavaScript reference: `core/stages/finance.js`
- Model: claude-opus-5-5 (high effort); 5556 tokens in, 11259 out, about $0.25
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

The JavaScript you supplied is only the stage orchestrator. The real reference logic (`banks.js`) is not included, so I kept every call, its order, every floating-point expression, every exception path and the lazy claims enumeration exactly as they were. All the heavy decision logic lives in `BankMonth.Calculate`, which is outside this file. Without changing other files, the only gains available here are constant-factor ones on the monthly path, and the timing estimates below are unmeasured.

## 1. Changes

1. **Holder list built in one eager pass (algorithmic complexity / allocations).** `Holders` used to recompute `w.Column(nat).Length`, `((JArray)S["buildings"]).Count` and `((JArray)S["sites"]).Count` on every loop step, and ran through a compiler-generated iterator. A new `HolderArray` fills a pre-sized list with the bounds read once. `Holders` keeps its signature and delegates to it. In `Inputs`, LINQ `Select().ToArray()` is replaced by `Array.ConvertAll`. *Estimated ~2–4× on the holder scan for insolvent or failing banks, unmeasured.*
2. **Hot lookups hoisted out of `Month()`'s per-nation loop (hot-path restructuring / data layout).**
   - The `Bank(...)` arrays (`conf`, `loss12`, `confTarget`, `capital`, `lossRing`, `loansRing`, `confRing`) are fetched once instead of about 12 string-keyed lookups per nation.
   - The `B["panic"]`, `B["phase"]`, `B["strainUntil"]` and `crisis["panicWeek"]` tokens are fetched once.
   - `Crisis`, which costs two dictionary lookups per access, is cached, as are `Week` and `Count`.
   - *Estimated ~1.5–2× on `Month()`'s own overhead, unmeasured.*
3. **Ring shifts use the cached arrays (hot-path restructuring).** A new static `ShiftRing(double[],...)` takes the array directly, so the three ring shifts per nation no longer do a name lookup. `Roll(string,...)` is kept and delegates to it. *Estimated small: about 3 lookups saved per nation, unmeasured.*
4. **`Fail()` cleaned up (hot-path restructuring / algorithmic complexity).**
   - The state loop no longer re-evaluates `Scalar.Integer(S["dims"]["nStates"])` and `S["states"]["nation"]` on every iteration.
   - The profession set uses a `bool[]` seen-table instead of `List.Contains`, so it is linear instead of quadratic. The list itself is kept, so the JSON order is identical.
   - `Professions`, `Week`, `Bank("conf")` and `Bank("lossRing")` are read once.
   - *Estimated ~1.5×, cold path, unmeasured.*
5. **`Inputs()` cleaned up (allocations / hot-path restructuring).**
   - The per-call `new[]{.75,.75,1,1.25}` becomes a static readonly table.
   - `Bank("capital")`, `I(B["noFailUntil"],n)`, `N["avgSet"]` and `Crisis` are no longer looked up twice.
   - The loss-ring sum is unchanged and runs in the same order.
   - *Estimated ~1.2–1.4× per call, unmeasured.*
6. **`Alert` simplified (micro).** A redundant local alias is removed. *No measurable change.*

## 2. Risks

- **Change 2/3: cached `Bank()` arrays across `Post`/`Fail` calls.** This assumes `Bank(name)` returns the stable live backing array, which `Roll` and `Fail`'s `Array.Clear` already depend on. If some other file ever replaced a bank column array during `Post`, cached references would go stale. Under the current contract results are identical.
- **Change 1: `Holders(n)` is now evaluated eagerly instead of lazily.** This only differs if `Home`/`Cash` had side effects that change holder membership mid-scan, which they do not (they are reads). The set of holders, their order and the order of `Cash` calls are unchanged.
- **Hoisted `Count`, `Week`, `nStates` and collection counts.** These assume none of them change during a single `Month`/`Fail` call, which is already implicit in the original logic.

## 3. Optimised file

```csharp
using System;
using System.Collections.Generic;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeFinance
    {
        sealed partial class Book
        {
            static readonly double[] LawSpeedTable={.75,.75,1,1.25};

            JToken Crisis => S["continent"]["crisis"];

            IEnumerable<(int type,int id)> Holders(int n) => HolderArray(n);

            (int type,int id)[] HolderArray(int n)
            {
                var nat=S["states"]["nation"];
                int np=Professions;
                int states=w.Column(nat).Length;
                int buildings=((JArray)S["buildings"]).Count;
                int sites=((JArray)S["sites"]).Count;
                var list=new List<(int type,int id)>(Math.Min(states*np,256)+2+16);
                for (int s=0;s<states;s++)
                    if (I(nat,s)==n)
                    {
                        int b=s*np;
                        for (int p=0;p<np;p++) list.Add((2,b+p));
                    }
                list.Add((3,n));
                list.Add((4,n));
                for (int i=0;i<buildings;i++) if (Home(1,i)==n) list.Add((1,i));
                for (int i=0;i<sites;i++) if (Home(6,i)==n) list.Add((6,i));
                return list.ToArray();
            }

            BankMonth.Bank Inputs(int n)
            {
                double extra=0,speed=1;
                if (S["politics"] is JObject p)
                {
                    extra=D(p["confAdd"])[n];
                    speed=LawSpeedTable[I(p["law"],n*21+10)];
                }
                var capital=Bank("capital");
                var confRing=Bank("confRing");
                int noFail=I(B["noFailUntil"],n);
                var avgSet=N["avgSet"];
                var row=new BankMonth.Bank {
                    Capital=capital[n],Deposits=Bank("deposits")[n],Conf=Bank("conf")[n],Panic=I(B["panic"],n)==1,
                    Loans=Bank("loans")[n],Foreign=Bank("foreign")[n],Bonds=Bank("bondsHeld")[n],ForeignBonds=Bank("foreignBonds")[n],
                    Phase=I(B["phase"],n),Strain=I(B["strainUntil"],n),NoFail=noFail,PanicWeek=I(Crisis["panicWeek"],n),
                    Par=Par(n),Clearing=Tech(n,"T-34"),Average=avgSet!=null && I(avgSet,n)!=0?(double?)D(N["outAvg"])[n]:null,
                    Extra=extra,Speed=speed,OldLend=Bank("loansRing")[n*13+1],OldConf=confRing[n*4+1],LastConf=confRing[n*4+3],
                    Profit=Bank("profitRing"),ProfitStart=n*36
                };
                var losses=Bank("lossRing");
                int end=n*12+12;
                for(int i=n*12;i<end;i++)row.Loss+=losses[i];
                if (capital[n]<0 && Week>=noFail)
                {
                    row.Bailout=S["central"]?["card"] is JObject cards && I(cards,n)==2;
                    row.Holders=Array.ConvertAll(HolderArray(n),h=>(h.type==3?1:h.type==4?2:0,Cash(h.type,h.id)));
                }
                return row;
            }

            void Alert(JObject fields)
            {
                fields.AddFirst(new JProperty("week",Week));
                ((JArray)S["alerts"]).Add(fields);
            }

            static void ShiftRing(double[] a,int n,int width,double value)
            {
                Array.Copy(a,n*width+1,a,n*width,width-1);
                a[(n+1)*width-1]=value;
            }

            void Roll(string name,int n,int width,double value) => ShiftRing(Bank(name),n,width,value);

            void Month()
            {
                // Only a panic needs a scan of foreign claims. The kernel runs
                // before balances change, with loans ordered ahead of bonds.
                IEnumerable<(int,int,double)> Claims()
                {
                    foreach(JObject l in Loans)
                    {
                        int debtor=Scalar.Integer(l["cur"]),lender=Scalar.Integer(l["bank"]);
                        if(debtor!=lender && Scalar.Integer(l["bType"])!=8)
                            yield return (debtor,lender,Scalar.Real(l["principal"])+Scalar.Real(l["arrears"]));
                    }
                    foreach(JObject b in C["bonds"])
                    {
                        int issuer=Scalar.Integer(b["issuer"]),holder=Scalar.Integer(b["holder"]);
                        if(issuer!=holder && Scalar.Text(b["holderType"])!="owners")
                            yield return (issuer,holder,Scalar.Real(b["face"]));
                    }
                }
                int count=Count;
                int week=Week;
                var crisis=Crisis;
                var banks=new BankMonth.Bank[count];
                for(int n=0;n<banks.Length;n++)banks[n]=Inputs(n);
                var result=BankMonth.Calculate(week,Scalar.OptionalInteger(crisis["lastWeek"])??week,banks,Claims());

                var conf=Bank("conf");
                var loss12=Bank("loss12");
                var confTarget=Bank("confTarget");
                var capital=Bank("capital");
                var lossRing=Bank("lossRing");
                var loansRing=Bank("loansRing");
                var confRing=Bank("confRing");
                var panicTok=B["panic"];
                var phaseTok=B["phase"];
                var strainTok=B["strainUntil"];
                var panicWeekTok=crisis["panicWeek"];
                var rows=result.Rows;

                for (int n=0;n<count;n++)
                {
                    var row=rows[n];
                    Post(n,4,3,n,row.Dividend);
                    loss12[n]=row.Loss;
                    confTarget[n]=row.Target;
                    conf[n]=row.BeforeFailure;
                    double share=row.Share;
                    if (row.Act is string act)
                    {
                        bool panic=act=="panic";
                        Set(panicTok,n,panic?1:0);
                        Reason("bank",n,act,row.Loss,("loss_share",share),("normal_capital",row.Norm));
                        if (panic)
                        {
                            Set(panicWeekTok,n,week);
                            Alert(new JObject { ["kind"]="panic", ["nation"]=n, ["loss_share"]=share });
                        }
                        foreach (var hit in row.Hits)
                        {
                            int m=hit.Nation;
                            conf[m]=hit.Confidence;
                            reasons.Add(new JObject { ["week"]=week, ["kind"]="bank", ["actor"]=new JObject { ["type"]="bank",
                                ["id"]=m }, ["act"]="contagion", ["target"]=new JObject { ["type"]="nation", ["id"]=n },
                                ["amount"]=hit.Hit, ["because"]=new JArray { new JObject { ["factor"]="exposure",
                                ["value"]=hit.Exposure }, new JObject { ["factor"]="capital", ["value"]=capital[m] } } });
                        }
                    }
                    if (row.Failure is BankMonth.Resolution failure) Fail(n,failure);
                    double rowConf=row.Conf;
                    conf[n]=rowConf;
                    ShiftRing(loansRing,n,13,row.Lend);
                    ShiftRing(confRing,n,4,rowConf);
                    int phase=row.Phase;
                    if (I(phaseTok,n)!=phase)
                    {
                        Set(phaseTok,n,phase);
                        Reason("bank",n,"phase",phase,("conf",conf[n]),("lend_growth",row.Growth),("loss_share",share));
                    }
                    if (row.Timer!=0)
                    {
                        int timer=row.Timer;
                        Set(strainTok,n,week+timer);
                        Alert(new JObject { ["kind"]="strain", ["nation"]=n, ["timer"]=timer, ["conf_drop"]=row.Drop,
                            ["defaults"]=lossRing[n*12+11] });
                    }
                    ShiftRing(lossRing,n,12,0);
                }
                if (result.Crisis.HasValue)
                {
                    double crisisShare=result.Crisis.Value;
                    crisis["count"]=Scalar.Integer(crisis["count"])+1;
                    crisis["lastWeek"]=week;
                    Alert(new JObject { ["kind"]="continent-crisis", ["panic_deposit_share"]=crisisShare });
                    reasons.Add(new JObject { ["week"]=week, ["kind"]="bank", ["actor"]=new JObject { ["type"]="continent" },
                        ["act"]="crisis", ["amount"]=Scalar.Integer(crisis["count"]),
                        ["because"]=new JArray { new JObject { ["factor"]="panic_deposit_share",
                        ["value"]=crisisShare } } });
                }
            }

            void Fail(int n,BankMonth.Resolution f)
            {
                var holders=HolderArray(n);
                int week=Week;
                double capital=Bank("capital")[n],deposits=Bank("deposits")[n];
                double recap=f.Recap,rescued=f.Rescued,share=f.Share;
                Post(n,11,3,n,recap);
                Post(n,12,4,n,rescued);
                if (rescued>0 && S["fiscal"] is JObject fiscal)
                {
                    int i=n*18+15;
                    D(F["spendWeek"])[i]+=rescued;
                    D(fiscal["spendTotal"])[i]+=rescued;
                    D(fiscal["spendMonth"])[n]+=rescued;
                }
                int np=Professions;
                var professions=new List<int>();
                bool[] seen=null;
                double treasuryLoss=0,households=0,businesses=0;
                foreach (var cut in f.Cuts)
                {
                    var (type,id)=holders[cut.Holder];
                    double loss=Post(n,10,type,id,cut.Charge);
                    if (type==4) { treasuryLoss=loss; D(F["treasuryDepositLoss"])[n]+=loss; }
                    else if (type==2)
                    {
                        households+=loss;
                        int prof=id%np;
                        if (seen==null) seen=new bool[np];
                        if (!seen[prof]) { seen[prof]=true; professions.Add(prof); }
                    }
                    else businesses+=loss;
                }
                Bank("conf")[n]=f.Conf;
                Array.Clear(Bank("lossRing"),n*12,12);
                Bank("loss12")[n]=0;
                Set(B["panic"],n,0);
                Set(B["freezeUntil"],n,f.Freeze);
                Set(B["noFailUntil"],n,f.Until);
                var failuresTok=B["failures"];
                Set(failuresTok,n,I(failuresTok,n)+1);
                Bank("room")[n]=0;
                Reason("bank",n,"fail",f.Cut,("capital",capital),("deposits",deposits),("cut_share",share),
                    ("treasury_loss",treasuryLoss),("rescue",rescued));
                Reason("bank",n,"recap",recap);
                Alert(new JObject { ["kind"]="bank-failure", ["nation"]=n, ["cut_share"]=share, ["bailout"]=f.Bailout,
                    ["professions"]=new JArray(professions), ["recap"]=recap, ["rescued"]=rescued, ["treasuryLoss"]=treasuryLoss,
                    ["households"]=households, ["businesses"]=businesses, ["shortfall"]=f.Shortfall });
                if (!(S["politics"] is JObject p)) return;
                const string code="bank_failure";
                double value=-Math.Min(3,share/.05);
                if (value<0)
                {
                    var memory=(JArray)p["memory"];
                    for (int group=0;group<8;group++)
                        memory.Add(new JObject { ["nation"]=n, ["group"]=group, ["value"]=value, ["until"]=week+260,
                            ["code"]=code });
                }
                int nStates=Scalar.Integer(S["dims"]["nStates"]);
                var nat=S["states"]["nation"];
                for (int s=0;s<nStates;s++)
                    if (I(nat,s)==n) NativeMovements.AddUnrest(w,s,10);
                void Stance(int group,int step,int weeks)
                {
                    if (step>=0) ((JArray)p["stanceMods"]).Add(new JObject { ["nation"]=n, ["group"]=group, ["step"]=step,
                        ["add"]=1, ["until"]=week+weeks, ["code"]=code });
                }
                var lawRows=p["lawRows"];
                int cb=Scalar.Integer(lawRows["central"]);
                Stance(0,cb,520); Stance(3,cb,260); Stance(5,cb,260); Stance(4,Scalar.Integer(lawRows["free"]),260);
                int index=n*21+3;
                var window=p["window"];
                Set(window,index,Math.Max(I(window,index),week+52));
            }
        }
    }
}
```