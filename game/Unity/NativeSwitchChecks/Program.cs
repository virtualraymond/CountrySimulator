using System;
using System.IO;
using System.Linq;
using Ledger.Simulation;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

var data = GameTables.ReadJson(File.ReadAllText(args[0]));
var tables = new GameTables(File.ReadAllText(args[1]), args[2]);
data.AddAnnotation(tables);
foreach (var p in data.Properties())
{
    var index = new JObject();
    int i = 0;
    foreach (var row in p.Value["rows"]) index[(string)row["id"]] = i++;
    p.Value["index"] = index;
}
data.Merge(GameTables.ReadJson(Console.ReadLine()));
var world = new NativeWorld(new SaveEnvelope(Console.ReadLine()), data);
var scratch = new JObject();
var reasons = new JArray();
var buildings = (JArray)world.State["buildings"];
var locks = new JArray(buildings.Select((b,i) => NativeInvestment.NextSwitchWeek(b,i)));
NativePrivatization.Run(world,reasons,scratch,0);
var switches = NativeInvestment.SwitchCandidates(world,reasons,scratch,0,0);
var chosen = switches.FirstOrDefault();
if (chosen != null)
{
    NativeInvestment.UpgradeOnUnlock(world,reasons,scratch,0,(int)chosen["b"],new JArray(chosen["alt"]["id"]));
}
NativeInvestment.Reopen(world,reasons,scratch,0,new JArray());
Console.WriteLine(new JObject { ["locks"] = locks, ["switches"] = switches, ["reasons"] = reasons,
    ["buildings"] = world.Capture().State["buildings"], ["treasury"] = world.Column<double>(world.State["nations"]["treasury"])[0],
    ["pool"] = world.Column<double>(world.State["nations"]["ownersCash"])[0] }.ToString(Formatting.None));
