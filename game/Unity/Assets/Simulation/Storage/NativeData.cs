using System;
using System.IO;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    // The canonical file sorts object keys for hashing. Simulation loops also
    // need the original property order, preserved by the ordered content file.
    public static class NativeData
    {
        public static GameTables Tables(JObject data) =>
            data.Annotation<GameTables>() ?? throw new InvalidDataException("Missing campaign tables");

        public static JObject Load(string directory, string map)
        {
            var catalog = JArray.Parse(File.ReadAllText(Path.Combine(directory, "catalog.json")));
            var entry = catalog.OfType<JObject>().SingleOrDefault(e => (string)e["id"] == map);
            if (entry == null) throw new InvalidDataException("Unknown map");
            return Load(directory, new CampaignSetup(directory, entry));
        }

        public static JObject Load(string directory, CampaignSetup setup)
        {
            var data = GameTables.ReadJson(File.ReadAllText(Path.Combine(directory, setup.Map + ".runtime.json")));
            if (data.Count != setup.Tables.Count) throw new InvalidDataException("Unexpected table count");
            foreach (var property in data.Properties())
            {
                string name = property.Name;
                if (!setup.Tables.Has(name) || !(property.Value is JObject table) ||
                    (string)table["table"] != name || !(table["rows"] is JArray rows))
                    throw new InvalidDataException("Invalid ordered table " + name);
                var canonical = setup.Tables[name];
                if (rows.Count != canonical.Count || (int?)table["schemaVersion"] != canonical.Version)
                    throw new InvalidDataException("Unexpected table version or size for " + name);
                var index = new JObject();
                for (int i = 0; i < rows.Count; i++)
                {
                    if (!JToken.DeepEquals(rows[i], canonical[i]))
                        throw new InvalidDataException($"Mismatched row {i} in {name}");
                    index.Add((string)canonical[i]["id"], i);
                }
                foreach (var field in table.Properties().ToArray())
                    if (field.Name != "table" && field.Name != "schemaVersion" && field.Name != "rows")
                        field.Remove();
                table.Add("index", index);
            }
            data.AddAnnotation(setup.Tables);
            return data;
        }
    }
}
