using System;
using Ledger.Simulation;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;
Console.InputEncoding=Console.OutputEncoding=new System.Text.UTF8Encoding(false);
var w=new NativeWorld(new SaveEnvelope(Console.In.ReadToEnd()),NativeData.Load(args[0],args[1]));
var views=new ConstructionViews();
var scratch=new JObject();
var reasons=new JArray();
var view=new JObject();
for (int i=0;i<6;i++)
{
    w.State["week"]=i;
    if (w.State["sites"] is JArray sites && sites.Count>0)
    {
        sites[0]["age"]=i+1;
        sites[0]["cpLast"]=i+1;
    }
    views.Record(w,0,scratch,reasons);
}
var before=w.Capture().Serialize();
views.Read(w,0,null,view);
if (view.Count!=0) throw new Exception("Unrelated reader changed");
views.Read(w,0,"construction",view);
if (before!=w.Capture().Serialize()) throw new Exception("Construction view changed campaign");
Console.WriteLine(view["construction"].ToString(Formatting.None));
