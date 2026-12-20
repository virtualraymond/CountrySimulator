using System;
using System.Collections.Generic;
using System.IO;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    // One instance per government construction pass. Only the live forecast
    // book and command handlers need to be revisited between level starts.
    public sealed class AutoBuild
    {
        const double Epsilon = 1e-9;
        sealed class Choice
        {
            public int State, Profession;
            public double Return, Hurdle, Room, OwnReturn, PerLevel, Free, Pool;
            public bool OwnRequired, Mothballed, Underemployed, Reprice;
            public readonly HashSet<int> Keys = new HashSet<int>();

            // investorHold for a whole building level, in original tie order.
            public bool Available => Return > Hurdle && Room >= 1 && (!OwnRequired || OwnReturn >= Hurdle)
                && !Mothballed && !Underemployed && (Profession < 0 || !(PerLevel > 0) || Math.Max(0, Free) / PerLevel >= 1);
        }
        struct Update
        {
            public int Index, Flags;
            public double Free, Pool;
        }
        readonly List<Update> pending = new List<Update>();
        Choice[] choices;
        int winner;
        double gap;

        static BinaryReader Read(JObject packet) =>
            new BinaryReader(new MemoryStream(Convert.FromBase64String((string)packet["data"]), false));

        JObject Capacity(JObject packet)
        {
            int band = (int)TreasuryDesk.Run((JObject)packet["treasury"])["st"];
            gap = 0;
            if (band != -1 && band != -2)
            {
                double staffed = (double)packet["staffed"], share = (double)packet["share"];
                using var input = Read(packet);
                double government = 0, other = 0;
                while (input.BaseStream.Position < input.BaseStream.Length)
                {
                    bool state = input.ReadDouble() != 0;
                    double plan = input.ReadDouble(), price = input.ReadDouble();
                    double cash = input.ReadDouble(), credit = input.ReadDouble();
                    if (state) government += plan;
                    else other += price > 0 ? Math.Min(plan, Math.Max(0, cash + credit) / price) : plan;
                }
                // Use staffed output. Input shortages have already limited
                // production and must not reduce next week's orders twice.
                gap = Math.Max(0, Math.Max(staffed * share, staffed - other) - government);
            }
            return new JObject { ["open"] = gap > Epsilon };
        }

        void Load(JObject packet)
        {
            using var input = Read(packet);
            choices = new Choice[(int)packet["count"]];
            double Value() => input.ReadDouble();
            for (int i = 0; i < choices.Length; i++)
            {
                var c = new Choice {
                    State = (int)Value(), Return = Value(), Hurdle = Value(), Room = Value(),
                    OwnRequired = Value() != 0, OwnReturn = Value(), Mothballed = Value() != 0
                };
                double employment = Value(), hired = Value();
                c.Underemployed = employment < .8 && hired == 0;
                c.Profession = (int)Value();
                c.PerLevel = Value(); c.Free = Value(); c.Pool = Value();
                c.Reprice = Value() != 0;
                int count = (int)Value();
                for (int j = 0; j < count; j++) c.Keys.Add((int)Value());
                choices[i] = c;
            }
            if (input.BaseStream.Position != input.BaseStream.Length) throw new InvalidDataException("Automatic build choices size mismatch");
        }

        JObject Select()
        {
            pending.Clear();
            if (!(gap > Epsilon)) return new JObject { ["done"] = true };
            winner = -1;
            for (int i = 0; i < choices.Length; i++)
                if (choices[i].Available && (winner < 0 || choices[i].Return > choices[winner].Return)) winner = i;
            if (winner < 0) return new JObject { ["index"] = -1 };
            var best = choices[winner];
            double shared = Math.Max(0, best.PerLevel - (best.Free - best.Pool));
            using var bytes = new MemoryStream();
            using var writer = new BinaryWriter(bytes);
            // Stage effects only. A blocked order closes that line without
            // consuming workers or changing any other candidate's return.
            for (int i = 0; i < choices.Length; i++)
            {
                var c = choices[i];
                var u = new Update { Index = i };
                if (c.State == best.State && best.Profession >= 0)
                {
                    if (c.Profession == best.Profession || c.Pool != 0)
                    {
                        u.Flags |= 1;
                        u.Free = c.Free - (c.Profession == best.Profession ? best.PerLevel : shared);
                    }
                    if (c.Pool != 0)
                    {
                        u.Flags |= 2;
                        u.Pool = c.Pool - shared;
                    }
                }
                if (c.Reprice && c.Keys.Overlaps(best.Keys)) u.Flags |= 4;
                if (u.Flags == 0) continue;
                pending.Add(u);
                writer.Write(i); writer.Write((byte)u.Flags);
                if ((u.Flags & 1) != 0) writer.Write(u.Free);
                if ((u.Flags & 2) != 0) writer.Write(u.Pool);
            }
            return new JObject { ["index"] = winner,
                ["updates"] = Convert.ToBase64String(bytes.GetBuffer(), 0, (int)bytes.Length) };
        }

        void Accept(JObject packet)
        {
            gap -= (double)packet["points"];
            using var input = Read(packet);
            foreach (var u in pending)
            {
                var c = choices[u.Index];
                if ((u.Flags & 1) != 0) c.Free = u.Free;
                if ((u.Flags & 2) != 0) c.Pool = u.Pool;
                if ((u.Flags & 4) != 0)
                {
                    c.Return = input.ReadDouble();
                    c.OwnReturn = input.ReadDouble();
                }
            }
            if (input.BaseStream.Position != input.BaseStream.Length) throw new InvalidDataException("Automatic build repricing size mismatch");
            choices[winner].Room -= 1;
        }

        public JObject Run(JObject packet)
        {
            switch ((string)packet["mode"])
            {
                case "capacity": return Capacity(packet);
                case "choices": Load(packet); break;
                case "reject": choices[winner].Room = 0; break;
                case "accept": Accept(packet); break;
                default: throw new InvalidDataException("Unknown automatic build phase");
            }
            return Select();
        }
    }
}
