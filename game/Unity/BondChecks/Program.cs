using System;
using System.IO;
using Ledger.Simulation;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

var tables = new GameTables(File.ReadAllText(Path.Combine(args[0], args[1] + ".json")), args[2]);
string line;
while ((line = Console.ReadLine()) != null)
{
    var packet = JObject.Parse(line);
    var result = args[3] == "month" ? Bonds.Month(packet, tables) : Bonds.Run(packet, tables);
    Console.WriteLine(result.ToString(Formatting.None));
}
