using System.IO;
using System.Linq;
using Ledger.Simulation;
using Newtonsoft.Json.Linq;
var w=new NativeWorld(new SaveEnvelope(File.ReadAllText(args[2])),NativeData.Load(args[0],args[1]));
int n=int.Parse(args[3]);
var reader=new PopulationViews();
var result=new JObject();
var opening=w.Capture().Serialize();
reader.Record(w,n,null,new JArray());
reader.ReadCore(w,n,null,result);
reader.ReadCore(w,n,"population",result);
reader.ReadCore(w,n,"workforce",result);
if(opening!=w.Capture().Serialize()) throw new InvalidDataException("Inspection mutated the opening");
int groups=w.Column(w.State["households"]["heads"]).Length;
int cells=groups*(int)w.State["dims"]["nGoods"];
var hh=new JObject();
foreach(var key in new[]{"got","qG","stapleNeed","stapleGot","stapleQ","eatG"})
{
    int count=key=="got"||key=="qG"?cells:groups;
    hh[key]=w.AddColumn(Enumerable.Range(0,count).Select(i=>key=="got" ? i%5*.125 : i%7*.25).ToArray());
}
w.State["week"]=4;
w.Column<double>(w.State["labour"]["wage"])[0]*=1.5;
reader.Record(w,n,new JObject{["hh"]=hh},new JArray());
var later=new JObject();
reader.ReadCore(w,n,"workforce",later);
result["later"]=later["workforce"];
result["purchases"]=JObject.FromObject(reader.Purchases);
File.WriteAllText(args[4],result.ToString(Newtonsoft.Json.Formatting.None));
