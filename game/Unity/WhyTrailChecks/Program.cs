using System;
using Ledger.Simulation;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

Console.InputEncoding=Console.OutputEncoding=new System.Text.UTF8Encoding(false);
var packet=GameTables.ReadJson(Console.In.ReadToEnd());
var world=new NativeWorld(new SaveEnvelope((JObject)packet["save"]),NativeData.Load(args[0],args[1]));
var before=world.Capture().Serialize();
var journal=new ProgressViews();
var reader=new ExplanationViews{Journal=journal};
journal.WhyTrail=reader.WhyTrail;
var scratch=new JObject();
var reasons=(JArray)packet["reasons"];
journal.Record(world,0,scratch,reasons);
journal.RecordNotes((JArray)packet["alerts"]);
reader.Record(world,0,scratch,reasons);
var rows=new JArray();
foreach(string id in packet["refs"])
{
    var view=new JObject();
    if(id.StartsWith("ui/drawer|",StringComparison.Ordinal)) reader.Read(world,0,id,view);
    else if(id.StartsWith("ui/",StringComparison.Ordinal)) journal.Read(world,0,id,view);
    else reader.Read(world,0,id=="problems"||id=="why"?"ui/"+id+"|":"ui/drawer|"+id,view);
    rows.Add(view);
}
if(before!=world.Capture().Serialize()) throw new InvalidOperationException("Inspection mutated state");
Console.Write(rows.ToString(Formatting.None));
