using System;
using Ledger.Simulation;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

string row;
while ((row = Console.ReadLine()) != null)
    Console.WriteLine(LabourMatching.Match(JObject.Parse(row)).ToString(Formatting.None));
