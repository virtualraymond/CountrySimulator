using System;
using Ledger.Simulation;
using Newtonsoft.Json.Linq;

string line;
AutoBuild planner = null;
while ((line = Console.ReadLine()) != null)
{
    var packet = JObject.Parse(line);
    if ((string)packet["mode"] == "capacity") planner = new AutoBuild();
    var result = planner.Run(packet);
    Console.WriteLine(result.ToString(Newtonsoft.Json.Formatting.None));
}
