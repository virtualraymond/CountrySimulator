using System;
using Ledger.Simulation;
using Newtonsoft.Json.Linq;
using Newtonsoft.Json;

var w=new NativeWorld(new SaveEnvelope(Console.In.ReadToEnd()),NativeData.Load(args[0],args[1]));
// Exercise pin priority, expiry and replacement without modifying the fixture.
var probe=w.Fork();
var id=probe.State["buildings"][0]["id"];
var week=(int)probe.State["week"];
var labour=probe.State["labour"];
labour["pins"]=new JArray(
    new JObject { ["building"]=id, ["from"]=week+2, ["reserve"]=4 },
    new JObject { ["building"]=id, ["from"]=week, ["weeks"]=1, ["reserve"]=2 },
    new JObject { ["building"]=id, ["reserve"]=3 });
if(NativeLabour.Reserve(probe,0)!=2)throw new Exception("Pin priority");
probe.State["week"]=week+1;
if(NativeLabour.Reserve(probe,0)!=3)throw new Exception("Expired pin");
labour["pins"]=new JArray(new JObject { ["building"]=id, ["reserve"]=5 });
if(NativeLabour.Reserve(probe,0)!=5)throw new Exception("Replacement pins");
var reasons=new JArray();var scratch=new JObject();
if(args[2]=="full") NativeLabour.Run(w,reasons,scratch); else NativeLabour.Openings(w,reasons,scratch);
Console.Write(new JObject {["state"]=w.Capture().State,["reasons"]=reasons,["emp"]=scratch["emp"]}.ToString(Formatting.None));
