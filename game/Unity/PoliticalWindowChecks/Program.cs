using System;
using Ledger.Simulation;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

string line;
while ((line = Console.ReadLine()) != null)
    Console.WriteLine(PoliticalWindows.Run(JObject.Parse(line)).ToString(Formatting.None));
