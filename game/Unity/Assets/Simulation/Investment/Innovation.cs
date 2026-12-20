using System;
using System.IO;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    // Between monthly reviews the first project can accumulate its full cost.
    // Learning the technology, distributing excess and licences stay monthly.
    public static class Innovation
    {
        internal struct Nation
        {
            public double Fund, Uni, Lab, Patent, Principle, School, Pool, Cost, Progress;
            public double People, Literate;
            public int Project;
            public double Rate,Premium,Adjustment,Earned;

            internal void Set(double fund,double uni,double patent,double principle,double size,int project,
                double pool,double cost,double progress)
            {
                Fund=.5+.5*fund;Uni=uni*Fund;Patent=patent;Principle=principle;
                School=size<=0?0:Math.Max(1,Math.Min(5,size));
                Project=project;Pool=pool;Cost=cost;Progress=progress;
            }

            internal void Facility(GameTables tables,int method,double staffed,double minimum)
            {
                staffed*=minimum>=1?1:.5+.5*Math.Max(0,minimum);
                if(method==-2)Lab+=staffed*2;
                else
                {
                    double bonus=method<0?1:(double?)tables["methods"][method]["innovation"]??1;
                    Uni+=staffed*(bonus==0?1:bonus)*Fund;
                }
            }
        }

        public static bool Researchable(GameTables.Table techs, byte[] known, int n, int t)
        {
            if (t < 0 || t >= techs.Count) return false;
            int start = n * techs.Count;
            if (known[start + t] == 1) return false;
            var row = techs[t];
            if (!((string)row["tier"] is "I" or "II" or "III" or "IV" or "V" or "VI")) return false;
            if (row["needs"] is JArray requirements)
                foreach (var id in requirements)
                {
                    int i = techs.IndexOf((string)id);
                    if (i >= 0 && known[start + i] != 1) return false;
                }
            return true;
        }

        public static double InnovationCap(double literacyPercent) =>
            50 + 150 * Math.Max(0, Math.Min(100, literacyPercent)) / 100;

        public static JObject Run(JObject packet, GameTables tables)
        {
            if ((string)packet["data"] == null) return new JObject();
            var known = (byte[])packet["tech"];
            using var reader = new BinaryReader(new MemoryStream((byte[])packet["data"]));
            int count = tables["nations"].Count;
            int weeks = Math.Min((int)packet["weekOfMonth"] + 1, Math.Max(0, (int)packet["week"] - (int)packet["statWeek"]));
            var countries = new Nation[count];
            for (int n = 0; n < count; n++)
            {
                ref var a = ref countries[n];
                a.Set(reader.ReadDouble(),reader.ReadDouble(),reader.ReadDouble(),reader.ReadDouble(),
                    reader.ReadDouble(),reader.ReadInt32(),reader.ReadDouble(),reader.ReadDouble(),reader.ReadDouble());
            }
            for (int s = 0; s < tables["states"].Count; s++)
            {
                int n = reader.ReadInt32();
                double people = reader.ReadDouble() * 1000, literacy = reader.ReadDouble();
                if (n < 0 || n >= count) continue;
                countries[n].Literate += people * literacy;
                countries[n].People += people;
            }
            while (reader.BaseStream.Position < reader.BaseStream.Length)
            {
                int n = reader.ReadInt32(), method = reader.ReadInt32();
                double staffed = reader.ReadDouble() * reader.ReadDouble();
                double minimum = 1;
                for (int i = reader.ReadInt32(); i > 0; i--)
                {
                    double fill = reader.ReadDouble();
                    if (fill < minimum) minimum = fill;
                }
                if (n < 0 || n >= count) continue;
                countries[n].Facility(tables,method,staffed,minimum);
            }
            bool monthly=(bool?)packet["sourcesOnly"]==true;
            Calculate(tables,known,countries,weeks,monthly);
            using var stream=new MemoryStream(count*72);
            using var writer=new BinaryWriter(stream);
            foreach(var row in countries)
            {
                writer.Write(row.Rate);
                writer.Write(50.0);writer.Write(row.Uni);writer.Write(row.Lab);
                writer.Write(row.Premium);writer.Write(row.Adjustment);
                if(monthly)continue;
                writer.Write(row.Earned);writer.Write(row.Pool);writer.Write(row.Progress);
            }
            return new JObject { ["data"]=stream.ToArray() };
        }

        internal static void Calculate(GameTables tables,byte[] known,Nation[] countries,int weeks,bool monthly)
        {
            for(int n=0;n<countries.Length;n++)
            {
                ref var a=ref countries[n];
                double raw = 50 + a.Uni + a.Lab;
                double produced = raw * (a.Patent == 2 ? 1.10 : 1);
                double literacy = a.People > 0 ? 100 * a.Literate / a.People : 0;
                double cap = InnovationCap(literacy) + a.Principle * a.School;
                double rate = Math.Min(produced, cap);
                a.Rate=rate;a.Premium=produced-raw;a.Adjustment=rate-produced;
                if(monthly)continue;
                double earned = rate * weeks;
                a.Pool += earned;
                if (Researchable(tables["techs"], known, n, a.Project))
                {
                    double used = Math.Min(a.Pool, Math.Max(0, a.Cost - a.Progress));
                    a.Progress += used;
                    a.Pool -= used;
                }
                a.Earned=earned;
            }
        }
    }
}
