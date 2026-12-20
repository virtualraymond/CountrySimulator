using System;
using Ledger.Simulation;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

string row;
while ((row = Console.ReadLine()) != null)
    Console.WriteLine(LabourPayments.Pay(JObject.Parse(row)).ToString(Formatting.None));
