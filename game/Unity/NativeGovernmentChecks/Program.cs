using System;
using Ledger.Simulation;
using Newtonsoft.Json;

var data=NativeData.Load(args[0],"aurelith");
string line;
while((line=Console.ReadLine())!=null)
{
    var test=GameTables.ReadJson(line);
    var world=new NativeWorld(new SaveEnvelope(test["save"].ToString(Formatting.None)),data);
    NativePolitics.RefreshGovernment(world,(bool)test["rebuild"]);
    Console.WriteLine(world.Capture().State["politics"].ToString(Formatting.None));
}
