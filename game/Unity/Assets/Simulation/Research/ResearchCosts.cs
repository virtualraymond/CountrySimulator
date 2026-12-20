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
            var data = (byte[])packet[key];
            var values = new T[data.Length / size];
            Buffer.BlockCopy(data, 0, values, 0, data.Length);
            return values;
        }

        static byte[] Encode(double[] values)
        {
            var bytes = new byte[values.Length * sizeof(double)];
            Buffer.BlockCopy(values, 0, bytes, 0, bytes.Length);
            return bytes;
        }

        double[] Literacy(JObject packet)
        {
            if (packet["litPct"] != null) return Read<double>(packet, "litPct", 8);
            var pop = Read<double>(packet, "pop", 8);
            var lit = Read<double>(packet, "lit", 8);
            var owners = Read<int>(packet, "owners", 4);
            return Literacy(pop,lit,owners);
        }

        internal double[] Literacy(double[] pop,double[] lit,int[] owners)
        {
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
            var know = (byte[])packet["known"];
            var pact = packet["pact"] != null ? (packet["pact"]?.Type is null or JTokenType.Null ? null : (byte[])packet["pact"]) : null;
            var literacy = Literacy(packet);
            var costs = new double[nations * count];
            var spread = new double[costs.Length];
            var policies=new Policy[nations];
            for(int n=0;n<nations;n++)
            {
                var row=packet["policy"][n];
                policies[n]=new Policy((int)row[0],(int)row[1],(double)row[2],(double)row[3],(double)row[4],(double)row[5]);
            }
            Calculate(week,Links(trade,pact),exp,first,firstWeek,know,literacy,policies,costs,spread);
            var result = new JObject { ["cost"] = Encode(costs), ["spread"] = Encode(spread) };
            if (packet["litPct"] == null) result["litPct"] = Encode(literacy);
            return result;
        }

        internal readonly struct Policy
        {
            internal readonly int Patent,Law;
            internal readonly double Size,School,Ahead,Excess;
            internal Policy(int patent,int law,double size,double school,double ahead,double excess)
            { Patent=patent;Law=law;Size=size;School=school;Ahead=ahead;Excess=excess; }
        }

        internal static ResearchCosts For(GameTables tables)=>Cache.GetValue(tables,t=>new ResearchCosts(t));

        internal double[] Links(double[] trade,byte[] pact)
        {
            var links=new double[nations*nations];
            for(int n=0;n<nations;n++)for(int m=0;m<nations;m++)
            {
                if(n==m)continue;
                int high=Math.Max(n,m),low=Math.Min(n,m),pair=n*nations+m;
                double value=trade[high*(high-1)/2+low];
                int treaty=pact!=null && pair<pact.Length?pact[pair]:0;
                links[pair]=(neighbour[pair]?.06:0)+.01*value/100000+.04*treaty;
            }
            return links;
        }

        internal void Calculate(int week,double[] links,double[] exp,short[] first,int[] firstWeek,
            byte[] know,double[] literacy,Policy[] policies,double[] costs,double[] spread)
        {
            Array.Clear(costs,0,costs.Length);
            Array.Clear(spread,0,spread.Length);
            var known = new List<int>[count];
            var patents = new int[nations];
            for (int n = 0; n < nations; n++)
            {
                patents[n] = policies[n].Patent;
                for (int t = 0; t < count; t++)
                    if (know[n * count + t] == 1) (known[t] ??= new List<int>()).Add(n);
            }

            for (int n = 0; n < nations; n++)
            {
                var policy=policies[n];
                int law = policy.Law;
                double press = 1 + (law >= 0 && law < Press.Length ? Press[law] : 0);
                double size = policy.Size;
                double schools = size <= 0 ? 0 : Math.Max(1, Math.Min(5, size));
                double excess = Math.Max(0, -policy.Excess);
                double mult = press * (1 + policy.School * schools)
                    * (1 + .2 * excess / (25 + 75 * literacy[n] / 100));
                double aheadFactor = 1 + Math.Max(-1, policy.Ahead * schools);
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
                            raw+=links[n*nations+m];
                        }
                    double patent = patents[n] == 0 ? 1.5 : 1;
                    int owner = first[t];
                    if (owner >= 0 && owner < nations && owner != n && patents[owner] == 2 && week - firstWeek[t] < 780)
                        patent *= .5;
                    spread[i] = Math.Min(.40, raw * mult) * patent * absorb;
                    costs[i] = basis[t] * ahead * (1 - Math.Min(.70, .35 * exp[i] + spread[i]));
                }
            }
        }

        public static JObject Run(JObject packet, GameTables tables) =>
            Cache.GetValue(tables, t => new ResearchCosts(t)).Snapshot(packet);
    }
}
