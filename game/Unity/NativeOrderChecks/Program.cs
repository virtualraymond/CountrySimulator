using System;
using System.IO;
using Ledger.Simulation;
using Newtonsoft.Json.Linq;

var data=NativeData.Load(args[0],args[1]);
var w=new NativeWorld(new SaveEnvelope(File.ReadAllText(args[2])),data);
var scratch=new JObject();
var reasons=new JArray();
NativeOrders.Run(w,reasons,scratch);
File.WriteAllText(args[3],w.Capture().Serialize());
Console.WriteLine(new JObject { ["kinds"]=new JArray(NativeOrders.Kinds),["reasons"]=reasons,["receipts"]=scratch["receipts"] });
