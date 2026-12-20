using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static class Emigration
    {
        public static double Prospects(JToken profile,double year,double hand,double multiplier)
        {
            if(!(profile is JObject p)) return 0;
            double lo=(double)p["wRef"][0], hi=(double)p["wRef"][1];
            double wage=lo+(hi-lo)*Math.Min(1,Math.Max(0,(year-1836)/64));
            double bonus=(double?)p["land"]??0;
            if(bonus>0 && year>(double)p["landTo"])
            {
                double end=(double)p["landZero"];
                bonus=year>=end?0:bonus*(end-year)/(end-(double)p["landTo"]);
            }
            return wage*hand*multiplier+bonus*hand;
        }

        public static JObject Run(JObject packet)
        {
            int states=(int)packet["S"], jobs=(int)packet["P"], regions=(int)packet["R"], hands=(int)packet["ha"];
            double factor=(double)packet["mf"];
            var routes=(JArray)packet["routes"];
            using var reader=new BinaryReader(new MemoryStream((byte[])packet["data"],false));
            using var stream=new MemoryStream();
            using var writer=new BinaryWriter(stream);
            double[] Read(int length)
            {
                var values=new double[length];
                for(int i=0;i<length;i++) values[i]=reader.ReadDouble();
                return values;
            }
            var memories=packet["sizes"].Values<int>().Select(Read).ToArray();
            Decay(memories,factor);
            foreach(var column in memories)foreach(double value in column)writer.Write(value);
            var ports=routes.Select(r=>new Port { State=(int)r["t"],Level=(double)r["level"],
                Steam=(bool?)r["steam"]??false,Sail=r["sail"]?.ToObject<double[]>() }).ToList();
            var berths=Berths(ports,states,factor);
            foreach(double b in berths)writer.Write(b);
            var exits=new List<Departure>();
            if((bool)packet["plan"])
            {
                int count=states*jobs;
                Calculate(states,jobs,regions,hands,factor,ports,memories[0],berths,
                    Read(3*count),Read(count),Read(count),Read(count),Read(count),Read(count),Read(states),
                    Read(jobs),Read(states*ports.Count),packet["profiles"].ToArray(),(double)packet["year"],
                    (double)packet["hand"],(double)packet["limit"],exits);
            }
            if(reader.BaseStream.Position!=reader.BaseStream.Length)throw new InvalidDataException("Emigration column lengths");
            return new JObject { ["data"]=stream.ToArray(),["exits"]=new JArray(exits.Select(e=>e.Export())) };
        }

        internal sealed class Port
        {
            internal int State;
            internal double Level;
            internal bool Steam;
            internal double[] Sail;
        }

        internal sealed class Departure
        {
            internal int Source,Profession,Group,Region,Port,Nation;
            internal bool Steam;
            internal double[] Take;
            internal double Workers,Fare,Gap,Home,Pay,Cost,Chain;

            internal JObject Export()=>new JObject {
                ["kind"]="emig",["s"]=Source,["p"]=Profession,["g"]=Group,["r"]=Region,["t"]=Port,["steam"]=Steam,
                ["take"]=new JArray(Take),["xw"]=Workers,["fare"]=Fare,["n"]=Nation,["gap"]=Gap,["pHome"]=Home,
                ["pDest"]=Pay,["cost"]=Cost,["chain"]=Chain,["land"]=0
            };
        }

        static readonly int[] Periods={240,60,120,240};
        internal static void Decay(double[][] memories,double factor)
        {
            for(int i=0;i<memories.Length;i++)
            {
                var column=memories[i];
                for(int j=0;j<column.Length;j++)column[j]-=column[j]*factor/Periods[i];
            }
        }

        internal static double[] Berths(List<Port> ports,int states,double factor)
        {
            var berths=new double[states];
            foreach(var route in ports)berths[route.State]=10*route.Level*factor/12;
            return berths;
        }

        internal static void Calculate(int states,int jobs,int regions,int hands,double factor,List<Port> routes,
            double[] ties,double[] berths,double[] ages,double[] unemployment,double[] home,double[] move,
            double[] wages,double[] cash,double[] nation,double[] relative,double[] land,JToken[] profiles,
            double year,double hand,double limit,List<Departure> exits,byte[] travel=null)
        {
            double Land(int origin,int port)
            {
                if(travel==null) return land[port*states+origin];
                byte cost=travel[origin*states+routes[port].State];
                return cost==255?1e18:cost*.25;
            }
            var prospects=new double[jobs*regions];
            for(int q=0;q<jobs;q++) for(int r=0;r<regions;r++)
                prospects[q*regions+r]=Prospects(profiles[r],year,hand,hands>=0?relative[q]/relative[hands]:1);
            var demand=new double[states];
            var own=new List<int>();
            for(int s=0;s<states;s++)
            {
                own.Clear();
                for(int k=0;k<routes.Count;k++)
                    if(nation[s]==nation[routes[k].State] && Land(s,k)<limit) own.Add(k);
                if(own.Count==0) continue;
                double people=0;
                for(int i=3*s*jobs;i<3*(s+1)*jobs;i++) people+=ages[i];
                for(int p=0;p<jobs;p++)
                {
                    int g=s*jobs+p;
                    double work=ages[g*3+1], u=unemployment[g];
                    if(!(home[g]>0) || !(work>0)) continue;
                    double employed=move[g]*(1-u)*work;
                    if(hands<0 || p==hands) Plan(u*work+employed,p);
                    else { Plan(employed,p); Plan(u*work,hands); }

                    void Plan(double mobile,int q)
                    {
                        if(!(mobile>0)) return;
                        int dest=-1, port=-1;
                        double best=0, duration=0, cost=0, chain=0;
                        for(int r=0;r<regions;r++)
                        {
                            double pd=prospects[q*regions+r];
                            if(!(pd>0)) continue;
                            foreach(int k in own)
                            {
                                double sail=routes[k].Sail[r];
                                if(sail<0) continue;
                                double c=Land(s,k)+sail+39;
                                double ch=c*(1-.5*Math.Min(1,people>0?ties[s*regions+r]/(.05*people):0));
                                double gap=pd/home[g]-1-ch/52;
                                if(gap>best) { best=gap; dest=r; port=k; duration=sail; cost=c; chain=ch; }
                            }
                        }
                        if(port<0) return;
                        int t=routes[port].State;
                        double xw=Math.Min(1,.02*best*factor)*mobile, fraction=Math.Min(1,xw/work);
                        var take=new[]{fraction*ages[g*3],fraction*work,.25*fraction*ages[g*3+2]};
                        double fare=duration*wages[t*jobs+(hands>=0?hands:p)]*(12.0/52);
                        double total=take[0]+take[1]+take[2], available=Math.Max(0,cash[g]);
                        if(fare>0 && total>available/fare)
                        {
                            double scale=available/fare/total;
                            for(int j=0;j<3;j++) take[j]*=scale;
                        }
                        demand[t]+=take[0]+take[1]+take[2];
                        exits.Add(new Departure {
                            Source=s,Profession=p,Group=g,Region=dest,Port=t,Steam=routes[port].Steam,
                            Take=take,Workers=xw,Fare=fare,Nation=(int)nation[s],Gap=best,Home=home[g],
                            Pay=prospects[q*regions+dest],Cost=cost,Chain=chain
                        });
                    }
                }
            }
            foreach(var exit in exits)
            {
                int t=exit.Port;
                if(demand[t]<=berths[t])continue;
                double ratio=berths[t]/demand[t];
                for(int i=0;i<3;i++)exit.Take[i]*=ratio;
            }
        }
    }
}
