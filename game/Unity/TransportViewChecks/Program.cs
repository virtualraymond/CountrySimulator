using System;
using Ledger.Simulation;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

Console.InputEncoding=Console.OutputEncoding=new System.Text.UTF8Encoding(false);
var input=GameTables.ReadJson(Console.In.ReadToEnd());
var data=(JObject)input["data"];
string raw=data.ToString(Formatting.None);
var tables=new GameTables(raw,GameTables.HashText(raw));
data.AddAnnotation(tables);
data.Merge(input["parameters"]);
var w=new NativeWorld(new SaveEnvelope((JObject)input["save"]),data);
var views=new TransportViews();
var scratch=new JObject();
var reasons=new JArray();
for(int week=0;week<=54;week++)
{
    w.State["week"]=week;
    w.Column<double>(w.State["nations"]["par"])[0]=1+week/100.0;
    views.Record(w,0,scratch,reasons);
}
views.Record(w,0,scratch,reasons);
var result=new JObject();
string snapshot=w.Capture().Serialize();
foreach(string panel in new string[]{null,"ui/freight","ui/overseas"})
{
    var view=new JObject();
    views.Read(w,0,panel,view);
    if (panel!=null)
    {
        var navigated=new JObject();
        views.Read(w,0,panel+"|",navigated);
        if(!JToken.DeepEquals(view,navigated)) throw new Exception(panel+" differs between navigation and layout checks");
    }
    result[panel??"none"]=view;
}
if(snapshot!=w.Capture().Serialize()) throw new Exception("Transport reader mutated the campaign");
Console.Write(result.ToString(Formatting.None));
