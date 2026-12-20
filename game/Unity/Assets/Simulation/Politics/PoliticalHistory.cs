using System;
using System.IO;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static class PoliticalHistory
    {
        public static JObject Run(JObject packet)
        {
            int states=(int)packet["states"], countries=(int)packet["countries"], jobs=(int)packet["jobs"];
            var owner=packet["owner"].ToObject<int[]>();
            var league=packet["league"].ToObject<int[]>();
            using var reader=new BinaryReader(new MemoryStream(Convert.FromBase64String((string)packet["data"])));
            using var stream=new MemoryStream();
            using var writer=new BinaryWriter(stream);
            double[] Read(int length)
            {
                var values=new double[length];
                for(int i=0;i<length;i++) values[i]=reader.ReadDouble();
                return values;
            }
            var heads=Read(states*jobs);
            var wages=Read(states*jobs);
            if((bool)packet["annual"])
            {
                var prices=Read(states*60);
                var weight=new double[countries];
                var grain=new double[countries];
                var workers=new double[countries*jobs];
                var earnings=new double[countries*jobs];
                int offset=(int)packet["pos"];
                for(int s=0;s<states;s++)
                {
                    int n=owner[s];
                    if(n<0) continue;
                    double people=0, price=0;
                    for(int p=0;p<jobs;p++)
                    {
                        int i=s*jobs+p, j=n*jobs+p;
                        people+=heads[i];
                        workers[j]+=heads[i];
                        earnings[j]+=heads[i]*wages[i];
                    }
                    if(people==0) people=1;
                    for(int k=0;k<12;k++) price+=prices[s*60+(offset+599-k)%60];
                    grain[n]+=people*price/12;
                    weight[n]+=people;
                }
                for(int n=0;n<countries;n++) writer.Write(weight[n]>0?grain[n]/weight[n]:0);
                for(int i=0;i<workers.Length;i++) writer.Write(workers[i]>0?earnings[i]/workers[i]:1);
            }
            else
            {
                int weeks=(int)packet["weeks"];
                for(int s=0;s<states;s++)
                {
                    double total=0, amount=0;
                    foreach(int p in league)
                    {
                        int i=s*jobs+p;
                        amount+=heads[i]*wages[i];
                        total+=heads[i];
                    }
                    writer.Write(total>0?amount/total:1);
                }
                var profit=new double[countries];
                var works=new double[countries];
                while(reader.BaseStream.Position<reader.BaseStream.Length)
                {
                    int n=reader.ReadInt32();
                    bool industry=reader.ReadBoolean();
                    double net=(reader.ReadDouble()-reader.ReadDouble()-reader.ReadDouble())*weeks;
                    profit[n]+=net;
                    if(industry) works[n]+=net;
                }
                foreach(double value in profit) writer.Write(value);
                foreach(double value in works) writer.Write(value);
            }
            return new JObject { ["data"]=Convert.ToBase64String(stream.ToArray()) };
        }
    }
}
