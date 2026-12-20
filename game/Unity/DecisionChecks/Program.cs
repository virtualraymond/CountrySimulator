using System;
using System.IO;
using Ledger.Simulation;
using Newtonsoft.Json.Linq;

string line;
while ((line = Console.ReadLine()) != null)
{
    var packet = GameTables.ReadJson(line);
    LabourDemand demand = null;
    if (packet["staffing"] is JObject staffing)
    {
        demand = new LabourDemand(staffing);
        demand.SupplyStaff((JArray)packet["rows"]);
    }
    int calls = 0;
    var result = LabourDecisions.Decide(packet, (bool)packet["native"] ? prior =>
    {
        calls++;
        if (prior.Count != (int)packet["first"]) throw new Exception("National wage timing");
        var means = demand.NationMean(prior);
        if (!JToken.DeepEquals(new JArray(means),new JArray(packet["means"].ToObject<double[]>())))
            throw new Exception("National mean mismatch");
        return means;
    } : null);
    if (calls != (int)packet["calls"]) throw new Exception("National wage snapshot count");
    using var text = new StringWriter(System.Globalization.CultureInfo.InvariantCulture);
    using var writer = new SaveWriter(text);
    result.WriteTo(writer);
    Console.WriteLine(text.ToString());
}
