using System;
using System.IO;
using System.Linq;
using Ledger.Simulation;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

string FileAt(string name) => Path.Combine(args[2],name+".json");
var catalog=JArray.Parse(File.ReadAllText(Path.Combine(args[0],"catalog.json")));
var setup=new CampaignSetup(args[0],catalog.OfType<JObject>().Single(row=>(string)row["id"]==args[1]));
var data=NativeData.Load(args[0],setup);
var world=new NativeWorld(new SaveEnvelope(File.ReadAllText(FileAt("opening"))),data);
Console.WriteLine(new JArray(NativeOrders.Kinds).ToString(Formatting.None));
while(Console.ReadLine() is string line)
{
    var options=GameTables.ReadJson(line);
    foreach(var cmd in options["opening"]) world.Inbox.Add(cmd);
    if(options["late"].HasValues)
    {
        world.OpeningCount=world.Inbox.Count;
        foreach(var cmd in options["late"]) world.Inbox.Add(cmd);
    }
    var reasons=new JArray();
    var scratch=new JObject();
    var trace=new JArray();
    void Boundary(string id)
    {
        if((bool)options["trace"]) File.WriteAllText(FileAt("phase-"+trace.Count),world.Capture().Serialize());
        trace.Add(id);
    }
    foreach(var day in NativeWeek.Run(world,reasons,Boundary,scratch)) Boundary("yield:"+day);
    var alerts=(JArray)world.State["alerts"];
    File.WriteAllText(FileAt("events"),new JObject {
        ["reasons"]=reasons,["alerts"]=alerts,["trace"]=trace,["receipts"]=scratch["receipts"]??new JArray()
    }.ToString(Formatting.None));
    alerts.Clear();
    var save=world.Capture().Serialize();
    File.WriteAllText(FileAt("save"),save);
    if((bool)options["reload"]) world=new NativeWorld(NativeSaveReader.Open(new SaveEnvelope(save),args[0],setup,data,new JArray()),data);
    Console.WriteLine("settled");
}
