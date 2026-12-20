using System;
using System.IO;
using Ledger.Simulation;
using Newtonsoft.Json.Linq;
Console.InputEncoding=Console.OutputEncoding=new System.Text.UTF8Encoding(false);
var packet=JObject.Parse(Console.In.ReadToEnd());
var w=new NativeWorld(new SaveEnvelope((JObject)packet["save"]),NativeData.Load(args[0],args[1]));
var before=w.Capture().Serialize();
var views=new ExplanationViews();
views.Journal=new ProgressViews();
views.Journal.Record(w,0,new JObject(),(JArray)packet["reasons"]);
views.StartInspection(w);
var result=new JObject();
foreach(string id in packet["ids"].Values<string>())
{
    try { result[id]=views.Explain(id); }
    catch(Exception ex) { throw new Exception(id,ex); }
}
if(before!=w.Capture().Serialize()) throw new Exception("Explanation changed the save");
Console.WriteLine(result.ToString(Newtonsoft.Json.Formatting.None));
namespace Ledger.Simulation
{
    public sealed partial class ExplanationViews
    {
        public void StartInspection(NativeWorld current)=>Bind(current,0);
    }
}
