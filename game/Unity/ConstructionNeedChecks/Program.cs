using System;
using System.IO;
using Ledger.Simulation;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

var tables = new GameTables(File.ReadAllText(Path.Combine(args[0], args[1] + ".json")), args[2]);
string line;
while ((line = Console.ReadLine()) != null)
    Console.WriteLine(ConstructionNeed.Run(JObject.Parse(line), tables).ToString(Formatting.None));
