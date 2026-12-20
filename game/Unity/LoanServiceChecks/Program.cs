using System;
using Ledger.Simulation;

string line;
while ((line = Console.ReadLine()) != null)
{
    var output = LoanService.Run(GameTables.ReadJson(line));
    Console.WriteLine(output.ToString(Newtonsoft.Json.Formatting.None));
}
