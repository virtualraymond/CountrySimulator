using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text.RegularExpressions;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed class CampaignSetup
    {
        public readonly GameTables Tables;
        public readonly List<JObject> Nations;
        public readonly string Map;
        public bool UsesEarthAtlas => IsEarthMap(Map);
        public static bool IsEarthMap(string map) => map == "earth1836" || map == "americas";
        public readonly JObject SaveShape;
        public CampaignSetup(string directory, JObject entry)
        {
            Map = (string)entry["id"];
            SaveShape = entry["saveShape"] as JObject;
            if (!Regex.IsMatch(Map, @"\A[a-zA-Z0-9_-]+\z")) throw new InvalidDataException("Unknown map");
            Tables = new GameTables(File.ReadAllText(Path.Combine(directory, Map + ".json")), (string)entry["hash"]);
            Nations = Tables["nations"].Rows.Where(n => (string)n["id"] != "unclaimed" && (bool?)n["playable"] != false).ToList();
        }

        public static string CleanSeed(string input)
        {
            string value = Regex.Replace(input.Substring(0, Math.Min(20, input.Length)), "[^a-zA-Z0-9_-]", "");
            return value.Length == 0 ? "1" : value;
        }

        public JObject Command(string difficulty, string nation)
        {
            if (!Nations.Any(n => (string)n["id"] == nation)) throw new ArgumentException("Unavailable nation");
            return JObject.FromObject(new { kind = "progress_setup", nation, args = new { difficulty, player = nation } });
        }

        public IEnumerable<JObject> States(string nation)
        {
            int index = Tables["nations"].IndexOf(nation);
            return Tables["states"].Rows.Where(s => (string)s["nation"] == nation || (string)s["owner"] == nation ||
                (s["nation"]?.Type == JTokenType.Integer && (int)s["nation"] == index));
        }

        public IEnumerable<string> Industries(string nation)
        {
            return Tables["startBuildings"].Rows
                .Where(b => (string)Tables["states"][(string)b["state"]]["nation"] == nation)
                .GroupBy(b => (string)b["type"]).Select(g => new { id = g.Key, count = g.Sum(b => (int)b["levels"]) })
                .OrderByDescending(g => g.count).Take(6)
                .Select(g => ((string)Tables.Find("buildings", g.id)?["name"] ?? g.id) + " × " + g.count);
        }
    }
}
