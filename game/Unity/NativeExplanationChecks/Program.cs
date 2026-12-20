using System;
using Newtonsoft.Json.Linq;
using Ledger.Simulation;

Console.InputEncoding=Console.OutputEncoding=new System.Text.UTF8Encoding(false);
var cases=JObject.Parse(Console.ReadLine());
var w=new NativeWorld(new SaveEnvelope((JObject)cases["save"]), (JObject)cases["data"]);
var views=new ExplanationViews();
var prices=w.Column<double>(w.State["markets"]["price"]);
for(int week=0;week<60;week++)
{
    w.State["week"]=week;
    prices[0]=week/7.0;
    views.Record(w,0,new JObject(),new JArray());
}
var before=w.Capture().Serialize();
var actual=new JArray();
foreach(JObject entry in cases["entries"])
{
    var view=new JObject();
    views.Input=entry;
    views.Read(w,0,"ui/drawer|fixture:id",view);
    view.Remove("entry");
    actual.Add(view);
}
if(w.Capture().Serialize()!=before) throw new Exception("Drawer changed saved state");
Console.WriteLine(actual.ToString(Newtonsoft.Json.Formatting.None));

namespace Ledger.Simulation
{
    // Isolate the drawer formatter and its own price history from journal routes.
    public sealed class ProgressViews { }
    public sealed partial class ExplanationViews
    {
        public JObject Input;
        partial void Prices(string kind,string[] args,string id,ref JObject entry)
        {
            if(kind=="fixture") entry=Input;
        }
    }
}