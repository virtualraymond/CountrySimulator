using System;
using System.IO;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static class RouteOrders
    {
        // Freight for imported goods follows the order. At a state source
        // the goods must already be waiting and their freight funded.
        public static double Basis(bool overseasSource, double order, double waiting, double unpaid) =>
            overseasSource ? order : Math.Max(0,waiting-unpaid);

        enum Movement { None, Start, Stop, Raise, Cut }

        static Movement Note(double flow, double prior)
        {
            if (prior==0 && flow>0) return Movement.Start;
            if (prior>0 && flow==0) return Movement.Stop;
            if (prior>0 && Math.Abs(flow-prior)>=.25*prior)
                return flow>prior ? Movement.Raise : Movement.Cut;
            return Movement.None;
        }

        public static JObject Apply(JObject packet)
        {
            int count=(int)packet["count"];
            bool track=(bool)packet["trackBlocks"];
            using var source=new MemoryStream(Convert.FromBase64String((string)packet["data"]),false);
            using var input=new BinaryReader(source);
            using var target=new MemoryStream(count);
            using var output=new BinaryWriter(target);
            for (int i=0;i<count;i++)
            {
                int flags=input.ReadUInt16();
                double order=(flags&1)!=0 ? input.ReadDouble() : 0;
                double waiting=(flags&2)!=0 ? input.ReadDouble() : 0;
                double seed=(flags&4)!=0 ? input.ReadDouble() : 0;
                double share=(flags&8)!=0 ? input.ReadDouble() : 1;
                double flow=(flags&16)!=0 ? input.ReadDouble() : 0;
                double prior=(flags&32)!=0 ? input.ReadDouble() : 0;
                double paid=order*share;
                double seeded=Math.Min(paid,seed);
                double unpaid=waiting-waiting*share;
                // Do not turn a missing prior into a recorded zero. Blocking
                // and a flow movement can both be reported for one route.
                bool block=track && (flags&128)!=0 && (flags&256)==0;
                Movement act=(flags&64)!=0 ? Movement.None : Note(flow,prior);
                int result=(paid!=order?1:0)|(seeded!=0?2:0)|(unpaid!=0?4:0)|(block?8:0)|((int)act<<4);
                output.Write((byte)result);
                if (paid!=order) output.Write(paid);
                if (seeded!=0) output.Write(seeded);
                if (unpaid!=0) output.Write(unpaid);
            }
            if (source.Position!=source.Length) throw new InvalidDataException("Route orders packet length mismatch");
            return new JObject { ["data"]=Convert.ToBase64String(target.GetBuffer(),0,(int)target.Length) };
        }
    }
}
