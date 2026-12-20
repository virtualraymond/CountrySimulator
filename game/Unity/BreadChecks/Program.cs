using System;
using Ledger.Simulation;
using Newtonsoft.Json.Linq;

string line;
while ((line = Console.ReadLine()) != null)
{
    var data = JObject.Parse(line);
    var packet = (JObject)data["packet"];
    var result = (string)data["phase"] == "bread" ? Bread.Flags(packet) : Bread.Unrest(packet);
    Console.WriteLine(result.ToString(Newtonsoft.Json.Formatting.None));
}
