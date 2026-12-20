using System;
using System.Linq;
using Ledger.Simulation;
using Newtonsoft.Json.Linq;

string data = Console.ReadLine();
var tables = new GameTables(data, GameTables.HashText(data));
var recipes = new Recipes(tables);
var local = GameTables.ReadJson(Console.ReadLine());
int count = 0, values = 0, switches = 0;
string line;
while ((line = Console.ReadLine()) != null)
{
    var row = GameTables.ReadJson(line);
    var now = recipes.Find((string)row["current"]);
    var market = (JObject)local[(string)row["state"]];
    var steps = tables.Rows("methodsteps").Where(m => (string)m["building"] == now.Type &&
        (string)m["group"] != "alias" && (string)m["group"] != "retired").GroupBy(m => (string)m["group"])
        .Select(g => g.OrderBy(m => (int)m["step"]).ToArray());
    var groups = new[] { tables.Rows("methods").Where(m => (string)m["building"] == now.Type).ToArray() }.Concat(steps).ToArray();
    string[] parts = now.Id.Split('+');
    var selection = groups.Select(g => g.FirstOrDefault(m => parts.Contains((string)m["id"])) ?? g[0]).ToArray();
    int picked = Array.FindIndex(groups, g => g.Any(m => (string)m["id"] == (string)row["option"]));
    selection[picked] = groups[picked].Single(m => (string)m["id"] == (string)row["option"]);
    var locked = market["locked"].Values<string>().ToHashSet();
    var mix = MethodForecast.Resolve(groups, selection, picked, x => locked.Contains((string)x["id"]) ? "locked" : null, out string problem);
    var next = recipes.Find(string.Join("+", mix.Select(x => (string)x["id"])));
    if (next.Id != (string)row["target"] || (problem == null) != (bool)row["open"])
        throw new Exception($"{now.Id} to {row["option"]} resolved to {next.Id}, expected {row["target"]}, {problem}, open {row["open"]}");
    var forecast = MethodForecast.Compare(tables, (JObject)local[(string)row["state"]], (double)row["capacity"], now, next);
    void Check(double? a, JToken b)
    {
        if (a != (double?)b) throw new Exception($"{now.Id} to {next.Id}, {b.Path}: C# {a:R}, JS {(double?)b:R}");
        values++;
    }
    Check(forecast.Current, row["balance"][0]);
    Check(forecast.Predicted, row["balance"][1]);
    foreach (var key in new[] { "made", "used" })
    {
        foreach (var item in row[key])
        {
            string id = (string)item["good"];
            bool service = id.StartsWith("service:", StringComparison.Ordinal);
            int i = service ? recipes.ServiceIndex(id.Substring(8)) : tables["goods"].IndexOf(id);
            var x = forecast.Items.Single(f => f.Index == i && f.Service == service);
            Check(key == "made" ? x.Made : x.Used, item["qty"][0]);
            Check(key == "made" ? x.NextMade : x.NextUsed, item["qty"][1]);
            Check(x.Price, item["price"][0]);
            Check(x.NextPrice, item["price"][1]);
        }
    }
    if (forecast.Jobs.Count != row["jobs"].Count()) throw new Exception("Job count");
    foreach (var job in row["jobs"])
    {
        var x = forecast.Jobs.Single(j => j.profession == tables["professions"].IndexOf((string)job["prof"]));
        Check(x.before, job["qty"][0]);
        Check(x.after, job["qty"][1]);
    }
    count++;
    if (now.Id != next.Id) switches++;
}
if (switches == 0 || switches == count) throw new Exception("Missing active or switching cases.");
Console.WriteLine($"{count} forecasts matched ({switches} switches), {values} values");
