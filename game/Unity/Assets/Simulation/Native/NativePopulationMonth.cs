using System;
using System.IO;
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

        JObject Inputs()
        {
            var l = world["labour"];
            bool first = !IsOn(p["ref"]["set"]);
            bool Own(JToken a) => a is JObject && w.Column(a) is double[] x && x.Length==G;
            bool labour = Own(l?["wage"]), plots = labour && ids.Contains("cottagers") && h["onPlot"] != null;
            using var stream = new MemoryStream();
            using var b = new BinaryWriter(stream);
            void Push(double[] values)
            {
                b.Write(values?.Length ?? -1);
                if (values != null) foreach (double v in values) b.Write(v);
            }
            Push(pw);
            Push(w.Data["populationMeta"]["wageMult"].ToObject<double[]>());
            foreach (var key in new[]{"n","city","slum","fedSum"}) Push(Values(p[key]));
            foreach (var key in new[]{"cpi","budget","heads","incomeLast"}) Push(Values(h[key]));
            Push(Values(l?["wage"]));
            foreach (var key in new[]{"employed","realSpend","level"}) Push(Own(h[key]) ? Values(h[key]) : null);
            Push(labour ? Values(l["vacant"]) : null);
            foreach (var key in new[]{"openProd","hired"}) Push(labour && l["vacant"]==null ? Values(l[key]) : null);
            Push(labour ? Values(l["yeomanShare"]) : null);
            Push(Lodging("price"));
            var par = Values(world["nations"]["par"]);
            Push(first ? nation.Select(n => n>=0 && par!=null ? par[n] : 1).ToArray() : null);
            Push(plots ? Values(h["onPlot"]) : null);
            foreach (var key in new[]{"plotP0","coOwnS","crewPeas"}) Push(plots ? Values(l[key]) : null);
            Push(plots && Values(p["n"]).Length!=G*3 ? Values(h["startAges"]) : null);
            var lp=w.Data["labourParams"];
            int co=Scalar.Integer(lp["co"]);
            Push(plots ? new[]{Scalar.Real(lp["PW"][co]),Scalar.Real(lp["PART"][co]),Scalar.Real(lp["HPS"])} : null);
            var packet = new JObject { ["first"]=first, ["weeks"]=p["weeksAcc"], ["hasLabour"]=labour, ["ownIncome"]=Own(h["incomeLast"]),
                ["pin"]=p["pin"], ["population"]=true, ["data"]=stream.ToArray() };
            using var r = Read(PopulationInputs.Run(packet,t));
            var inputs = new JObject { ["lit"]=p["lit"], ["first"]=first };
            void Column(string key,int count)
            {
                var a = new double[count];
                for (int i=0;i<count;i++) a[i]=r.ReadDouble();
                inputs[key]=w.AddColumn(a);
            }
            foreach (var key in new[]{"wage","u","openings","fed","realSpend","realIncome","ls","level","spendWeek"}) Column(key,G);
            foreach (var key in new[]{"wfh","plotIncome","yeomanShare","rent","cpi","plotRoom"}) Column(key,S);
            var lit=Values(p["lit"]);
            for (int g=r.ReadInt32();g>=0;g=r.ReadInt32()) lit[g]=r.ReadDouble();
            if (first)
            {
                NativeWorld.Put(p["ref"],"income",r.ReadDouble());
                NativeWorld.Put(p["ref"],"handWage",r.ReadDouble());
                p["ref"]["set"]=1;
            }
            Check(r);
            return inputs;
        }

        void Totals(JObject inputs,JObject city,double factor,bool yearEnd,JObject scratch)
        {
            var progress=world["progress"];
            var rate=Values(progress?["svc"]?["schoolRate"]);
            bool educate=yearEnd && !IsOn(p["litFrozen"]) && rate?.Length==S;
            using var stream=new MemoryStream();
            using var b=new BinaryWriter(stream);
            foreach (var col in new[]{p["n"],inputs["realSpend"],p["E"],p["lit"],world["flows"]["pop"],p["year"],city["Pr"],city["Ps"]})
                foreach (double v in Values(col)) b.Write(v);
            if (educate)
            {
                var law=Values(world["nations"]["education"] ?? progress["eduLaw"]);
                var wealth=Values(h["wl"]);
                var size=Values(world["schools"]?["size"]);
                var growth=new double[S];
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
                    for (int j=0;j<P;j++) b.Write(step==2 ? Math.Min(1,.005*(wealth?[s*P+j]??0)*size[n]) : rate[s]);
                }
                foreach (double x in growth) b.Write(x);
            }
            using var r=Read(PopulationTotals.Run(new JObject { ["states"]=S,["professions"]=P,["factor"]=factor,
                ["educate"]=educate,["data"]=stream.ToArray() }));
            foreach (var col in new[]{p["E"],p["lsExpect"],p["lit"],h["heads"],h["adults"]}) Copy(r,col);
            NativeAllocation.FitStaff(w,reasons,scratch);
            Copy(r,p["month"]);
            Copy(r,p["year"]);
            Check(r);
            foreach (var key in new[]{"fedSum","lodgAcc","trafficAcc","portAcc"})
            {
                var target=w.Column(p[key]);
                Array.Clear(target,0,target.Length);
            }
            p["weeksAcc"]=0;
        }
    }
}
