using System;
using System.IO;
using System.IO.Compression;
using Ledger.Simulation;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

var data=NativeData.Load(args[0],args[1]);
using var file=File.OpenRead(Path.Combine(args[0],args[1]+".opening.gz"));
using var reader=new StreamReader(new GZipStream(file,CompressionMode.Decompress));
var w=new NativeWorld(new SaveEnvelope(reader.ReadToEnd()),data);
var extra=JObject.Parse(Console.In.ReadToEnd());
if(extra.HasValues)
{
    w.State["fiscal"]["queue"]=extra["queue"];
    w.State["sites"]=extra["sites"];
    foreach(var order in extra["inbox"]) w.Inbox.Add(order);
}
var initial=w.Capture().Snapshot();
var view=new JObject();
var buildings=new BuildingViews();
buildings.Read(w,0,"buildings",view);
view["funding"]=BuildingViews.Plan(w,0,null);
foreach(string type in new[]{"farm","railway","port","school","coalmine","garment","mill"})
{
    var row=NativeData.Tables(data).Find("buildings",type);
    if(row==null || (extra.HasValues && type!="farm")) continue;
    var panel=new JObject();
    buildings.Read(w,0,"plan/"+type,panel);
    view[type]=panel["plan"];
}
if(!JToken.DeepEquals(initial,w.Capture().Snapshot())) throw new Exception("Inspection changed the world");
Console.WriteLine(view.ToString(Formatting.None));
