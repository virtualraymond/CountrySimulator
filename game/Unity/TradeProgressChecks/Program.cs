using System;
using Ledger.Simulation;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

var data=NativeData.Load(args[0],args[1]);
var input=JObject.Parse(Console.ReadLine());
var w=new NativeWorld(new SaveEnvelope((JObject)input["save"]),data);
var before=w.Capture().Serialize();
var views=new ExplanationViews();
views.Record(w,0,new JObject(),new JArray());
foreach(string id in input["ids"].Values<string>())
{
    var row=views.Explain(id);
    Console.WriteLine(row.ToString(Formatting.None));
}
foreach(JObject preview in input["previews"])
    Console.WriteLine(views.PreviewTariffException(preview).ToString(Formatting.None));
if(before!=w.Capture().Serialize())throw new InvalidOperationException("Inspection changed the campaign");
