using System;
using System.Collections.Generic;
using System.IO;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    // Group sums after matching and plot moves, before payroll. "Hired" counts
    // jobs by the requested profession. "Employed" counts people by their own.
    public static class LabourGroups
    {
        internal const double HireNote = .95;

        struct Building
        {
            public int State, Worst;
            public bool Plot;
            public double Built, Run, Fill;
        }

        public static JObject Settle(JObject packet)
        {
            using var source=new MemoryStream(Convert.FromBase64String((string)packet["data"]),false);
            using var result=new MemoryStream();
            Settle(packet,source,result);
            return new JObject { ["data"]=Convert.ToBase64String(result.GetBuffer(),0,(int)result.Length) };
        }

        internal static void Settle(JObject packet,MemoryStream source,MemoryStream buffer)
        {
            int states = (int)packet["nS"], professions = (int)packet["nP"], groups = checked(states * professions);
            int co = (int)packet["co"], hands = (int)packet["ha"], servant = (int)packet["sv"];
            int population = (int)packet["population"];
            using var input = new BinaryReader(source);
            double householdSize = input.ReadDouble();
            var working = new bool[professions];
            var pw = new double[professions];
            var participation = new double[professions];
            for (int p = 0; p < professions; p++)
            {
                working[p] = input.ReadBoolean();
                pw[p] = input.ReadDouble();
                participation[p] = input.ReadDouble();
            }

            var coOwn = new double[states];
            var openings = new double[groups];
            var occupied = new double[groups];
            var vacant = new double[groups];
            var hired = new double[groups];
            var employed = new double[groups];
            var supply = new double[groups];
            var workers = new double[groups];
            var onPlot = new double[groups];
            var pop = new double[states];
            var labour = new double[states];
            var jobless = new double[states];
            var plotSum = new double[states];
            var crewNeed = new double[states];
            var crewGot = new double[states];
            var peasants = new double[states];
            var serviceNeed = new double[states];
            var serviceGot = new double[states];
            for (int s = 0; s < states; s++)
            {
                int offset = s * professions;
                crewNeed[s] = input.ReadDouble();
                crewGot[s] = input.ReadDouble();
                peasants[s] = input.ReadDouble();
                serviceNeed[s] = input.ReadDouble();
                serviceGot[s] = input.ReadDouble();
                for (int p = 0; p < professions; p++)
                {
                    int g = offset + p;
                    double heads = input.ReadDouble();
                    onPlot[g] = input.ReadDouble();
                    pop[s] += heads;
                    plotSum[s] += onPlot[g];
                    if (population == 1) workers[g] = input.ReadDouble() * pw[p];
                    else if (population == 2)
                    {
                        double young = input.ReadDouble(), adults = input.ReadDouble(), old = input.ReadDouble();
                        workers[g] = young + adults + old > 0 ? heads * adults * pw[p] : heads * participation[p] / householdSize;
                    }
                    else workers[g] = heads * participation[p] / householdSize;
                    if (working[p])
                    {
                        supply[g] = workers[g];
                        labour[s] += workers[g];
                    }
                }
                int count = input.ReadInt32();
                for (int i = 0; i < count; i++)
                {
                    int cell = input.ReadInt32();
                    double value = input.ReadDouble();
                    hired[offset + cell / professions] += value;
                    employed[offset + cell % professions] += value;
                }
                for (int p = 0; p < professions; p++)
                {
                    int g = offset + p;
                    if (working[p]) jobless[s] += Math.Max(0, supply[g] - employed[g] - onPlot[g]);
                }
            }

            var buildings = new List<Building>();
            while (input.BaseStream.Position < input.BaseStream.Length)
            {
                int s = input.ReadInt32(), flags = input.ReadByte();
                if ((flags & 1) != 0)
                {
                    buildings.Add(new Building { State = s, Plot = true, Built = input.ReadDouble() });
                    continue;
                }
                double capacity = input.ReadDouble();
                double plan = (flags & 4) != 0 ? input.ReadDouble() : 1;
                double previous = (flags & 8) != 0 ? input.ReadDouble() : 1;
                int lines = input.ReadUInt16(), worst = -1;
                double total = 0, weighted = 0, staff = 0, lowest = double.PositiveInfinity;
                for (int j = 0; j < lines; j++)
                {
                    int p = input.ReadUInt16(), g = s * professions + p;
                    double weight = input.ReadDouble(), need = input.ReadDouble(), held = input.ReadDouble();
                    if ((flags & 2) != 0 && p == co) coOwn[s] += held;
                    openings[g] += need;
                    occupied[g] += held;
                    if (input.ReadBoolean()) vacant[g] += Math.Max(0, input.ReadDouble() - input.ReadDouble());
                    double ratio = need > 0 ? Math.Min(1, held / need) : 1;
                    total += weight;
                    weighted += weight * ratio;
                    staff += held;
                    if (ratio < lowest) { lowest = ratio; worst = p; }
                }
                double fill = total > 0 ? weighted / total : 1;
                buildings.Add(new Building
                {
                    State = s, Fill = fill,
                    Run = total > 0 && capacity > 0 ? Math.Min(plan, staff / (total * capacity)) : plan,
                    Worst = (fill < HireNote) != (previous < HireNote) ? worst : -1
                });
            }

            // Include temporary jobs last. Reuse occupied for the resulting fill shares.
            var plotCapacity = new double[states];
            Finish(states, professions, hands, servant, co, openings, occupied, vacant, crewNeed, crewGot, peasants, serviceNeed, serviceGot, workers, coOwn, onPlot, plotCapacity);

            using var output = new BinaryWriter(buffer,System.Text.Encoding.UTF8,true);
            foreach (var column in new[] { coOwn, openings, vacant, hired, supply, occupied, employed, pop, labour, jobless, plotSum })
                foreach (double value in column) output.Write(value);
            foreach (var b in buildings)
            {
                if (b.Plot)
                {
                    double capacity = plotCapacity[b.State];
                    output.Write(capacity);
                    output.Write(Math.Max(b.Built, capacity));
                    output.Write((byte)(capacity > 0 ? 1 : 0));
                    continue;
                }
                int flags = (b.Run != 1 ? 1 : 0) | (b.Fill != 1 ? 2 : 0) |
                    (b.Worst >= 0 ? 4 : 0) | (b.Fill < HireNote ? 8 : 0);
                output.Write((byte)flags);
                if (b.Run != 1) output.Write(b.Run);
                if (b.Fill != 1) output.Write(b.Fill);
                if (b.Worst >= 0)
                {
                    output.Write((ushort)b.Worst);
                    output.Write(workers[b.State * professions + b.Worst]);
                }
            }
        }

        internal static void Finish(int states,int professions,int hands,int servant,int co,
            double[] openings,double[] occupied,double[] vacant,double[] crewNeed,double[] crewGot,
            double[] peasants,double[] serviceNeed,double[] serviceGot,double[] workers,double[] coOwn,
            double[] onPlot,double[] plotCapacity)
        {
            for (int s = 0; s < states; s++)
            {
                int offset = s * professions;
                if (hands >= 0)
                {
                    openings[offset + hands] += crewNeed[s];
                    occupied[offset + hands] += crewGot[s] + peasants[s];
                }
                if (servant >= 0)
                {
                    openings[offset + servant] += serviceNeed[s];
                    occupied[offset + servant] += serviceGot[s];
                    vacant[offset + servant] += Math.Max(0, serviceNeed[s] - serviceGot[s]);
                }
                // plotWorkers adds each profession to the free Cottagers in order.
                double capacity = co >= 0 ? Math.Max(0, workers[offset + co] - coOwn[s] - peasants[s]) : 0;
                for (int g = offset; g < offset + professions; g++)
                {
                    occupied[g] = openings[g] > 0 ? Math.Min(1, occupied[g] / openings[g]) : 1;
                    capacity += onPlot[g];
                }
                plotCapacity[s] = capacity;
            }
        }
    }
}
