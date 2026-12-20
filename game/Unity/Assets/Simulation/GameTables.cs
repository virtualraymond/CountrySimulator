using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed class GameTables
    {
        public sealed class Table
        {
            public readonly int Version;
            readonly List<JObject> rows = new List<JObject>();
            readonly Dictionary<string, int> index = new Dictionary<string, int>(StringComparer.Ordinal);
            public int Count => rows.Count;
            public IEnumerable<JObject> Rows => rows;
            public JObject this[int i] => rows[i];
            public JObject this[string id] => rows[index[id]];
            public int IndexOf(string id) => id != null && index.TryGetValue(id, out var i) ? i : -1;

            internal Table(string name, JObject source)
            {
                if ((string)source["table"] != name || source["schemaVersion"]?.Type != JTokenType.Integer ||
                    !(source["rows"] is JArray data)) throw new InvalidDataException(name);
                Version = (int)source["schemaVersion"];
                foreach (var row in data)
                {
                    if (!(row is JObject obj) || obj["id"]?.Type != JTokenType.String ||
                        string.IsNullOrEmpty((string)obj["id"])) throw new InvalidDataException(name);
                    index.Add((string)obj["id"], rows.Count);
                    rows.Add(obj);
                }
            }
        }

        readonly Dictionary<string, Table> tables = new Dictionary<string, Table>(StringComparer.Ordinal);
        public string Hash { get; }
        public int Count => tables.Count;
        public bool Has(string name) => tables.ContainsKey(name);
        public IEnumerable<JObject> Rows(string name) => Has(name) ? tables[name].Rows : Array.Empty<JObject>();
        public Table this[string name] => tables[name];
        public JObject Find(string name, string id) => id != null && tables.TryGetValue(name, out var table) && table.IndexOf(id) >= 0 ? table[id] : null;

        public static string HashText(string text)
        {
            ulong hash = 0xcbf29ce484222325UL;
            foreach (char ch in text) hash = unchecked((hash ^ ch) * 0x100000001b3UL);
            return hash.ToString("x16", CultureInfo.InvariantCulture);
        }

        internal static JObject ReadJson(string text)
        {
            using var reader = new SaveReader(text);
            var root = JObject.Load(reader, new JsonLoadSettings { DuplicatePropertyNameHandling = DuplicatePropertyNameHandling.Error });
            if (reader.Read()) throw new InvalidDataException("Unexpected trailing content");
            return root;
        }

        public GameTables(string canonicalJson, string expectedHash)
        {
            Hash = HashText(canonicalJson);
            if (Hash != expectedHash) throw new InvalidDataException("Unexpected table hash " + Hash);
            foreach (var property in ReadJson(canonicalJson).Properties())
                tables.Add(property.Name, new Table(property.Name, (JObject)property.Value));
        }
    }
}
