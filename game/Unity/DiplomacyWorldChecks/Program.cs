using System;
using Ledger.Simulation;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

string line;
while ((line=Console.ReadLine())!=null)
{
    var input=JObject.Parse(line);
    var reasons=new JArray();
    var scratch=new JObject();
    var data=(JObject)input["data"];
    var json=data.ToString(Formatting.None);
    var tables=new GameTables(json,GameTables.HashText(json));
    data.AddAnnotation(tables);
    var world=new NativeWorld(new SaveEnvelope(input["save"].ToString()),data);
    foreach(JObject cmd in input["commands"]) NativeOrders.Diplomatic(world,cmd,reasons,scratch,tables);
    NativeDiplomacy.UpdateRanks(world);
    NativeDiplomacy.Run(world,reasons,scratch,4);
    NativeDiplomacy.BlocMonth(world,reasons,scratch,4);
    Console.WriteLine(new JObject{["state"]=world.Capture().State,["reasons"]=reasons}.ToString(Formatting.None));
}
