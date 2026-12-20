using System;
using Ledger.Simulation;
using Newtonsoft.Json.Linq;

string line;
while ((line = Console.ReadLine()) != null)
{
    var fixture = JObject.Parse(line);
    var growth = new InstitutionGrowth((JObject)fixture["packet"]);
    foreach (var day in fixture["days"].Values<int>())
    {
        string result = growth.AdvanceTo(day);
        if (growth.AdvanceTo(day) != result) throw new Exception("Repeated day changed sizes");
        Console.WriteLine(result);
    }
}
