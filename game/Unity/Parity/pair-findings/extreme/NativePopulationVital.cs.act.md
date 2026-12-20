# NativePopulationVital.cs (act)

- C# file: `Unity/Assets/Simulation/Native/NativePopulationVital.cs`
- JavaScript reference: `core/pop/vital.js`
- Model: claude-opus-5-5 (high effort); 8637 tokens in, 19375 out, about $0.42
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## Changes

1. **Exposure: risk lookup per building instead of per staff slot** (hot-path restructuring, data layout). The original called `BuildingMetrics.KindOf(bd)` and ran a string `switch` over about 36 type names for every staffed slot, plus up to 3 string compares on the profession. Now each profession gets an int code once per call, each building's kind is classified once (lazily, at the same point where it was first evaluated), and each slot does a flat `double[]` lookup. The table holds exactly the same literals. Estimated 2–4× on the Exposure loop (unmeasured).
2. **VitalRates: per-nation cache of nation-only quantities, and JToken lookups hoisted out of the state loop** (caching, hoisting). These quantities are relief step, socsec size, law/workplace level, policing, housing, the principle effect (`Fx`), food, mort and mortW. The original repeated about 10 `JToken` indexer chains and `At`/`w.Column` lookups, plus an `Fx` call, for every state. They are now computed once per distinct nation; only unrest (which is per state) is looked up per state. The two tokens the original read only under a condition (`workplace.size` and `security.police.size`) are still read lazily, and only when their condition holds. Estimated 3–10× on the state-level part of the loop, depending on states per nation (unmeasured).
3. **Exposure: negative cache for methods whose `ReadParts` returns null** (caching). Such methods were re-parsed for every building that used them. Gain varies; large when unparsable methods are common (unmeasured).
4. **Exposure: `Employment.Count(emp)` hoisted out of the loop condition; `Employment.At(emp,i)` read once per slot instead of twice** (hoisting). Estimated 1.2–1.5× on the slot loop (unmeasured).
5. **VitalRates group loop: `ids[q]` read once instead of twice** (hoisting). Minor, under 5% (unmeasured).

**Left as-is:**
- The per-call LINQ that builds the `Vital.Calculate` arguments. It runs once per call over P items, and the element types of `CityType` and `Scalar.Real` aren't visible from this file.
- The per-group `ages` copy-back, because its order relative to `ResizeMood` is kept.
- Skipping buildings with no risk before `ForBuilding`/`StateOf`. This could change which error is thrown on malformed data.

## Risks

- **Change 3** assumes `NativeMethodGates.ReadParts(t, method)` is deterministic and has no side effects (such as logging per call). Results are identical if so.
- **Change 2** assumes `NativeBlocs.Fx(w, n, "mortality")` and the `At` column reads are pure during this loop; nothing in the loop writes the world. The unconditional tokens are now read once up front, in their original relative order and only when S > 0. On malformed world data that throws, the same exception type is raised, but possibly at a slightly earlier point.
- **Changes 1, 4 and 5** produce identical values. Exceptions on out-of-range profession indices or null `ids` occur at the same points as before.

