using System;
using System.IO;
using Newtonsoft.Json.Linq;
using Ledger.Simulation;

var data=NativeData.Load(args[0],args[1]);
var input=GameTables.ReadJson(Console.ReadLine());
var w=new NativeWorld(new SaveEnvelope((JObject)input["save"]),data);
var before=w.Capture().Serialize();
var views=new ExplanationViews { Journal=new ProgressViews() };
views.Journal.Record(w,0,new JObject(),(JArray)input["reasons"]);
views.Record(w,0,new JObject(),new JArray());
var result=new JObject();
foreach (string id in input["ids"].Values<string>()) result[id]=views.Explain(id);
if(before!=w.Capture().Serialize()) throw new Exception("Inspection mutated the save");
Console.WriteLine(result.ToString(Newtonsoft.Json.Formatting.None));
