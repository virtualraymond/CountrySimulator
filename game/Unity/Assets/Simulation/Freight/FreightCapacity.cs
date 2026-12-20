using System;
using System.IO;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static class FreightCapacity
    {
        struct Route
        {
            public double Order, Waiting, Bulk;
            public int Start, End, Port;
            public double Quantity => (Order > 0 ? Order : 0) + Waiting;
        }

        public static string Allocate(JObject packet)
        {
            int states = (int)packet["states"], legs = (int)packet["legs"];
            var input = Convert.FromBase64String((string)packet["data"]);
            using var stream = new MemoryStream(input,false);
            using var reader = new BinaryReader(stream);
            var open = reader.ReadBytes(states);
            var closed = new bool[legs];
            var legacy = new bool[legs];
            var want = new double[legs];
            var traffic = new double[legs];
            var cap = new double[4*legs];
            var request = new double[cap.Length];
            var used = new double[cap.Length];
            var portUsage = new double[states];
            var portExcess = new double[states];
            for (int i=0;i<legs;i++)
            {
                closed[i]=reader.ReadBoolean();
                legacy[i]=reader.ReadBoolean();
                want[i]=reader.ReadDouble();
                for (int m=1;m<=3;m++) cap[4*i+m]=reader.ReadDouble();
            }
            var routes = new Route[(int)packet["routes"]];
            int steps=(input.Length-(int)stream.Position-32*routes.Length)/5;
            var path = new int[steps];
            var modes = new byte[steps];
            int cursor=0;
            for (int k=0;k<routes.Length;k++)
            {
                ref var r=ref routes[k];
                r.Order=reader.ReadDouble();
                r.Waiting=reader.ReadDouble();
                r.Bulk=reader.ReadDouble();
                r.Port=reader.ReadInt32();
                r.Start=cursor;
                r.End=cursor+reader.ReadInt32();
                while (cursor<r.End)
                {
                    int l=path[cursor]=reader.ReadInt32();
                    int m=modes[cursor++]=reader.ReadByte();
                    if (m<=3 && closed[l] && r.Order>0) r.Order=0;
                    if (m==4) r.Port=-1;
                }
                // Existing ports have unlimited capacity. Waiting stock stays
                // on the route even when a port closes to new orders.
                double q=r.Quantity;
                if (!(q>0)) continue;
                if (r.Port>=0 && open[r.Port]==0) {portExcess[r.Port]+=q; r.Order=0;}
                for (int j=r.Start;j<r.End;j++)
                    if (modes[j]==4 && open[path[j]]==0) {portExcess[path[j]]+=q; r.Order=0;}
                q=r.Quantity;
                if (r.Port>=0) portUsage[r.Port]+=q;
                for (int j=r.Start;j<r.End;j++)
                {
                    int m=modes[j],l=path[j];
                    if (m==4) portUsage[l]+=q;
                    if (m==0 || m==3) traffic[l]+=q*r.Bulk;
                    if (m>0 && m<=3) request[4*l+m]+=m==3 && !legacy[l]?q*r.Bulk:q;
                }
            }
            if (cursor!=steps || stream.Position!=stream.Length) throw new InvalidDataException("Invalid freight path");
            using var output=new MemoryStream();
            using var writer=new BinaryWriter(output);
            for (int i=0;i<states;i++) {writer.Write(portUsage[i]);writer.Write(portExcess[i]);}
            var share=new double[cap.Length];
            for (int i=0;i<cap.Length;i++) share[i]=request[i]>cap[i]?cap[i]/request[i]:1;
            foreach (var r in routes)
            {
                double q=r.Quantity;
                if (!(q>0)) continue;
                for (int j=r.Start;j<r.End;j++)
                {
                    int m=modes[j],l=path[j];
                    if (m>3) continue;
                    int i=4*l+m;
                    if (m==0) used[i]+=q;
                    else
                    {
                        used[i]+=(m==3 && !legacy[l]?q*r.Bulk:q)*share[i];
                        used[4*l]+=q*(1-share[i]);
                    }
                }
            }
            for (int l=0;l<legs;l++)
            {
                writer.Write(want[l]+.25*(traffic[l]-want[l]));
                writer.Write(Math.Min(request[4*l+3],cap[4*l+3]));
                writer.Write(used[4*l]);
                for (int m=1;m<=3;m++)
                {
                    int i=4*l+m;
                    writer.Write(used[i]);
                    writer.Write(request[i]>cap[i]?request[i]-cap[i]:0);
                }
            }
            foreach (var r in routes)
            {
                writer.Write(r.Order);
                for (int j=r.Start;j<r.End;j++)
                {
                    byte m=modes[j];
                    if (m==0 || m>3) writer.Write(m);
                    else
                    {
                        double fraction=share[4*path[j]+m];
                        if (fraction>0) {writer.Write(m);writer.Write(fraction);}
                        else writer.Write((byte)0);
                    }
                }
            }
            return Convert.ToBase64String(output.ToArray());
        }
    }
}
