using System;
using Ledger.Simulation;
using Newtonsoft.Json.Linq;
using Newtonsoft.Json;

var input=GameTables.ReadJson(Console.In.ReadToEnd());
var w=new NativeWorld(new SaveEnvelope((JObject)input["save"]),(JObject)input["data"]);
var json=input["data"].ToString(Formatting.None); var tables=new GameTables(json,GameTables.HashText(json)); var reasons=new JArray();
var scratch=new JObject {["politicsPin"]=input["pin"]};
foreach(JObject cmd in input["commands"]) NativeOrders.Movement(w,cmd,reasons,scratch,tables); NativeMovements.Mood(w,(int)w.State["week"]);
NativeMovements.Bread(w,reasons,scratch);
NativeMovements.AddUnrest(w,0,39);
NativeMovements.AddUnrest(w,1,-17);
NativeMovements.Run(w,reasons,scratch);
NativeMovements.Unrest(w,reasons,scratch);
NativeMovements.Revolutions(w,reasons,scratch); NativeMovements.ComposeOut(w);
var moves=w.State["politics"]["mov"]["list"] as JArray; JObject best=null;
if(moves.Count>0) {
    var mv=(JObject)moves[0]; int n=(int)mv["nation"];
    best=NativeMovements.MovementStep(w,n,mv);
    if((int)w.State["week"]==16) NativeMovements.EndRevolution(w,reasons,n,new[]{1,3},"rulers",(int)mv["id"],null);
}
var snapshot=w.Capture().Snapshot();
Console.Write(new JObject {["best"]=best,["diplo"]=snapshot["state"]["diplo"],["politics"]=snapshot["state"]["politics"],["alerts"]=w.State["alerts"],
    ["bread"]=scratch["bread"],["reasons"]=reasons,["rng"]=snapshot["rng"]}.ToString(Formatting.None));
