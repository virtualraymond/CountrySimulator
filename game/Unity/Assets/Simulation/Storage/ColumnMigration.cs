using System;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    // Operate on the encoded copy, preserving each old column's array type.
    public static class ColumnMigration
    {
        static Array Read(JToken token) =>
            token is JObject column && column["$ta"] != null ? SaveArrays.Decode(column) : null;

        static int NationCount(JObject world) => (int?)(world["dims"] as JObject)?["nNations"] ?? 0;

        static Array Resize(Array source, int length) =>
            Array.CreateInstance(source.GetType().GetElementType(), length);

        // JS typed-array fill(-1) wraps unsigned columns except clamped bytes.
        static void MinusOne(Array values, string name)
        {
            object value;
            switch (name)
            {
                case "Uint8ClampedArray": value = (byte)0; break;
                case "Uint8Array": value = byte.MaxValue; break;
                case "Uint16Array": value = ushort.MaxValue; break;
                case "Uint32Array": value = uint.MaxValue; break;
                default: value = Convert.ChangeType(-1, values.GetType().GetElementType()); break;
            }
            for (int i = 0; i < values.Length; i++) values.SetValue(value,i);
        }

        // Append-only technology IDs. This migration does not add fill paths.
        public static void Research(JObject world, JObject fresh)
        {
            int nations = NationCount(world);
            if (nations <= 0) return;
            var countries = world["nations"] as JObject;
            var tech = Read(countries?["tech"]);
            if (tech == null || tech.Length == 0 || tech.Length % nations != 0) return;
            int old = tech.Length / nations;
            var first = (fresh["research"] as JObject)?["first"];
            int width = first is JArray ids ? ids.Count : Read(first)?.Length ?? 0;
            if (old >= width) return;

            void Widen(JObject section, string key, int rows, bool discovery = false)
            {
                var column = section?[key] as JObject;
                var source = key == "tech" ? tech : Read(column);
                if (source == null || source.Length != old * rows) return;
                string name = (string)column["$ta"];
                var result = Resize(source, checked(width * rows));
                if (discovery) MinusOne(result,name);
                for (int i = 0; i < rows; i++)
                    Array.Copy(source,i * old,result,i * width,old);
                section[key] = SaveArrays.Encode(name,result);
            }

            Widen(countries,"tech",nations);
            var research = world["research"] as JObject;
            foreach (string key in new[] { "prog", "exp", "cost", "spread" })
                Widen(research,key,nations);
            Widen(research,"first",1,true);
            Widen(research,"firstWeek",1,true);
        }

        public static void Unions(JObject world, JArray filled)
        {
            if (!(world["diplo"] is JObject diplo) || diplo.Property("blocs") != null) return;
            bool changed = false;
            if (Read(diplo["agree"]) is Array agreements)
            {
                for (int i = 0; i < agreements.Length; i++)
                {
                    if (Convert.ToDouble(agreements.GetValue(i)) != 3) continue;
                    agreements.SetValue(Convert.ChangeType(2,agreements.GetType().GetElementType()),i);
                    changed = true;
                }
                if (changed) diplo["agree"] = SaveArrays.Encode((string)diplo["agree"]["$ta"],agreements);
            }
            else if (diplo["agree"] is JArray plain)
            {
                for (int i = 0; i < plain.Count; i++)
                    if ((plain[i].Type == JTokenType.Integer || plain[i].Type == JTokenType.Float) && (double)plain[i] == 3)
                    { plain[i] = 2; changed = true; }
            }
            if (changed) filled.Add("diplo.agree");

            if (Read(diplo["union"]) is Array leaders)
            {
                string name = (string)diplo["union"]["$ta"];
                MinusOne(leaders,name);
                diplo["union"] = SaveArrays.Encode(name,leaders);
                filled.Add("diplo.union");
            }
            else if (diplo["union"] is JArray plainLeaders)
            {
                for (int i = 0; i < plainLeaders.Count; i++) plainLeaders[i] = -1;
                filled.Add("diplo.union");
            }
            if (diplo.Remove("sway")) filled.Add("diplo.sway");
        }

        public static void Lines(JObject world, JArray filled)
        {
            int nations = NationCount(world);
            if (nations <= 0) return;
            bool preEmbassy = world["diplo"] is JObject diplo && diplo.Property("embassy") == null;

            void Fix(string sectionName, string key, bool ring = false)
            {
                var section = world[sectionName] as JObject;
                var column = section?[key] as JObject;
                var source = Read(column);
                int weeks = ring ? 4 : 1;
                if (source == null || source.Length % nations != 0 || source.Length / nations % weeks != 0) return;
                int old = source.Length / nations / weeks, width = ring ? 9 : 18;
                if (ring)
                {
                    if (old != 10 && !(preEmbassy && old == 9)) return;
                }
                else if (old != 11 && old != 13 && old != 15 && old != 19 && !(preEmbassy && old == 18)) return;

                // The removed fares line was number 15 in the budget and 5 in
                // the four-week ring. Earlier budgets only need zero padding.
                int prefix = Math.Min(old,ring ? 5 : 15);
                int tail = old - prefix - 1;
                var result = Resize(source,checked(nations * width * weeks));
                for (int n = 0; n < nations; n++)
                {
                    int src = n * old * weeks, dst = n * width * weeks;
                    Array.Copy(source,src,result,dst,prefix * weeks);
                    if (tail > 0)
                        Array.Copy(source,src + (prefix + 1) * weeks,result,dst + prefix * weeks,tail * weeks);
                }
                section[key] = SaveArrays.Encode((string)column["$ta"],result);
                filled.Add("restride:" + sectionName + "." + key);
            }

            Fix("fiscal","level");
            Fix("fiscal","need");
            Fix("fiscal","spendTotal");
            Fix("flows","spendWeek");
            Fix("fiscal","obl4",true);
        }
    }
}
