using System;
using System.IO;
using Ledger.Simulation;
using Newtonsoft.Json.Linq;

string line;
GameTables tables = null;
while ((line = Console.ReadLine()) != null)
{
    var test = JObject.Parse(line);
    if (tables == null)
    {
        string source = (string)test["source"] ?? File.ReadAllText(Path.Combine(args[0], args[1] + ".json"));
        tables = new GameTables(source, (string)test["hash"] ?? GameTables.HashText(source));
    }
    var edges = new TransportEdges((JObject)test["packet"], tables);
    foreach (int kind in test["kinds"].Values<int>())
        Console.WriteLine(Convert.ToBase64String(edges.Build(kind)));
}
