using System;
using System.IO;
using Ledger.Simulation;
using Newtonsoft.Json.Linq;

string dir = args[0];
var catalog = JArray.Parse(File.ReadAllText(Path.Combine(dir, "catalog.json")));
var tables = new GameTables(File.ReadAllText(Path.Combine(dir, "aurelith.json")), (string)catalog[0]["hash"]);
var test = JObject.Parse(Console.In.ReadToEnd());
var save = new SaveEnvelope(test["opening"].ToString());
var result = new JArray();
var queue = new CommandInbox(save,tables);
void Register() => queue.Register("defer", (cmd, reasons) =>
{
    foreach (JObject child in cmd["args"]["commands"]) queue.Issue(child);
});
Register();
foreach (var action in test["actions"])
{
    var reasons = new JArray();
    var receipts = new JArray();
    if (action["player"] is JObject player) queue.Enqueue(player,(bool?)action["receipt"] ?? false);
    if (action["issue"] is JObject issue) queue.Issue(issue);
    if (action["reload"] != null)
    {
        save = new SaveEnvelope(save.Serialize());
        queue = new CommandInbox(save,tables);
        Register();
    }
    var before = save.Inbox.DeepClone();
    if (action["drain"] != null) queue.Drain(reasons, receipts);
    var w = save.State;
    var nations = w["nations"];
    result.Add(new JObject {
        ["before"] = before, ["after"] = save.Inbox.DeepClone(), ["reasons"] = reasons, ["receipts"] = receipts,
        ["alerts"] = w["alerts"].DeepClone(), ["setup"] = w["setup"].DeepClone(), ["econ"] = nations["econ"],
        ["plan"] = nations["planOrder"].DeepClone(), ["decrees"] = nations["decrees"].DeepClone(),
        ["stores"] = nations["storeOrders"].DeepClone(), ["output"] = w["mods"]["output"] });
}
Console.Write(result.ToString(Newtonsoft.Json.Formatting.None));
