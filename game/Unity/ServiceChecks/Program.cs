using System;
using System.IO;
using Ledger.Simulation;
using Newtonsoft.Json.Linq;

string line, map = null;
GameTables tables = null;
int cases = 0, cells = 0;
while ((line = Console.ReadLine()) != null)
{
    JObject test = GameTables.ReadJson(line);
    if (map != (string)test["map"])
    {
        map = (string)test["map"];
        tables = new GameTables(File.ReadAllText(Path.Combine(args[0], map + ".json")), (string)test["hash"]);
    }
    var state = (JObject)test["state"];
    var expected = (JObject)test["expected"];
    ServiceBases.Initialize(state, tables);
    var actual = (JObject)state["services"];
    foreach (var p in expected.Properties())
    {
        if (!JToken.DeepEquals(p.Value, actual[p.Name]))
            throw new Exception($"{map}/{test["label"]} mismatch in services.{p.Name}");
        if (p.Value is JObject data && data["$ta"] != null) cells += SaveArrays.Decode(data).Length;
    }
    if (actual.Count != expected.Count) throw new Exception("Unexpected service columns");
    cases++;
}
Console.WriteLine($"Matched {cells} service values across {cases} fixtures.");
