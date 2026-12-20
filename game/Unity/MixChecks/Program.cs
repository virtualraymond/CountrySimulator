using System;
using System.IO;
using System.Linq;
using Ledger.Simulation;
using Newtonsoft.Json.Linq;

string id = args[1];
var catalog = JArray.Parse(File.ReadAllText(Path.Combine(args[0], "catalog.json")));
var tables = new GameTables(File.ReadAllText(Path.Combine(args[0], id + ".json")),
    (string)catalog.First(x => (string)x["id"] == id)["hash"]);
var model = new HouseholdMix(tables);
string line;
while ((line = Console.ReadLine()) != null)
{
    var packet = GameTables.ReadJson(line);
    var output = HouseholdMix.Run(packet, tables);
    var data = Convert.FromBase64String((string)packet["referenceSupply"]);
    var supply = new double[data.Length / 8];
    Buffer.BlockCopy(data, 0, supply, 0, data.Length);
    var orders = model.MarketSupply(packet["referenceOwners"].ToObject<int[]>(), supply);
    var bytes = new byte[orders.Length * 8];
    Buffer.BlockCopy(orders, 0, bytes, 0, bytes.Length);
    output["marketSupply"] = Convert.ToBase64String(bytes);
    Console.WriteLine(output.ToString(Newtonsoft.Json.Formatting.None));
}
