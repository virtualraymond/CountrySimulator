using System;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static class PoliticalEffects
    {
        const int Groups=8;
        public static JObject Run(JObject packet)
        {
            int week=(int)packet["week"];
            var ruling=packet["ruling"].ToObject<int[]>();
            var clout=packet["clout"].ToObject<double[]>();
            var leaders=packet["leaders"].ToObject<int[]>();
            var moods=packet["moods"].ToObject<int[]>();
            var ranks=packet["ranks"].ToObject<int[]>();
            var stateNation=packet["nation"].ToObject<int[]>();
            var heads=packet["heads"].ToObject<double[]>();
            var unrest=packet["unrest"].ToObject<double[]>();
            var total=new double[ruling.Length];
            var trouble=new double[ruling.Length];
            for(int s=0;s<stateNation.Length;s++)
            {
                int n=stateNation[s];
                if(n<0) continue;
                total[n]+=heads[s];
                trouble[n]+=heads[s]*unrest[s];
            }
            var rows=new JArray();
            for(int n=0;n<ruling.Length;n++)
            {
                int first=n*Groups, lead=0;
                double bank=0, invest=1, tax=1, research=1, farm=1, industry=1, sales=1;
                for(int g=0;g<Groups;g++)
                {
                    int i=first+g;
                    if(clout[i]>clout[first+lead]) lead=g;
                    double strength=ranks[i]==0?.5:ranks[i]==1?1:2;
                    if(moods[i]==1)
                    {
                        if(g==0) invest*=1+.3*strength;
                        if(g==1) farm*=1+.05*strength;
                        if(g<=1) bank+=Math.Min(1,strength)/2;
                        if(g==3) industry*=1+.03*strength;
                        if(g==4) farm*=1+.04*strength;
                        if(g==5) research*=1+.08*strength;
                    }
                    else if(moods[i]<0)
                    {
                        if(g==0) invest*=1-.5*strength;
                        if(g==1) tax=1-.15*strength;
                        if(g<=1) bank-=Math.Min(1,strength)/2;
                        if(g==4) sales*=1-.1*strength;
                    }
                }
                double avg=total[n]>0?trouble[n]/total[n]:0;
                double confidence=bank*(bank>0?5:10)-Math.Min(8,.1*Math.Max(0,avg-20));
                // Mono's Max(0, -0) can keep the negative sign. The browser
                // accumulates this premium from +0 in a Float64Array.
                double premium=bank<0 ? -bank*.01 : 0;
                foreach(var mod in packet["mods"])
                {
                    if((int?)mod["nation"]!=n || (int?)mod["until"]<=week) continue;
                    if((string)mod["field"]=="investMult") invest*=(double)mod["mult"];
                    if((string)mod["field"]=="premiumAdd") premium+=(double)mod["add"];
                }
                int group=ruling[n]<0?lead:ruling[n];
                int temperament=group*2+leaders[first+group];
                rows.Add(new JArray(invest,confidence,premium,tax,research,(int)packet["boycott"][n]!=0?1.5:1,
                    farm,industry,sales,lead,group,temperament));
            }
            return new JObject { ["rows"]=rows };
        }
    }
}
