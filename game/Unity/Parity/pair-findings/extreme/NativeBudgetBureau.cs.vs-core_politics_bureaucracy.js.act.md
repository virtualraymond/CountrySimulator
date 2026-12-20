# NativeBudgetBureau.cs (act)

- C# file: `Unity/Assets/Simulation/Native/NativeBudgetBureau.cs`
- JavaScript reference: `core/politics/bureaucracy.js`
- Model: claude-opus-5-5 (high effort); 7947 tokens in, 7394 out, about $0.18
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## 1. Changes

1. **Buildings loop: per-state ownership cache** (area: data layout / hoisting). Each building used to cost a `state["states"]` lookup, a `"nation"` lookup, an array index and the `Get` overhead. Now it costs one `bool[]` index. The flags are filled by the state loop, which already made exactly these `Get(statesTok,"nation",s)` calls in this order. A building whose state index is outside `[0,states)` still goes through `Get`. Estimated 2–5× on the dominant buildings pass (unmeasured).
2. **Buildings iteration: `JArray` index loop** (area: allocations). `foreach` over a `JToken` uses the boxed `IEnumerable<JToken>` enumerator. When the token is a `JArray`, an indexed loop now visits the same children in the same order. Any other token type keeps the original `foreach`. Estimated 1.1–1.3× on that loop (unmeasured).
3. **`Limit`: no LINQ, closure or `params` arrays** (area: allocations). `techs.Count(id=>open||Knows(id))` allocated a closure, a delegate, an enumerator and a `params` array on each of 4 calls. It is now a plain loop over `static readonly` arrays. The short-circuit, the call order and the duplicated `"S-PT3"` entry are unchanged. This removes about 16 heap allocations per call; estimated 1.05–1.2× overall (unmeasured).
4. **Invariant lookups hoisted** (area: hot-path restructuring). `state["states"]` and `bureau["k"]` are now read once instead of once per state or building. Estimated 1.05–1.1× (unmeasured).
5. **No `"set_"+id` concatenation** (area: allocations). Literal command strings are passed instead, giving identical values. Removes 4 string allocations per call; small gain (unmeasured).
6. **Head totals summed in a local with a hoisted row offset** (area: hot-path restructuring). The additions happen in the same order with the same arithmetic. Small gain (unmeasured).

## 2. Risks

- **Change 1:** assumes `Get` is a pure read, i.e. it returns the same value for the same arguments within one call. Nothing between the state loop and the buildings loop writes to `state["states"]`. Out-of-range building state indices fall back to the original `Get` call. No behaviour change is expected.
- **Not done (needs other files):** computing treasury levels for all nations in one pass over the buildings, as the JS `update()` does, and caching that across per-nation `Bureau()` calls. This would turn O(nations × buildings) into O(buildings). It needs caller-level invalidation, because ownership may change between desks, so it was left out.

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
        static readonly string[] BureauSocialTechs={"S-PT3","S-PT3","S-PT4","S-ID7","S-PT11"};
        static readonly string[] BureauHealthTechs={"S-HE2","S-HE4","S-HE6","S-HE8","S-HE9"};
        static readonly string[] BureauPoliceTechs={"S-SEC1","S-SEC1","S-SEC2"};
        static readonly string[] BureauHomeTechs={"S-AD7","S-AD8","S-SEC3","S-ST6","S-SEC4"};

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
                int row=s*professions;
                for(int p=0;p<professions;p++) t+=heads[row+p];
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
            var kTok=bureau["k"];
            var mine=new bool[states];
            double used=0, people=0;
            for(int s=0;s<states;s++)
            {
                bool own=Get(statesTok,"nation",s)==n;
                mine[s]=own;
                if(!own) continue;
                double population=totals[s]*1000*Scalar.Real(kTok[s]);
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
                int known=0;
                for(int i=0;i<techs.Length;i++)
                    if(open || Knows(techs[i])) known++;
                return Math.Max(1,Math.Min(5,bonus+known));
            }
            int schools=(int)Get(nations,"education",n,Get(state["progress"],"eduLaw"));
            Add("schools",state["schools"],schools>0?5:0,
                NativePublicServices.Discount(schools)+NativePublicServices.ResearchDiscount(w,n),"set_schools");
            Add("workplace",state["workplace"],Get(politics,"law",n*21+4)>0?5:0,0,"set_workplace_safety");
            Add("social_security",state["socsec"],Limit("poorRelief",0,BureauSocialTechs),0,"set_social_security");
            Add("health",state["health"],Limit("healthSystem",0,BureauHealthTechs),
                NativePublicServices.Discount((int)Get(nations,"healthSystem")),"set_health");
            var security=state["security"] as JObject;
            Add("police",security?["police"],Limit("policing",Get(nations,"policing")>=2?2:0,BureauPoliceTechs),0,"set_police");
            Add("home_affairs",security?["home_affairs"],Limit("internalSecurity",0,BureauHomeTechs),0,"set_home_affairs");
            double held=0;
            var buildingsTok=state["buildings"];
            if(buildingsTok is JArray buildings)
            {
                for(int i=0,c=buildings.Count;i<c;i++)
                {
                    var b=buildings[i];
                    int si=Scalar.Integer(b["state"]);
                    bool own=(uint)si<(uint)states ? mine[si] : Get(statesTok,"nation",si)==n;
                    if(own) held+=NativePublicServices.GovernmentLevels(b);
                }
            }
            else
            {
                foreach(var b in buildingsTok)
                {
                    int si=Scalar.Integer(b["state"]);
                    bool own=(uint)si<(uint)states ? mine[si] : Get(statesTok,"nation",si)==n;
                    if(own) held+=NativePublicServices.GovernmentLevels(b);
                }
            }
            double offices=Get((state["progress"] as JObject)?["svc"],"adminCap");
            return new JObject { ["used"]=used+held, ["produced"]=100+offices, ["rows"]=rows };
        }
    }
}
```