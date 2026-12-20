using System;
using Ledger.Simulation;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

var data=NativeData.Load(args[0],args[1]);
string line;
while((line=Console.ReadLine())!=null)
{
    var w=new NativeWorld(new SaveEnvelope(line),data);
    var reasons=new JArray();
    if(args.Length>2)
    {
        var orders=JArray.Parse(Console.ReadLine());
        foreach(JObject cmd in orders)NativeOrders.Political(w,cmd,reasons,new JObject(),NativeData.Tables(data));
    }
    else NativePolitics.Run(w,reasons,new JObject());
    Console.WriteLine(w.Capture().Serialize());
    Console.WriteLine(reasons.ToString(Formatting.None));
}
