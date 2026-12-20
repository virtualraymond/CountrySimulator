using System;
using System.IO;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static class Demands
    {
        const int Groups = 8, Mill = 0, Leagues = 3, Depression = 4;

        // Technology prerequisites are in the law rows. As in the browser,
        // references to technologies absent from this scenario do not bar a law.
        static int[][] Prerequisites(GameTables tables)
        {
            var needs = new int[tables["laws"].Count][];
            if (!tables.Has("techs")) return needs;
            var tech = tables["techs"];
            for (int row = 0; row < needs.Length; row++)
                if (tables["laws"][row]["needs"] is JArray list)
                    needs[row] = list.Select(t => tech.IndexOf((string)t)).Where(i => i >= 0).ToArray();
            return needs;
        }

        public static JObject Run(JObject packet, GameTables tables)
        {
            int N = (int)packet["N"], S = (int)packet["S"], P = (int)packet["P"], week = (int)packet["week"];
            int relief = (int)packet["relief"], hours = (int)packet["hours"], education = (int)packet["education"];
            int security = (int)packet["security"], tariff = (int)packet["tariff"], spending = (int)packet["spending"];
            int[][] rows = packet["rows"].Select(group => group.Values<int>().ToArray()).ToArray();
            int[][][] shifts = packet["shifts"].Select(pair => pair.Select(list => list.Values<int>().ToArray()).ToArray()).ToArray();
            var needs = Prerequisites(tables);
            int laws = needs.Length, width = rows.Length;
            using var source = new MemoryStream(Convert.FromBase64String((string)packet["data"]), false);
            using var input = new BinaryReader(source);
            var owner = new int[S];
            var heads = new double[S];
            var unemployed = new double[N];
            var population = new double[N];
            for (int s = 0; s < S; s++) owner[s] = (int)input.ReadDouble();
            for (int s = 0; s < S; s++)
                for (int p = 0; p < P; p++) heads[s] += input.ReadDouble();
            for (int s = 0; s < S; s++)
            {
                int n = owner[s];
                double jobless = input.ReadDouble();
                if (n < 0) continue;
                unemployed[n] += jobless * heads[s];
                population[n] += heads[s];
            }
            var fallback = input.ReadBytes(laws * Groups);
            var calc = input.ReadBytes(N * Groups * laws);
            var leader = input.ReadBytes(N * Groups);
            var law = input.ReadBytes(N * width);
            var policy = input.ReadBytes(N * 3);
            int techs = tables.Has("techs") ? tables["techs"].Count : 0;
            var known = input.ReadBytes(N * techs);
            if (source.Position != source.Length) throw new InvalidDataException("Political demands packet size mismatch");

            // Resolve all stances in place, applying shifts before modifiers
            // and the depression effects before the final two-point clamp.
            var stance = new double[calc.Length];
            for (int k = 0; k < leader.Length; k++)
            {
                int g = k % Groups;
                for (int row = 0; row < laws; row++)
                {
                    int i = k * laws + row;
                    stance[i] = unchecked((sbyte)(calc[i] == 127 ? fallback[row * Groups + g] : calc[i]));
                }
                if (leader[k] != 255)
                    foreach (int row in shifts[g][leader[k]]) if (row >= 0) stance[k * laws + row]++;
            }
            foreach (var m in packet["mods"])
            {
                int row = (int)m["step"];
                if ((uint)row >= laws || (int)m["until"] <= week) continue;
                int k = (int)m["nation"] * Groups + (int)m["group"];
                stance[k * laws + row] += (double)m["add"];
            }
            for (int n = 0; n < N; n++) if (policy[n * 3] == Depression)
            {
                int offset = (n * Groups + Mill) * laws;
                if (tariff >= 0) stance[offset + tariff]++;
                if (spending >= 0) stance[offset + spending]++;
            }
            for (int i = 0; i < stance.Length; i++) stance[i] = Math.Max(-2, Math.Min(2, stance[i]));

            var open = new bool[laws];
            using var buffer = new MemoryStream();
            using var writer = new BinaryWriter(buffer);
            for (int n = 0; n < N; n++)
            {
                bool slump = population[n] > 0 && unemployed[n] / population[n] >= .08;
                for (int lg = 0; lg < width; lg++)
                for (int step = 0; step < rows[lg].Length; step++)
                {
                    int row = rows[lg][step];
                    open[row] = !(lg == security && step == 3 && policy[n * 3 + 1] < 2)
                        && !(lg == education && step == 0 && policy[n * 3 + 2] != 0);
                    if (needs[row] != null)
                        foreach (int tech in needs[row])
                        {
                            int i = n * techs + tech;
                            if (i >= known.Length || known[i] != 1) { open[row] = false; break; }
                        }
                }

                int next = law[n * width + relief] + 1;
                for (int g = 0; g < Groups; g++)
                {
                    int best = -1, start = (n * Groups + g) * laws;
                    double gain = 0;
                    bool priority = g == Leagues && slump;
                    if (priority && next < rows[relief].Length && open[rows[relief][next]])
                        best = rows[relief][next];
                    else for (int lg = 0; lg < width; lg++)
                    {
                        int current = law[n * width + lg];
                        if (current >= rows[lg].Length) continue;
                        double baseline = stance[start + rows[lg][current]];
                        for (int step = 0; step < rows[lg].Length; step++)
                        {
                            int row = rows[lg][step];
                            if (step == current || !open[row] || (priority && lg == hours && step == 2)) continue;
                            double delta = stance[start + row] - baseline;
                            // A tie keeps the first law in group and step order.
                            if (delta > gain) { gain = delta; best = row; }
                        }
                    }
                    writer.Write(checked((short)best));
                }
            }
            return new JObject { ["data"] = Convert.ToBase64String(buffer.GetBuffer(), 0, (int)buffer.Length) };
        }
    }
}
