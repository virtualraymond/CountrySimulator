using System;
using Ledger.Simulation;
using Newtonsoft.Json.Linq;
using Newtonsoft.Json;

var w=new NativeWorld(new SaveEnvelope(Console.In.ReadToEnd()),NativeData.Load(args[0],args[1]));
var reasons=new JArray();var scratch=new JObject();
if(args[2]=="full") NativeLabour.Run(w,reasons,scratch); else NativeLabour.Openings(w,reasons,scratch);
Console.Write(new JObject {["state"]=w.Capture().State,["reasons"]=reasons,["emp"]=scratch["emp"]}.ToString(Formatting.None));
