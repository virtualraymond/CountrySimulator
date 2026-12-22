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
var change = JObject.Parse(Console.In.ReadToEnd());
foreach (var field in change.Properties())
{
    var owner = world.State;
    var keys = field.Name.Split('.');
    for (int i=0;i<keys.Length-1;i++) owner=(JObject)(owner[keys[i]] ??= new JObject());
    owner[keys[keys.Length-1]]=field.Value is JObject data && data["$ta"]!=null ?
        world.AddColumn(SaveArrays.Decode(data)) : field.Value;
}
var results = new JArray();
var views = new StatusViews();
var markets = new MarketViews();
for (int n=0;n<(int)world.State["dims"]["nNations"];n++)
{
    var view = new JObject();
    if (n == 0) views.Record(world,n,new JObject(),new JArray());
    views.Read(world,n,null,view);
    var routes = new JObject();
    foreach (string route in new[] {"watch","olmarket","olgoods"})
    {
        string panel = "ui/" + route;
        var result = new JObject();
        views.Read(world,n,panel + "|",result);
        markets.Read(world,n,panel + "|",result);
        var capture = new JObject();
        views.Read(world,n,panel,capture);
        markets.Read(world,n,panel,capture);
        if (!JToken.DeepEquals(result,capture)) throw new Exception(panel+" differs between navigation and layout checks");
        routes[route] = result;
    }
    view["routes"] = routes;
    results.Add(view);
}
// Exercise one compact opening per map without adding to the noncompact fixture output.
if (!change.HasValues)
{
    const int player = 0;
    var compact = new JObject();
    views.Read(world,player,null,compact,compact:true);
    var movements = LawDetails.Movements(world,player);
    var population = new JObject();
    new PopulationViews().Read(world,player,"population",population,omitHouseholds:true);
    var hud = compact["statusUI"];
    void Compare(string metric, double? actual, double? expected, double tolerance)
    {
        if (!(actual.HasValue && expected.HasValue && Math.Abs(actual.Value-expected.Value)<=tolerance))
            throw new Exception($"{map} nation {player} {metric}: HUD {actual}, report {expected}");
    }
    Compare("free Authority",(double?)hud?["authority"]?["free"],(double?)movements?["authority"]?["free"],0);
    // The report groups households by stratum before weighting the national mean.
    Compare("living",(double?)hud?["people"]?["living"],(double?)population["report"]?["living"],1e-9);
}
Console.Write(results.ToString(Newtonsoft.Json.Formatting.None));
