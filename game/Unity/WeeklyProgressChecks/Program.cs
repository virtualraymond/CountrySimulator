using System;
using Ledger.Simulation;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

string line;
while ((line = Console.ReadLine()) != null)
{
    var request=JObject.Parse(line);
    Console.WriteLine(ProgressStage.Run((string)request["phase"],(JObject)request["packet"]).ToString(Formatting.None));
}
