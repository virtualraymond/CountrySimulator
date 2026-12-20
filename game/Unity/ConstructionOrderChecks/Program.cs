using System;
using Ledger.Simulation;
using Newtonsoft.Json;

string json = Console.ReadLine();
var tables = new GameTables(json, GameTables.HashText(json));
string line;
while ((line = Console.ReadLine()) != null)
    Console.WriteLine(ConstructionOrders.Run(GameTables.ReadJson(line), tables).ToString(Formatting.None));
