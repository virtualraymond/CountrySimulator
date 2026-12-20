using System;
using System.IO;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static class PoliticalHistory
    {
        internal static (double[] Grain,double[] Earnings) Year(int[] owner,int countries,int jobs,
            double[] heads,double[] wages,double[] prices,int offset)
        {
            int states=owner.Length;
            var weight=new double[countries];
            var grain=new double[countries];
            var workers=new double[countries*jobs];
            var earnings=new double[countries*jobs];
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
            for(int n=0;n<countries;n++) grain[n]=weight[n]>0?grain[n]/weight[n]:0;
            for(int i=0;i<workers.Length;i++) earnings[i]=workers[i]>0?earnings[i]/workers[i]:1;
            return (grain,earnings);
        }

        internal static void Month(int states,int jobs,int[] league,double[] heads,double[] wages,
            double[] values,int stride,int slot)
        {
            for(int s=0;s<states;s++)
            {
                double total=0, amount=0;
                foreach(int p in league)
                {
                    int i=s*jobs+p;
                    amount+=heads[i]*wages[i];
                    total+=heads[i];
                }
                values[s*stride+slot]=total>0?amount/total:1;
            }
        }

        internal static double Profit(double revenue,double inputs,double wages,int weeks) =>
            (revenue-inputs-wages)*weeks;

        public static JObject Run(JObject packet)
        {
            int states=(int)packet["states"], countries=(int)packet["countries"], jobs=(int)packet["jobs"];
            var owner=packet["owner"].ToObject<int[]>();
            var league=packet["league"].ToObject<int[]>();
            using var reader=new BinaryReader(new MemoryStream((byte[])packet["data"]));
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
                var year=Year(owner,countries,jobs,heads,wages,prices,(int)packet["pos"]);
                foreach(double value in year.Grain) writer.Write(value);
                foreach(double value in year.Earnings) writer.Write(value);
            }
            else
            {
                int weeks=(int)packet["weeks"];
                var values=new double[states];
                Month(states,jobs,league,heads,wages,values,1,0);
                foreach(double value in values) writer.Write(value);
                var profit=new double[countries];
                var works=new double[countries];
                while(reader.BaseStream.Position<reader.BaseStream.Length)
                {
                    int n=reader.ReadInt32();
                    bool industry=reader.ReadBoolean();
                    double net=Profit(reader.ReadDouble(),reader.ReadDouble(),reader.ReadDouble(),weeks);
                    profit[n]+=net;
                    if(industry) works[n]+=net;
                }
                foreach(double value in profit) writer.Write(value);
                foreach(double value in works) writer.Write(value);
            }
            return new JObject { ["data"]=stream.ToArray() };
        }
    }
}
