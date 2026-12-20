using System;
using Ledger.Simulation;
using Newtonsoft.Json.Linq;

string raw=Console.ReadLine();
var tables=new GameTables(raw,GameTables.HashText(raw));
var data=GameTables.ReadJson(raw);
foreach(var entry in data.Properties())
{
    var index=new JObject();
    int i=0;
    foreach(var row in entry.Value["rows"]) index.Add((string)row["id"],i++);
    entry.Value["index"]=index;
}
data.Merge(GameTables.ReadJson(Console.ReadLine()));
data.AddAnnotation(tables);
var w=new NativeWorld(new SaveEnvelope(Console.ReadLine()),data);
var reasons=new JArray();
NativePublicFinance.FiscalWeekly(w,reasons,new JObject());
Console.WriteLine(w.Capture().Serialize());
Console.WriteLine(reasons.ToString(Newtonsoft.Json.Formatting.None));
