using System;
using Ledger.Simulation;
using Newtonsoft.Json.Linq;

var movements = new PoliticalMovements(); string line;
while ((line = Console.ReadLine()) != null)
{
    var result = movements.Run(JObject.Parse(line));
    Console.WriteLine(result.ToString(Newtonsoft.Json.Formatting.None));
}
