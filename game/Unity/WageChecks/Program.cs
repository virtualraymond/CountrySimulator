using System;
using Ledger.Simulation;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

string row;
while ((row = Console.ReadLine()) != null)
    Console.WriteLine(LabourWages.Derive(JObject.Parse(row)).ToString(Formatting.None));
