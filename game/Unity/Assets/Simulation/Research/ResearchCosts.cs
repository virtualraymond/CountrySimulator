using System;
using System.Collections.Generic;
using System.Runtime.CompilerServices;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed class ResearchCosts
    {
        static readonly ConditionalWeakTable<GameTables, ResearchCosts> Cache = new ConditionalWeakTable<GameTables, ResearchCosts>();
        static readonly double[] Press = { -.15, -.10, 0, .25 };
        readonly int count, nations;
        readonly int[] era, branch;
        readonly double[] basis;
        readonly bool[] neighbour;

        ResearchCosts(GameTables tables)
        {
            var techs = tables["techs"];
            count = techs.Count;
            nations = tables["nations"].Count;
            era = new int[count];
            branch = new int[count];
            basis = new double[count];
            for (int t = 0; t < count; t++)
            {
                var row = techs[t];
                switch ((string)row["tier"])
                {
                    case "I": case "II": case "III": era[t] = 2; basis[t] = 10000; break;
                    case "IV": case "V": era[t] = 3; basis[t] = 12500; break;
                    case "VI": era[t] = 4; basis[t] = 15000; break;
                }
                string name = (string)row["branch"];
                branch[t] = name == "T" ? 1 : name == "S" ? 2 : 0;
            }
            // treeOf uses the original map's state owners, not current borders.
            neighbour = new bool[nations * nations];
            int Nation(string id)
            {
                var state = tables.Find("states", id);
                return state == null ? -1 : tables["nations"].IndexOf((string)state["nation"] ?? "");
            }
            foreach (var leg in tables.Rows("legs"))
            {
                int a = Nation((string)leg["from"]), b = Nation((string)leg["to"]);
                if (a < 0 || b < 0 || a == b) continue;
                neighbour[a * nations + b] = neighbour[b * nations + a] = true;
            }
        }

        static T[] Read<T>(JObject packet, string key, int size) where T : struct
        {
            var data = Convert.FromBase64String((string)packet[key]);
            var values = new T[data.Length / size];
            Buffer.BlockCopy(data, 0, values, 0, data.Length);
            return values;
        }

        static string Encode(double[] values)
        {
            var bytes = new byte[values.Length * sizeof(double)];
            Buffer.BlockCopy(values, 0, bytes, 0, bytes.Length);
            return Convert.ToBase64String(bytes);
        }

        double[] Literacy(JObject packet)
        {
            if (packet["litPct"] != null) return Read<double>(packet, "litPct", 8);
            var pop = Read<double>(packet, "pop", 8);
            var lit = Read<double>(packet, "lit", 8);
            var owners = Read<int>(packet, "owners", 4);
            var readers = new double[nations];
            var people = new double[nations];
            for (int s = 0; s < owners.Length; s++)
            {
                int n = owners[s];
                if (n < 0 || n >= nations) continue;
                readers[n] += pop[s] * 1000 * lit[s];
                people[n] += pop[s] * 1000;
            }
            for (int n = 0; n < nations; n++)
                readers[n] = people[n] > 0 ? 100 * readers[n] / people[n] : 0;
            return readers;
        }

        JObject Snapshot(JObject packet)
        {
            int week = (int)packet["week"];
            var trade = Read<double>(packet, "trade", 8);
            var exp = Read<double>(packet, "exp", 8);
            var first = Read<short>(packet, "first", 2);
            var firstWeek = Read<int>(packet, "firstWeek", 4);
            var know = Convert.FromBase64String((string)packet["known"]);
            var pact = packet["pact"] != null ? Convert.FromBase64String((string)packet["pact"]) : null;
            var literacy = Literacy(packet);
            var costs = new double[nations * count];
            var spread = new double[costs.Length];
            var known = new List<int>[count];
            var patents = new int[nations];
            for (int n = 0; n < nations; n++)
            {
                patents[n] = (int)packet["policy"][n][0];
                for (int t = 0; t < count; t++)
                    if (know[n * count + t] == 1) (known[t] ??= new List<int>()).Add(n);
            }

            for (int n = 0; n < nations; n++)
            {
                var policy = packet["policy"][n];
                int law = (int)policy[1];
                double press = 1 + (law >= 0 && law < Press.Length ? Press[law] : 0);
                double size = (double)policy[2];
                double schools = size <= 0 ? 0 : Math.Max(1, Math.Min(5, size));
                double excess = Math.Max(0, -(double)policy[5]);
                double mult = press * (1 + (double)policy[3] * schools)
                    * (1 + .2 * excess / (25 + 75 * literacy[n] / 100));
                double aheadFactor = 1 + Math.Max(-1, (double)policy[4] * schools);
                double absorb = Math.Min(1, literacy[n] / 60);

                // All technologies in an era and branch share the same skipped
                // predecessors. Rebuild the counts after any new discoveries.
                var skipped = new int[3, 5];
                int offset = n * count;
                for (int t = 0; t < count; t++)
                    if (era[t] > 0 && know[offset + t] != 1)
                        for (int e = era[t] + 1; e <= 4; e++) skipped[branch[t], e] += e - era[t];

                for (int t = 0; t < count; t++)
                {
                    int i = offset + t;
                    if (era[t] == 0 || know[i] == 1) continue;
                    double ahead = 1 + .25 * skipped[branch[t], era[t]] * aheadFactor;
                    double raw = 0;
                    if (known[t] != null)
                        foreach (int m in known[t])
                        {
                            int high = Math.Max(n, m), low = Math.Min(n, m), pair = n * nations + m;
                            double value = trade[high * (high - 1) / 2 + low];
                            int treaty = pact != null && pair < pact.Length ? pact[pair] : 0;
                            raw += (neighbour[pair] ? .06 : 0) + .01 * value / 100000 + .04 * treaty;
                        }
                    double patent = patents[n] == 0 ? 1.5 : 1;
                    int owner = first[t];
                    if (owner >= 0 && owner < nations && owner != n && patents[owner] == 2 && week - firstWeek[t] < 780)
                        patent *= .5;
                    spread[i] = Math.Min(.40, raw * mult) * patent * absorb;
                    costs[i] = basis[t] * ahead * (1 - Math.Min(.70, .35 * exp[i] + spread[i]));
                }
            }
            var result = new JObject { ["cost"] = Encode(costs), ["spread"] = Encode(spread) };
            if (packet["litPct"] == null) result["litPct"] = Encode(literacy);
            return result;
        }

        public static JObject Run(JObject packet, GameTables tables) =>
            Cache.GetValue(tables, t => new ResearchCosts(t)).Snapshot(packet);
    }
}
