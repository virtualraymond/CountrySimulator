# NativePoliticsCloutGroups.cs (act)

- C# file: `Unity/Assets/Simulation/Native/NativePoliticsCloutGroups.cs`
- JavaScript reference: `core/politics/groups.js`
- Model: claude-opus-5-5 (high effort); 22937 tokens in, 11042 out, about $0.31
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## Changes

Most of the time in this path is spent in other files: `Approval.Calculate`, `LawOpen`, `PositionsForNation.At`, and the string-keyed `Get`/`Put` column accessors. This file only gets constant-factor gains from fewer JSON lookups and fewer allocations. Ranked largest first:

1. **`info["nSteps"][lg]` cached per lawgroup** (data layout: JToken lookup replaced by an `int[]`). Originally this ran about 21 JObject + JArray + `Scalar.Integer` conversions per nation, plus one per relief check. Now each lawgroup is converted once per `GroupContext` (once per `Groups` call). The cache fills lazily in the same index order, so any error is raised at the same first point. Estimated 1.2–1.5× on the `DemandsFor` setup loop (unmeasured).
2. **The `DemandsFor` choices list is reused across nations** (allocations). One `List<(…)>` is cleared per call instead of a new list and its growth reallocations per nation. It is iterated with an indexed `for`, which removes the enumerator's version checks. The `jobs>=.08`/`g==3` test is hoisted out of the inner loop; it is a pure comparison, so moving it is safe. Estimated 1.1–1.3× on the `DemandsFor` group loop (unmeasured).
3. **The `entering` list in `Approve` is reused** (allocations). The per-nation `new List<int>()` is gone. Estimated 1.05× on the `Approve` loop (unmeasured).
4. **Mood act names are a `static readonly` array** (allocations). This removes a `string[4]` allocation on every mood change. Estimated under 1.05× (unmeasured).

Changes I left out because they could alter results or depend on other files:
- Bypassing `Get`/`Put` with direct column arrays. The semantics of `Put` (storage type, rounding, side effects) are not visible here.
- Replacing `Values<double>()` with casts. Newtonsoft's conversion paths differ.
- Hoisting `p["eventsOff"]`. `Defiant` may change it.

## Risks

- **Step-count cache:** this assumes `info["nSteps"]` is not modified during a single `Approve` call, including inside `Defiant`. It is static law-table data, so I treat this as safe. If `Defiant` can rewrite law info, drop the cache.
- **New private fields** (`demandChoices`, `enteringBuffer`, `stepKnown`, `stepCache`, `MoodActs`) are added to the partial class. A name clash with the other partial files would be a compile error, not a behaviour change.
- **Larger change needing other files:** resolve each column (`"parts"`, `"approval"`, `"mood"`, `"law"`, `"demand"`) to its typed array once and index it directly. This would remove dictionary/JToken lookups on every `Get`/`Put`, probably the biggest remaining constant factor in this file (estimated 2–5×, unmeasured). It needs `NativeWorld`/`GroupContext` accessors to expose typed column storage.

