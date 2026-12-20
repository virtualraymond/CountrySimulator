using System;
using System.IO;
using Ledger.Simulation;

var tables = new GameTables(File.ReadAllText(Path.Combine(args[0], args[1] + ".json")), args[2]);
string line;
while ((line = Console.ReadLine()) != null)
    Console.WriteLine(Convert.ToBase64String(OfferGraph.Build(Convert.FromBase64String(line), tables)));
