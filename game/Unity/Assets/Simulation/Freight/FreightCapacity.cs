using System;
using System.IO;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static class FreightCapacity
    {
        internal struct Route
        {
            public double Order, Waiting, Bulk;
            public int Port;
            public int[] Path, Modes;
            public double Quantity => (Order > 0 ? Order : 0) + Waiting;
        }

        internal sealed class Book
        {
            public readonly double[] Traffic, Request, Used, PortUsage, PortExcess, Share;
            public Book(byte[] open,bool[] closed,bool[] legacy,double[] cap,Route[] routes,int count=-1)
            {
                Traffic=new double[closed.Length]; Request=new double[cap.Length]; Used=new double[cap.Length];
                PortUsage=new double[open.Length]; PortExcess=new double[open.Length];
                Share=new double[cap.Length];
                Allocate(open,closed,legacy,cap,routes,count<0?routes.Length:count);
            }

            internal void Reuse(byte[] open,bool[] closed,bool[] legacy,double[] cap,Route[] routes,int count)
            {
                Array.Clear(Traffic,0,Traffic.Length);
                Array.Clear(Request,0,Request.Length);
                Array.Clear(Used,0,Used.Length);
                Array.Clear(PortUsage,0,PortUsage.Length);
                Array.Clear(PortExcess,0,PortExcess.Length);
                Allocate(open,closed,legacy,cap,routes,count);
            }

            void Allocate(byte[] open,bool[] closed,bool[] legacy,double[] cap,Route[] routes,int count)
            {
                for(int k=0;k<count;k++)
                {
                    ref var r=ref routes[k];
                    var modes=r.Modes; var path=r.Path;
                    for(int j=0;j<modes.Length;j++)
                    {
                        int m=modes[j],l=path[j];
                        if (m<=3 && closed[l] && r.Order>0) r.Order=0;
                        if (m==4) r.Port=-1;
                    }
                    // Existing ports have unlimited capacity. Waiting stock stays
                    // on the route even when a port closes to new orders.
                    double q=r.Quantity;
                    if (!(q>0)) continue;
                    if (r.Port>=0 && open[r.Port]==0) {PortExcess[r.Port]+=q; r.Order=0;}
                    for (int j=0;j<r.Modes.Length;j++)
                        if (modes[j]==4 && open[path[j]]==0) {PortExcess[path[j]]+=q; r.Order=0;}
                    q=r.Quantity;
                    if (r.Port>=0) PortUsage[r.Port]+=q;
                    for (int j=0;j<r.Modes.Length;j++)
                    {
                        int m=modes[j],l=path[j];
                        if (m==4) PortUsage[l]+=q;
                        if (m==0 || m==3) Traffic[l]+=q*r.Bulk;
                        if (m>0 && m<=3) Request[4*l+m]+=m==3 && !legacy[l]?q*r.Bulk:q;
                    }
                }
                for (int i=0;i<cap.Length;i++) Share[i]=Request[i]>cap[i]?cap[i]/Request[i]:1;
                for(int k=0;k<count;k++)
                {
                    ref readonly var r=ref routes[k];
                    var modes=r.Modes; var path=r.Path;
                    double q=r.Quantity;
                    if (!(q>0)) continue;
                    for (int j=0;j<r.Modes.Length;j++)
                    {
                        int m=modes[j],l=path[j];
                        if (m>3) continue;
                        int i=4*l+m;
                        if (m==0) Used[i]+=q;
                        else
                        {
                            Used[i]+=(m==3 && !legacy[l]?q*r.Bulk:q)*Share[i];
                            Used[4*l]+=q*(1-Share[i]);
                        }
                    }
                }
            }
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
            var cap = new double[4*legs];
            for (int i=0;i<legs;i++)
            {
                closed[i]=reader.ReadBoolean();
                legacy[i]=reader.ReadBoolean();
                want[i]=reader.ReadDouble();
                for (int m=1;m<=3;m++) cap[4*i+m]=reader.ReadDouble();
            }
            var routes = new Route[(int)packet["routes"]];
            for (int k=0;k<routes.Length;k++)
            {
                ref var r=ref routes[k];
                r.Order=reader.ReadDouble();
                r.Waiting=reader.ReadDouble();
                r.Bulk=reader.ReadDouble();
                r.Port=reader.ReadInt32();
                int count=reader.ReadInt32();
                if(count<0 || count>(stream.Length-stream.Position)/5) throw new InvalidDataException("Invalid freight path");
                r.Path=new int[count]; r.Modes=new int[count];
                for(int j=0;j<count;j++)
                {
                    r.Path[j]=reader.ReadInt32();
                    r.Modes[j]=reader.ReadByte();
                }
            }
            if(stream.Position!=stream.Length) throw new InvalidDataException("Invalid freight path");
            var book=new Book(open,closed,legacy,cap,routes);
            using var output=new MemoryStream();
            using var writer=new BinaryWriter(output);
            for (int i=0;i<states;i++) {writer.Write(book.PortUsage[i]);writer.Write(book.PortExcess[i]);}
            for (int l=0;l<legs;l++)
            {
                writer.Write(want[l]+.25*(book.Traffic[l]-want[l]));
                writer.Write(Math.Min(book.Request[4*l+3],cap[4*l+3]));
                writer.Write(book.Used[4*l]);
                for (int m=1;m<=3;m++)
                {
                    int i=4*l+m;
                    writer.Write(book.Used[i]);
                    writer.Write(book.Request[i]>cap[i]?book.Request[i]-cap[i]:0);
                }
            }
            foreach (var r in routes)
            {
                writer.Write(r.Order);
                for (int j=0;j<r.Modes.Length;j++)
                {
                    byte m=(byte)r.Modes[j];
                    if (m==0 || m>3) writer.Write(m);
                    else
                    {
                        double fraction=book.Share[4*r.Path[j]+m];
                        if (fraction>0) {writer.Write(m);writer.Write(fraction);}
                        else writer.Write((byte)0);
                    }
                }
            }
            return Convert.ToBase64String(output.ToArray());
        }
    }
}
