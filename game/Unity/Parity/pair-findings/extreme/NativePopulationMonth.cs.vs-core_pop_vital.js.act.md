# NativePopulationMonth.cs (act)

- C# file: `Unity/Assets/Simulation/Native/NativePopulationMonth.cs`
- JavaScript reference: `core/pop/vital.js`
- Model: claude-opus-5-5 (high effort); 8516 tokens in, 9345 out, about $0.22
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

The file mostly passes data between other modules. Most of the cost sits in the callees (`PopulationInputs.Calculate`, `PopulationTotals.Calculate`, `VitalRates`, `NativeMigration`), which are not in this file. The safe gains here are small constant-factor ones. All speedup figures below are estimates (unmeasured).

## Changes

1. **Allocations / data layout**: `w.Data["populationMeta"]["wageMult"].ToObject<double[]>()` used to build a full Newtonsoft deserializer pass every month.
   - It is now a direct loop over the `JArray`, used only when every element is a plain `double` or `long` `JValue`.
   - Anything else falls back to `ToObject<double[]>()`.
   - For these value types the serializer gives the same results (`double` passed through, `long` converted to double).
   - Estimate: about 10–50× faster for that conversion; a few µs per month (unmeasured).
2. **Allocations**: `nation.Select(n => …).ToArray()` allocated a closure, a delegate and an iterator, and grew a buffer of unknown size.
   - It is now a loop that fills an exactly sized array.
   - Overloads for `int[]` and `IReadOnlyList<int>` keep it compiling whatever the field type is.
   - Estimate: about 3–5× for that expression (unmeasured).
3. **Allocations**: `law.Select((a,i) => …).ToArray()` in the school-size rebuild is now a plain indexed loop.
   - `t.Find` is called in the same index order.
   - Estimate: about 2–3× for that path, which runs rarely (unmeasured).
4. **Hot-path restructuring**: in the education access loop:
   - `progress["eduLaw"] != null` is checked once instead of per state.
   - The `step==2` branch and the `wealth` null check are taken out of the inner per-profession loop.
   - The arithmetic is unchanged: `Math.Min(1, (.005*w)*size[n])`, and `0` is still used when wealth is missing, so NaN and Inf behave as before.
   - Estimate: about 1.5–2× for that loop, only at year end (unmeasured).
5. **Repeated work**: `Values(p["n"])` used to be evaluated twice in the `Calculate` call.
   - It is now captured inline at its original argument position, so evaluation order is unchanged, and its length is reused later.
   - Estimate: negligible to about 1.1× for the argument setup (unmeasured).
6. **Allocations**: the `new[]{"fedSum","lodgAcc","trafficAcc","portAcc"}` array created per call is now a `static readonly` array.
   - Estimate: negligible (unmeasured).

## Risks

- **Change 1**: for the type mix it accepts, the fast path gives values identical to `ToObject<double[]>()`. Any other token shape (null elements, strings, decimals, a non-array) goes through the original call, so errors and values are unchanged.
- **Change 5**: this assumes `Values(token)` is deterministic within one call, i.e. it returns the same array, or at least an array of the same length. If `Values` had observable side effects on a second call, those no longer happen. Nothing in this file suggests it does.
- **Larger gains need other files, so they were left out**:
  - Caching `wageMult` and `Weights(lp)` across months needs a guarantee that `w.Data` is immutable and that `PopulationInputs` does not mutate its inputs.
  - Replacing the per-month `w.AddColumn` JObject registration with typed fields needs `NativeWorld` and its consumers to change.
  - The real hot loops (births, deaths and ageing in `vital.js`, i.e. `VitalRates`/`Epidemics`, plus `PopulationTotals`) live in other files.

## Optimised file

