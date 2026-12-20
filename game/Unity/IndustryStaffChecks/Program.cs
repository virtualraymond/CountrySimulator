using System;
using Ledger.Simulation;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

class Program
{
    static void Main(string[] args)
    {
        var input=GameTables.ReadJson(Console.In.ReadToEnd());
        var w=new NativeWorld(new SaveEnvelope((JObject)input["save"]),NativeData.Load(args[0],args[1]));
        var before=w.Capture().Serialize();
        using var writer=new SaveWriter(Console.Out);
        writer.WriteStartArray();
        foreach(int i in input["indices"].Values<int>())
        {
            new JArray(IndustryStaff.Read(w,i),IndustryStaff.Use(w,i)).WriteTo(writer);
        }
        writer.WriteEndArray();
        writer.Flush();
        if(before!=w.Capture().Serialize())throw new Exception("Building inspection changed the save");
    }
}
