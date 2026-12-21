using System;
using Ledger.Simulation;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

var data=NativeData.Load(args[0],args[1]);
string line;
while((line=Console.ReadLine())!=null)
{
    var w=new NativeWorld(new SaveEnvelope(line),data);
    if(args.Length==3 && args[2]=="affiliation")
    {
        NativePolitics.CheckAffiliation(w);
        return;
    }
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

namespace Ledger.Simulation
{
    public static partial class NativePolitics
    {
        internal static void CheckAffiliation(NativeWorld w)
        {
            // Group 4 starts at 10 for land reform. Only its own support plus activism can beat that.
            var movement=new JObject {["nation"]=0,["influences"]=new JArray(4),
                ["typeId"]="royalist_absolutist",["activism"]=0.25};
            w.State["politics"]["mov"]=new JObject {["list"]=new JArray(movement)};
            foreach(bool column in new[]{true,false})
            foreach(double value in new[]{0.5,0.75,0.875})
            {
                var support=new double[8];
                support[4]=value;
                movement["igSupport"]=column?w.AddColumn(support):new JArray(support);
                int actual=Affiliation(w,0,4);
                // Equal scores retain the first party in index order.
                if(actual!=(value<0.75?2:0))
                    throw new Exception($"Unexpected affiliation {actual} for support {value}, column={column}");
            }
            Console.WriteLine("Affiliation passed for native columns and inline arrays, including ties.");
        }
    }
}