```csharp
using System;
using System.Linq;
using System.Collections.Generic;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativePolitics
    {
        public static void Groups(NativeWorld w,JArray reasons,JObject scratch) =>
            new GroupContext(w).Approve(reasons,scratch);

        sealed partial class GroupContext
        {
            static readonly string[] MoodActs={"defiant","angry","content","pleased"};
            readonly List<(int Group,int Step,int Row,int Current)> demandChoices=new List<(int Group,int Step,int Row,int Current)>(64);
            readonly List<int> enteringBuffer=new List<int>(8);
            bool[] stepKnown;
            int[] stepCache;

            // Same conversion as Scalar.Integer(info["nSteps"][lg]), evaluated at most once per lawgroup
            // and lazily in first-use order so any error surfaces at the same point.
            int StepCount(int lg)
            {
                if((uint)lg>=21u)return Scalar.Integer(info["nSteps"][lg]);
                if(stepKnown==null){stepKnown=new bool[21];stepCache=new int[21];}
                if(!stepKnown[lg]){stepCache[lg]=Scalar.Integer(info["nSteps"][lg]);stepKnown[lg]=true;}
                return stepCache[lg];
            }

            Approval.Inputs ApprovalInputs(JObject pin,JObject scratch)
            {
                double[] Column(JToken token)
                {
                    if(!Exists(token))return null;
                    if(token is JArray array)return array.Values<double>().ToArray();
                    return NativeWorld.Numbers(world.Column(token));
                }
                var input=new Approval.Inputs {
                    N=N,S=S,P=P,Week=week,Months=Scalar.Integer(p["months"]),GrainPos=Scalar.Integer(p["grainPos"]),
                    LawCount=Scalar.Integer(info["nL"]),Tariff=Row(Law("TARIFF"),2),Spending=Row(Law("PUBLIC_SPENDING"),0),
                    Stance=info["stance"].Values<double>().ToArray(),Calc=world.Column<sbyte>(p["calc"]),
                    Shifts=c["LEADER_SHIFT"].Select(group=>group.Select(list=>list.Select(pair=>
                        Row(Scalar.Integer(pair[0]),Scalar.Integer(pair[1]))).ToArray()).ToArray()).ToArray(),
                    Tax=Approval.Inputs.Grid(c["TAX_STANCE"]),Budget=c["BUDGET_STANCE"].Values<double>().ToArray(),
                    Phases=Approval.Inputs.Grid(c["PHASE_APPROVAL"]),law=new double[N*21],opposition=new double[N],
                    leader=Column(p["leader"]),cabinet=Column(p["cabinet"]),rank=Column(p["rank"]),
                    mood=Column(p["mood"]),clout=Column(p["clout"]),phaseEnd=Column(p["phaseEnd"]),
                    fix=Column((p["fix"] as JObject)?["approval"]),ended=Column(p["endedPhase"]),
                    grain=Column(p["grainRing"]),profit=Column(p["profRing"]),phase=Column(state["banks"]?["phase"]),
                    lent=Column(state["central"]?["lent"]),debt=Column(state["nations"]["debt"]),
                    output=Column(state["nations"]["outputYear"]),union=Column(state["diplo"]["union"]),owner=Column(owner),
                    heads=Column(pin["heads"]),lsr=Column(pin["lsr"]),jobless=Column(pin["jobless"]),
                    rate=Column(pin["taxRate"]),spend=Column(pin["spendRatio"]),works=Column(pin["worksOn"]),
                    bread=Column(scratch["politicsBread"]),weight=Column(scratch["politicsWPG"])
                };
                input.Events(p["stanceMods"],p["memory"]);
                var law=input.law;
                for(int i=0;i<law.Length;i++)law[i]=Row(i%21,(int)Get("law",i));
                var opposition=input.opposition;
                for(int n=0;n<N;n++)
                {
                    double value=Get("legitimacy",n);
                    opposition[n]=value>=75?0:value>=50?-1:value>=25?-2:-3;
                }
                if(Exists(p["rad"])&&world.Column(p["rad"]).Length==S*P&&Exists(scratch["politicsWSPG"]))
                {
                    input.local=Column(scratch["politicsWSPG"]);
                    input.rad=Column(p["rad"]);
                    input.loy=Column(p["loy"]);
                }
                return input;
            }
            void DemandsFor(JObject pin,int n)
            {
                double jobs=Jobless(pin,n);int relief=Law("POOR_RELIEF"),next=LawAt(n,"POOR_RELIEF")+1;
                // Eligibility does not depend on the interest group. Preserve
                // law and step order so equal gains still choose the first row.
                int hours=Law("WORKING_HOURS");
                var positions=new PositionsForNation(world,n);
                var choices=demandChoices;
                choices.Clear();
                int lawBase=n*21;
                for (int lg=0;lg<21;lg++)
                {
                    int cur=(int)Get("law",lawBase+lg),current=Row(lg,cur);
                    int steps=StepCount(lg);
                    for (int j=0;j<steps;j++)
                    {
                        if (cur==j) continue;
                        int row=Row(lg,j);
                        if (row>=0 && LawOpen(world,n,lg,j)) choices.Add((lg,j,row,current));
                    }
                }
                bool slump=jobs>=.08;
                int count=choices.Count;
                for(int g=0;g<8;g++)
                {
                    int best=-1,gain=0;
                    if(g==3&&slump&&next<StepCount(relief)&&LawOpen(world,n,relief,next))best=Row(relief,next);
                    else
                    {
                        bool skipHours=g==3&&slump;
                        int previous=-1,basis=0;
                        for (int i=0;i<count;i++)
                        {
                            var option=choices[i];
                            if (skipHours && option.Group==hours && option.Step==2) continue;
                            if (previous!=option.Group)
                            {
                                previous=option.Group;
                                basis=positions.At(g,option.Current);
                            }
                            int delta=positions.At(g,option.Row)-basis;
                            if(delta>gain){gain=delta;best=option.Row;}
                        }
                    }
                    int k=n*8+g;
                    if(Get("demand",k)!=best){Put("demand",k,best);Put("demandSince",k,week);}
                }
            }
            public void Approve(JArray reasons,JObject scratch)
            {
                var pin=(JObject)scratch["politicsPin"];
                var (values,changes)=Approval.Calculate(ApprovalInputs(pin,scratch));
                if(world.Column(p["parts"]).Length!=N*80)p["parts"]=world.AddColumn(new double[N*80]);
                int cursor=0;
                var entering=enteringBuffer;
                for(int n=0;n<N;n++)
                {
                    int first=n*8,end=first+8;
                    for(int k=first;k<end;k++)
                    {
                        int partBase=k*10;
                        for(int j=0;j<10;j++)Put("parts",partBase+j,values[cursor++]);
                        Put("approval",k,values[cursor++]);
                    }
                    entering.Clear();
                    for(int g=0;g<8;g++)
                    {
                        int k=first+g,offset=k*5,m=unchecked((sbyte)changes[offset]);
                        if(Get("mood",k)==m)continue;
                        if(changes[offset+1]!=0)entering.Add(g);
                        Put("mood",k,m);
                        var because=new JArray();
                        for(int j=2;j<5;j++)
                        {
                            int i=changes[offset+j];because.Add(new JObject{["factor"]=c["PARTS"][i],["value"]=Get("parts",k*10+i)});
                        }
                        reasons.Add(new JObject{["week"]=week,["kind"]="politics",["actor"]=Actor(n,g),
                            ["act"]=MoodActs[m+2],["amount"]=Get("approval",k),["because"]=because});
                        if(m<0)((JArray)state["alerts"]).Add(new JObject{["week"]=week,["kind"]=m==-2?"defiant":"group-angry",
                            ["nation"]=Nation(n),["group"]=c["G"][g]});
                    }
                    if((Scalar.OptionalInteger(p["eventsOff"])??1)!=1)
                        for(int e=0;e<entering.Count;e++)Defiant(world,reasons,scratch,n,entering[e]);
                    DemandsFor(pin,n);
                }
                Effects(pin,reasons);
            }
            void Effects(JObject pin,JArray reasons)
            {
                JArray Values(string key)=>NativeWorld.NumericRows(world.Column(p[key]));
                var rows=PoliticalEffects.Run(new JObject{["week"]=week,["ruling"]=Values("ruling"),["clout"]=Values("clout"),
                    ["leaders"]=Values("leader"),["moods"]=Values("mood"),["ranks"]=Values("rank"),
                    ["nation"]=NativeWorld.NumericRows(world.Column(owner)),["heads"]=new JArray(Enumerable.Range(0,S).Select(s=>Heads(pin,s))),
                    ["unrest"]=Values("unrest"),["mods"]=p["mods"],["boycott"]=Values("boycott")})["rows"];
                string[] keys={"investMult","confAdd","premiumAdd","farmTaxMult","researchMult","campaignCostMult"};
                for(int n=0;n<N;n++)
                {
                    var row=rows[n];
                    for(int j=0;j<keys.Length;j++)Put(keys[j],n,Scalar.Real(row[j]));
                    for(int j=0;j<4;j++)
                    {
                        Put("moodOut",4*n+j,j==3?1:Scalar.Real(row[j==0?6:7]));
                        Put("moodOffer",4*n+j,j==0?Scalar.Real(row[8]):1);
                    }
                    int lead=Scalar.Integer(row[9]),ruling=Scalar.Integer(row[10]),temper=Scalar.Integer(row[11]);
                    double amount=Get("clout",n*8+lead);
                    void Reason(string act,int g,double value)=>reasons.Add(new JObject{["week"]=week,["kind"]="politics",
                        ["actor"]=new JObject{["type"]="nation",["id"]=Nation(n)},["act"]=act,["target"]=new JObject{["type"]="group",["id"]=c["G"][g]},
                        ["amount"]=value,["because"]=new JArray(new JObject{["factor"]="clout",["value"]=amount})});
                    if(Get("lead",n)!=lead){Put("lead",n,lead);Put("leadSince",n,week);Reason("lead",lead,amount);}
                    if(Get("ruling",n)<0){Put("ruling",n,ruling);Put("rulingSince",n,0);}
                    double was=Get("temper",n);
                    if(was==temper)continue;
                    Put("temper",n,temper);
                    if(was>=0)
                    {
                        ((JArray)state["alerts"]).Add(new JObject{["week"]=week,["kind"]="temperament",["nation"]=Nation(n),
                            ["group"]=c["G"][ruling],["leader"]=c["LEADER_NAMES"][ruling][temper%2]});
                        Reason("temperament",ruling,temper);
                    }
                }
            }
        }
    }
}
```