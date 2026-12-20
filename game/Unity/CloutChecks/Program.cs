using System;
using System.IO;
using System.Linq;
using Ledger.Simulation;
using Newtonsoft.Json.Linq;

string id = args[1];
var catalog = JArray.Parse(File.ReadAllText(Path.Combine(args[0], "catalog.json")));
var tables = new GameTables(File.ReadAllText(Path.Combine(args[0], id + ".json")),
    (string)catalog.First(x => (string)x["id"] == id)["hash"]);
string line;
Clout clout = null;
while ((line = Console.ReadLine()) != null)
{
    var request = GameTables.ReadJson(line);
    var packet = (JObject)request["packet"];
    var output = (string)request["phase"] == "clout" ? (clout = new Clout()).Count(packet, tables) : clout.Shares(packet);
    Console.WriteLine(output.ToString(Newtonsoft.Json.Formatting.None));
}
