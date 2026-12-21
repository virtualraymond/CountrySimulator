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

// Keep the historical output unchanged. Exercise both forms of the native clout scratch separately.
if(result["report"]["byStrength"]!=null||result["report"]["strengthRows"]!=null)
    throw new InvalidDataException("Opening report invented political strength");
int nations=(int)w.State["dims"]["nNations"],jobs=result["report"]["profList"].Count();
foreach(bool live in new[]{false,true})
{
    var check=new PopulationViews();
    var weights=new double[nations*jobs*8];
    var expected=new double[jobs];
    for(int p=0;p<jobs;p++)for(int g=0;g<8;g++)
    {
        double value=p==0?0:p*10+g;
        weights[(n*jobs+p)*8+g]=value;
        expected[p]+=value;
    }
    if(nations>1)weights[((n+1)%nations)*jobs*8]=99999;
    JObject Sample(int week,int nation,double[] input=null)
    {
        w.State["week"]=week;
        var scratch=new JObject{["hh"]=new JObject()};
        if(input!=null)scratch["politicsWPG"]=live?w.AddColumn(input):new JArray(input);
        var before=w.Capture().Serialize();
        check.Record(w,nation,scratch,new JArray());
        var output=new JObject();
        check.ReadCore(w,nation,"population",output,true);
        if(w.Capture().Serialize()!=before)throw new InvalidDataException("Strength reporting changed world state");
        return (JObject)output["report"];
    }
    var first=Sample(5,n,weights);
    var full=(JArray)first["strengthRows"];
    if(full.Count!=jobs-1||full.Any(r=>(int)r["p"]==0||(double)r["value"]!=expected[(int)r["p"]]||
        (string)r["id"]!=(string)first["profList"][(int)r["p"]]["id"]||r["label"]==null)||
        first["byStrength"].Sum(r=>(double)r["value"])!=expected.Sum())
        throw new InvalidDataException("Incorrect political strength grouping");
    System.Array.Clear(weights,0,weights.Length);
    if(!JToken.DeepEquals(full,Sample(6,n)["strengthRows"]))throw new InvalidDataException("Lost published strength");
    var zero=Sample(7,n,weights);
    if(zero["strengthRows"].Any()||zero["byStrength"].Any())throw new InvalidDataException("Expected measured zero");
    if(Sample(3,n)["strengthRows"]!=null)throw new InvalidDataException("Rewind retained strength");
    if(nations>1)
    {
        Sample(5,n,weights);
        if(Sample(6,(n+1)%nations)["strengthRows"]!=null)throw new InvalidDataException("Nation retained previous strength");
    }
    Sample(7,n,weights);
    check.Record(w,n,null,new JArray());
    var reopened=new JObject();
    check.ReadCore(w,n,"population",reopened,true);
    if(reopened["report"]["strengthRows"]!=null)throw new InvalidDataException("Opening retained strength");
}
File.WriteAllText(args[4],result.ToString(Newtonsoft.Json.Formatting.None));