```csharp
using System;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed partial class NativePopulation
    {
        // Flat risk table: [riskClass*4 + professionCode]; professionCode 0 = none, 1 = hands, 2 = operatives, 3 = mechanics.
        static readonly double[] vitalRiskTable =
        {
            0, 0,   0,   0,     // class 0: not dangerous
            0, .05, 0,   0,     // class 1: plantations
            0, .05, .02, 0,     // class 2: light industry
            0, .05, .02, .02,   // class 3: fishery
            0, .1,  .05, .02    // class 4: heavy industry / mining / transport
        };

        static int VitalRiskClass(string type)
        {
            return type switch
            {
                "opiump" or "orchard" or "cottonp" or "sugarp" or "tobaccop" or "teap" or "coffeep" or "silkp" or "rubberp" => 1,
                "garment" or "furniture" or "glasshouse" or "cannery" or "toolworks" or "papermill" or "shipyard" or "brewery" or "pottery" => 2,
                "fishery" => 3,
                "coalmine" or "ironmine" or "goldmine" or "sulfurpit" or "coppermine" or "silvermine" or "timbercamp" or "derrick"
                    or "steelworks" or "machineworks" or "chemworks" or "explosives" or "electrical" or "motorworks" or "railway"
                    or "port" or "construction" or "wagonyard" => 4,
                _ => 0
            };
        }

        static int VitalRiskProfession(string profession)
        {
            if (profession == "hands") return 1;
            if (profession == "operatives") return 2;
            if (profession == "mechanics") return 3;
            return 0;
        }

        static double Risk(string type,string profession)
        {
            int code=VitalRiskProfession(profession);
            if (code==0) return 0;
            return vitalRiskTable[VitalRiskClass(type)*4+code];
        }

        int[] vitalProfessionCodes;

        int[] VitalProfessionCodes()
        {
            var codes=vitalProfessionCodes;
            if (codes==null || codes.Length!=ids.Length) vitalProfessionCodes=codes=new int[ids.Length];
            for (int i=0;i<codes.Length;i++) codes[i]=VitalRiskProfession(ids[i]);
            return codes;
        }

        struct VitalNationRow
        {
            public double Slums, Police, Principle, Food, Health, Wealth, Conditions;
        }

        Dictionary<int,VitalNationRow> vitalNationRows;

        void Exposure(Vital.State[] states,Vital.Group[] groups)
        {
            if (!t.Has("methodsteps")) return;
            var extras=new Dictionary<string,double>();
            HashSet<string> missing=null;
            var recipes=Recipes.Shared(t);
            int[] codes=ids==null?null:VitalProfessionCodes();
            var table=vitalRiskTable;
            foreach (JObject bd in world["buildings"])
            {
                if (IsOn(bd["closed"]) || IsOn(bd["plot"]) || bd["emp"] is not JArray emp) continue;
                string method=Scalar.Text(bd["method"]);
                if(method==null)continue;
                if(!extras.TryGetValue(method,out double extra))
                {
                    if(missing!=null && missing.Contains(method))continue;
                    var selected=NativeMethodGates.ReadParts(t,method);
                    if(selected==null){(missing??=new HashSet<string>()).Add(method);continue;}
                    extra=selected.Properties().Skip(2).Sum(field=>Scalar.OptionalReal(t.Find("methodsteps",Scalar.Text(field.Value))?["mortality"])??0);
                    extras.Add(method,extra);
                }
                int state=BuildingMetrics.StateOf(bd);
                var staff=recipes.ForBuilding(bd).Staff;
                int limit=staff.Length;
                if(limit==0)continue;
                int count=Employment.Count(emp);
                if(count<limit)limit=count;
                int riskRow=-1;
                for (int i=0;i<limit;i++)
                {
                    int q=staff[i].Profession;
                    if (q<0) continue;
                    var e=Employment.At(emp,i);
                    if (!(e>0)) continue;
                    if (riskRow<0) riskRow=VitalRiskClass(BuildingMetrics.KindOf(bd))*4;
                    double risk=table[riskRow+codes[q]];
                    if (extra==0 && risk==0) continue;
                    double factor=extra+states[state].Conditions*risk;
                    if(factor>0)groups[state*P+q].Risk+=factor*e;
                }
            }
        }

        void VitalRates(JObject city,double mf)
        {
            var storage=w.Demography??new MonthBuffers();
            if(storage.States?.Length!=S)storage.States=new Vital.State[S];
            if(storage.Groups?.Length!=G)storage.Groups=new Vital.Group[G];
            var states=storage.States;
            var groups=storage.Groups;
            var pins=p["pin"] as JObject;
            var ages=Values(p["n"]);
            var flows=Values(world["flows"]["pop"]);
            var nat=world["nations"];
            var health=world["health"];
            var pol=world["politics"];
            var additions=new NativeWorld.NumericColumn(w,health?["solAdd"]);
            var wl=Values(h["wl"]);
            var food=Values(h["fE"]);
            double At(JToken col,int index,double fallback=0)
            {
                if (col==null || index<0) return fallback;
                if (col is JArray list) return index<list.Count ? Scalar.OptionalReal(list[index])??fallback : fallback;
                var a=w.Column(col);
                return index<a.Length ? NativeWorld.NumberAt(a, index) : fallback;
            }
            var land=Values(p["freeLand"]);var shares=Values(city["cityShare"]);var servants=Values(city["svCity"]);
            var lit=Values(p["lit"]);var slum=Values(p["slum"]);

            var nationRows=vitalNationRows??=new Dictionary<int,VitalNationRow>();
            nationRows.Clear();
            JToken reliefCol=null,socCol=null,lawCol=null,policingCol=null,housingCol=null,unrestCol=null,
                foodCol=null,mortCol=null,mortWCol=null,workCol=null,policeCol=null;
            bool workRead=false,policeRead=false;
            if(S>0)
            {
                reliefCol=nat["poorRelief"];
                socCol=world["socsec"]?["size"];
                lawCol=pol?["law"];
                policingCol=nat["policing"];
                housingCol=nat["housing"];
                unrestCol=pol?["unrest"];
                foodCol=health?["food"];
                mortCol=health?["mort"];
                mortWCol=health?["mortW"];
            }
            for(int s=0;s<S;s++)
            {
                int n=nation[s];
                if(!nationRows.TryGetValue(n,out var row))
                {
                    double step=Math.Min(3,Math.Max(0,At(reliefCol,n))),size=At(socCol,n,2);
                    double level=0;
                    if(At(lawCol,21*n+4)>0)
                    {
                        if(!workRead){workCol=world["workplace"]?["size"];workRead=true;}
                        level=Math.Max(1,Math.Min(5,At(workCol,n)));
                    }
                    double police=0;
                    if(At(policingCol,n)==3)
                    {
                        if(!policeRead){policeCol=world["security"]?["police"]?["size"];policeRead=true;}
                        police=.004*Math.Max(1,At(policeCol,n));
                    }
                    row=new VitalNationRow {
                        Slums=At(housingCol,n)==1?.1:.2,
                        Police=police,
                        Principle=NativeBlocs.Fx(w,n,"mortality"),
                        Food=At(foodCol,n)+(step==0 || size<=0?0:Math.Max(1,Math.Min(5,size))*(step==3?.03:.02)),
                        Health=At(mortCol,n),
                        Wealth=At(mortWCol,n),
                        Conditions=Math.Max(0,1-.2*level)
                    };
                    nationRows.Add(n,row);
                }
                string id=Id(s);
                states[s]=new Vital.State {
                    Land=land[s], City=PopulationInputs.Pin(pins,"cityShare",id)??shares[s], Servants=servants[s],
                    Slums=row.Slums,Police=row.Police*At(unrestCol,s),
                    Principle=row.Principle,
                    Food=row.Food,
                    Health=row.Health,Wealth=row.Wealth,Conditions=row.Conditions,
                    Born=flows[s*8],Died=flows[s*8+1]
                };
                for(int q=0;q<P;q++)
                {
                    int g=s*P+q;
                    string pid=ids[q];
                    groups[g]=new Vital.Group {
                        Lit=lit[g],Slum=slum[g],Food=PopulationInputs.Pin(pins,"fed",id,pid)??food?[g]??1,
                        Sol=PopulationInputs.Pin(pins,"sol",id,pid)??(wl?[g]>0?Math.Max(0,Math.Min(99,wl[g]+additions.At(g))):5)
                    };
                }
            }
            Exposure(states,groups);
            int hands=Array.IndexOf(ids,"hands");
            if(storage.Ages?.Length!=ages.Length)storage.Ages=new double[ages.Length];
            var next=storage.Ages;
            Array.Copy(ages,next,ages.Length);
            var prof=w.Data["populationMeta"]["prof"];
            Vital.Calculate(states,groups,next,mf/12,pw,Enumerable.Range(0,P).Select(CityType).ToArray(),
                prof.Select(row=>Scalar.Real(row["births"])).ToArray(),
                prof.Select((row,j)=>Scalar.Text(row["birthsTo"])=="hands" && hands>=0?hands:j).ToArray());
            var rates=Values(p["dRate"]);
            var columns=new NativeMigration.Transfers(w);
            for (int s=0;s<S;s++)
            {
                for (int q=0;q<P;q++)
                {
                    int g=s*P+q, a=g*3;
                    double before=ages[a]+ages[a+1]+ages[a+2];
                    rates[g]=groups[g].DeathRate;
                    if (before>0) NativeMigration.ResizeMood(w,columns,g,before,groups[g].Survivors);
                }
                flows[8*s]=states[s].Born; flows[8*s+1]=states[s].Died;
                for (int q=0;q<P;q++)
                {
                    int g=s*P+q;
                    double born=groups[g].Born;
                    NativeMigration.ResizeMood(w,columns,g,groups[g].Survivors,groups[g].Survivors+born,born);
                    int o=g*3;
                    ages[o]=next[o]; ages[o+1]=next[o+1]; ages[o+2]=next[o+2];
                }
            }
        }
    }
}
```