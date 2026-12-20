using System;
using System.Collections.Generic;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    // saves/migrations.js remapGroups19Dec. Old financial interests merge into
    // Industrialists. Devout occupies the vacated slot in nine-group saves.
    public static class GroupMigration
    {
        const int Groups = 8;
        static int Id(int group) => group == 2 ? 0 : group == 8 ? 2 : group;

        static double[] Read(JToken token)
        {
            if (token is JObject encoded && encoded["$ta"] != null)
            {
                var values = SaveArrays.Decode(encoded);
                if (values is double[] doubles) return doubles;
                var result = new double[values.Length];
                for (int i = 0; i < result.Length; i++) result[i] = Convert.ToDouble(values.GetValue(i));
                return result;
            }
            if (token is JArray list)
            {
                var result = new double[list.Count];
                for (int i = 0; i < result.Length; i++) result[i] = (double?)list[i] ?? double.NaN;
                return result;
            }
            return Array.Empty<double>();
        }

        static JToken Write(JToken source, double[] values)
        {
            if (!(source is JObject encoded)) return new JArray(values);
            string name = (string)encoded["$ta"];
            switch (name)
            {
                case "Float64Array": return SaveArrays.Encode(name, values);
                case "Float32Array": return SaveArrays.Encode(name, Array.ConvertAll(values, v => (float)v));
                case "Int32Array": return SaveArrays.Encode(name, Array.ConvertAll(values, v => (int)v));
                case "Uint32Array": return SaveArrays.Encode(name, Array.ConvertAll(values, v => (uint)v));
                case "Int16Array": return SaveArrays.Encode(name, Array.ConvertAll(values, v => (short)v));
                case "Uint16Array": return SaveArrays.Encode(name, Array.ConvertAll(values, v => (ushort)v));
                case "Int8Array": return SaveArrays.Encode(name, Array.ConvertAll(values, v => (sbyte)v));
                case "Uint8ClampedArray": return SaveArrays.Encode(name, Array.ConvertAll(values, v => (byte)Math.Max(0, Math.Min(255, v))));
                default: return SaveArrays.Encode(name, Array.ConvertAll(values, v => (byte)v));
            }
        }

        static void Remap(JObject owner, string key)
        {
            var value = owner?[key];
            if (value != null && (value.Type == JTokenType.Integer || value.Type == JTokenType.Float))
            {
                double group = (double)value;
                if (group == 2 || group == 8) owner[key] = Id((int)group);
            }
        }

        static double[] Map(JObject owner, string key, bool distinct = false)
        {
            var source = owner?[key];
            if (source == null || source.Type == JTokenType.Null)
            {
                if (distinct) owner[key] = new JArray();
                return Array.Empty<double>();
            }
            var values = Read(source);
            for (int i = 0; i < values.Length; i++)
                if (values[i] == 2 || values[i] == 8) values[i] = Id((int)values[i]);
            if (distinct)
            {
                var seen = new HashSet<double>();
                var unique = new JArray();
                foreach (double value in values) if (seen.Add(value)) unique.Add((int)value);
                owner[key] = unique;
            }
            else if (source is JArray list)
            {
                for (int i = 0; i < values.Length; i++)
                    if (values[i] == 0 || values[i] == 2) list[i] = (int)values[i];
            }
            else owner[key] = Write(source, values);
            return values;
        }

        static IEnumerable<JObject> Entries(JToken token)
        {
            if (token is JArray list)
                foreach (var item in list) if (item is JObject obj) yield return obj;
        }

        public static void Upgrade(JObject world, JArray filled)
        {
            if (!(world["politics"] is JObject p) || !(world["dims"] is JObject dims)) return;
            int nations = (int?)dims["nNations"] ?? 0;
            if (nations <= 0) return;
            var clout = Read(p["clout"]);
            int old = clout.Length / nations;
            if ((old != 6 && old != 9) || clout.Length % nations != 0) return;

            double[] Restride(JObject owner, string key, int outer, int fill = 0, bool sum = false, double[] input = null)
            {
                var source = owner?[key];
                var a = input ?? Read(source);
                if (outer <= 0 || a.Length == 0 || a.Length % ((long)outer * old) != 0) return a;
                int inner = a.Length / (outer * old);
                var b = new double[outer * Groups * inner];
                if (fill != 0) Array.Fill(b, (double)fill);
                for (int o = 0; o < outer; o++)
                    for (int g = 0; g < old; g++)
                    {
                        int from = (o * old + g) * inner, to = (o * Groups + Id(g)) * inner;
                        if (g != 2) Array.Copy(a, from, b, to, inner);
                        else if (sum)
                            for (int j = 0; j < inner; j++) b[to + j] += a[from + j];
                    }
                owner[key] = Write(source, b);
                return b;
            }

            clout = Restride(p, "clout", nations, sum: true, input: clout);
            foreach (string key in new[] { "approval", "parts", "mood", "demandSince", "defiantCool" })
                Restride(p, key, nations);
            Restride(p, "calc", nations, 127);
            Restride(p, "demand", nations, -1);
            Restride(p, "leader", nations, 255);
            Restride(p, "retire", nations, -1);
            Restride(p, "weightS", (int?)dims["nStates"] ?? 0, sum: true);
            var lean = Read(p["lean"]);
            if (lean.Length % (nations * old) == 0)
                Restride(p, "lean", lean.Length / old, sum: true, input: lean);
            Restride(p["trig"] as JObject, "L07", nations);
            Map(p, "lead");
            var ruling = Map(p, "ruling");
            var ai = world["ai"] as JObject;
            Map(ai, "lead");
            Map(ai, "leadPrev");
            Map(ai?["override"] as JObject, "lead");
            foreach (string key in new[] { "memory", "promises", "orgMult", "stanceMods" })
                foreach (var item in Entries(p[key])) Remap(item, "group");
            foreach (var campaign in Entries(p["campaign"]))
            {
                Map(campaign, "patron");
                Map(campaign, "conceded");
            }
            if (p["mov"] is JObject movements)
            {
                movements["ig"] = new JArray();
                foreach (var movement in Entries(movements["list"]))
                {
                    Restride(movement, "igSupport", 1);
                    Map(movement, "supports", true);
                    Map(movement, "influences", true);
                }
            }
            foreach (var card in Entries((world["events"] as JObject)?["cards"]))
            {
                if (!(card["unit"] is JObject unit)) continue;
                if (unit["rebels"] is JContainer) Map(unit, "rebels", true);
                if (unit["roles"] is JObject roles)
                    foreach (var property in roles.Properties()) Remap(roles, property.Name);
            }
            if (p["temper"] is JContainer temper)
            {
                var values = Read(temper);
                Array.Fill(values, -1d);
                p["temper"] = Write(temper, values);
            }

            // allocatePolitics resets election history. politicalRank starts
            // from previous rank zero, so only the entry thresholds apply.
            int groups = nations * Groups;
            var rank = new byte[groups];
            var cabinet = new byte[nations];
            for (int n = 0; n < nations && n < ruling.Length; n++)
                if (ruling[n] >= 0) cabinet[n] = unchecked((byte)(1 << (int)ruling[n]));
            for (int i = 0; i < groups; i++)
                rank[i] = (byte)(clout[i] >= .20 ? 2 : clout[i] >= .05 ? 1 : 0);
            p["rank"] = SaveArrays.Encode("Uint8Array", rank);
            p["cabinet"] = SaveArrays.Encode("Uint8Array", cabinet);
            var party = new sbyte[groups];
            Array.Fill(party, (sbyte)-1);
            p["party"] = SaveArrays.Encode("Int8Array", party);
            var zeros = new double[groups];
            foreach (string key in new[] { "momentum", "votes", "elected", "supporters" })
                p[key] = SaveArrays.Encode("Float64Array", zeros);
            var unset = new int[nations];
            Array.Fill(unset, -1);
            p["election"] = SaveArrays.Encode("Int32Array", unset);
            p["freeReform"] = SaveArrays.Encode("Int32Array", unset);
            p["campaigning"] = SaveArrays.Encode("Uint8Array", new byte[nations]);
            p["legitimacy"] = SaveArrays.Encode("Uint8Array", new byte[nations]);
            p["igLayout"] = 3;
            p["leanNow"] = 1;
            filled.Add("politics.groups");
        }
    }
}
