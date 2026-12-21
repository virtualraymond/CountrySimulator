using System;
using System.IO;
using System.IO.Compression;
using System.Linq;
using Ledger.Simulation;
using Newtonsoft.Json.Linq;

string id = args[1];
if (args.Length > 2 && args[2] == "--native")
{
    Console.InputEncoding = Console.OutputEncoding = new System.Text.UTF8Encoding(false);
    var data = NativeData.Load(args[0], id);
    using var file = File.OpenRead(Path.Combine(args[0], id + ".opening.gz"));
    using var reader = new StreamReader(new GZipStream(file, CompressionMode.Decompress));
    var opening = GameTables.ReadJson(reader.ReadToEnd());
    string request;
    while ((request = Console.ReadLine()) != null)
    {
        var trade = (JObject)opening["state"]["trade"];
        var test = GameTables.ReadJson(request);
        trade["routes"] = test["routes"];
        opening["state"]["banks"]["gold"] = test["gold"];
        trade["lots"] = new JArray();
        var world = new NativeWorld(new SaveEnvelope(opening), data);
        var reasons = new JArray();
        var spent = Enumerable.Repeat(1.27, (int)world.State["dims"]["nNations"]).ToArray();
        var scratch = new JObject { ["tradeSpent"] = world.AddColumn(spent) };
        NativeDispatch.Run(world, reasons, scratch);
        var state = world.Capture().State;
        var result = new JObject { ["spent"] = new JArray(spent), ["log"] = reasons };
        foreach (string key in new[] { "trade", "stocks", "flows", "fin", "banks", "legs", "nations", "continent", "diplo", "fiscal" })
            if (state[key] != null) result[key] = state[key];
        Console.WriteLine(result.ToString(Newtonsoft.Json.Formatting.None));
    }
    return;
}
var catalog = JArray.Parse(File.ReadAllText(Path.Combine(args[0], "catalog.json")));
var tables = new GameTables(File.ReadAllText(Path.Combine(args[0], id + ".json")),
    (string)catalog.First(x => (string)x["id"] == id)["hash"]);
string line;
while ((line = Console.ReadLine()) != null)
{
    var output = Dispatch.Run(GameTables.ReadJson(line), tables);
    Console.WriteLine(output.ToString(Newtonsoft.Json.Formatting.None));
}
