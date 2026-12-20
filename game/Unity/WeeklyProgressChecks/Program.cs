using System;
using Ledger.Simulation;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

GameTables content=null;
if(args.Length==2)
{
    var json=System.IO.File.ReadAllText(System.IO.Path.Combine(args[0],args[1]+".json"));
    content=new GameTables(json,GameTables.HashText(json));
}
string line;
while ((line = Console.ReadLine()) != null)
{
    var request=JObject.Parse(line);
    var data=request["tables"]?.ToString(Formatting.None);
    var tables=data==null?content:new GameTables(data,GameTables.HashText(data));
    Console.WriteLine(ProgressStage.Run((string)request["phase"],(JObject)request["packet"],tables).ToString(Formatting.None));
}
