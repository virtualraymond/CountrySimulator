using System;
using System.IO;
using Ledger.Simulation;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

Console.InputEncoding = Console.OutputEncoding = new System.Text.UTF8Encoding(false);
var input = JObject.Parse(Console.In.ReadToEnd());
foreach (string json in (JArray)input["invalid"])
{
    try { RandomStreams.Restore(JObject.Parse(json)); }
    catch (InvalidDataException) { continue; }
    throw new Exception("Accepted invalid stream " + json);
}
var results = new JArray();
foreach (string json in (JArray)input["valid"])
{
    var rng = RandomStreams.Restore(JObject.Parse(json));
    var snapshot = rng.CaptureState();
    var fork = rng.Fork();
    fork["events"].Next();
    fork["new"].Normal();
    if (!JToken.DeepEquals(snapshot, rng.CaptureState())) throw new Exception("Fork leaked");
    var draws = new JArray();
    for (int i = 0; i < 256; i++)
    {
        if (i == 127) rng = RandomStreams.Restore(JObject.Parse(rng.CaptureState().ToString(Formatting.None)));
        var r = rng[(string)input["names"][i % 5]];
        draws.Add(r.NextU32());
        draws.Add(r.Pick(new[] { 4, 1, 9 }));
        draws.Add(r.Chance(0.27));
        draws.Add(BitConverter.DoubleToInt64Bits(r.Normal()).ToString("x16"));
        draws.Add(BitConverter.DoubleToInt64Bits(r.Range(-235, 12)).ToString("x16"));
    }
    results.Add(new JArray(snapshot, draws, rng.CaptureState()));
}
Console.Write(results.ToString(Formatting.None));
