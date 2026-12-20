using System;
using Ledger.Simulation;
using Newtonsoft.Json.Linq;
using Newtonsoft.Json;

var input=GameTables.ReadJson(Console.In.ReadToEnd());
var w=new NativeWorld(new SaveEnvelope((JObject)input["save"]),(JObject)input["data"]);
var reasons=new JArray();
var scratch=new JObject {["politicsPin"]=input["pin"]};
NativeMovements.Mood(w,(int)w.State["week"]);
NativeMovements.Bread(w,reasons,scratch);
NativeMovements.AddUnrest(w,0,39);
NativeMovements.AddUnrest(w,1,-17);
NativeMovements.Run(w,reasons,scratch);
NativeMovements.Unrest(w,reasons,scratch);
NativeMovements.Revolutions(w,reasons,scratch); NativeMovements.ComposeOut(w);
var snapshot=w.Capture().Snapshot();
Console.Write(new JObject {["politics"]=snapshot["state"]["politics"],["alerts"]=w.State["alerts"],
    ["bread"]=scratch["bread"],["reasons"]=reasons,["rng"]=snapshot["rng"]}.ToString(Formatting.None));
