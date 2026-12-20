using System;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static class GroupLeaders
    {
        const int Mill=0,Squire=1,League=3,Grange=4;
        public static JObject Run(JObject packet)
        {
            var rng=new RandomStreams.Stream(packet["rng"].Values<uint>().ToArray());
            var settings=packet["leader"];
            int week=(int)packet["week"], groups=(int)packet["groups"];
            bool first=(bool)packet["first"];
            var seats=new JArray();
            var rules=new JArray();
            var nations=(JArray)packet["nations"];
            var laws=packet["laws"];
            for(int n=0;n<nations.Count;n++)
            {
                var row=nations[n];
                int low=(int)row["low"],high=(int)row["high"];
                if(!first)
                {
                    void Rule(int group,string name,bool on,params int[] scores)
                    {
                        var values=on?scores:name=="PUBLIC_SPENDING"?new[]{1,1}:Array.Empty<int>();
                        rules.Add(new JArray(n,group,(int)laws[name],on,new JArray(values)));
                        if(name=="TARIFF"&&group==Mill)
                        {
                            low=on?values[0]:(int)row["low"];
                            high=on?values[2]:(int)row["high"];
                        }
                    }
                    double jobs=(double)row["jobless"];
                    bool exporter=(double)row["grainOut"]>(double)row["grainIn"];
                    double revenue=(double)row["revenue"];
                    int above=nations.Count(a=>(int)a["tech"]>(int)row["tech"]);
                    int rank=above<nations.Count/3.0?0:above>=2*nations.Count/3.0?2:1;
                    Rule(Mill,"TARIFF",(double)row["worksOut"]>(double)row["worksIn"]&&(double)row["worksOut"]>0,2,0,-1);
                    Rule(Mill,"PATENTS",(bool)packet["tech"]&&rank!=1,rank==0?new[]{127,127,2}:new[]{1,127,-1});
                    Rule(Squire,"TARIFF",exporter,2,0,-1);
                    Rule(Squire,"IMMIGRATION",(bool)row["arable"],127,127,1);
                    Rule(Mill,"MONETARY_STANDARD",(double)row["owe"]>(double)row["own"],127,1,1);
                    Rule(Mill,"PUBLIC_SPENDING",revenue>0&&(double)row["service"]>.15*revenue,2,127,-2);
                    Rule(League,"ECONOMIC_SYSTEM",(double)row["clout"]>=.4&&(bool)row["open"],127,127,127,2);
                    Rule(League,"TARIFF",jobs>.1&&(double)row["imports"]>0,-1,127,1);
                    Rule(League,"IMMIGRATION",jobs<.04,127,1,-1);
                    Rule(League,"FACTORY_SMOKE",(double)row["mortality"]>30,127,127,1);
                    Rule(Grange,"TARIFF",exporter,2,0,-1);
                    Rule(Grange,"IMMIGRATION",(int)row["land"]==3,127,127,2);
                }
                for(int g=0;g<groups;g++)
                {
                    int old=(int)row["types"][g],retirement=(int)row["retire"][g];
                    if(!first&&week<retirement)continue;
                    int fit=0;
                    if(!first)
                    {
                        var grain=row["grain"];
                        fit=g switch {
                            Mill=>high>low?0:1,
                            Squire=>(double)row["ratio"]>1?1:0,
                            League=>(int)row["combination"]==0||(double)row["jobless"]>.10?1:0,
                            Grange=>(int)row["years"]>=4&&(double)grain[0]<(double)grain[1]&&
                                (double)grain[1]<(double)grain[2]&&(double)grain[2]<(double)grain[3]?0:1,
                            _=>(int)row["press"]==3?0:1
                        };
                    }
                    double draw=rng.Next();
                    int years=(int)settings["RETIRE_MIN"]+rng.Int((int)settings["RETIRE_SPAN"]);
                    int next=first?(old==(int)settings["UNSET"]?(draw<.5?0:1):old)
                        :(draw<(double)settings["FIT"]?fit:1-fit);
                    seats.Add(new JArray(n,g,next,first&&retirement>=0?retirement:week+52*years,fit));
                }
            }
            return new JObject { ["rules"]=rules,["seats"]=seats,["rng"]=new JArray(rng.Capture()) };
        }
    }
}
