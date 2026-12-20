using System;
using System.IO;
using Ledger.Simulation;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

string line;
GameTables tables = null;
while ((line = Console.ReadLine()) != null)
{
    var test = JObject.Parse(line);
    tables ??= new GameTables(File.ReadAllText(Path.Combine(args[0], (string)test["id"] + ".json")), (string)test["hash"]);
    var packet = OfferPacket.Build(test["packet"] as JObject, tables);
    var result = new JObject { ["packet"] = packet, ["offers"] = packet == null ? null : RelayOffers.Run(packet) };
    Console.WriteLine(result.ToString(Formatting.None));
}
