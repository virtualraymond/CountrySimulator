using System;
using System.IO;
using System.Linq;
using System.Reflection;
using Ledger.Player;
using Ledger.Simulation;
using Newtonsoft.Json.Linq;

// Run the real player session without a desktop or a personal save directory.
string map=args.Length>=5 ? args[2] : "earth1836";
string content=args[0], root=args[1];
if(Directory.Exists(root))throw new IOException("Use a new diagnostic directory");
Directory.CreateDirectory(root);
var entry=JArray.Parse(File.ReadAllText(Path.Combine(content,"catalog.json")))
    .OfType<JObject>().Single(e=>(string)e["id"]==map);
if(args.Length>6 && args[6]!="--quick") MarketProbe.Load(args[6]);
var setup=new CampaignSetup(content,entry);
var slots=new SaveSlots(Path.Combine(root,"disposable"));
T Field<T>(CampaignSession session,string key) => (T)typeof(CampaignSession)
    .GetField(key,BindingFlags.Instance|BindingFlags.NonPublic).GetValue(session);
if(args.Length==3)
{
    string prior=File.ReadAllText(args[2]);
    var existing=new SaveEnvelope(prior);
    using var loaded=new CampaignSession(content,root,slots,setup,existing,false);
    var snapshot=loaded.Snapshot().Serialize();
    File.WriteAllText(Path.Combine(root,"loaded.json"),snapshot);
    if(Probe.Count!=0 || loaded.Clock.Next.Index!=0)
        throw new InvalidDataException("Existing save triggered opening settlement");
    Console.WriteLine("Existing save loaded without settlement");
    return;
}
using(var run=new CampaignSession(content,root,slots,setup,
    SaveEnvelope.NewGame(content,setup,args.Length>=5?args[3]:"usa",args.Length>=5?args[4]:"1",args.Length>=6?args[5]:"standard",false),true))
{
    var world=Field<Transactions>(run,"transaction").Published;

    if(run.Clock.Next.Index!=0 || (int)world.State["week"]!=0 || Probe.Count!=1)
        throw new InvalidDataException("Missing hidden week or incorrect opening date");
    File.WriteAllText(Path.Combine(root,"markets.json"),Newtonsoft.Json.JsonConvert.SerializeObject(MarketProbe.Rows));
    if(args.Contains("--quick")) return;
    var output=Probe.Output;
    File.WriteAllText(Path.Combine(root,"households.json"),output.ToString(Newtonsoft.Json.Formatting.None));
    string snapshot=run.Snapshot().Serialize();
    File.WriteAllText(Path.Combine(root,"day0.json"),snapshot);
    using var reload=new CampaignSession(content,root,slots,setup,new SaveEnvelope(snapshot),false);
    var copy=Field<Transactions>(reload,"transaction").Published;
    File.WriteAllText(Path.Combine(root,"loaded.json"),reload.Snapshot().Serialize());
    Console.WriteLine($"reload index {reload.Clock.Next.Index}, published household weeks {Probe.Count}");
    if(reload.Clock.Next.Index!=0 || Probe.Count!=1 ||
        world.State["buildings"].Count()!=copy.State["buildings"].Count())
        throw new InvalidDataException("Reload changed opening buildings or repeated settlement");
    Console.WriteLine("Day zero and reload verified "+entry["hash"]);
}

internal static class Probe
{
    internal static int Count;
    internal static readonly JObject Output=new JObject();
    internal static void Record(NativeWorld w, JObject scratch)
    {
        if(scratch["hh"]==null)return;
        Count++;
        foreach(string key in new[]{"qG","got"})
            Output[key]=JArray.FromObject(w.Column<double>(scratch["hh"][key]));
    }
}
