using System;
using System.Collections.Generic;
using System.IO;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static class Disease
    {
        const int Season = 13, Immunity = 104;

        internal sealed class State
        {
            public double Pressure, PortUse, Quarantine, Residents, Slums;
            public int Left, Immune;
            public bool Port, Active;
            public int[] Adjacent;
            public List<int> Sea;
        }

        internal static double Regions(RandomStreams.Stream rng,int count,int lots,
            Func<int,double> previous,Func<int,double> baselineAt,Func<int,int,double> shipment,Action<int,double> store)
        {
            var levels = new double[count];
            var traffic = new double[count];
            double total = 0;
            for (int r = 0; r < count; r++)
            {
                double before=previous(r), baseline=baselineAt(r);
                double next = before + .05 * (baseline - before) + .03 * rng.Normal();
                if (rng.Chance(1.0 / 120)) next += .5;
                levels[r] = Math.Max(0, Math.Min(1, next));
                store(r,levels[r]);
                for (int j = 0; j < lots; j++) traffic[r] += shipment(r,j);
                total += traffic[r];
            }
            double mean = 0;
            if (total > 0)
                for (int r = 0; r < count; r++) mean += levels[r] * traffic[r] / total;
            return mean;
        }

        // The move accounting hook applies the three requested age amounts
        // together, preserving qualifications, mood and household head counts.
        internal static double ActiveMonth(State state,int s,int[] city,int week,int weeks,double servantShare,
            Func<int,double> age,Action<int,double,double,double> lossAt)
        {
            if (state.Immune <= week) state.Immune = week + Immunity;
            double duration = (double)Math.Min(weeks, state.Left) / Season;
            double dead=0;
            for (int p = 0; p < city.Length; p++)
            {
                int i=(s*city.Length+p)*3;
                double child=age(i),adult=age(i+1),old=age(i+2);
                double size = child + adult + old;
                double urban = city[p] == 1 ? size : city[p] == 2 ? servantShare * size : 0;
                if (!(urban > 0)) continue;
                double loss = urban * .04 * state.Pressure / 100 * .5 * duration;
                if (!(size > 0) || !(loss > 0)) continue;
                double f = Math.Min(1, loss / size);
                double a = f * child, b = f * adult, c = f * old;
                lossAt(s*city.Length+p,a,b,c);
                dead += Math.Max(0, Math.Min(a, child)) + Math.Max(0, Math.Min(b, adult)) + Math.Max(0, Math.Min(c, old));
            }
            state.Left=Math.Max(0,state.Left-weeks);
            return dead;
        }

        public static JObject Run(JObject packet) => Run(packet, new RandomStreams.Stream(packet["rng"].ToObject<uint[]>()));

        internal static JObject Run(JObject packet, RandomStreams.Stream rng)
        {

            var city = packet["city"].ToObject<int[]>();
            int week = (int)packet["week"], weeks = (int)packet["weeks"];
            int count = (int)packet["states"];
            using var input = new BinaryReader(new MemoryStream((byte[])packet["data"]));
            using var stream = new MemoryStream();
            using var writer = new BinaryWriter(stream);
            double mean=Regions(rng,(int)packet["regions"],(int)packet["lots"],
                r=>input.ReadDouble(),r=>input.ReadDouble(),(r,j)=>input.ReadDouble(),(r,value)=>writer.Write(value));
            writer.Write(mean);
            var states = new State[count];
            int active = 0, ports = 0;
            double portSum = 0;
            // Reserve a contiguous pressure block before variable-length deaths.
            long high = stream.Position;
            stream.SetLength(high + count);
            stream.Position = stream.Length;
            for (int s = 0; s < count; s++)
            {
                var a = states[s] = new State {
                    Pressure = input.ReadDouble(), PortUse = input.ReadDouble(), Quarantine = input.ReadDouble(),
                    Residents = input.ReadDouble(), Slums = input.ReadDouble(), Left = input.ReadInt32(),
                    Immune = input.ReadInt32(), Port = input.ReadBoolean()
                };
                if (a.Pressure > 70 && mean > .5) stream.GetBuffer()[high + s] = 1;
                if (a.Port) { ports++; portSum += a.PortUse; }
                if (!(a.Left > 0)) continue;
                a.Active = true;
                active++;
                writer.Write(s);
                long header=stream.Position;
                writer.Write(0); writer.Write(0);
                int losses=0;
                double dead=ActiveMonth(a,s,city,week,weeks,input.ReadDouble(),i=>input.ReadDouble(),
                    (cell,x,y,z)=>{writer.Write(cell);writer.Write(x);writer.Write(y);writer.Write(z);losses++;});
                stream.Position=header;
                writer.Write(a.Immune);writer.Write(losses);
                stream.Position=stream.Length;
                writer.Write(dead);writer.Write(a.Left);
                a.Adjacent = new int[input.ReadInt32()];
                for (int j = 0; j < a.Adjacent.Length; j++) a.Adjacent[j] = input.ReadInt32();
            }
            while (input.BaseStream.Position < input.BaseStream.Length)
            {
                int src = input.ReadInt32(), dst = input.ReadInt32();
                if (src < 0 || src >= count || dst < 0 || dst >= count) continue;
                if (states[src].Active) (states[src].Sea ??= new List<int>()).Add(dst);
                if (states[dst].Active) (states[dst].Sea ??= new List<int>()).Add(src);
            }
            Spread(states,week,weeks,rng,mean,ports,portSum,(t,source,from,share)=>{
                writer.Write(t); writer.Write(source); writer.Write(from);
                writer.Write(states[t].Left); writer.Write(states[t].Immune); writer.Write(share);
            });
            return new JObject {
                ["data"] = stream.ToArray(),
                ["active"] = active, ["rng"] = new JArray(rng.Capture())
            };
        }

        internal static void Spread(State[] states,int week,int weeks,RandomStreams.Stream rng,double mean,
            int ports,double portSum,Action<int,int,int,double> record)
        {
            int count=states.Length;
            void Start(int t, int source, int from)
            {
                var a = states[t];
                if (a.Active || a.Left > 0 || a.Immune > week) return;
                a.Left = Season;
                a.Immune = week + Immunity;
                record(t,source,from,a.Residents>0?a.Slums/a.Residents:0);
            }
            for (int s = 0; s < count; s++)
            {
                var a = states[s];
                if (!a.Active) continue;
                foreach (int t in a.Adjacent) if (states[t].Pressure > 30) Start(t, 3, s);
                if (a.Sea != null)
                    foreach (int t in a.Sea)
                        if (states[t].Port && states[t].Pressure > 30) Start(t, 3, s);
            }
            double portMean = ports > 0 ? portSum / ports : 0;
            double survival = 1;
            for (int j = 0; j < weeks; j++) survival *= 1 - 1.0 / 400;
            for (int s = 0; s < count; s++)
            {
                var a = states[s];
                double port = 0;
                if (a.Port)
                {
                    double shipping = portMean > 0 ? Math.Min(2, a.PortUse / portMean) : 0;
                    port = Math.Min(.5, .02 * mean * shipping) * (1 - .8 * a.Quarantine);
                }
                double spark = a.Pressure > 80 ? 1 - survival : 0;
                // The draw is unconditional even for immune or active states.
                if (rng.Chance(1 - (1 - port) * (1 - spark)))
                    Start(s, port >= spark ? 1 : 2, port >= spark ? -1 : s);
            }
        }
    }
}
