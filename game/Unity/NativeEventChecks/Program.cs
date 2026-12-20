using System;
using Ledger.Simulation;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

if(args.Length==2)
{
    var catalog=NativeData.Load(args[0],args[1]);
    while(Console.ReadLine() is string packet)
    {
        var w=new NativeWorld(new SaveEnvelope(packet),catalog);
        var log=new JArray();
        NativeEvents.Run(w,log,new JObject());
        var save=JObject.Parse(w.Capture().Serialize());
        Console.WriteLine(new JObject { ["state"]=save["state"],["rng"]=save["rng"],["inbox"]=save["inbox"],
            ["reasons"]=log }.ToString(Formatting.None));
    }
    return;
}

string line;
while((line=Console.ReadLine())!=null)
{
    var input=JObject.Parse(line);
    var reasons=new JArray();
    var commands=new JArray();
    var data=(JObject)input["data"];
    var json=data.ToString(Formatting.None);
    data.AddAnnotation(new GameTables(json,GameTables.HashText(json)));
    var world=new NativeWorld(new SaveEnvelope(input["save"].ToString()),data);
    NativeEvents.DispatchCommand=(w,r,s,c)=>{
        if((string)c["kind"]=="unknown") ((JArray)w.State["alerts"]).Add(new JObject {
            ["week"]=w.State["week"],["kind"]="command-unknown",["command"]=c["kind"] });
        else commands.Add(c);
    };
    NativeEvents.Run(world,reasons,new JObject(),(bool)input["enabled"]);
    Console.WriteLine(new JObject { ["state"]=world.Capture().State,["reasons"]=reasons,
        ["commands"]=commands,["inbox"]=world.Inbox }.ToString(Formatting.None));
}
