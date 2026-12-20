using System;
using System.IO;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    // core/labour/market.js separate(): consume the post-decide stocks once,
    // returning ordered effects for the world's existing accounting and family hooks.
    public static class LabourSeparation
    {
        const double FireCap = .03, ExcessBand = .05, ReserveRide = .5, JobSwitch = 1.10, PoachMax = .02;
        internal enum Action : byte { Clamp, Mothball, Capacity, Glut, Cut, Plot }
        internal struct Line
        {
            public ushort Slot, Profession;
            public double Initial, Staff, Full, Need, Cut, Pay;
        }

        public static JObject Separate(JObject packet)
        {
            using var source=new MemoryStream(Convert.FromBase64String((string)packet["data"]),false);
            using var result=new MemoryStream();
            Separate(packet,source,result);
            return new JObject { ["data"]=Convert.ToBase64String(result.GetBuffer(),0,(int)result.Length) };
        }

        internal static void Separate(JObject packet,MemoryStream source,MemoryStream effects)
        {
            using var reader = new BinaryReader(source);
            using var writer = new BinaryWriter(effects,System.Text.Encoding.UTF8,true);
            void Emit(Action action, int index, double amount)
            {
                writer.Write((byte)action);
                writer.Write(index);
                writer.Write(amount);
            }
            void StaffChange(Action action, int building, double amount, in Line line)
            {
                Emit(action, building, amount);
                writer.Write(line.Slot);
                writer.Write(line.Profession);
                writer.Write(line.Staff);
            }

            int states = reader.ReadInt32(), professions = reader.ReadInt32();
            var working = reader.ReadBytes(professions);
            var room = new double[states];
            var wage = new double[states];
            var available = new double[checked(states * professions)];
            for (int s = 0; s < states; s++)
            {
                double land = reader.ReadDouble(), occupied = reader.ReadDouble();
                wage[s] = reader.ReadDouble();
                for (int p = 0; p < professions; p++)
                {
                    int group = s * professions + p;
                    double workers = reader.ReadDouble(), plots = reader.ReadDouble();
                    if (plots > workers)
                    {
                        plots = Math.Max(0, workers);
                        Emit(Action.Clamp, group, plots);
                    }
                    available[group] = Math.Max(0, workers - plots);
                    occupied += plots;
                }
                room[s] = Math.Max(0, land - occupied);
            }

            var lines = new Line[8];
            while (source.Position < source.Length)
            {
                int building = reader.ReadInt32(), flags = reader.ReadByte(), count = reader.ReadUInt16();
                if (flags == 0)
                {
                    double total = 0;
                    for (int j = 0; j < count; j++) total += reader.ReadDouble();
                    if (total > 0) Emit(Action.Mothball, building, total);
                    continue;
                }
                bool cut = (flags & 2) != 0, rural = (flags & 4) != 0;
                int s = reader.ReadInt32();
                double reserve = reader.ReadDouble();
                if (lines.Length < count) lines = new Line[count];
                for (int j = 0; j < count; j++)
                {
                    ref Line line = ref lines[j];
                    line.Slot = reader.ReadUInt16();
                    line.Profession = reader.ReadUInt16();
                    line.Initial = line.Staff = reader.ReadDouble();
                    line.Full = reader.ReadDouble();
                    line.Need = reader.ReadDouble();
                    if (cut) line.Cut = reader.ReadDouble();
                    if (rural) line.Pay = reader.ReadDouble();
                }
                Apply(building,s,lines,0,count,cut,rural,reserve,working,room,wage,available,StaffChange);
            }
        }

        internal delegate void Change(Action action,int building,double amount,in Line line);

        internal static void Apply(int building,int s,Line[] lines,int start,int count,bool cut,bool rural,
            double reserve,byte[] working,double[] room,double[] wage,double[] available,Change StaffChange)
        {
            int professions=working.Length;
            for (int j = start; j < start+count; j++)
            {
                ref Line line = ref lines[j];
                if (line.Staff > line.Full)
                {
                    double lost = line.Staff - line.Full;
                    line.Staff = line.Full;
                    StaffChange(Action.Capacity, building, lost, line);
                }
                if (line.Staff > (1 + ExcessBand) * line.Need && reserve < ReserveRide)
                {
                    double lost = Math.Min(line.Staff - line.Need, FireCap * line.Staff);
                    line.Staff -= lost;
                    StaffChange(Action.Glut, building, lost, line);
                }
            }
            // Decided cuts share the cap with any reductions already made on this line.
            if (cut)
            {
                for (int j = start; j < start+count; j++)
                {
                    ref Line line = ref lines[j];
                    double remaining = Math.Max(0, line.Staff - (1 - FireCap) * line.Initial);
                    double lost = Math.Min(Math.Min(line.Staff, line.Cut), remaining);
                    if (!(lost > 0)) continue;
                    line.Staff -= lost;
                    StaffChange(Action.Cut, building, lost, line);
                }
            }
            if (!rural || !(room[s] > 0)) return;
            for (int j = start; j < start+count; j++)
            {
                ref Line line = ref lines[j];
                if (working[line.Profession] == 0 || !(line.Staff > 0) || !(line.Pay * JobSwitch <= wage[s])) continue;
                int group = s * professions + line.Profession;
                double moved = Math.Min(Math.Min(PoachMax * line.Staff, room[s]), available[group]);
                if (!(moved > 0)) continue;
                line.Staff -= moved;
                available[group] -= moved;
                room[s] -= moved;
                StaffChange(Action.Plot, building, moved, line);
            }
        }
    }
}
