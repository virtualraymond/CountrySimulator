using System;
using System.IO;
using System.Collections.Generic;
using Ledger.Simulation;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

var maps = new Dictionary<string, GameTables>();
foreach (var row in JArray.Parse(File.ReadAllText(Path.Combine(args[0],"catalog.json"))))
{
    var id = (string)row["id"];
    if (id == "aurelith" || id == "test5")
        maps.Add(id, new GameTables(File.ReadAllText(Path.Combine(args[0],id+".json")),(string)row["hash"]));
}
string line;
while ((line=Console.ReadLine())!=null)
{
    var packet = GameTables.ReadJson(line);
    var result = LabourExpectations.Compute(packet,maps[(string)packet["map"]]);
    Console.WriteLine(result.ToString(Formatting.None));
}
