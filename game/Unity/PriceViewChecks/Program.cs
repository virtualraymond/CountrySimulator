using System;
using System.IO;
using System.IO.Compression;
using Ledger.Simulation;
using Newtonsoft.Json.Linq;

string root = args[0], map = args[1];
using var opening = File.OpenRead(Path.Combine(root,map+".opening.gz"));
using var zip = new GZipStream(opening,CompressionMode.Decompress);
using var reader = new StreamReader(zip);
var world = new NativeWorld(new SaveEnvelope(reader.ReadToEnd()),NativeData.Load(root,map));
var results = new JArray();
var views = new ExplanationViews();
views.BindForPriceChecks(world);
foreach(var fixture in JArray.Parse(Console.In.ReadToEnd()))
{
    foreach(var change in ((JObject)fixture["changes"]).Properties())
    {
        var keys=change.Name.Split('.');
        JToken owner=world.State;
        for(int i=0;i<keys.Length-1;i++)owner=owner[keys[i]];
        owner[keys[keys.Length-1]]=change.Value;
    }
    foreach(string id in fixture["ids"]) results.Add(views.Explain(id));
}
Console.Write(results.ToString(Newtonsoft.Json.Formatting.None));
namespace Ledger.Simulation
{
    public sealed partial class ExplanationViews
    {
        public void BindForPriceChecks(NativeWorld world) => Bind(world,0);
    }
}
