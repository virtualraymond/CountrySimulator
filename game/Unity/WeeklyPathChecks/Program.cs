using System;
using Ledger.Simulation;
using Newtonsoft.Json.Linq;

string line;
while ((line = Console.ReadLine()) != null)
{
    var result = WeeklyPaths.Run(JObject.Parse(line));
    Console.WriteLine(result.ToString(Newtonsoft.Json.Formatting.None));
}
