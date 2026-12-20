using System;
using System.IO;
using Ledger.Simulation;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

var text = File.ReadAllText(args[0]);
var data = GameTables.ReadJson(text);
data.AddAnnotation(new GameTables(text, GameTables.HashText(text)));
string line;
while ((line = Console.ReadLine()) != null)
{
    var input = GameTables.ReadJson(line);
    int n = (int)input["n"];
    var w = new NativeWorld(new SaveEnvelope((JObject)input["save"]), data);
    var before = w.Capture().Snapshot();
    var response = new JObject { ["services"] = LawDetails.Services(w,n), ["movements"] = LawDetails.Movements(w,n) };
    if (!JToken.DeepEquals(before,w.Capture().Snapshot())) throw new Exception("Inspection mutated the world");
    Console.WriteLine(response.ToString(Formatting.None));
}
