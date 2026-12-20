using System;
using System.IO;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static class PowerRanks
    {
        const int Great = 7, Major = 6, Minor = 4, Insignificant = 2;
        const double Hold = 0.9;
        const int LoseWeeks = 26;

        static bool Meets(int rank, double prestige, double average, double top, double factor = 1)
        {
            if (rank == Insignificant) return true;
            var (meanBar, topBar) = rank switch
            {
                Great => (5.0, 0.75),
                Major => (2.5, 0.5),
                Minor => (0.6, 0.15),
                _ => throw new InvalidDataException("Invalid power rank")
            };
            return (average > 0 && prestige >= factor * meanBar * average)
                || (top > 0 && prestige >= factor * topBar * top);
        }

        public static JObject Run(JObject packet, GameTables tables)
        {
            if (packet["data"] == null) return new JObject();
            using var stream = new MemoryStream(Convert.FromBase64String((string)packet["data"]), false);
            using var input = new BinaryReader(stream);
            if (stream.Length % 21 != 0) throw new InvalidDataException("Power rank packet size mismatch");
            int count = (int)(stream.Length / 21), week = (int)packet["week"];
            var nations = tables["nations"];
            var prestige = new double[count];
            var par = new double[count];
            var rank = new sbyte[count];
            var low = new int[count];
            var organized = new bool[count];
            int included = 0;
            double sum = 0, top = 0;
            for (int i = 0; i < count; i++)
            {
                double output = input.ReadDouble();
                par[i] = input.ReadDouble();
                rank[i] = input.ReadSByte();
                low[i] = input.ReadInt32();
                if (i >= nations.Count || (bool?)nations[i]["playable"] == false || (string)nations[i]["id"] == "unclaimed")
                    continue;
                organized[i] = true;
                double gold = output * Tariffs.FxRate(par, i, Tariffs.Gold);
                prestige[i] = 3 * gold / 1e6;
                sum += prestige[i];
                top = Math.Max(top, prestige[i]);
                included++;
            }
            double average = included > 0 ? sum / included : 0;
            using var bytes = new MemoryStream(count * 5);
            using var writer = new BinaryWriter(bytes);
            for (int i = 0; i < count; i++)
            {
                int next = 0, below = -1;
                if (organized[i])
                {
                    double p = prestige[i];
                    next = Meets(Great, p, average, top) ? Great :
                        Meets(Major, p, average, top) ? Major :
                        Meets(Minor, p, average, top) ? Minor : Insignificant;
                    // An unset rank is always promoted. Only demotions need
                    // the grace period, and recovering the hold bar resets it.
                    if (next < rank[i])
                    {
                        if (Meets(rank[i], p, average, top, Hold)) next = rank[i];
                        else
                        {
                            below = low[i] < 0 ? week : low[i];
                            if (week - below < LoseWeeks) next = rank[i];
                            else below = -1;
                        }
                    }
                }
                writer.Write((sbyte)next);
                writer.Write(below);
            }
            return new JObject { ["data"] = Convert.ToBase64String(bytes.GetBuffer(), 0, (int)bytes.Length) };
        }
    }
}
