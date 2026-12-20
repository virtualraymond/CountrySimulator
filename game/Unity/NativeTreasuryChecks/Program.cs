using System;
using System.Linq;
using Ledger.Simulation;
using Newtonsoft.Json.Linq;

var data=JObject.Parse(Console.ReadLine());
foreach(var entry in data.Properties())
    ((JObject)entry.Value)["index"]=new JObject(entry.Value["rows"].Select((r,i)=>new JProperty((string)r["id"],i)));
string line;
while((line=Console.ReadLine())!=null)
{
    var c=JObject.Parse(line);
    var w=new NativeWorld(new SaveEnvelope((JObject)c["save"]),data);
    var reasons=new JArray();
    NativeTreasury.Run(w,reasons,new JObject(),0,(JObject)c["dials"],(string)c["mode"]);
    var root=w.Capture().Snapshot();
    var output=new JObject { ["state"]=root["state"],["inbox"]=root["inbox"],["reasons"]=reasons };
    Console.WriteLine(output.ToString(Newtonsoft.Json.Formatting.None));
}
