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
var views=new ExplanationViews();
var result=new JArray();
string snapshot=w.Capture().Serialize();
foreach(JObject q in input["cases"]) result.Add(views.CheckWalk(w,q));
if(snapshot!=w.Capture().Serialize()) throw new Exception("Explanation mutated the campaign");
Console.Write(result.ToString(Formatting.None));

namespace Ledger.Simulation
{
    public sealed partial class ExplanationViews
    {
        public JObject CheckWalk(NativeWorld state,JObject q)
        {
            Bind(state,(int)q["n"]);
            var trail=new JObject {["links"]=new JArray(),["also"]=new JArray(),["acts"]=new JArray()};
            if(q["b"]!=null) WalkBuilding((JObject)w["buildings"][(int)q["b"]],trail);
            else if(q["service"]!=null) WalkService((int)q["s"],(string)q["service"],trail,true);
            else WalkPrice((int)q["s"],(int)q["g"],trail);
            return trail;
        }
    }
}
