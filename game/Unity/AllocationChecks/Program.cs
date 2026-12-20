using System;
using Ledger.Simulation;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

class Program
{
    static void Main(string[] args)
    {
        var input=GameTables.ReadJson(Console.In.ReadToEnd());
        var world=new NativeWorld(new SaveEnvelope((JObject)input["save"]),NativeData.Load(args[0],args[1]));
        var scratch=(JObject)input["scratch"];
        var reasons=new JArray();
        NativeAllocation.Separate(world,reasons,scratch);
        NativeAllocation.Match(world,reasons,scratch);
        NativeAllocation.Plots(world,reasons,scratch);
        NativeAllocation.Groups(world,reasons,scratch);
        if(args[2]!="weekly")
        {
            NativeAllocation.Settle(world,reasons,scratch);
            if(args[2]=="absent")scratch.Remove("emp");
            if(args[2]=="stale")scratch["emp"]["nB"]=-1;
            if(args[2]=="axis")scratch["emp"]["J"]=new JArray();
            NativeAllocation.FitStaff(world,reasons,scratch);
        }
        Console.Write(new JObject { ["state"]=world.Capture().State,["scratch"]=scratch,["reasons"]=reasons }.ToString(Formatting.None));
    }
}