```csharp
using System;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed partial class NativePopulation
    {
        static readonly string[] AccKeys = {"fedSum","lodgAcc","trafficAcc","portAcc"};

        public static void Run(NativeWorld w, JArray reasons, JObject scratch)
        {
            if (IsOn(w.State["pop"]?["on"])) new NativePopulation(w,reasons).Month(scratch);
        }

        void Month(JObject scratch)
        {
            var date = new GameDate(Scalar.Integer(world["week"]));
            var switches = p["switch"];
            int weeks = date.Month % 3 == 2 ? 5 : 4;
            double mf = weeks * 12.0 / 52;
            if (date.Month == 0)
            {
                var year = Values(p["year"]);
                year.CopyTo(Values(p["lastYear"]),0);
                Array.Clear(year,0,year.Length);
            }
            var inputs = Inputs();
            var city = NativeMigration.City(w,reasons,scratch,inputs,mf);
            if (IsOn(switches["epidemics"])) Epidemics(city,weeks);
            if (IsOn(switches["vital"])) VitalRates(city,mf);
            if (IsOn(switches["professions"])) NativeProfessions.Run(w,reasons,scratch,inputs,mf);
            NativeMigration.Run(w,reasons,scratch,inputs,mf);
            Totals(inputs,city,mf,date.Month==11,scratch);
        }

        // Same values as token.ToObject<double[]>() for arrays of plain double/long values; anything else uses ToObject.
        static double[] ToDoubles(JToken token)
        {
            if (token is JArray a)
            {
                int count = a.Count;
                var r = new double[count];
                for (int i = 0; i < count; i++)
                {
                    if (a[i] is JValue v)
                    {
                        object o = v.Value;
                        if (o is double d) { r[i] = d; continue; }
                        if (o is long l) { r[i] = l; continue; }
                    }
                    return token.ToObject<double[]>();
                }
                return r;
            }
            return token.ToObject<double[]>();
        }

        static double[] ParOf(int[] nation, double[] par)
        {
            var r = new double[nation.Length];
            if (par != null)
                for (int i = 0; i < r.Length; i++) { int n = nation[i]; r[i] = n >= 0 ? par[n] : 1; }
            else
                for (int i = 0; i < r.Length; i++) r[i] = 1;
            return r;
        }

        static double[] ParOf(IReadOnlyList<int> nation, double[] par)
        {
            int count = nation.Count;
            var r = new double[count];
            for (int i = 0; i < count; i++) { int n = nation[i]; r[i] = n >= 0 && par != null ? par[n] : 1; }
            return r;
        }

        JObject Inputs()
        {
            var l = world["labour"];
            bool first = !IsOn(p["ref"]["set"]);
            bool Own(JToken a) => a is JObject && w.Column(a) is double[] x && x.Length==G;
            bool labour = Own(l?["wage"]), plots = labour && ids.Contains("cottagers") && h["onPlot"] != null;
            var par=Values(world["nations"]["par"]);
            var lp=w.Data["labourParams"];
            var weights=plots?NativeLabour.Weights(lp):null;
            int co=Scalar.Integer(lp["co"]);
            double[] Optional(string key)=>Own(h[key])?Values(h[key]):null;
            double[] nArr;
            bool noVacant = labour && l["vacant"]==null;
            var result=PopulationInputs.Calculate(t,first,labour,Own(h["incomeLast"]),Scalar.OptionalReal(p["weeksAcc"])??0,
                p["pin"] as JObject,true,pw,ToDoubles(w.Data["populationMeta"]["wageMult"]),
                nArr=Values(p["n"]),Values(p["city"]),Values(p["slum"]),Values(p["fedSum"]),
                Values(h["cpi"]),Values(h["budget"]),Values(h["heads"]),Values(h["incomeLast"]),
                Values(l?["wage"]),Optional("employed"),Optional("realSpend"),Optional("level"),
                labour?Values(l["vacant"]):null,noVacant?Values(l["openProd"]):null,
                noVacant?Values(l["hired"]):null,labour?Values(l["yeomanShare"]):null,
                Lodging("price"),first?ParOf(nation,par):null,
                plots?Values(h["onPlot"]):null,plots?Values(l["plotP0"]):null,plots?Values(l["coOwnS"]):null,
                plots?Values(l["crewPeas"]):null,plots && nArr.Length!=G*3?Values(h["startAges"]):null,
                plots?new[]{weights.Weight[co],weights.Participation[co],weights.HouseholdSize}:null,w.Demography?.Inputs);
            if(w.Demography!=null)w.Demography.Inputs=result;
            var inputs=new JObject { ["lit"]=p["lit"], ["first"]=first };
            void Column(string key,double[] values)=>inputs[key]=w.AddColumn(values);
            Column("wage",result.Wage); Column("u",result.U); Column("openings",result.Openings);
            Column("fed",result.Fed); Column("realSpend",result.RealSpend); Column("realIncome",result.RealIncome);
            Column("ls",result.Ls); Column("level",result.Levels); Column("spendWeek",result.SpendWeek);
            Column("wfh",result.Hands); Column("plotIncome",result.PlotIncome); Column("yeomanShare",result.Yeoman);
            Column("rent",result.Rents); Column("cpi",result.Cpi); Column("plotRoom",result.Room);
            var lit=Values(p["lit"]);
            foreach(var item in result.Literacy)lit[item.group]=item.value;
            if(first)
            {
                NativeWorld.Put(p["ref"],"income",result.Income);
                NativeWorld.Put(p["ref"],"handWage",result.HandWage);
                p["ref"]["set"]=1;
            }
            return inputs;
        }

        void Totals(JObject inputs,JObject city,double factor,bool yearEnd,JObject scratch)
        {
            var progress=world["progress"];
            var rate=Values(progress?["svc"]?["schoolRate"]);
            bool educate=yearEnd && !IsOn(p["litFrozen"]) && rate?.Length==S;
            double[] access=null,growth=null;
            if (educate)
            {
                var law=Values(world["nations"]["education"] ?? progress["eduLaw"]);
                var wealth=Values(h["wl"]);
                var size=Values(world["schools"]?["size"]);
                bool hasEduLaw=progress["eduLaw"]!=null;
                access=new double[G]; growth=new double[S];
                for (int s=0;s<S;s++)
                {
                    int n=nation[s];
                    double step=n>=0 ? law[n] : 0;
                    if (step>=3 && hasEduLaw) growth[s]=12*.0001;
                    int baseIdx=s*P;
                    if (step==2)
                    {
                        if (size==null || size.Length!=law.Length)
                        {
                            var fresh=new double[law.Length];
                            for (int i=0;i<fresh.Length;i++)
                                fresh[i]=law[i]>0 ? Math.Max(1,Math.Min(5,Scalar.OptionalReal(t.Find("startNations",Scalar.Text(t["nations"][i]["id"]))?["schools"])??1)) : 0;
                            size=fresh;
                            world["schools"]=new JObject { ["size"]=new JArray(size),["level"]=new JArray(size) };
                        }
                        double sz=size[n];
                        if (wealth!=null)
                            for (int j=0;j<P;j++) access[baseIdx+j]=Math.Min(1,.005*wealth[baseIdx+j]*sz);
                        else
                        {
                            double v=Math.Min(1,.005*0.0*sz);
                            for (int j=0;j<P;j++) access[baseIdx+j]=v;
                        }
                    }
                    else
                    {
                        double r=rate[s];
                        for (int j=0;j<P;j++) access[baseIdx+j]=r;
                    }
                }
            }
            // Publish month and year after staff have been fitted, as in the packet adapter.
            var month=new double[S*9];
            var year=(double[])Values(p["year"]).Clone();
            PopulationTotals.Calculate(S,P,factor,Values(p["n"]),Values(inputs["realSpend"]),
                w.Column<double>(p["E"]),w.Column<double>(p["lit"]),Values(world["flows"]["pop"]),
                year,Values(city["Pr"]),Values(city["Ps"]),access,growth,w.Column<double>(h["heads"]),
                w.Column<double>(h["adults"]),w.Column<double>(p["lsExpect"]),month);
            NativeAllocation.FitStaff(w,reasons,scratch);
            month.CopyTo(w.Column<double>(p["month"]),0);
            year.CopyTo(w.Column<double>(p["year"]),0);
            for (int k=0;k<AccKeys.Length;k++)
            {
                var target=w.Column(p[AccKeys[k]]);
                Array.Clear(target,0,target.Length);
            }
            p["weeksAcc"]=0;
        }
    }
}
```