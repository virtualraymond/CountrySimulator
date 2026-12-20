using System;
using System.IO;
using System.Linq;
using Ledger.Simulation;
using Newtonsoft.Json.Linq;

string id = args[1];
var catalog = JArray.Parse(File.ReadAllText(Path.Combine(args[0], "catalog.json")));
var tables = new GameTables(File.ReadAllText(Path.Combine(args[0], id + ".json")),
    (string)catalog.First(x => (string)x["id"] == id)["hash"]);
var graph = new RouteUnits(tables);
var candidate = new RouteUnits.Steps();
int index = 0, checks = 0;
var steam = Enumerable.Range(0, tables["states"].Count).Select(i => (byte)(i % 2)).ToArray();
var reversed = steam.Select(x => (byte)(1 - x)).ToArray();
string line;
while ((line = Console.ReadLine()) != null)
{
    var data = GameTables.ReadJson(line);
    var r = RouteUnits.Route.FromJson((JObject)data["route"]);
    var expected = (JArray)data["expected"];
    int pos = 0;
    void Check(double value)
    {
        var field = expected[pos++];
        double js = field.Type == JTokenType.String ?
            (string)field == "NaN" ? double.NaN : double.PositiveInfinity : (double)field;
        if (!value.Equals(js))
            throw new Exception($"{id} fixture {index} value {pos}: C# {value:R}, JS {js:R}, route {data["route"]}");
        checks++;
    }
    Check(graph.BulkAt(r.Good));
    Check(graph.ClassAt(r.Good));
    Check(graph.LagOf(r));
    Check(graph.SeaUnitsOf(r.Good, r.Sea));
    foreach (var (ports, free) in new[] { (steam, false), (reversed, false), (steam, true) })
    {
        var kept = graph.UnitsOf(r, ports, free);
        if (kept != graph.UnitsOf(r, (byte[])ports.Clone(), free)) throw new Exception("Missed reusable route");
        graph.StepUnitsNow(r, ports, free, candidate);
        Check(kept.Land.Length);
        foreach (int leg in kept.Land) Check(leg);
        Check(candidate.Count);
        for (int i = 0; i < kept.Count; i++)
        {
            Check(kept.Start[i]);
            Check(kept.Plan[i]);
            Check(kept.Road[i]);
            Check(candidate.Start[i]);
            Check(candidate.Plan[i]);
            Check(candidate.Road[i]);
            Check(RouteUnits.StepUnits(kept, r, i, RouteUnits.Road));
        }
    }
    if (pos != expected.Count) throw new Exception("Unexpected result length");
    var original = graph.UnitsOf(r, steam);
    r.Dir = (int[])r.Dir.Clone();
    if (original == graph.UnitsOf(r, steam)) throw new Exception("Stale path");
    index++;
}
Console.WriteLine($"{id}: {index} routes, {checks} values matched");
