using System;
using System.IO;
using Ledger.Simulation;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

var input=GameTables.ReadJson(Console.In.ReadToEnd());
var w=new NativeWorld(new SaveEnvelope((JObject)input["save"]),NativeData.Load(args[0],args[1]));
var original=w.Capture().Serialize();
var output=new JArray();
foreach (var id in input["ids"])
{
    var row=IndustrySite.Read(w,(int)input["nation"],(string)id,input["purchases"].ToObject<double[]>());
    output.Add(row);
}
if (w.Capture().Serialize()!=original) throw new Exception("Inspection changed the save");
Console.Write(output.ToString(Formatting.None));
