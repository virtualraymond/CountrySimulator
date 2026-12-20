using System;
using System.Collections.Generic;
using System.IO;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static class HostCapacity
    {
        const int Plot=1, Hold=2, Into=4, Mothballed=8;

        public static JObject Run(JObject packet)
        {
            int types=(int)packet["nT"], months=(int)packet["R"], states=(int)packet["states"];
            int records=(int)packet["records"], cells=states*types;
            byte[] data=Convert.FromBase64String((string)packet["data"]);
            using var input=new BinaryReader(new MemoryStream(data,false));
            using var result=new MemoryStream();
            using var output=new BinaryWriter(result);

            // Preserve the original dense state order, independent of the
            // order in which records for each host appear in the scan.
            var offset=new Dictionary<int,int>(states);
            for (int s=0;s<states;s++)
            {
                offset.Add(input.ReadInt32(),s*types);
                output.Write(s*types);
            }
            int Local(int global) => offset[global/types]+global%types;
            var live=new int[cells];
            Array.Fill(live,-1);
            var cap=new double[cells];
            var all=new double[cells];
            var moth=new double[cells];
            for (int j=0;j<records;j++)
            {
                int b=input.ReadInt32(),i=Local(input.ReadInt32()),flags=input.ReadByte();
                double capacity=input.ReadDouble(),idle=input.ReadDouble();
                if ((flags&(Plot|Into))==0 && live[i]<0) live[i]=b;
                double positive=capacity>0?capacity:0;
                double closed=(flags&Mothballed)!=0?positive:Math.Min(idle>0?idle:0,positive);
                cap[i]+=positive-closed;
                all[i]+=capacity;
                if ((flags&(Plot|Hold))==0) moth[i]+=closed;
            }

            // Only keep offsets into the input, not a second copy of the
            // host's history. Sum and divide in browser order for exact ties.
            var history=new int[cells];
            while (input.BaseStream.Position<input.BaseStream.Length)
            {
                int i=Local(input.ReadInt32());
                history[i]=(int)input.BaseStream.Position;
                input.BaseStream.Position+=months*8;
            }
            var total=new double[types];
            var ring=new double[types*months];
            for (int i=0;i<cells;i++)
            {
                if (live[i]>=0 || cap[i]!=0 || all[i]!=0 || moth[i]!=0)
                {
                    output.Write(i);
                    output.Write(live[i]);
                    output.Write(cap[i]);
                    output.Write(all[i]);
                    output.Write(moth[i]);
                }
                double k=cap[i];
                if (!(k>0)) continue;
                int t=i%types;
                total[t]+=k;
                if (history[i]==0) throw new InvalidDataException("Missing open capacity history");
                input.BaseStream.Position=history[i];
                for (int m=0;m<months;m++) ring[t*months+m]+=k*input.ReadDouble();
            }
            output.Write(-1);
            for (int t=0;t<types;t++)
            {
                if (!(total[t]>0)) continue;
                output.Write(t);
                output.Write(total[t]);
                for (int m=0;m<months;m++) output.Write(ring[t*months+m]/total[t]);
            }
            return new JObject { ["data"]=Convert.ToBase64String(result.GetBuffer(),0,(int)result.Length) };
        }
    }
}
