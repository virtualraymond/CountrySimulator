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
            var entry = catalog.OfType<JObject>().SingleOrDefault(e => Scalar.Text(e["id"]) == map);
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
                    Scalar.Text(table["table"]) != name || !(table["rows"] is JArray rows))
                    throw new InvalidDataException("Invalid ordered table " + name);
                var canonical = setup.Tables[name];
                if (rows.Count != canonical.Count || Scalar.OptionalInteger(table["schemaVersion"]) != canonical.Version)
                    throw new InvalidDataException("Unexpected table version or size for " + name);
                var index = new JObject();
                for (int i = 0; i < rows.Count; i++)
                {
                    if (!JToken.DeepEquals(rows[i], canonical[i]))
                        throw new InvalidDataException($"Mismatched row {i} in {name}");
                    index.Add(Scalar.Text(canonical[i]["id"]), i);
                }
                table.Remove("rows");
                property.Value = new JObject {
                    ["table"] = name, ["schemaVersion"] = canonical.Version,
                    ["rows"] = rows, ["index"] = index
                };
            }
            var parameters = GameTables.ReadJson(File.ReadAllText(Path.Combine(directory, setup.Map + ".native.json")));
            if (Scalar.Text(parameters["hash"]) != setup.Tables.Hash || !(parameters["labourParams"] is JObject))
                throw new InvalidDataException("Static parameters do not match campaign");
            parameters.Remove("hash");
            foreach (var field in parameters.Properties()) data.Add(field.Name, field.Value);
            string events = Path.Combine(directory, "events.json");
            if (!File.Exists(events)) events = Path.Combine(directory, "Runtime", "events.json");
            data.Add("eventCopy", GameTables.ReadJson(File.ReadAllText(events)));
            data.AddAnnotation(setup.Tables);
            return data;
        }
    }
}
