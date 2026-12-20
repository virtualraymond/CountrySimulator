using System;
using Ledger.Simulation;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

var data = NativeData.Load(args[0], "aurelith");
string line;
while ((line = Console.ReadLine()) != null)
{
    var test = GameTables.ReadJson(line);
    var world = new NativeWorld(new SaveEnvelope(test["save"].ToString(Formatting.None)), data);
    var scratch = new JObject { ["politicsPin"] = test["pin"] };
    var reasons = new JArray();
    NativePolitics.Yearly(world, reasons, scratch);
    NativePolitics.Windows(world, reasons, scratch);
    NativePolitics.History(world, reasons, scratch);
    Console.WriteLine(world.Capture().State["politics"].ToString(Formatting.None));
}
