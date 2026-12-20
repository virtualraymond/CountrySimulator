using System;
using System.Collections.Generic;
using System.IO;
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
            using var reader=new BinaryReader(new MemoryStream(Convert.FromBase64String((string)packet["data"]),false));
            using var stream=new MemoryStream();
            using var writer=new BinaryWriter(stream);
            double[] Read(int length)
            {
                var values=new double[length];
                for(int i=0;i<length;i++) values[i]=reader.ReadDouble();
                return values;
            }
            var periods=new[]{240,60,120,240};
            double[] ties=null;
            int column=0;
            foreach(int length in packet["sizes"].Values<int>())
            {
                var values=Read(length);
                for(int j=0;j<length;j++)
                {
                    values[j]-=values[j]*factor/periods[column];
                    writer.Write(values[j]);
                }
                if(column++==0) ties=values;
            }
            var berths=new double[states];
            foreach(var route in routes) berths[(int)route["t"]]=10*(double)route["level"]*factor/12;
            foreach(double b in berths) writer.Write(b);
            var exits=new JArray();
            if((bool)packet["plan"])
            {
                int count=states*jobs;
                var ages=Read(3*count); var unemployment=Read(count); var home=Read(count); var move=Read(count);
                var wages=Read(count); var cash=Read(count); var nation=Read(states); var relative=Read(jobs);
                var land=Read(states*routes.Count);
                var prospects=new double[jobs*regions];
                for(int q=0;q<jobs;q++) for(int r=0;r<regions;r++)
                    prospects[q*regions+r]=Prospects(packet["profiles"][r],(double)packet["year"],(double)packet["hand"],hands>=0?relative[q]/relative[hands]:1);
                var demand=new double[states];
                var own=new List<int>();
                for(int s=0;s<states;s++)
                {
                    own.Clear();
                    for(int k=0;k<routes.Count;k++)
                        if(nation[s]==nation[(int)routes[k]["t"]] && land[k*states+s]<(double)packet["limit"]) own.Add(k);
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
                                    double sail=(double)routes[k]["sail"][r];
                                    if(sail<0) continue;
                                    double c=land[k*states+s]+sail+39;
                                    double ch=c*(1-.5*Math.Min(1,people>0?ties[s*regions+r]/(.05*people):0));
                                    double gap=pd/home[g]-1-ch/52;
                                    if(gap>best) { best=gap; dest=r; port=k; duration=sail; cost=c; chain=ch; }
                                }
                            }
                            if(port<0) return;
                            int t=(int)routes[port]["t"];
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
                            exits.Add(new JObject {
                                ["kind"]="emig",["s"]=s,["p"]=p,["g"]=g,["r"]=dest,["t"]=t,["steam"]=(bool)routes[port]["steam"],
                                ["take"]=new JArray(take),["xw"]=xw,["fare"]=fare,["n"]=(int)nation[s],["gap"]=best,["pHome"]=home[g],
                                ["pDest"]=prospects[q*regions+dest],["cost"]=cost,["chain"]=chain,["land"]=0
                            });
                        }
                    }
                }
                foreach(var exit in exits)
                {
                    int t=(int)exit["t"];
                    if(demand[t]<=berths[t]) continue;
                    double ratio=berths[t]/demand[t];
                    // A JArray element assignment ignores tiny changes near zero.
                    // Replace the entire take to preserve exact scaled family sizes.
                    var take=new JArray();
                    foreach(var age in exit["take"]) take.Add((double)age*ratio);
                    exit["take"]=take;
                }
            }
            if(reader.BaseStream.Position!=reader.BaseStream.Length) throw new InvalidDataException("Emigration column lengths");
            return new JObject { ["data"]=Convert.ToBase64String(stream.ToArray()),["exits"]=exits };
        }
    }
}
