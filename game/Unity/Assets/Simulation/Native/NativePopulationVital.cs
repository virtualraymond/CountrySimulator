using System;
using System.Collections.Generic;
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

        void Exposure(Vital.State[] states,Vital.Group[] groups)
        {
            if (!t.Has("methodsteps")) return;
            var extras=new Dictionary<string,double>();
            var recipes=Recipes.Shared(t);
            foreach (JObject bd in world["buildings"])
            {
                if (IsOn(bd["closed"]) || IsOn(bd["plot"]) || bd["emp"] is not JArray emp) continue;
                string method=Scalar.Text(bd["method"]);
                if(method==null)continue;
                if(!extras.TryGetValue(method,out double extra))
                {
                    var selected=NativeMethodGates.ReadParts(t,method);
                    if(selected==null)continue;
                    extra=selected.Properties().Skip(2).Sum(field=>Scalar.OptionalReal(t.Find("methodsteps",Scalar.Text(field.Value))?["mortality"])??0);
                    extras.Add(method,extra);
                }
                int state=BuildingMetrics.StateOf(bd);
                var staff=recipes.ForBuilding(bd).Staff;
                for (int i=0;i<staff.Length && i<Employment.Count(emp);i++)
                {
                    int q=staff[i].Profession;
                    if (q<0 || !(Employment.At(emp,i)>0)) continue;
                    double risk=Risk(BuildingMetrics.KindOf(bd),ids[q]);
                    if (extra==0 && risk==0) continue;
                    double factor=extra+states[state].Conditions*risk;
                    if(factor>0)groups[state*P+q].Risk+=factor*Employment.At(emp,i);
                }
            }
        }

        void VitalRates(JObject city,double mf)
        {
            var storage=buffers;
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
            for(int s=0;s<S;s++)
            {
                int n=nation[s];
                double step=Math.Min(3,Math.Max(0,At(nat["poorRelief"],n))),size=At(world["socsec"]?["size"],n,2);
                double level=At(pol?["law"],21*n+4)>0?Math.Max(1,Math.Min(5,At(world["workplace"]?["size"],n))):0;
                double police=At(nat["policing"],n)==3?.004*Math.Max(1,At(world["security"]?["police"]?["size"],n)):0;
                string id=Id(s);
                states[s]=new Vital.State {
                    Land=land[s], City=PopulationInputs.Pin(pins,"cityShare",id)??shares[s], Servants=servants[s],
                    Slums=At(nat["housing"],n)==1?.1:.2,Police=police*At(pol?["unrest"],s),
                    Principle=NativeBlocs.Fx(w,n,"mortality"),
                    Food=At(health?["food"],n)+(step==0 || size<=0?0:Math.Max(1,Math.Min(5,size))*(step==3?.03:.02)),
                    Health=At(health?["mort"],n),Wealth=At(health?["mortW"],n),Conditions=Math.Max(0,1-.2*level),
                    Born=flows[s*8],Died=flows[s*8+1]
                };
                for(int q=0;q<P;q++)
                {
                    int g=s*P+q;
                    groups[g]=new Vital.Group {
                        Lit=lit[g],Slum=slum[g],Food=PopulationInputs.Pin(pins,"fed",id,ids[q])??food?[g]??1,
                        Sol=PopulationInputs.Pin(pins,"sol",id,ids[q])??(wl?[g]>0?Math.Max(0,Math.Min(99,wl[g]+additions.At(g))):5)
                    };
                }
            }
            Exposure(states,groups);
            int hands=Array.IndexOf(ids,"hands");
            if(storage.Ages?.Length!=ages.Length)storage.Ages=new double[ages.Length];
            var next=storage.Ages;
            Array.Copy(ages,next,ages.Length);
            if(storage.Types==null)
            {
                var prof=w.Data["populationMeta"]["prof"];
                storage.Births=prof.Select(row=>Scalar.Real(row["births"])).ToArray();
                storage.Destinations=prof.Select((row,j)=>Scalar.Text(row["birthsTo"])=="hands" && hands>=0?hands:j).ToArray();
                storage.Types=Enumerable.Range(0,P).Select(CityType).ToArray();
            }
            Vital.Calculate(states,groups,next,mf/12,pw,storage.Types,storage.Births,storage.Destinations);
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
                    for (int i=0;i<3;i++) ages[g*3+i]=next[g*3+i];
                }
            }
        }
    }
}
