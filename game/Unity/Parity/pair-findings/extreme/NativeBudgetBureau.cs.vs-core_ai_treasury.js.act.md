# NativeBudgetBureau.cs (act)

- C# file: `Unity/Assets/Simulation/Native/NativeBudgetBureau.cs`
- JavaScript reference: `core/ai/treasury.js`
- Model: claude-opus-5-5 (high effort); 20081 tokens in, 6124 out, about $0.20
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## 1. Changes

Largest expected gain first. All estimates are unmeasured.

1. **Algorithmic / indexing (buildings loop)**
   - Before: every building re-read `state["states"]` and called `Get(...,"nation",stateIndex)`. That is one string-keyed lookup plus a column read per building.
   - Now: the first state loop computes a per-state `owned[]` bool array once (it already called `Get` for every state, in the same order). The buildings loop does an O(1) array index instead.
   - Out-of-range state indices still go through `Get`, so any error behaviour is unchanged.
   - Estimate: ~3–10× on the buildings loop, ~2–4× on the whole method for nations with many buildings.
2. **Hot-path hoisting (state loop)**
   - `state["states"]` is now looked up once.
   - `bureau["k"]` is resolved once to its `JArray`. The existing guard has already ensured it is a `JArray` with `Count == states`.
   - Estimate: ~1.3–2× on the per-state loop.
3. **Allocations (Limit)**
   - Removed LINQ `Count` with its capturing lambda (a closure object plus a delegate per call).
   - Removed the `params string[]` allocation per call; tech lists are now `static readonly` arrays.
   - The counting loop keeps the original behaviour: if `open`, `Knows` is never called and the count is the full length. Otherwise `Knows` is called per element in the same order, duplicates included.
   - Estimate: removes 8–12 small allocations per call; ~1.1× on the method overall.
4. **Allocations (command strings)**
   - `"set_"+id` built a new string per row. It is replaced by equal string literals, so the saved output is identical.
   - Estimate: 5 fewer string allocations per call; minor.
5. **Micro (heads totals)**
   - The inner sum now uses a local accumulator instead of a read-modify-write on `totals[s]`.
   - The additions happen in the same order starting from 0, so the result is bit-identical.
   - Estimate: minor.

## 2. Risks

- **Change 1**: assumes `Get(state["states"],"nation",s)` is a pure read, and that the `Add`/`Limit` helpers between the two loops do not modify `state["states"]`. These helpers are `Discount`, `ResearchDiscount` and `Knows`; none of them write ownership in the original flow.
  - If something did modify ownership mid-call, the buildings loop would read the ownership snapshot from the start of the method.
  - Out-of-range indices are unaffected; they still call `Get`.
- **Changes 2–5**: none.

## 3. Optimised file

```csharp
using System;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativePublicServices
    {
        public static double GovernmentLevels(JToken building) => TreasuryLevels(building);
    }

    public sealed partial class NativeTreasury
    {
        static readonly string[] BureauSocSecTechs={"S-PT3","S-PT3","S-PT4","S-ID7","S-PT11"};
        static readonly string[] BureauHealthTechs={"S-HE2","S-HE4","S-HE6","S-HE8","S-HE9"};
        static readonly string[] BureauPoliceTechs={"S-SEC1","S-SEC1","S-SEC2"};
        static readonly string[] BureauHomeAffairsTechs={"S-AD7","S-AD8","S-SEC3","S-ST6","S-SEC4"};

        // Recalculate at the desk. Ownership and population may have changed
        // since the progress stage published its service totals.
        JObject Bureau()
        {
            var state=w.State;
            int states=Scalar.Integer(state["dims"]["nStates"]);
            var heads=w.Column<double>(state["households"]["heads"]);
            int professions=heads.Length/states;
            var totals=new double[states];
            for(int s=0;s<states;s++)
            {
                double t=0;
                int baseIdx=s*professions;
                for(int p=0;p<professions;p++) t+=heads[baseIdx+p];
                totals[s]=t;
            }
            var bureau=state["bureau"] as JObject;
            if((bureau?["k"] as JArray)?.Count!=states || (bureau?["produced"] as JArray)?.Count!=count)
            {
                var scales=new JArray();
                for(int s=0;s<states;s++)
                {
                    double pop=Scalar.OptionalReal(w.Data["states"]["rows"][s]["pop"])??0;
                    scales.Add(pop>0 && totals[s]>0 ? pop/totals[s] : 1);
                }
                state["bureau"]=bureau=new JObject { ["k"]=scales, ["produced"]=new JArray(Enumerable.Repeat(100,count)),
                    ["used"]=new JArray(new double[count]), ["d"]=new JArray(new double[count]), ["s"]=new JArray(new double[count]) };
            }
            var statesTok=state["states"];
            var kArr=(JArray)bureau["k"];
            var owned=new bool[states];
            double used=0, people=0;
            for(int s=0;s<states;s++)
            {
                if(Get(statesTok,"nation",s)!=n) continue;
                owned[s]=true;
                double population=totals[s]*1000*Scalar.Real(kArr[s]);
                people+=population;
                used+=10+population*(1.0/25000);
            }
            double unit=Math.Max(10,people*(1.0/100000))*(Get(nations,"bureaucracy")==3?.85:1);
            var rows=new JArray();
            void Add(string id,JToken data,int max,double discount,string command)
            {
                double level=Get(data,"level"), cost=unit*Math.Max(0,1+discount);
                if(level>0) used+=level*cost;
                rows.Add(new JObject { ["lo"]=max==0?0:1,["hi"]=max,["level"]=level,["cost"]=cost,
                    ["cmd"]=command,["id"]=id,["score"]=10,["enabled"]=true });
            }
            int Limit(string law,int bonus,string[] techs)
            {
                if(Get(nations,law)==0) return 0;
                bool open=w.Data["techs"]==null || nations["tech"]==null;
                int known;
                if(open) known=techs.Length;
                else
                {
                    known=0;
                    for(int i=0;i<techs.Length;i++) if(Knows(techs[i])) known++;
                }
                return Math.Max(1,Math.Min(5,bonus+known));
            }
            int schools=(int)Get(nations,"education",n,Get(state["progress"],"eduLaw"));
            Add("schools",state["schools"],schools>0?5:0,
                NativePublicServices.Discount(schools)+NativePublicServices.ResearchDiscount(w,n),"set_schools");
            Add("workplace",state["workplace"],Get(politics,"law",n*21+4)>0?5:0,0,"set_workplace_safety");
            Add("social_security",state["socsec"],Limit("poorRelief",0,BureauSocSecTechs),0,"set_social_security");
            Add("health",state["health"],Limit("healthSystem",0,BureauHealthTechs),
                NativePublicServices.Discount((int)Get(nations,"healthSystem")),"set_health");
            var security=state["security"] as JObject;
            Add("police",security?["police"],Limit("policing",Get(nations,"policing")>=2?2:0,BureauPoliceTechs),0,"set_police");
            Add("home_affairs",security?["home_affairs"],Limit("internalSecurity",0,BureauHomeAffairsTechs),0,"set_home_affairs");
            double held=0;
            foreach(var b in state["buildings"])
            {
                int bs=Scalar.Integer(b["state"]);
                bool mine=(uint)bs<(uint)states ? owned[bs] : Get(statesTok,"nation",bs)==n;
                if(mine) held+=NativePublicServices.GovernmentLevels(b);
            }
            double offices=Get((state["progress"] as JObject)?["svc"],"adminCap");
            return new JObject { ["used"]=used+held, ["produced"]=100+offices, ["rows"]=rows };
        }
    }
}
```