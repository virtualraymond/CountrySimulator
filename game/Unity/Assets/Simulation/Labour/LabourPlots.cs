using System;
using System.IO;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    // core/labour/plots.js capPlots and absorb. Emit ordered actions so the
    // shared population and household ledger perform each actual transfer.
    public static class LabourPlots
    {
        const double HireMax = .10, Tolerance = 1e-9;
        internal enum Effect : byte { Remaining, Displace, Hire, Full, Clear }

        internal struct State
        {
            public bool Rural, Full;
            public double Land, PreviousOwners, Crew, Heads, Adults;
        }

        public static JObject Settle(JObject packet)
        {
            using var source=new MemoryStream(Convert.FromBase64String((string)packet["data"]),false);
            using var result=new MemoryStream();
            Settle(packet,source,result);
            return new JObject { ["data"]=Convert.ToBase64String(result.GetBuffer(),0,(int)result.Length) };
        }

        internal static void Settle(JObject packet,MemoryStream source,MemoryStream stream)
        {
            int states = (int)packet["nS"], n = (int)packet["nP"];
            int co = (int)packet["co"], hands = (int)packet["ha"], population = (int)packet["population"];
            bool test = (bool)packet["test"];
            using var reader = new BinaryReader(source);
            double householdSize = reader.ReadDouble(), pw = reader.ReadDouble(), part = reader.ReadDouble();
            var working = reader.ReadBytes(n);
            var rows = new State[states];
            var plots = new double[checked(states * n)];
            var jobless = new double[plots.Length];
            var owners = new double[states];
            for (int s = 0; s < states; s++)
            {
                ref var row = ref rows[s];
                int flags = reader.ReadByte();
                row.Rural = (flags & 1) != 0;
                row.Full = (flags & 2) != 0;
                row.Land = reader.ReadDouble();
                row.PreviousOwners = reader.ReadDouble();
                row.Crew = reader.ReadDouble();
                row.Heads = co >= 0 ? reader.ReadDouble() : 0;
                row.Adults = -1;
                if (co >= 0 && population == 2)
                {
                    double young = reader.ReadDouble(), adults = reader.ReadDouble(), old = reader.ReadDouble();
                    if (young + adults + old > 0) row.Adults = adults;
                }
                for (int g = s * n; g < (s + 1) * n; g++)
                {
                    int mask = reader.ReadByte();
                    if ((mask & 1) != 0) plots[g] = reader.ReadDouble();
                    if ((mask & 2) != 0) jobless[g] = reader.ReadDouble();
                }
            }
            while (reader.BaseStream.Position < reader.BaseStream.Length)
            {
                int s = reader.ReadInt32();
                owners[s] += reader.ReadDouble();
            }

            using var writer = new BinaryWriter(stream,System.Text.Encoding.UTF8,true);
            foreach (double value in owners) writer.Write(value);
            void Emit(Effect code, int index, double value = 0)
            {
                writer.Write((byte)code);
                writer.Write(index);
                if (code != Effect.Clear) writer.Write(value);
            }
            Apply(n,co,hands,population,test,householdSize,pw,part,working,rows,plots,jobless,owners,Emit);
        }

        internal delegate void Sink(Effect code,int index,double value=0);

        internal static void Apply(int n,int co,int hands,int population,bool test,double householdSize,
            double pw,double part,byte[] working,State[] rows,double[] plots,double[] jobless,double[] owners,Sink Emit)
        {
            int states=rows.Length;
            double Workers(State row) => population == 1 ? row.Heads * pw :
                row.Adults >= 0 ? row.Heads * row.Adults * pw : row.Heads * part / householdSize;
            double Occupied(int s, double free)
            {
                for (int g = s * n; g < (s + 1) * n; g++) free += plots[g];
                return free;
            }

            if (co >= 0 && hands >= 0 && !test)
            {
                for (int s = 0; s < states; s++)
                {
                    ref var row = ref rows[s];
                    double workers = Workers(row);
                    double free = Math.Max(0, workers - row.PreviousOwners - row.Crew);
                    double over = Occupied(s, free) - row.Land;
                    for (int g = s * n; g < (s + 1) * n && over > Tolerance; g++)
                    {
                        double take = Math.Min(over, plots[g]);
                        if (!(take > 0)) continue;
                        plots[g] -= take;
                        over -= take;
                        Emit(Effect.Remaining, g, plots[g]);
                    }
                    double move = Math.Min(over, free);
                    if (!(over > Tolerance && move > 0)) continue;
                    Emit(Effect.Displace, s, move);
                    // Reproduce familyTake's working-age arithmetic, including
                    // the tiny residual cutoff, before measuring available land.
                    if (population == 1)
                    {
                        double fraction = Math.Min(1, (move / pw) / row.Heads);
                        row.Heads -= Math.Min(row.Heads, fraction * row.Heads);
                        if (row.Heads < 1e-12) row.Heads = 0;
                    }
                    else row.Heads -= row.Heads * Math.Min(1, move / workers);
                }
            }

            for (int s = 0; s < states; s++)
            {
                var row = rows[s];
                if (!row.Rural) continue;
                double workers = Workers(row);
                double cap = test && co >= 0 ? Math.Max(workers, row.Land) : row.Land;
                double free = co >= 0 ? Math.Max(0, workers - owners[s] - row.Crew) : 0;
                double room = Math.Max(0, cap - Occupied(s, free));
                int offset = s * n;
                double total = 0;
                for (int p = 0; p < n; p++)
                    if (working[p] != 0) total += jobless[offset + p];
                if (!(total > 0)) continue;
                double share = Math.Min(1, Math.Min(room, HireMax * cap) / total);
                for (int p = 0; p < n && share > 0; p++)
                    if (working[p] != 0 && jobless[offset + p] > 0)
                        Emit(Effect.Hire, offset + p, jobless[offset + p] * share);
                if (total > room && !row.Full) Emit(Effect.Full, s, cap);
                else if (total < room && row.Full) Emit(Effect.Clear, s);
            }
        }
    }
}
