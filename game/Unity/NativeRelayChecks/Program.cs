using System;
using System.IO;
using System.IO.Compression;
using System.Collections.Generic;
using Ledger.Simulation;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

var id = args[1];
using var file = File.OpenRead(Path.Combine(args[0], id + ".opening.gz"));
using var reader = new StreamReader(new GZipStream(file, CompressionMode.Decompress));
var world = new NativeWorld(new SaveEnvelope(reader.ReadToEnd()), NativeData.Load(args[0], id));
var state = world.State;
var trade = state["trade"];
var scratch = new JObject();
NativeRelay.Freeze(world, scratch);
if ((bool?)trade["network"] != true && scratch["offers"] != null) throw new Exception("Network disabled");
trade["network"] = true;
trade["routes"] = new JArray();
var price = world.Column<double>(state["markets"]["pe"]);
var flow = world.Column<double>(state["markets"]["flowAvg"]);
for (int i = 0; i < price.Length; i++)
{
    price[i] = 1 + i % 11;
    flow[i] = 1;
}
NativeRelay.Freeze(world, scratch);
var results = new JArray();
for (int pass = 0; pass < 2; pass++)
{
    if (pass == 1)
    {
        var closed = world.Column<byte>(state["legs"]["closed"]);
        for (int i = 0; i < closed.Length; i += 3) closed[i] = 1;
        for (int i = 0; i < price.Length; i += 7) price[i] = 0.25;
    }
    var winners = new JArray();
    scratch["inventory"] = NativeTraders.Inventory(world);
    NativeRelay.Run(world, scratch, new Dictionary<string,JObject>(), (nation,src,dst,path,c) =>
        winners.Add(new JArray(nation, src, dst, path.Good, new JArray(path.Legs), new JArray(path.Modes),
            new JArray(path.Dir), c.SrcPrice, c.Before, c.After, c.Fx, c.Tariff, c.Subsidy,
            c.ExpTariff, c.ImpSub, c.Border, c.Landed, c.CostUnit, c.CostN)));
    results.Add(winners);
}
Console.WriteLine(new JObject { ["offers"] = scratch["offers"], ["results"] = results }.ToString(Formatting.None));
