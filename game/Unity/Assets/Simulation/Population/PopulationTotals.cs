using System;
using System.IO;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static class PopulationTotals
    {
        internal static void Calculate(int states,int groups,double factor,double[] ages,double[] spend,
            double[] memory,double[] literacy,double[] flows,double[] year,double[] residents,double[] slums,
            double[] access,double[] growth,double[] heads,double[] adults,double[] expectation,double[] month)
        {
            bool educate=access!=null;
            Array.Clear(adults,0,adults.Length);
            Array.Clear(expectation,0,expectation.Length);
            for(int s=0;s<states;s++)
            {
                for(int p=0;p<groups;p++)
                {
                    int g=s*groups+p, a=3*g;
                    heads[g]=ages[a]+ages[a+1]+ages[a+2];
                    adults[s]+=ages[a+1]+ages[a+2];
                    if(heads[g]>0)
                    {
                        double real=spend[g];
                        if(memory[g]>0) memory[g]+=(real-memory[g])*factor/60;
                        else memory[g]=real;
                        double value=memory[g]>0?4*(real-memory[g])/memory[g]:0;
                        expectation[g]=Math.Max(-2,Math.Min(2,value));
                    }
                    if(educate) literacy[g]=Math.Min(1,Math.Max(0,literacy[g]+.05*(access[g]-literacy[g])+growth[s]));
                }
                for(int c=0;c<8;c++)
                {
                    int i=8*s+c;
                    month[9*s+c]=flows[i];
                    year[i]+=flows[i];
                }
                month[9*s+8]=residents[s]>0?slums[s]/residents[s]:0;
            }
        }

        public static JObject Run(JObject packet)
        {
            int states=(int)packet["states"], groups=(int)packet["professions"], count=states*groups;
            double factor=(double)packet["factor"];
            using var input=new BinaryReader(new MemoryStream((byte[])packet["data"],false));
            double[] Read(int length)
            {
                var values=new double[length];
                for(int i=0;i<length;i++) values[i]=input.ReadDouble();
                return values;
            }
            var ages=Read(count*3);
            var spend=Read(count);
            var memory=Read(count);
            var literacy=Read(count);
            var flows=Read(states*8);
            var year=Read(states*8);
            var residents=Read(states);
            var slums=Read(states);
            bool educate=(bool)packet["educate"];
            var access=educate?Read(count):null;
            var growth=educate?Read(states):null;
            if(input.BaseStream.Position!=input.BaseStream.Length) throw new InvalidDataException("Population column lengths");
            var heads=new double[count];
            var adults=new double[states];
            var expectation=new double[count];
            var month=new double[states*9];
            Calculate(states,groups,factor,ages,spend,memory,literacy,flows,year,residents,slums,
                access,growth,heads,adults,expectation,month);
            using var stream=new MemoryStream();
            using var output=new BinaryWriter(stream);
            foreach(var column in new[]{memory,expectation,literacy,heads,adults,month,year})
                foreach(double value in column) output.Write(value);
            return new JObject { ["data"]=stream.ToArray() };
        }
    }
}
