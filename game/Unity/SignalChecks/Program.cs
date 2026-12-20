using System;
using Ledger.Simulation;
using Newtonsoft.Json;

string line;
while ((line = Console.ReadLine()) != null)
    Console.WriteLine(LabourSignals.Compute(GameTables.ReadJson(line)).ToString(Formatting.None));
