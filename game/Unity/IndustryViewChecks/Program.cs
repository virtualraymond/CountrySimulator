using System.IO;
using Ledger.Simulation;
using Newtonsoft.Json.Linq;
var world=new NativeWorld(new SaveEnvelope(File.ReadAllText(args[2])),NativeData.Load(args[0],args[1]));
var output=new JObject(); var industry=new IndustryViews(); industry.Record(world,0,null,new JArray());
foreach (string panel in args[3].Split(';'))
{
    var row=new JObject();
    industry.Read(world,0,panel,row);
    output[panel]=row;
}
if (output["ui/good|grain"] is JObject opening) CheckSelection(opening);
File.WriteAllText(args[4],output.ToString(Newtonsoft.Json.Formatting.None));
foreach (var stage in NativeWeek.Run(world,new JArray())) { }
industry.Record(world,0,null,new JArray());
var settled=new JObject();
industry.Read(world,0,"ui/good|grain",settled);
CheckSelection(settled);
File.WriteAllText(args[4]+".settled",settled.ToString(Newtonsoft.Json.Formatting.None));

void CheckSelection(JToken full)
{
    CheckState("ui/state",(string)full["capital"]);
    var other=(JObject)full["commodities"][0]["local"];
    foreach(var location in other.Properties())
        if(location.Name!=(string)full["capital"]) { CheckState("ui/state|"+location.Name,location.Name); break; }

    void CheckState(string route,string state)
    {
        var expected=new JObject();
        var compact=new JObject();
        industry.Read(world,0,route,expected);
        industry.Read(world,0,route,compact,selectedGoodOnly:true);
        expected["books"]=new JObject { [state]=expected["books"][state] };
        foreach(var item in expected["commodities"])
            item["local"]=new JObject { [state]=item["local"][state] };
        if(!JToken.DeepEquals(expected,compact)) throw new InvalidDataException(route+" state projection");
    }

    var goods=(JArray)full["commodities"];
    string panel="ui/good|"+(string)goods[1]["id"];
    Check(panel,1);
    Check(panel+"|"+(string)full["capital"],1);
    Check("ui/good",0);
    Check("ui/good|missing-good",0);

    void Check(string route,int selected)
    {
        var view=new JObject();
        industry.Read(world,0,route,view,selectedGoodOnly:true);
        var rows=(JArray)view["commodities"];
        if (rows.Count!=goods.Count) throw new InvalidDataException(route+" picker count");
        for (int i=0;i<goods.Count;i++)
        {
            var expected=i==selected ? goods[i] : new JObject { ["id"]=goods[i]["id"],["name"]=goods[i]["name"] };
            if (!JToken.DeepEquals(expected,rows[i]))
                throw new InvalidDataException($"{route} commodity {i} ({goods[i]["id"]})");
        }
    }
}
