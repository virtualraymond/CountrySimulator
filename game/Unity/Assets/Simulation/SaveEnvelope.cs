using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    // Current-format envelope. Keep unknown fields for browser interoperability.
    public sealed class SaveEnvelope
    {
        readonly JObject root;
        public RandomStreams Random { get; }
        public JObject State => (JObject)root["state"];
        public JArray Inbox => (JArray)root["inbox"];
        public string TablesHash => (string)root["tablesHash"];

        public SaveEnvelope(string text)
        {
            root = GameTables.ReadJson(text);
            if ((string)root["format"] != "lon-save" || root["saveVersion"]?.Type != JTokenType.Integer ||
                (int)root["saveVersion"] != 1) throw new InvalidDataException("Unsupported save format");
            if (root["gameVersion"]?.Type != JTokenType.String ||
                (root["tablesHash"]?.Type != JTokenType.Null && root["tablesHash"]?.Type != JTokenType.String) ||
                root["seed"]?.Type != JTokenType.String || !(root["rng"] is JObject rng) ||
                !JToken.DeepEquals(root["seed"], rng["seed"]) || !(rng["streams"] is JObject streams))
                throw new InvalidDataException("Invalid save metadata");
            var words = new Dictionary<string, uint[]>();
            foreach (var pair in streams.Properties())
            {
                if (!(pair.Value is JArray a) || a.Count != 4 || a.Any(w => w.Type != JTokenType.Integer ||
                    (long)w < 0 || (long)w > uint.MaxValue)) throw new InvalidDataException("Invalid stream " + pair.Name);
                words.Add(pair.Name, a.ToObject<uint[]>());
            }
            Random = new RandomStreams((string)root["seed"], words);
            if (!(root["state"] is JObject state) || !(root["inbox"] is JArray) ||
                root["week"]?.Type != JTokenType.Integer || (int)root["week"] < 0 ||
                !JToken.DeepEquals(root["week"], state["week"]) ||
                !(state["dims"] is JObject dims) || !(root["ids"] is JObject ids))
                throw new InvalidDataException("Invalid world state");
            foreach (string key in new[] { "goods", "states", "nations" })
            {
                string dim = "n" + char.ToUpperInvariant(key[0]) + key.Substring(1);
                if (!(ids[key] is JArray list) || list.Any(id => id.Type != JTokenType.String) ||
                    dims[dim]?.Type != JTokenType.Integer || (int)dims[dim] != list.Count)
                    throw new InvalidDataException("Invalid axis " + key);
            }
        }

        public string Serialize()
        {
            root["rng"]["streams"] = JObject.FromObject(Random.Capture());
            root["week"] = State["week"];
            var d = new GameDate((int)State["week"], (int?)State["startYear"] ?? 1836);
            root["date"] = JObject.FromObject(new { week = d.Week, year = d.Year, month = d.Month,
                weekOfYear = d.WeekOfYear, weekOfMonth = d.WeekOfMonth, monthEnd = d.MonthEnd });
            return root.ToString(Formatting.None);
        }
    }
}
