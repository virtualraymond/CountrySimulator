using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static class Defiance
    {
        const int Mill = 0, Squires = 1, Leagues = 3, Grange = 4;

        public static JObject Run(JObject packet, GameTables tables) => Run(packet,tables,null);

        internal static JObject Run(JObject packet,GameTables tables,SortedDictionary<int,double[]> production)
        {
            int week = (int)packet["week"], n = (int)packet["n"], group = (int)packet["g"];
            if (week < (int)packet["cool"]) return new JObject();
            var mods = new JArray();
            var result = new JObject { ["cool"] = week + 156, ["mods"] = mods };
            if (group == Mill)
                mods.Add(new JObject { ["nation"] = n, ["state"] = -1, ["field"] = "investMult",
                    ["cls"] = -1, ["mult"] = 0, ["until"] = week + 26, ["code"] = "capital_strike" });
            else if (group == Squires) result["boycott"] = true;

            // Millmasters and Squires still petition when a run is already in progress.
            if ((group == Mill || group == Squires) && week >= (int)packet["refuse"])
            {
                result["refuse"] = week + 13;
                mods.Add(new JObject { ["nation"] = n, ["state"] = -1, ["field"] = "premiumAdd",
                    ["cls"] = -1, ["add"] = .03, ["until"] = week + 13, ["code"] = "run" });
            }
            else if (group == Leagues) Strike(packet, tables, result, n, week);
            else if (group == Grange)
            {
                result["farms"] = production!=null?Farms(production):Farms((packet["output"]?.Type is null or JTokenType.Null ? null : (byte[])packet["output"]));
                result["unrest"] = 20;
            }
            else result["petition"] = true;
            return result;
        }

        static void Strike(JObject packet, GameTables tables, JObject result, int n, int week)
        {
            var rng = new RandomStreams.Stream(packet["rng"].Values<uint>().ToArray());
            var strikes = new JArray();
            var active = new HashSet<int>();
            foreach (var entry in packet["strikes"])
                if ((int)entry[1] > week) active.Add((int)entry[0]);
            int hands = tables.Has("professions") ? tables["professions"].IndexOf("hands") : -1;
            int operatives = tables.Has("professions") ? tables["professions"].IndexOf("operatives") : -1;
            foreach (JArray row in packet["states"])
            {
                int state = (int)row[0];
                double heads = 0;
                for (int i = 1; i < row.Count; i++) heads += (double)row[i];
                double workers = (operatives < 0 ? 0 : (double)row[operatives + 1])
                               + (hands < 0 ? 0 : (double)row[hands + 1]);
                if (!(heads > 0 && workers >= .15 * heads)) continue;
                strikes.Add(new JObject { ["state"] = state, ["until"] = week + 4 + rng.Int(9), ["code"] = "L03" });
                active.Add(state);
            }
            result["rng"] = new JArray(rng.Capture());
            result["strikes"] = strikes;
            // The national cooldown suppresses the general strike card only.
            foreach (var entry in packet["general"])
                if ((int)entry[0] == -1 && (int)entry[1] > week) return;
            result["general"] = new JObject { ["code"] = "L03", ["nation"] = n,
                ["state"] = -1, ["until"] = week + 156 };
            result["count"] = active.Count;
        }

        static JArray Farms(byte[] text)
        {
            var output = new SortedDictionary<int,double[]>();
            using var stream = new MemoryStream(text, false);
            using var reader = new BinaryReader(stream);
            while (stream.Position < stream.Length)
            {
                int state = (int)reader.ReadDouble(), cls = (int)reader.ReadDouble();
                if (!output.TryGetValue(state, out var sums)) output.Add(state, sums = new double[4]);
                sums[cls] += reader.ReadDouble() * reader.ReadDouble();
            }
            return Farms(output);
        }

        static JArray Farms(SortedDictionary<int,double[]> output)
        {
            var farms = new JArray();
            foreach (var pair in output)
            {
                var sums = pair.Value;
                double total = sums[0] + sums[1] + sums[2] + sums[3];
                if (total > 0 && sums[0] >= .5 * total) farms.Add(pair.Key);
            }
            return farms;
        }
    }
}
