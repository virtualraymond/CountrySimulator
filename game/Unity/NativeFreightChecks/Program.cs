using System.IO;
using Ledger.Simulation;
using Ledger.Simulation.Markets;
using Newtonsoft.Json.Linq;

if(args.Length>=1 && args[0]=="--coupled")
{
    CoupledFreightChecks.Run(args.Length>1?args[1]:null,args.Length>2 && args[2]=="--coordinated");
    return;
}
BundleChecks.Run();
OpeningChecks.Run();
var data=NativeData.Load(args[0],args[1]);
var world=new NativeWorld(new SaveEnvelope(File.ReadAllText(args[2])),data);
var reasons=new JArray();
var scratch=new JObject();
using(TradeRows.Open(world))
{
    NativeFreight.Land(world,reasons,scratch);
    NativeServices.OpenFreightRates(world);
    scratch["inventory"]=NativeTraders.Inventory(world,true);
    var planner=new NativeFreight.Planner(world,reasons,scratch);
    planner.Prepare();
    planner.Book();
}
var freight=new JObject();
var cells=scratch.Annotation<NativeTraders.FreightOrders>().Cells;
for(int key=0;key<cells.Length;key++)
{
    if(cells[key]==null || cells[key].Count==0)continue;
    var items=new JArray();
    foreach(var order in cells[key])
    {
        items.Add(order.Route); items.Add(order.Tag); items.Add(order.Share); items.Add(order.Units);
    }
    freight[key.ToString()]=items;
}
var result=new JObject { ["state"]=world.Capture().State, ["reasons"]=reasons, ["freight"]=freight };
File.WriteAllText(args[3],result.ToString(Newtonsoft.Json.Formatting.None));
