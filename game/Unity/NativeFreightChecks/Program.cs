using System.IO;
using Ledger.Simulation;
using Ledger.Simulation.Markets;
using Newtonsoft.Json.Linq;

var data=NativeData.Load(args[0],args[1]);
var world=new NativeWorld(new SaveEnvelope(File.ReadAllText(args[2])),data);
var reasons=new JArray();
var scratch=new JObject();
NativeFreight.Land(world,reasons,scratch,new MarketGoods(NativeData.Tables(data)).SpoilRates);
scratch["inventory"]=NativeTraders.Inventory(world,true);
var planner=new NativeFreight.Planner(world,reasons,scratch);
planner.Prepare();
planner.Book();
var result=new JObject { ["state"]=world.Capture().State, ["reasons"]=reasons, ["freight"]=scratch["freight"] };
File.WriteAllText(args[3],result.ToString(Newtonsoft.Json.Formatting.None));
