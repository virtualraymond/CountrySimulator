using System;
using System.IO;
using System.IO.Compression;
using Ledger.Simulation;
using Newtonsoft.Json.Linq;
using Newtonsoft.Json;

string root=args[0],map=args[1];
using var opening=File.OpenRead(Path.Combine(root,map+".opening.gz"));
using var zip=new GZipStream(opening,CompressionMode.Decompress);
using var reader=new StreamReader(zip);
var world=new NativeWorld(new SaveEnvelope(reader.ReadToEnd()),NativeData.Load(root,map));
var input=JObject.Parse(Console.In.ReadToEnd());
int me=(int)input["me"];
foreach(var field in ((JObject)input["changes"]).Properties())
{
    var keys=field.Name.Split('.');
    var owner=world.State;
    for(int i=0;i<keys.Length-1;i++) owner=(JObject)owner[keys[i]];
    owner[keys[keys.Length-1]]=field.Value is JObject marker && marker["$ta"]!=null?
        world.AddColumn(SaveArrays.Decode(marker)):field.Value;
}
var before=world.Capture().Serialize();
var views=new ContextViews();
var results=new JArray();
views.Record(world,me,new JObject(),new JArray());
var initial=new JObject();
views.Read(world,me,null,initial);
if(initial.Count!=0) throw new Exception("Unrequested menu");
foreach(var hit in input["hits"])
{
    var view=new JObject();
    views.Read(world,me,"ui/context/"+hit.ToString(Formatting.None),view);
    results.Add(view);
}
if(before!=world.Capture().Serialize()) throw new Exception("Menu changed the campaign");
Console.Write(results.ToString(Formatting.None));
