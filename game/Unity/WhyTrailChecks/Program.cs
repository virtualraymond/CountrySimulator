using System;
using System.IO;
using System.Linq;
using Ledger.Simulation;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

Console.InputEncoding=Console.OutputEncoding=new System.Text.UTF8Encoding(false);
if(args.Length>3 && args[2]=="--overlay")
{
    // Read only the supplied native save. Avoid re-encoding the Earth world in the JS process.
    var file=Path.GetFullPath(args[3]);
    var save=new SaveSlots(Path.GetDirectoryName(file)).Import(File.ReadAllBytes(file),null);
    var data=NativeData.Load(args[0],args[1]);
    var tables=NativeData.Tables(data);
    var loaded=new NativeWorld(save,data);
    int n=tables["nations"].IndexOf(loaded.Nation);
    if(n<0) throw new InvalidDataException("Unknown saved nation");
    var owners=loaded.Column<int>(loaded.State["states"]["nation"]);
    int s=Array.IndexOf(owners,n);
    if(s<0) throw new InvalidDataException("Saved nation owns no states");
    string state=(string)tables["states"][s]["id"];
    int other=Array.FindIndex(owners,owner=>owner!=n && owner>=0 && owner<tables["nations"].Count &&
        (string)tables["nations"][owner]["id"]!="unclaimed");
    if(other<0) throw new InvalidDataException("Overlay check needs a foreign-owned state");
    string foreign=(string)tables["states"][other]["id"];
    var overlay=new ExplanationViews{Journal=new ProgressViews()};
    var result=new JObject{["nation"]=loaded.Nation,["state"]=state};
    foreach(string route in new[]{"fed:","explain:fed:"})
    {
        var panel=new JObject();
        overlay.Read(loaded,n,"ui/drawer|"+route+state,panel);
        result[route]=panel;
        var readOnly=new JObject();
        overlay.Read(loaded,n,"ui/drawer|"+route+foreign,readOnly);
        if(!(readOnly["entryActs"] is JArray actions) || actions.Count!=0)
            throw new InvalidDataException("Foreign food drawer must be read-only: "+route+foreign);
    }
    Console.Write(result.ToString(Formatting.None));
    return;
}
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
