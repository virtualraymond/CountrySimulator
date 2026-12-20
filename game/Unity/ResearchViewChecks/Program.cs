using System;
using System.IO;
using Ledger.Simulation;
using Newtonsoft.Json.Linq;

var w = new NativeWorld(new SaveEnvelope(File.ReadAllText(args[2])),NativeData.Load(args[0],args[1]));
var reader = new ResearchViews(args[0]);
var results = new JArray();
void Inspect()
{
    var before = w.Capture().Serialize();
    var view = new JObject();
    reader.Record(w,0,new JObject(),new JArray());
    reader.Read(w,0,null,view);
    if (view.Count!=0) throw new Exception("Research leaked into summary");
    reader.Read(w,0,"research",view);
    results.Add(view["research"]);
    if (w.Capture().Serialize()!=before) throw new Exception("Inspection changed save");
}
Inspect();
foreach (var cmd in JArray.Parse(File.ReadAllText(args[3]))) w.Inbox.Add(cmd);
Inspect();
if (w.State["research"] is JObject)
{
    var known=w.Column<byte>(w.State["nations"]["tech"]);
    int learned=0;
    for (int i=0; i<NativeData.Tables(w.Data)["techs"].Count && learned<8; i++)
        if (known[i]==0) { known[i]=1; learned++; }
    Inspect();
}
File.WriteAllText(args[4],results.ToString(Newtonsoft.Json.Formatting.None));
