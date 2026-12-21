using System;
using System.IO;
using System.Collections.Generic;
using System.Runtime.CompilerServices;
using Ledger.Simulation.Markets;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static class ImportNeeds
    {
        static readonly ConditionalWeakTable<GameTables,double[]> Covers=new ConditionalWeakTable<GameTables,double[]>();
        static double[] ReadCover(GameTables tables)
        {
            var values=new double[tables["goods"].Count];
            for (int g=0;g<values.Length;g++)
            {
                var row=tables["goods"][g];
                values[g]=PriceCurve.ForGood((string)row["id"],(string)row["spoil"],
                    (double?)row["spoilWeek"]??0,(double?)row["cover"]??0).Cover;
            }
            return values;
        }

        internal struct Route
        {
            internal int Src, Dst, Lag, Next;
            internal double Base, Previous, Landed, Weight, Share, Anchor, First;
            internal bool Done, Seed;
        }

        internal struct Cell
        {
            internal int Index, Idle, Head;
            internal bool Maker;
            internal double Original, Spare, Need, Local, Pipe, Wanted;
            internal double Seed => Math.Min(Need,Math.Max(0,Local));
        }

        public static JObject Plan(JObject packet,GameTables tables)
        {
            int plan=(int)packet["plan"], count=plan+(int)packet["solo"];
            var cover=Covers.GetValue(tables,ReadCover);
            var routes=new Route[(int)packet["count"]];
            var cells=new Cell[(int)packet["cells"]];
            var order=new int[plan];
            var dense=new int[count];
            using var source=new MemoryStream(Convert.FromBase64String((string)packet["data"]),false);
            using var input=new BinaryReader(source);
            for (int i=0;i<plan;i++) order[i]=input.ReadInt32();
            bool domestic=false;
            for (int i=0;i<count;i++)
            {
                int k=dense[i]=input.ReadInt32();
                ref Route r=ref routes[k];
                r.Src=input.ReadInt32();
                r.Dst=input.ReadInt32();
                int flags=input.ReadByte();
                if ((flags&1)!=0) r.Base=input.ReadDouble();
                if ((flags&2)!=0) r.Previous=input.ReadDouble();
                if (r.Dst<0) continue;
                r.Landed=input.ReadDouble();
                r.Lag=input.ReadInt32();
                domestic=true;
            }
            for (int i=0;i<cells.Length;i++)
            {
                ref Cell c=ref cells[i];
                c.Index=input.ReadInt32();
                c.Head=-1;
                int flags=input.ReadByte();
                c.Maker=(flags&2)!=0;
                c.Spare=c.Original=input.ReadDouble();
                if ((flags&1)==0) continue;
                double gap=input.ReadDouble(), flow=input.ReadDouble(), shelf=input.ReadDouble();
                c.Need=gap-Math.Max(0,shelf-cover[c.Index%cover.Length]*flow)/8;
                c.Local=input.ReadDouble()-input.ReadDouble();
                c.Pipe=input.ReadDouble();
            }
            if (source.Position!=source.Length) throw new InvalidDataException("Import packet length mismatch");
            if (!domestic) return new JObject { ["data"]="", ["spare"]=0 };

            Allocate(routes,cells,order,dense);
            using var bytes=new MemoryStream();
            using var output=new BinaryWriter(bytes);
            int changes=0;
            foreach (var c in cells)
            {
                if (c.Spare==c.Original) continue;
                output.Write(c.Index);
                output.Write(c.Spare);
                changes++;
            }
            foreach (int k in dense)
            {
                ref Route r=ref routes[k];
                if (r.Dst<0) continue;
                double extra=cells[r.Dst].Pipe-cells[r.Dst].Wanted;
                int flags=(r.Anchor!=r.Base?1:0)|(extra!=0?2:0)|(r.Seed?4:0);
                if (flags==0) continue;
                output.Write(k);
                output.Write((byte)flags);
                if (r.Anchor!=r.Base) output.Write(r.Anchor);
                if (extra!=0) output.Write(extra);
                if (r.Seed) output.Write(r.First);
            }
            return new JObject { ["data"]=Convert.ToBase64String(bytes.GetBuffer(),0,(int)bytes.Length), ["spare"]=changes };
        }

        internal static double[] Cover(GameTables tables) => Covers.GetValue(tables,ReadCover);

        internal static void Allocate(Route[] routes,Cell[] cells,int[] order,int[] dense,int plan=-1,int count=-1,
            int[] starts=null,int goods=0)
        {
            if(plan<0)plan=order.Length;
            if(count<0)count=dense.Length;
            double Spare(int s) => s<0 ? double.PositiveInfinity : cells[s].Spare;
            void Take(int s,double quantity)
            {
                if (s>=0) cells[s].Spare=Math.Max(0,cells[s].Spare-quantity);
            }
            // Guarantees and blocked routes take their base before open bidding.
            for (int i=plan;i<count;i++)
            {
                ref Route r=ref routes[dense[i]];
                if (r.Dst>=0) cells[r.Dst].Need-=r.Base;
                Take(r.Src,r.Base);
            }
            for (int i=0;i<cells.Length;i++) cells[i].Need=Math.Max(0,cells[i].Need);

            // Native callers supply matching good boundaries in both the
            // ranked and stable arrays. A cell belongs to just one good, so
            // every floating-point reduction keeps its prior order.
            if(starts==null || plan<4096 || Environment.ProcessorCount<4)Open(0,plan);
            else System.Threading.Tasks.Parallel.For(0,goods,
                new System.Threading.Tasks.ParallelOptions { MaxDegreeOfParallelism=16 },
                g=>Open(starts[g],starts[g+1]));
            for(int i=plan;i<count;i++)Finish(dense[i],false);

            void Open(int begin,int end)
            {
                // Link each destination's candidates in booking order. A tier must
                // measure all weights before any member consumes its source's spare.
                for (int i=end-1;i>=begin;i--)
                {
                    int k=order[i];
                    ref Route r=ref routes[k];
                    if (r.Dst<0) continue;
                    r.Next=cells[r.Dst].Head;
                    cells[r.Dst].Head=k;
                }
                List<int> tier=null;
                for(int pos=begin;pos<end;pos++)
                {
                    int k=order[pos];
                    ref Route r=ref routes[k];
                    if (r.Done) continue;
                    if (r.Dst<0) { Take(r.Src,r.Base); continue; }
                    ref Cell c=ref cells[r.Dst];
                    if (c.Need==0) continue;
                    tier??=new List<int>();
                    tier.Clear();
                    double limit=r.Landed*1.03, sum=0;
                    for (int q=k;q>=0;q=routes[q].Next)
                    {
                        ref Route candidate=ref routes[q];
                        if (candidate.Done || (q!=k && !(candidate.Landed<=limit))) continue;
                        candidate.Done=true;
                        candidate.Weight=Math.Min(Spare(candidate.Src),c.Need);
                        sum+=candidate.Weight;
                        tier.Add(q);
                    }
                    if (!(sum>0)) continue;
                    double total=Math.Min(c.Need,sum);
                    foreach (int q in tier)
                    {
                        ref Route candidate=ref routes[q];
                        candidate.Share=total*candidate.Weight/sum;
                        Take(candidate.Src,candidate.Share);
                    }
                    c.Need-=total;
                }

                // Only local buyers may seed a first exporter. Count eligible
                // sources before sharing their destination's residual need.
                for (int i=begin;i<end;i++)
                {
                    ref Route r=ref routes[dense[i]];
                    if (r.Dst<0 || r.Src<0 || r.Share>0 || Spare(r.Src)>0 ||
                        !cells[r.Src].Maker || !(cells[r.Dst].Seed>0)) continue;
                    r.Seed=true;
                    cells[r.Dst].Idle++;
                }
                for(int i=begin;i<end;i++)Finish(dense[i],true);
            }
            void Finish(int k,bool open)
            {
                ref Route r=ref routes[k];
                if (r.Dst<0) return;
                ref Cell c=ref cells[r.Dst];
                if (r.Seed) r.First=r.Share=c.Seed/c.Idle;
                r.Anchor=open ? r.Previous+.25*(r.Share-r.Previous) : r.Base;
                c.Wanted+=r.Anchor*Math.Max(0,r.Lag-1);
            }
        }
    }
}
