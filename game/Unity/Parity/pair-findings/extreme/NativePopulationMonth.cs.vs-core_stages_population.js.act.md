# NativePopulationMonth.cs (act)

- C# file: `Unity/Assets/Simulation/Native/NativePopulationMonth.cs`
- JavaScript reference: `core/stages/population.js`
- Model: claude-opus-5-5 (high effort); 6387 tokens in, 7857 out, about $0.18
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## Changes

This file only orchestrates the month-end work. The heavy loops live in `PopulationInputs`, `PopulationTotals`, `NativeMigration` and the other stages, and those are out of scope. The gains available here are therefore modest constant factors. No order-of-magnitude change is possible in this file without changing others.

1. **`wageMult` parsing (allocations / repeated conversion).** `ToObject<double[]>()` sets up a `JsonSerializer` and `JTokenReader` every month. A fast path now handles a `JArray` of only `Integer`/`Float` values with a direct loop. Anything else falls back to `ToObject` unchanged. Estimate: about 10–50× on this call, a few µs per month (unmeasured).
2. **Education access loop in `Totals` (hot-path restructuring).**
   - The `step==2` branch, the `wealth` null-check and `size[n]` are now worked out once per state instead of once per (state, profession) cell.
   - `progress["eduLaw"]!=null` is now looked up once, not once per state.
   - The expression keeps the same order of operations, `.005*wv*sz`.
   - Estimate: about 2–4× on the year-end loop (unmeasured).
3. **Closure allocation in `Inputs` (allocations).** The lambda that captured `par` forced a closure object to be allocated on every call, even when it was not needed. That code moved into a helper method, so the closure is only allocated in the first month. The other local functions only capture `this` or struct closures. Estimate: one heap object fewer per month (unmeasured, small).
4. **Accumulator key array (allocations).** The `new[]{"fedSum",…}` array built every month is now a `static readonly` field. Estimate: one allocation fewer per month (unmeasured, small).
5. **Duplicate `Values(p["n"])` (repeated lookups).** It was evaluated twice in the argument list and is now evaluated once, at the same point in the argument order. Estimate: one token and column lookup fewer (unmeasured, small).
6. **`size` LINQ (allocations).** The `law.Select(...).ToArray()` is now an explicit loop that computes the same values. It runs only when a school size array is rebuilt. Estimate: negligible overall (unmeasured).

## Risks

none

- The `wageMult` fast path takes only numeric tokens. It converts them with the same `Convert.ToDouble` route that the serializer uses, so values match. Null, string, nested or otherwise unusual tokens still go through `ToObject`, so their exceptions are unchanged.
- The `wageMult` array is not cached between months, in case `PopulationInputs.Calculate` mutates it.
- The `year` clone is kept, because `FitStaff` may read `p["year"]` before the copy-back.

## Optimised file

```csharp
using System;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed partial class NativePopulation
    {
        static readonly string[] AccumulatorKeys = { "fedSum", "lodgAcc", "trafficAcc", "portAcc" };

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

        static double[] ReadDoubles(JToken token)
        {
            if (token is JArray arr)
            {
                int n = arr.Count;
                bool plain = true;
                for (int i = 0; i < n; i++)
                {
                    var tt = arr[i].Type;
                    if (tt != JTokenType.Integer && tt != JTokenType.Float) { plain = false; break; }
                }
                if (plain)
                {
                    var r = new double[n];
                    for (int i = 0; i < n; i++) r[i] = Convert.ToDouble(((JValue)arr[i]).Value, System.Globalization.CultureInfo.InvariantCulture);
                    return r;
                }
            }
            return token.ToObject<double[]>();
        }

        double[] FirstPar(double[] par) => nation.Select(n=>n>=0 && par!=null?par[n]:1).ToArray();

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
            bool ownIncomeLast=Own(h["incomeLast"]);
            double weeksAcc=Scalar.OptionalReal(p["weeksAcc"])??0;
            var pin=p["pin"] as JObject;
            var wageMult=ReadDoubles(w.Data["populationMeta"]["wageMult"]);
            var nArr=Values(p["n"]);
            var result=PopulationInputs.Calculate(t,first,labour,ownIncomeLast,weeksAcc,
                pin,true,pw,wageMult,
                nArr,Values(p["city"]),Values(p["slum"]),Values(p["fedSum"]),
                Values(h["cpi"]),Values(h["budget"]),Values(h["heads"]),Values(h["incomeLast"]),
                Values(l?["wage"]),Optional("employed"),Optional("realSpend"),Optional("level"),
                labour?Values(l["vacant"]):null,labour && l["vacant"]==null?Values(l["openProd"]):null,
                labour && l["vacant"]==null?Values(l["hired"]):null,labour?Values(l["yeomanShare"]):null,
                Lodging("price"),first?FirstPar(par):null,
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
                    if (step==2 && (size==null || size.Length!=law.Length))
                    {
                        var ns=new double[law.Length];
                        for (int i=0;i<law.Length;i++)
                        {
                            double a=law[i];
                            ns[i]=a>0 ? Math.Max(1,Math.Min(5,Scalar.OptionalReal(t.Find("startNations",Scalar.Text(t["nations"][i]["id"]))?["schools"])??1)) : 0;
                        }
                        size=ns;
                        world["schools"]=new JObject { ["size"]=new JArray(size),["level"]=new JArray(size) };
                    }
                    int b=s*P;
                    if (step==2)
                    {
                        double sz=size[n];
                        if (wealth!=null)
                            for (int j=0;j<P;j++) access[b+j]=Math.Min(1,.005*wealth[b+j]*sz);
                        else
                        {
                            double v=Math.Min(1,.005*0.0*sz);
                            for (int j=0;j<P;j++) access[b+j]=v;
                        }
                    }
                    else
                    {
                        double r=rate[s];
                        for (int j=0;j<P;j++) access[b+j]=r;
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
            var keys=AccumulatorKeys;
            for (int k=0;k<keys.Length;k++)
            {
                var target=w.Column(p[keys[k]]);
                Array.Clear(target,0,target.Length);
            }
            p["weeksAcc"]=0;
        }
    }
}
```