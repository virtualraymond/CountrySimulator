using System;
using System.IO;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed partial class NativePopulation
    {
        static double Risk(string type,string profession)
        {
            bool hands=profession=="hands", op=profession=="operatives", me=profession=="mechanics";
            if (!(hands || op || me)) return 0;
            return type switch
            {
                "opiump" or "orchard" or "cottonp" or "sugarp" or "tobaccop" or "teap" or "coffeep" or "silkp" or "rubberp" => hands?.05:0,
                "garment" or "furniture" or "glasshouse" or "cannery" or "toolworks" or "papermill" or "shipyard" or "brewery" or "pottery" => hands?.05:op?.02:0,
                "fishery" => hands?.05:.02,
                "coalmine" or "ironmine" or "goldmine" or "sulfurpit" or "coppermine" or "silvermine" or "timbercamp" or "derrick"
                    or "steelworks" or "machineworks" or "chemworks" or "explosives" or "electrical" or "motorworks" or "railway"
                    or "port" or "construction" or "wagonyard" => hands?.1:op?.05:.02,
                _ => 0
            };
        }

        void Exposure(BinaryWriter b)
        {
            if (!t.Has("methodsteps")) return;
            var methods=new ProductionMethods(t);
            var recipes=new Recipes(t);
            foreach (JObject bd in world["buildings"])
            {
                if (IsOn(bd["closed"]) || IsOn(bd["plot"]) || bd["emp"] is not JArray emp) continue;
                var selected=methods.Parts(Scalar.Text(bd["method"]));
                if (selected==null) continue;
                double extra=selected.Properties().Skip(2).Sum(field=>Scalar.OptionalReal(t.Find("methodsteps",Scalar.Text(field.Value))?["mortality"])??0);
                var staff=recipes.ForBuilding(bd).Staff;
                for (int i=0;i<staff.Length && i<Employment.Count(emp);i++)
                {
                    int q=staff[i].Profession;
                    if (q<0 || !(Employment.At(emp,i)>0)) continue;
                    double risk=Risk(Scalar.Text(bd["type"]),ids[q]);
                    if (extra==0 && risk==0) continue;
                    b.Write(Scalar.Integer(bd["state"])*P+q);
                    b.Write(extra); b.Write(risk); b.Write(Employment.At(emp,i));
                }
            }
        }

        void VitalRates(JObject city,double mf)
        {
            using var stream=new MemoryStream();
            using var b=new BinaryWriter(stream);
            b.Write(mf);
            var pins=p["pin"] as JObject;
            var ages=Values(p["n"]);
            var flows=Values(world["flows"]["pop"]);
            var nat=world["nations"];
            var health=world["health"];
            var pol=world["politics"];
            var wl=Values(h["wl"]);
            var food=Values(h["fE"]);
            double At(JToken col,int index,double fallback=0)
            {
                if (col==null || index<0) return fallback;
                if (col is JArray list) return index<list.Count ? Scalar.OptionalReal(list[index])??fallback : fallback;
                var a=w.Column(col);
                return index<a.Length ? NativeWorld.NumberAt(a, index) : fallback;
            }
            for (int s=0;s<S;s++)
            {
                int n=nation[s];
                b.Write(Values(p["freeLand"])[s]);
                b.Write(PopulationInputs.Pin(pins,"cityShare",Id(s))??Values(city["cityShare"])[s]);
                b.Write(Values(city["svCity"])[s]);
                b.Write(At(nat["housing"],n)==1?1.0:0);
                b.Write(At(nat["policing"],n)==3?.004*Math.Max(1,At(world["security"]?["police"]?["size"],n)):0);
                b.Write(At(pol?["unrest"],s));
                b.Write(NativeBlocs.Fx(w,n,"mortality"));
                double step=Math.Min(3,Math.Max(0,At(nat["poorRelief"],n))), size=At(world["socsec"]?["size"],n,2);
                b.Write(At(health?["food"],n)+(step==0 || size<=0 ? 0 : Math.Max(1,Math.Min(5,size))*(step==3?.03:.02)));
                b.Write(At(health?["mort"],n));
                b.Write(At(health?["mortW"],n));
                double level=At(pol?["law"],21*n+4)>0 ? Math.Max(1,Math.Min(5,At(world["workplace"]?["size"],n))) : 0;
                b.Write(Math.Max(0,1-.2*level));
                b.Write(flows[s*8]); b.Write(flows[s*8+1]);
                for (int q=0;q<P;q++)
                {
                    int g=s*P+q;
                    for (int i=0;i<3;i++) b.Write(ages[3*g+i]);
                    b.Write(Values(p["lit"])[g]); b.Write(Values(p["slum"])[g]);
                    b.Write(PopulationInputs.Pin(pins,"fed",Id(s),ids[q])??food?[g]??1);
                    b.Write(PopulationInputs.Pin(pins,"sol",Id(s),ids[q])??(wl?[g]>0 ? Math.Max(0,Math.Min(99,wl[g]+At(health?["solAdd"],g))) : 5));
                }
            }
            Exposure(b);
            int hands=Array.IndexOf(ids,"hands");
            using var r=Read(Vital.Run(new JObject {
                ["states"]=S,["pw"]=new JArray(pw),["city"]=new JArray(Enumerable.Range(0,P).Select(CityType)),
                ["births"]=new JArray(w.Data["populationMeta"]["prof"].Select(row=>Scalar.Real(row["births"]))),["to"]=new JArray(w.Data["populationMeta"]["prof"].Select((row,j)=>Scalar.Text(row["birthsTo"])=="hands" && hands>=0 ? hands : j)),
                ["data"]=stream.ToArray()
            }));
            var survivors=new double[P];
            for (int s=0;s<S;s++)
            {
                for (int q=0;q<P;q++)
                {
                    int g=s*P+q, a=g*3;
                    double before=ages[a]+ages[a+1]+ages[a+2];
                    Values(p["dRate"])[g]=r.ReadDouble();
                    survivors[q]=r.ReadDouble();
                    if (before>0) NativeMigration.ResizeMood(w,g,before,survivors[q]);
                }
                flows[8*s]=r.ReadDouble(); flows[8*s+1]=r.ReadDouble();
                for (int q=0;q<P;q++)
                {
                    int g=s*P+q;
                    double born=r.ReadDouble();
                    NativeMigration.ResizeMood(w,g,survivors[q],survivors[q]+born,born);
                    for (int i=0;i<3;i++) ages[g*3+i]=r.ReadDouble();
                }
            }
            Check(r);
        }
    }
}
