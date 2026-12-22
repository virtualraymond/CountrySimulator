using System;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed partial class NativePopulation
    {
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
                global::LedgerProfiling.Counter.Add(global::LedgerProfiling.Metric.AnnualPopulationValues, year.Length);
                year.CopyTo(Values(p["lastYear"]),0);
                Array.Clear(year,0,year.Length);
            }
            global::LedgerProfiling.Counter.Add(global::LedgerProfiling.Metric.PopulationGroups, G);
            var inputs = Inputs();
            var city = NativeMigration.City(w,reasons,scratch,inputs,mf);
            if (IsOn(switches["vital"])) VitalRates(city,mf);
            if (IsOn(switches["professions"])) NativeProfessions.Run(w,reasons,scratch,inputs,mf);
            NativeMigration.Run(w,reasons,scratch,inputs,mf);
            Totals(inputs,city,mf,date.Month==11,scratch);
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
            var result=PopulationInputs.Calculate(t,first,labour,Own(h["incomeLast"]),Scalar.OptionalReal(p["weeksAcc"])??0,
                p["pin"] as JObject,true,pw,w.Data["populationMeta"]["wageMult"].ToObject<double[]>(),
                Values(p["n"]),Values(p["city"]),Values(p["slum"]),Values(p["fedSum"]),
                Values(h["cpi"]),Values(h["budget"]),Values(h["heads"]),Values(h["incomeLast"]),
                Values(l?["wage"]),Optional("employed"),Optional("realSpend"),Optional("level"),
                labour?Values(l["vacant"]):null,labour && l["vacant"]==null?Values(l["openProd"]):null,
                labour && l["vacant"]==null?Values(l["hired"]):null,labour?Values(l["yeomanShare"]):null,
                Lodging("price"),first?nation.Select(n=>n>=0 && par!=null?par[n]:1).ToArray():null,
                plots?Values(h["onPlot"]):null,plots?Values(l["plotP0"]):null,plots?Values(l["coOwnS"]):null,
                plots?Values(l["crewPeas"]):null,plots && Values(p["n"]).Length!=G*3?Values(h["startAges"]):null,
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
                access=new double[G]; growth=new double[S];
                for (int s=0;s<S;s++)
                {
                    int n=nation[s];
                    double step=n>=0 ? law[n] : 0;
                    if (step>=3 && progress["eduLaw"]!=null) growth[s]=12*.0001;
                    if (step==2 && (size==null || size.Length!=law.Length))
                    {
                        size=law.Select((a,i)=>a>0 ? Math.Max(1,Math.Min(5,Scalar.OptionalReal(t.Find("startNations",Scalar.Text(t["nations"][i]["id"]))?["schools"])??1)) : 0).ToArray();
                        world["schools"]=new JObject { ["size"]=new JArray(size),["level"]=new JArray(size) };
                    }
                    for (int j=0;j<P;j++) access[s*P+j]=step==2 ? Math.Min(1,.005*(wealth?[s*P+j]??0)*size[n]) : rate[s];
                }
            }
            // Publish month and year after staff have been fitted, as in the packet adapter.
            var month=MonthBuffers.Size(ref buffers.Month,S*9);
            var previousYear=Values(p["year"]);
            var year=MonthBuffers.Size(ref buffers.Year,previousYear.Length);
            previousYear.CopyTo(year,0);
            PopulationTotals.Calculate(S,P,factor,Values(p["n"]),Values(inputs["realSpend"]),
                w.Column<double>(p["E"]),w.Column<double>(p["lit"]),Values(world["flows"]["pop"]),
                year,Values(city["Pr"]),Values(city["Ps"]),access,growth,w.Column<double>(h["heads"]),
                w.Column<double>(h["adults"]),w.Column<double>(p["lsExpect"]),month);
            NativeAllocation.FitStaff(w,reasons,scratch);
            month.CopyTo(w.Column<double>(p["month"]),0);
            year.CopyTo(w.Column<double>(p["year"]),0);
            foreach (var key in new[]{"fedSum","lodgAcc"})
            {
                var target=w.Column(p[key]);
                Array.Clear(target,0,target.Length);
            }
            p["weeksAcc"]=0;
        }
    }
}
