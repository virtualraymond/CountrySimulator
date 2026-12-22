using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static class MigrationPlans
    {
        // A path has at most eight legs of 1, 2 or 4 quarter-weeks. 255 denotes unreachable.
        internal static byte[] LandWeeks(int states, (int From,int To,int Flags)[] edges)
        {
            var start=new int[states+1];
            foreach(var edge in edges)
                if((edge.Flags&1)==0){start[edge.From+1]++;start[edge.To+1]++;}
            for(int i=1;i<=states;i++)start[i]+=start[i-1];
            var cursor=(int[])start.Clone();
            var destination=new int[start[states]];
            var costs=new byte[destination.Length];
            foreach(var (a,b,flags) in edges)
            {
                if((flags&1)!=0)continue;
                int i=cursor[a]++,j=cursor[b]++;
                destination[i]=b;destination[j]=a;
                costs[i]=costs[j]=(byte)((flags&2)!=0?1:(flags&4)!=0?2:4);
            }
            var travel = new byte[states * states];
            Array.Fill(travel, byte.MaxValue);
            // Every origin owns its destination row. A worker can reuse
            // the same two frontiers for a contiguous range of origins.
            int workers=states<256?1:Math.Min(6,Math.Max(1,Environment.ProcessorCount/2));
            void Solve(int block)
            {
                int end=(block+1)*states/workers;
                var frontier = new int[states];
                var next = new int[states];
                var pending = new byte[states];
                Array.Fill(pending, byte.MaxValue);
                for(int s=block*states/workers;s<end;s++)
                {
                    int row = s * states, count = 1;
                    travel[row + s] = 0;
                    frontier[0] = s;
                    for (int k = 0; k < 8 && count > 0; k++)
                    {
                        int found = 0;
                        for (int i = 0; i < count; i++)
                        {
                            int from = frontier[i];
                            for(int edge=start[from];edge<start[from+1];edge++)
                            {
                                int to=destination[edge];
                                int value=travel[row+from]+costs[edge];
                                if (value >= travel[row + to] || value >= pending[to]) continue;
                                if (pending[to] == byte.MaxValue) next[found++] = to;
                                pending[to] = (byte)value;
                            }
                        }
                        // A cheaper path may extend only on the following round.
                        for (int i = 0; i < found; i++)
                        {
                            int t = next[i];
                            travel[row + t] = pending[t];
                            pending[t] = byte.MaxValue;
                        }
                        (next, frontier) = (frontier, next);
                        count = found;
                    }
                }
            }
            if(workers==1)Solve(0);
            else System.Threading.Tasks.Parallel.For(0,workers,Solve);
            return travel;
        }

        public static JObject Run(JObject packet, GameTables tables)
        {
            int states = tables["states"].Count;
            using var reader=new BinaryReader(new MemoryStream((byte[])packet["edges"],false));
            var edges=new List<(int,int,int)>();
            while(reader.BaseStream.Position<reader.BaseStream.Length)
                edges.Add((reader.ReadInt32(),reader.ReadInt32(),reader.ReadByte()));
            var travel=LandWeeks(states,edges.ToArray());
            using var stream = new MemoryStream();
            using var output = new BinaryWriter(stream);
            output.Write(travel);
            if (packet["data"] != null) Plan(packet, tables, states, travel, output);
            return new JObject { ["data"] = stream.ToArray() };
        }

        static void Plan(JObject packet, GameTables tables, int states, byte[] travel, BinaryWriter output)
        {
            using var input = new BinaryReader(new MemoryStream((byte[])packet["data"], false));
            double[] Read()
            {
                int size = input.ReadInt32();
                if (size < 0) return null;
                var values = new double[size];
                Buffer.BlockCopy(input.ReadBytes(size * 8), 0, values, 0, size * 8);
                return values;
            }
            var nation = Read(); var n = Read(); var freeLand = Read(); var wage = Read();
            var u = Read(); var ls = Read(); var wfh = Read(); var plotIncome = Read();
            var yeoman = Read(); var rent = Read(); var room = Read(); var pull = Read();
            var onPlot = Read(); var plotWage = Read();
            var ties = new double[states * states];
            while (input.BaseStream.Position < input.BaseStream.Length) ties[input.ReadInt32()] = input.ReadDouble();

            var pins = packet["pin"] as JObject;
            double mf = (double)packet["mf"];
            var nations = packet["nations"].Select(a => new Nation {
                Par = (double)a[0], Tenure = (int)a[1], Reform = (int)a[2], Immigration = (int)a[3],
                Wide = (double)a[4] > 0, Attract = (double)a[5], Members = new HashSet<int>(a[6].Values<int>())
            }).ToArray();
            var prof = packet["professions"].Select(a => new Profession {
                Pw = (double)a[0], Mobility = (double)a[1], Yeoman = (double)a[2], Low = (bool)a[3], Rent = (bool)a[4]
            }).ToArray();
            Calculate(tables,states,travel,nations,prof,pins,mf,nation,n,freeLand,wage,u,ls,wfh,plotIncome,
                yeoman,rent,room,pull,onPlot,plotWage,ties,e=>
                {
                    output.Write(e.Source);output.Write(e.Profession);output.Write(e.Group);output.Write(e.Destination);
                    output.Write(e.Target);output.Write(e.Child);output.Write(e.Work);output.Write(e.Old);
                    output.Write(e.Xw);output.Write(e.Gap);output.Write(e.Home);output.Write(e.Pay);
                    output.Write(e.Cost);output.Write(e.Chain);output.Write(e.Land);output.Write(e.Room);
                });
        }

        internal struct Nation
        {
            internal double Par,Attract;
            internal int Tenure,Reform,Immigration;
            internal bool Wide;
            internal HashSet<int> Members;
        }
        internal struct Profession
        {
            internal double Pw,Mobility,Yeoman;
            internal bool Low,Rent;
        }
        internal struct Move
        {
            internal int Source,Profession,Group,Destination,Target;
            internal double Child,Work,Old,Xw,Gap,Home,Pay,Cost,Chain,Room;
            internal byte Land;
        }

        internal static void Calculate(GameTables tables,int states,byte[] travel,Nation[] nations,
            Profession[] prof,JObject pins,double mf,double[] nation,double[] n,double[] freeLand,
            double[] wage,double[] u,double[] ls,double[] wfh,double[] plotIncome,double[] yeoman,
            double[] rent,double[] room,double[] pull,double[] onPlot,double[] plotWage,double[] ties,Action<Move> emit,int[][] sparse=null)
        {
            var ids = tables.Rows("professions").Select(row => (string)row["id"]).ToArray();
            if (ids.Length == 0) ids = new[] { "people" };
            if(pins?.Count==0)pins=null;
            int co = Array.IndexOf(ids, "cottagers"), sv = Array.IndexOf(ids, "servants");
            int ha = Array.IndexOf(ids, "hands"), P = prof.Length;
            double Plot(int s, int p, int g)
            {
                if (p == co) return 0;
                string id = pins?.Count>0?(string)tables["states"][s]["id"]:null;
                var pin = PopulationInputs.Pin(pins, "plotHome", id, ids[p]);
                if (pin.HasValue) return pin.Value;
                if (onPlot == null || plotWage == null) return 0;
                double workers = n[g * 3 + 1] * prof[p].Pw;
                double share = PopulationInputs.Pin(pins, "plotShare", id, ids[p])
                    ?? (workers > 0 ? Math.Min(1, onPlot[g] / workers) : 0);
                return share > 0 ? plotWage[s] * (52.0 / 12) * share : 0;
            }
            double Prospects(int t, int q, double plot = 0)
            {
                var dest = nations[(int)nation[t]];
                double land = freeLand[t] > 0 && (dest.Tenure == -1 || dest.Tenure == 3) ? plotIncome[t] : 0;
                if (q < 0) return dest.Par * land;
                int g = t * P + q;
                double board = q == sv ? 0.3 * wfh[t] : 0;
                double housing = prof[q].Rent ? rent[t] * 0.5 / 0.45 : 0;
                return dest.Par * Math.Max((wage[g] + board) * (1 - u[g]) + plot - housing + 0.02 * wfh[t] * ls[g], land);
            }

            var pd = new double[states * (P + 1)];
            for (int t = 0; t < states; t++)
            {
                int row = t * (P + 1);
                double mult = pull?[t] ?? 1;
                for (int q = 0; q < P; q++) pd[row + q] = mult * Prospects(t, q);
                if (co >= 0 && !(room[t] > 0)) pd[row + co] = 0;
                pd[row + P] = mult * Prospects(t, -1);
            }

            // Profession order breaks ties within a destination. The land option
            // immediately follows a regular cottager job, even if other jobs follow.
            var options = new int[P][];
            for (int p = 0; p < P; p++)
            {
                var cols = new SortedSet<int>();
                if (!prof[p].Low || p != sv) cols.Add(p);
                if (ha >= 0) cols.Add(ha);
                if (co >= 0) cols.Add(co);
                var sorted = cols.ToList();
                if (co >= 0) sorted.Insert(sorted.IndexOf(co) + 1, P);
                options[p] = sorted.ToArray();
            }
            var weeks = new double[states];
            var chain = new double[states];
            var reachable = new int[states];
            for (int s = 0; s < states; s++)
            {
                double heads = 0;
                for (int i = s * P * 3; i < (s + 1) * P * 3; i++) heads += n[i];
                var home = nations[(int)nation[s]];
                int count = 0;
                var rowTargets=sparse?[s];
                for (int index=0;index<(rowTargets?.Length??states);index++)
                {
                    int t=rowTargets==null?index:rowTargets[index];
                    int j = s * states + t;
                    if (t == s || travel[j] == byte.MaxValue) continue;
                    reachable[count++] = t;
                    double cost = travel[j] * 0.25;
                    if (nation[s] != nation[t])
                    {
                        var dest = nations[(int)nation[t]];
                        if (!(dest.Wide && home.Members.Contains((int)nation[t]))) cost += 13 / (1 + dest.Attract);
                    }
                    weeks[t] = cost;
                    chain[t] = cost * (1 - 0.5 * Math.Min(1, heads > 0 ? ties[j] / (0.05 * heads) : 0));
                }
                for (int p = 0; p < P; p++)
                {
                    int g = s * P + p, offset = g * 3;
                    double work = n[offset + 1];
                    if (!(work > 0) || (p == co && home.Reform < 1)) continue;
                    double atHome = Math.Max(Prospects(s, p, Plot(s, p, g)), 0.1 * home.Par * wfh[s]);
                    if (!(atHome > 0)) continue;
                    double m = prof[p].Mobility;
                    if (p == co) m = (1 - yeoman[s]) * m + yeoman[s] * prof[p].Yeoman;
                    double employed = m * (1 - u[g]) * work, jobless = u[g] * work;
                    if (prof[p].Low) Search(jobless + employed, options[p]);
                    else
                    {
                        Search(employed, null);
                        Search(jobless, options[p]);
                    }

                    void Search(double mobile, int[] cols)
                    {
                        if (!(mobile > 0)) return;
                        global::LedgerProfiling.Counter.Add(global::LedgerProfiling.Metric.MigrationTargets, count);
                        int best = -1, column = -1;
                        double gap = 0, pay = 0;
                        for (int i = 0; i < count; i++)
                        {
                            int t = reachable[i];
                            if (p == co && home.Reform < 2 && nation[s] == nation[t]) continue;
                            for (int k = 0; k < (cols?.Length ?? 1); k++)
                            {
                                int c = cols?[k] ?? p;
                                double value = pd[t * (P + 1) + c];
                                double diff = value / atHome - 1 - chain[t] / 52;
                                if (!(diff > gap)) continue;
                                best = t; column = c; gap = diff; pay = value;
                            }
                        }
                        if (best < 0) return;
                        int immigration = nations[(int)nation[best]].Immigration;
                        double entry = nation[best] == nation[s] ? 1 : immigration == 0 ? 0.1 : immigration == 1 ? 0.6 : 1;
                        double xw = Math.Min(1, 0.02 * gap * entry * mf) * mobile;
                        if (!(xw > 0)) return;
                        double fraction = Math.Min(1, xw / work);
                        emit(new Move {
                            Source=s,Profession=p,Group=g,Destination=best,Target=column==P?co:column,
                            Child=fraction*n[offset],Work=fraction*work,Old=.25*fraction*n[offset+2],
                            Xw=xw,Gap=gap,Home=atHome,Pay=pay,Cost=weeks[best],Chain=chain[best],
                            Land=(byte)(column==P?1:0),Room=room[best]
                        });
                    }
                }
            }
        }
    }
}
