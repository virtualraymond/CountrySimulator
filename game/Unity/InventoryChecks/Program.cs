using System;
using System.IO;
using Ledger.Simulation;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

string line, map = null;
GameTables tables = null;
while ((line = Console.ReadLine()) != null)
{
    var test = JObject.Parse(line);
    if (map != (string)test["id"])
    {
        map = (string)test["id"];
        tables = new GameTables(File.ReadAllText(Path.Combine(args[0], map + ".json")), (string)test["hash"]);
    }
    Console.WriteLine(Inventory.Compute((JObject)test["packet"], tables).ToString(Formatting.None));
}
