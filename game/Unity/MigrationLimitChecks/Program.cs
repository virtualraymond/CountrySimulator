using System;
using Ledger.Simulation;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

string line;
while ((line = Console.ReadLine()) != null)
{
    var packet = JObject.Parse(line);
    var result = args.Length > 0 && args[0] == "distress" ? Distress.Run(packet) : MigrationLimits.Run(packet);
    Console.WriteLine(result.ToString(Formatting.None));
}
