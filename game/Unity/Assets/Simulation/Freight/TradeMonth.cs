using System;
using System.IO;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static class TradeMonth
    {
        public static JObject Run(JObject packet)
        {
            int states=(int)packet["states"], cells=(int)packet["cells"];
            var flow=new double[states];
            var totals=new double[cells];
            using var source=new MemoryStream(Convert.FromBase64String((string)packet["data"]),false);
            using var input=new BinaryReader(source);
            int routes=input.ReadInt32();
            for(int i=0;i<routes;i++)
            {
                int from=input.ReadInt32(), to=input.ReadInt32();
                double amount=input.ReadDouble();
                if(!(amount>0)) continue;
                if(from>=0) flow[from]+=amount;
                if(to>=0) flow[to]+=amount;
            }
            using var bytes=new MemoryStream();
            using var output=new BinaryWriter(bytes);
            int centres=input.ReadInt32();
            for(int i=0;i<centres;i++)
            {
                int state=input.ReadInt32();
                double cap=input.ReadDouble(), needed=flow[state]/input.ReadDouble();
                double size=needed>cap?needed:needed<cap*.9?needed/.9:cap;
                output.Write(size);
                output.Write(Math.Max(1,(int)Math.Ceiling(size-1e-6)));
            }
            // The open month replaces its calendar slot before summation.
            // Keep the twelve additions in calendar order even after reload.
            while(source.Position<source.Length)
            {
                int cell=input.ReadInt32();
                totals[cell]+=input.ReadDouble();
            }
            for(int i=0;i<cells;i++) if(totals[i]!=0)
            {
                output.Write(i);
                output.Write(totals[i]);
            }
            return new JObject { ["data"]=Convert.ToBase64String(bytes.ToArray()) };
        }
    }
}
