using System;
using System.Collections.Generic;
using System.IO;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static class MigrationLimits
    {
        const double WeeklyRate = .0023, UnemploymentPenalty = .05;

        struct Exit
        {
            public int Index, Source, Profession, Group, Destination, Target;
            public double Room, Child, Work, Old;
            public double Total => Child + Work + Old;
        }

        struct Flow
        {
            public int Last;
            public double Previous, Amount;
        }

        static int Compare(Exit a, Exit b)
        {
            int order = a.Source.CompareTo(b.Source);
            if (order == 0) order = a.Profession.CompareTo(b.Profession);
            if (order == 0) order = a.Destination.CompareTo(b.Destination);
            if (order == 0) order = a.Target.CompareTo(b.Target);
            // Array.Sort is unstable. Preserve insertion order for equal keys.
            return order == 0 ? a.Index.CompareTo(b.Index) : order;
        }

        public static double MoveLimit(double population, double mf, double quota) =>
            WeeklyRate * (mf * 52 / 12) * population * (1 + quota);

        public static JObject Run(JObject packet)
        {
            int states = (int)packet["states"], width = states + (int)packet["regions"];
            int np = (int)packet["professions"], co = (int)packet["co"];
            var exits = new Exit[(int)packet["exits"]];
            var bytes = Convert.FromBase64String((string)packet["ages"]);
            var ages = new double[3 * states * np];
            if (bytes.Length != ages.Length * 8) throw new InvalidDataException("Migration population dimensions");
            Buffer.BlockCopy(bytes, 0, ages, 0, bytes.Length);
            using var reader = new BinaryReader(new MemoryStream(Convert.FromBase64String((string)packet["data"])));
            using var stream = new MemoryStream();
            using var writer = new BinaryWriter(stream);
            double Read() => reader.ReadDouble();
            int Int() => reader.ReadInt32();
            double mf = Read(), participation = Read();
            writer.Write(mf);
            var cap = new double[states];
            var jobless = new double[states];
            var noted = new double[states];
            var planned = new double[states];
            var outbound = new double[states];
            var inbound = new double[states];
            var peasants = new double[states];
            var room = new double[states];
            double mean = 0;
            for (int s = 0; s < states; s++)
            {
                double population = 0;
                for (int j = s * np * 3; j < (s + 1) * np * 3; j++) population += ages[j];
                mean += population / states;
                cap[s] = MoveLimit(population, mf, Read());
                jobless[s] = Read();
                noted[s] = Read();
            }
            for (int i = 0; i < exits.Length; i++)
            {
                var e = exits[i] = new Exit {
                    Index = i, Source = Int(), Profession = Int(), Group = Int(), Destination = Int(),
                    Target = Int(), Room = Read(), Child = Read(), Work = Read(), Old = Read()
                };
                planned[e.Source] += e.Total;
            }

            // Domestic and overseas movements share the source allowance.
            for (int s = 0; s < states; s++)
            {
                outbound[s] = planned[s] > 0 ? Math.Min(1, cap[s] / planned[s]) : 1;
                bool limited = planned[s] > 0 && outbound[s] < 1;
                if ((noted[s] < 1) == limited) continue;
                writer.Write(s); writer.Write(limited ? outbound[s] : 1);
                writer.Write(planned[s]); writer.Write(cap[s]);
            }
            writer.Write(-1);

            foreach (var e in exits)
                if (e.Destination < states) inbound[e.Destination] += e.Total * outbound[e.Source];
            for (int t = 0; t < states; t++)
            {
                double limit = (mf * 52 / 12) * Math.Max(0, WeeklyRate * mean - UnemploymentPenalty * jobless[t]);
                inbound[t] = inbound[t] > 0 ? Math.Min(1, limit / inbound[t]) : 1;
            }
            if (co >= 0)
                foreach (var e in exits)
                {
                    int t = e.Destination;
                    if (t >= states || e.Target != co) continue;
                    peasants[t] += e.Work * outbound[e.Source] * inbound[t] * participation;
                    room[t] = e.Room;
                }

            for (int key = Int(); key >= 0; key = Int())
            {
                double ties = Read();
                writer.Write(key);
                writer.Write(ties - ties * mf / 240);
            }
            writer.Write(-1);
            var flows = new SortedDictionary<int, Flow>();
            for (int key = Int(); key >= 0; key = Int()) flows[key] = new Flow { Previous = Read(), Last = -1 };
            if (reader.BaseStream.Position != reader.BaseStream.Length) throw new InvalidDataException("Migration input size");

            // A group can move more than once or receive people before its
            // turn. Track remaining ages in order to report actual movement.
            Array.Sort(exits, Compare);
            var take = new double[3];
            foreach (var e in exits)
            {
                int t = e.Destination;
                bool domestic = t < states;
                double f = outbound[e.Source] * (domestic ? inbound[t] : 1);
                double plots = domestic && e.Target == co && peasants[t] > room[t] ? room[t] / peasants[t] : 1;
                take[0] = e.Child * f * plots;
                take[1] = e.Work * f * plots;
                take[2] = e.Old * f * plots;
                writer.Write(e.Index);
                int from = e.Group * 3, to = domestic ? (t * np + e.Target) * 3 : -1;
                for (int j = 0; j < 3; j++)
                {
                    writer.Write(take[j]);
                    take[j] = Math.Max(0, Math.Min(take[j], ages[from + j]));
                }
                double moved = from == to ? 0 : take[0] + take[1] + take[2];
                if (!domestic || moved > 0)
                    for (int j = 0; j < 3; j++)
                    {
                        ages[from + j] -= take[j];
                        if (domestic) ages[to + j] += take[j];
                        if (ages[from + j] < 1e-12) ages[from + j] = 0;
                    }
                writer.Write(f); writer.Write(moved);
                int key = e.Source * width + t;
                flows.TryGetValue(key, out var entry);
                entry.Last = e.Index;
                entry.Amount += moved;
                flows[key] = entry;
            }

            foreach (var pair in flows)
            {
                var e = pair.Value;
                bool changed = e.Previous == 0 ? e.Amount > 0 :
                    e.Previous > 0 && (!(e.Amount > 0) || Math.Abs(e.Amount / e.Previous - 1) >= .25);
                if (!changed) continue;
                writer.Write(pair.Key); writer.Write(e.Last); writer.Write(e.Amount);
            }
            return new JObject { ["data"] = Convert.ToBase64String(stream.ToArray()) };
        }
    }
}
