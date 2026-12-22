using System;
using System.IO;
using System.Linq;
using Ledger.Simulation;
using Newtonsoft.Json.Linq;

internal static class ContentChecks
{
    public static void Run(string dir)
    {
        var catalog = JArray.Parse(File.ReadAllText(Path.Combine(dir, "catalog.json")));
        bool singleMap = catalog.Count == 1;
        foreach (var map in catalog)
        {
            string id = (string)map["id"];
            var campaign = new CampaignSetup(dir, (JObject)map);
            var tables = campaign.Tables;
            string player = (string)campaign.Nations[0]["id"];
            var opening = SaveEnvelope.NewGame(dir, campaign, player, "Port_42", "hard", true);
            File.WriteAllText(Path.Combine(dir,id+".initial"),opening.Serialize());
            using (var session = new Ledger.Player.CampaignSession(dir,dir,
                new SaveSlots(Path.Combine(dir,"slots")),campaign,opening,true))
                File.WriteAllText(Path.Combine(dir, id + ".newgame"), session.Snapshot().Serialize());
            if (singleMap)
            {
                var checkpoint = new SaveEnvelope(File.ReadAllText(Path.Combine(dir, id + ".newgame")));
                var entry = checkpoint.ResolveMap(dir, catalog, null);
                if ((string)entry?["id"] != id || checkpoint.TablesHash != tables.Hash || checkpoint.Nation != player)
                    throw new InvalidDataException("Incorrect opening save identity for " + id);
                using var restored = new Ledger.Player.CampaignSession(dir, dir,
                    new SaveSlots(Path.Combine(dir, "slots")), new CampaignSetup(dir, entry), checkpoint, fresh: false);
                File.WriteAllText(Path.Combine(dir, id + ".reloaded"), restored.Snapshot().Serialize());
            }
            var checks = new JArray();
            foreach (var nation in campaign.Nations)
            {
                string key = (string)nation["id"];
                var states = new JArray(campaign.States(key).Select(s => (string)s["id"]));
                var commands = new JArray(new[] { "gentle", "standard", "hard", "sealed" }
                    .Select(d => campaign.Command(d, key)));
                var industries = tables["states"][0]["rings"] == null ? new JArray() : new JArray(campaign.Industries(key));
                checks.Add(new JObject { ["nation"] = key, ["states"] = states, ["commands"] = commands, ["industries"] = industries });
            }
            File.WriteAllText(Path.Combine(dir, id + ".setup"), checks.ToString());
            foreach (string axis in new[] { "nations", "states", "goods" })
            {
                var table = tables[axis];
                for (int i = 0; i < table.Count; i++)
                    if (table.IndexOf((string)table[i]["id"]) != i) throw new Exception(axis);
            }
            Console.WriteLine($"{id} {tables.Hash} {tables["nations"].Count} {tables["states"].Count}");
        }
        if (singleMap) return;
        int arrays = 0;
        for (int i = 1; i <= 9; i++)
        {
            var file = Path.Combine(dir, $"ch{i}.json");
            var save = new SaveEnvelope(File.ReadAllText(file));
            foreach (var item in save.State.Descendants().OfType<JObject>().Where(o => o["$ta"] != null))
            {
                var encoded = SaveArrays.Encode((string)item["$ta"], SaveArrays.Decode(item));
                if (!JToken.DeepEquals(encoded, item)) throw new Exception(item.Path);
                arrays++;
            }
            File.WriteAllText(file + ".roundtrip", save.Serialize());
        }
        Console.WriteLine($"Checked {arrays} typed arrays");
        var sparse = new double[524289];
        sparse[0] = double.NegativeInfinity;
        sparse[524288] = -0.0;
        var data = SaveArrays.Encode("Float64Array", sparse);
        var copy = (double[])SaveArrays.Decode(data);
        if (copy[0] != sparse[0] || BitConverter.DoubleToInt64Bits(copy[524288]) != long.MinValue)
            throw new Exception("Sparse array mismatch");
        data["blocks"][1][0] = 0;
        try { SaveArrays.Decode(data); }
        catch (InvalidDataException) { return; }
        throw new Exception("Accepted overlapping blocks");
    }
}
