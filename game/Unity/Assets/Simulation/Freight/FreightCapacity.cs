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

        // A block owns a contiguous range of routes. Flatten the active
        // contributions while the route and its vectors are in the worker's
        // cache. Never sum across routes here: that would change rounding.
        internal sealed class Batch
        {
            // Nonnegative indices are leg * 4 + mode. A complemented port
            // stores its denied demand in Weight and final usage in Quantity.
            internal (int Index,double Quantity,double Weight)[] Steps=Array.Empty<(int,double,double)>();
            internal int Count;
            internal bool Replay;

            internal void Pack(ref double order,double waiting,double bulk,int port,
                int[] path,int[] modes,byte[] closed,byte[] open)
            {
                // Neither a closed leg nor a denied port can affect an
                // inactive route. The caller supplies nonnegative waiting.
                if(!(order>0) && !(waiting>0))return;
                bool coast=false,denied=false;
                for(int j=0;j<modes.Length;j++)
                {
                    int mode=modes[j];
                    if(mode<=3 && order>0 && closed[path[j]]!=0)order=0;
                    if(mode==4)
                    {
                        coast=true;
                        if(open[path[j]]==0)denied=true;
                    }
                }
                double requested=(order>0?order:0)+waiting;
                if(!(requested>0))return;
                if(coast)port=-1;
                if(port>=0 && open[port]==0)denied=true;
                if(denied)order=0;
                double q=denied ? 0d+waiting : requested;
                double weight=q*bulk;
                if(double.IsInfinity(q) || double.IsNaN(weight))Replay=true;
                int end=Count+modes.Length+(port>=0?1:0);
                if(end>Steps.Length)Array.Resize(ref Steps,Math.Max(end,Math.Max(256,Steps.Length*2)));
                if(port>=0)Steps[Count++]=(~port,q,denied?requested:0);
                for(int j=0;j<modes.Length;j++)
                {
                    int m=modes[j],l=path[j];
                    if(m<=3)Steps[Count++]=(4*l+m,q,weight);
                    else if(m==4)Steps[Count++]=(~l,q,open[l]==0?requested:0);
                }
            }
        }

        internal sealed class Book
        {
            public readonly double[] Traffic, Request, Used, PortUsage, PortExcess, Share;
            internal Book(int legs,int states)
            {
                Traffic=new double[legs]; Request=new double[legs*4]; Used=new double[legs*4];
                PortUsage=new double[states]; PortExcess=new double[states];
                Share=new double[legs*4];
            }

            public Book(byte[] open,bool[] closed,bool[] legacy,double[] cap,Route[] routes,int count=-1)
                : this(closed.Length,open.Length)
            {
                Allocate(open,closed,legacy,cap,routes,count<0?routes.Length:count);
            }

            void Clear()
            {
                Array.Clear(Traffic,0,Traffic.Length);
                Array.Clear(Request,0,Request.Length);
                Array.Clear(Used,0,Used.Length);
                Array.Clear(PortUsage,0,PortUsage.Length);
                Array.Clear(PortExcess,0,PortExcess.Length);
            }

            internal void Reuse(byte[] open,bool[] closed,bool[] legacy,double[] cap,Route[] routes,int count)
            {
                Clear();
                Allocate(open,closed,legacy,cap,routes,count);
            }

            internal void Fold(Batch[] batches,int blocks,bool[] legacy,double[] cap)
            {
                Clear();
                bool replay=false;
                for(int b=0;b<blocks;b++)
                {
                    var batch=batches[b];
                    replay|=batch.Replay;
                    for(int j=0;j<batch.Count;j++)
                    {
                        ref readonly var step=ref batch.Steps[j];
                        int i=step.Index;
                        if(i<0)
                        {
                            PortUsage[~i]+=step.Quantity;
                            if(step.Weight>0)PortExcess[~i]+=step.Weight;
                            continue;
                        }
                        int m=i&3,l=i>>2;
                        if(m==0 || m==3)Traffic[l]+=step.Weight;
                        if(m==0)Used[i]+=step.Quantity;
                        else Request[i]+=m==3 && !legacy[l]?step.Weight:step.Quantity;
                    }
                }
                // With unit shares the non-road sums equal Request, and
                // road fallback adds only zero. Replay the packed sequence
                // for constrained service or exceptional arithmetic.
                for(int i=0;i<cap.Length;i++)
                {
                    Share[i]=Request[i]>cap[i]?cap[i]/Request[i]:1;
                    if(Share[i]!=1)replay=true;
                    if((i&3)!=0)Used[i]=Request[i];
                }
                if(!replay)return;
                Array.Clear(Used,0,Used.Length);
                for(int b=0;b<blocks;b++)
                {
                    var batch=batches[b];
                    for(int j=0;j<batch.Count;j++)
                    {
                        ref readonly var step=ref batch.Steps[j];
                        int i=step.Index;
                        if(i<0 || !(step.Quantity>0))continue;
                        int m=i&3;
                        if(m==0)Used[i]+=step.Quantity;
                        else
                        {
                            Used[i]+=(m==3 && !legacy[i>>2]?step.Weight:step.Quantity)*Share[i];
                            Used[i-m]+=step.Quantity*(1-Share[i]);
                        }
                    }
                }
            }

            void Allocate(byte[] open,bool[] closed,bool[] legacy,double[] cap,Route[] routes,int count)
            {
                for(int k=0;k<count;k++)
                {
                    ref var r=ref routes[k];
                    // An idle route uses no capacity, closed or not.
                    if(!(r.Order>0) && !(r.Waiting>0))continue;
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
