using System;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed partial class NativePopulation
    {
        int CityType(int j)
        {
            var row=w.Data["populationMeta"]["prof"][j];
            return Scalar.Text(row["city"])=="sv" ? 2 : Scalar.Integer(row["city"]);
        }

        void Epidemics(JObject city,int weeks)
        {
            int week=Scalar.Integer(world["week"]), goods=Scalar.Integer(world["dims"]["nGoods"]);
            var chol=w.Column<short>(p["cholera"]);
            var immune=w.Column<int>(p["immune"]);
            var region=Values(p["regionChol"]);
            var pressure=Values(p["pressure"]);
            var portUse=Values(p["portAcc"]);
            var quarantine=Values(world["nations"]["quarantine"]);
            var overseas=world["continent"]?["overseas"];
            var shipped=Values(overseas?["shipped"]);
            var bought=Values(overseas?["bought"]);
            var ports=new bool[S];
            if (t.Has("methods") || (Scalar.OptionalReal(t.Find("buildings","port")?["outPerJobWeek"])??40)>0)
                foreach (var bd in world["buildings"])
                    if (Scalar.Text(bd["type"])=="port" && !IsOn(bd["closed"]) && !IsOn(bd["mothballed"]) &&
                        Scalar.Real(bd["capacity"])>Math.Max(0,Scalar.OptionalReal(bd["moth"])??0)) ports[Scalar.Integer(bd["state"])]=true;
            var rng=w.Random["population"];
            double Shipment(int r,int lot)
            {
                int j=(r*goods+lot/4)*52+((week-lot%4)%52+52)%52;
                return shipped[j]+bought[j];
            }
            var levels=w.Column<double>(p["regionChol"]);
            double mean=Disease.Regions(rng,R,shipped==null?0:goods*4,r=>region[r],
                r=>Scalar.OptionalReal((w.Data["populationMeta"]["regions"][r]["prof"] as JObject)?["chol"])??0,
                Shipment,(r,v)=>levels[r]=v);
            var states=new Disease.State[S];
            var high=w.Column<byte>(p["pressHigh"]);
            var residents=Values(city["Pr"]);var slums=Values(city["Ps"]);
            int portCount=0,active=0;
            double portSum=0;
            for(int s=0;s<S;s++)
            {
                var zone=t["states"][s]["seaZone"];
                bool port=ports[s] && (zone?.Type==JTokenType.String ? !string.IsNullOrEmpty(Scalar.Text(zone)) : Scalar.OptionalInteger(zone)>=0);
                if(port){portCount++;portSum+=portUse[s];}
                if(chol[s]>0) active++;
                states[s]=new Disease.State {
                    Pressure=pressure[s],PortUse=portUse[s],Quarantine=nation[s]>=0?quarantine[nation[s]]:0,
                    Residents=residents[s],Slums=slums[s],Left=chol[s],Immune=immune[s],Port=port,Active=chol[s]>0
                };
                byte flag=(byte)(pressure[s]>70 && mean>.5?1:0);
                if (flag!=0 && high[s]==0) Alert(new JObject { ["kind"]="disease-pressure",["state"]=Id(s),["pressure"]=pressure[s],["abar"]=mean });
                high[s]=flag;
            }
            var deaths=Values(p["cholDead"]);
            var source=w.Column<sbyte>(p["cholSrc"]);
            if(active>0)
            {
                var ages=Values(p["n"]);var servant=Values(city["svCity"]);
                var types=Enumerable.Range(0,P).Select(CityType).ToArray();
                var links=new List<int>[S];
                void Link(int a,int dest)
                {
                    if(a>=0 && dest>=0 && states[a].Active) (links[a]??=new List<int>()).Add(dest);
                }
                foreach(var row in t.Rows("legs"))
                {
                    int a=t["states"].IndexOf(Scalar.Text(row["from"])),dest=t["states"].IndexOf(Scalar.Text(row["to"]));
                    Link(a,dest);Link(dest,a);
                }
                foreach(var route in TradeRows.Get(w))
                {
                    if(route.Path.Sea is not RouteUnits.Voyage sea || sea.Region.HasValue || !(route.Flow>0)) continue;
                    int a=route.Src,dest=route.Dst;
                    if(a==dest || a<0 || dest<0 || a>=S || dest>=S) continue;
                    if(states[a].Active) (states[a].Sea??=new List<int>()).Add(dest);
                    if(states[dest].Active) (states[dest].Sea??=new List<int>()).Add(a);
                }
                var flow=Values(world["flows"]["pop"]);
                for(int s=0;s<S;s++)
                {
                    var state=states[s];
                    if(!state.Active) continue;
                    state.Adjacent=links[s]?.ToArray()??Array.Empty<int>();
                    double dead=Disease.ActiveMonth(state,s,types,week,weeks,servant[s],i=>ages[i],
                        (cell,x,y,z)=>NativeMigration.TakeOut(w,cell,new[]{x,y,z}));
                    immune[s]=state.Immune;
                    flow[8*s+2]+=dead;
                    deaths[s]+=dead;
                    chol[s]=(short)state.Left;
                    if (chol[s]!=0) continue;
                    Reason(new JObject { ["kind"]="disease",["actor"]=Actor(s),["act"]="cholera_end",["amount"]=deaths[s],
                        ["because"]=new JArray(Factor("source",(int)source[s]),Factor("pressure",pressure[s])) });
                    deaths[s]=0;
                }
            }
            Disease.Spread(states,week,weeks,rng,mean,portCount,portSum,(s,src,from,share)=>{
                chol[s]=(short)states[s].Left;immune[s]=states[s].Immune;source[s]=(sbyte)src;deaths[s]=0;
                Reason(new JObject { ["kind"]="disease",["actor"]=Actor(s),["act"]="cholera",
                    ["because"]=new JArray(Factor("source",src),Factor(src==3?"from":"region",from),Factor("pressure",pressure[s]),
                        Factor("slum_share",share),new JObject { ["factor"]="cover" }) });
                Alert(new JObject { ["kind"]="cholera",["state"]=Id(s),["source"]=src,["from"]=from,["pressure"]=pressure[s],["slum_share"]=share });
            });
        }
    }
}
