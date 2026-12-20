using System;
using Ledger.Simulation;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

string line;
while((line=Console.ReadLine())!=null)
{
    var input=JObject.Parse(line);
    var reasons=new JArray();
    var commands=new JArray();
    var world=new NativeWorld(new SaveEnvelope(input["save"].ToString()),(JObject)input["data"]);
    NativeEvents.DispatchCommand=(w,r,s,c)=>{
        if((string)c["kind"]=="unknown") ((JArray)w.State["alerts"]).Add(new JObject {
            ["week"]=w.State["week"],["kind"]="command-unknown",["command"]=c["kind"] });
        else commands.Add(c);
    };
    NativeEvents.Run(world,reasons,new JObject(),(bool)input["enabled"]);
    Console.WriteLine(new JObject { ["state"]=world.Capture().State,["reasons"]=reasons,
        ["commands"]=commands,["inbox"]=world.Inbox }.ToString(Formatting.None));
}
