using Ledger.Simulation;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;
using System;

Console.InputEncoding = Console.OutputEncoding = new System.Text.UTF8Encoding(false);
var input = GameTables.ReadJson(Console.In.ReadToEnd());
var json = input["tables"].ToString(Formatting.None);
var data = (JObject)input["tables"];
data.AddAnnotation(new GameTables(json, GameTables.HashText(json)));
foreach (var table in data.Properties())
{
    var index = new JObject();
    int i = 0;
    foreach (var row in table.Value["rows"]) index[(string)row["id"]] = i++;
    table.Value["index"] = index;
}
if (input["parameters"] is JObject extra)
    foreach (var field in extra.Properties()) data.Add(field.Name,field.Value);
var world = new NativeWorld(new SaveEnvelope((JObject)input["save"]),data);
var quote = new JObject { ["landed"] = 1.0 };
NativeRoutes.StoreCosts(quote,new RouteCosts.Breakdown { Landed = Math.BitIncrement(1) },2);
if ((double)quote["landed"] != Math.BitIncrement(1)) throw new Exception("Lost one ULP");
if (input["player"] != null)
{
    int player = (int)input["player"];
    var view = new JObject();
    var reader = new TradeViews();
    string before = world.Capture().Serialize();
    reader.Record(world,player,new JObject(),(JArray)input["reasons"]);
    reader.Read(world,player,"trade",view);
    var second = new JObject();
    reader.Read(world,player,"trade",second);
    if (view.ToString(Formatting.None) != second.ToString(Formatting.None))
        throw new Exception("Repeat inspection changed Trade output");
    if (before != world.Capture().Serialize()) throw new Exception("Trade inspection changed the save");
    Console.Write(view["trade"].ToString(Formatting.None));
    return;
}
var scratch = new JObject { ["inventory"] = world.State["inventory"] ?? NativeTraders.Inventory(world) };
var reasons = new JArray();
NativeRoutes.Run(world,reasons,scratch);
Console.Write(new JObject { ["routes"] = world.State["trade"]["routes"], ["reasons"] = reasons }.ToString(Formatting.None));
