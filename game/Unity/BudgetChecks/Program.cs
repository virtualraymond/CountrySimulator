using System;
using System.IO;
using Ledger.Simulation;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

var tables = new GameTables(File.ReadAllText(Path.Combine(args[0], args[1] + ".json")), args[2]);
var input = GameTables.ReadJson(Console.In.ReadToEnd());
Console.Write(HouseholdBudget.Run(input, tables).ToString(Formatting.None));
