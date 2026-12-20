using System;
using System.IO;
using Ledger.Simulation;
using Newtonsoft.Json.Linq;

string dir = args[0];
var catalog = JArray.Parse(File.ReadAllText(Path.Combine(dir, "catalog.json")));
var tables = new GameTables(File.ReadAllText(Path.Combine(dir, "aurelith.json")), (string)catalog[0]["hash"]);
var goals = (JObject)JObject.Parse(File.ReadAllText(Path.Combine(dir, "setup.json")))["goals"];
var test = JObject.Parse(Console.In.ReadToEnd());
var save = new SaveEnvelope(test["opening"].ToString());
var answers = new JArray();
foreach (var action in test["actions"])
{
    var reasons = new JArray();
    var world = save.State;
    world["week"] = action["week"];
    world["alerts"] = new JArray();
    if (action["cmd"] is JObject cmd) ProgressCommands.Apply(save, tables, cmd, reasons);
    if ((string)action["stage"] == "weekly") NationalPaths.Weekly(save, tables);
    if ((string)action["stage"] == "yearEnd") NationalPaths.YearEnd(save, tables, reasons);
    var progress = world["progress"];
    answers.Add(new JObject { ["alerts"] = world["alerts"], ["reasons"] = reasons, ["setup"] = world["setup"].DeepClone(),
        ["fork"] = progress["fork"], ["forkWeek"] = progress["forkWeek"] });
    save = new SaveEnvelope(save.Serialize());
}
var paths = new PathGoals(save, tables, goals);
var window = new SampleWindow();
var all = new JArray();
for (int n = 0; n < tables["nations"].Count; n++)
    foreach (var archetype in goals.Properties())
        foreach (var set in archetype.Value)
            foreach (JObject goal in set)
            {
                double value = paths.Value(n, goal, window);
                double progress = PathGoals.Progress(value, (double)goal["x"], (string)goal["kind"]);
                all.Add(new JArray(value, progress, PathGoals.Points(progress)));
            }
var result = new JObject { ["answers"] = answers, ["all"] = all, ["points"] = new JArray(paths.Score(window)),
    ["progress"] = save.State["verdict"]["goal"] };
var scores = new JArray();
foreach (var mode in test["modes"])
{
    save.State["verdict"]["acc"]["weeks"] = mode["weeks"];
    save.State["progress"]["over"] = new JObject { ["nation"] = 0, ["kind"] = "collapse" };
    var trace = new JArray();
    new VerdictWindow(save, tables, (bool)mode["early"]).Score(new PathGoals(save, tables, goals), trace);
    var output = new JObject { ["trace"] = trace };
    foreach (var key in test["fields"]) output[(string)key] = save.State["verdict"][(string)key];
    scores.Add(output);
}
result["scores"] = scores;
Console.Write(result.ToString(Newtonsoft.Json.Formatting.None));

sealed class SampleWindow : PathGoals.IWindow
{
    public double MadeShare(int n, int g) => (n + g) / 100.0;
    public double ServiceShare(int n, int s) => (n + s) / 20.0;
    public double WageGrowth(int n) => (n + 1) / 4.0;
    public double PopulationRatio(int n) => (n + 3) / 2.0;
}
