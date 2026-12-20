using System.IO;
using Ledger.Simulation;
using Newtonsoft.Json.Linq;
var world=new NativeWorld(new SaveEnvelope(File.ReadAllText(args[2])),NativeData.Load(args[0],args[1]));
var output=new JObject(); var industry=new IndustryViews(); industry.Record(world,0,null,new JArray());
foreach (string panel in args[3].Split(';'))
{
    if(panel.StartsWith("ui/")) {var row=new JObject(); industry.Read(world,0,panel,row); output[panel]=row; continue; }
    var view=PopulationFood.Read(world,0,panel,null);

    output[panel]=view;
}
File.WriteAllText(args[4],output.ToString(Newtonsoft.Json.Formatting.None));
foreach (var stage in NativeWeek.Run(world,new JArray())) { }
industry.Record(world,0,null,new JArray());
var settled=new JObject();
industry.Read(world,0,"ui/good|grain",settled);
File.WriteAllText(args[4]+".settled",settled.ToString(Newtonsoft.Json.Formatting.None));
