using System;
using Ledger.Simulation;
using Newtonsoft.Json.Linq;
using Newtonsoft.Json;

var input=GameTables.ReadJson(Console.ReadLine());
var w=new NativeWorld(new SaveEnvelope((JObject)input["save"]),(JObject)input["data"]);
var reasons=new JArray();
var scratch=new JObject();
foreach (var action in input["actions"])
{
    var arg=action["args"];
    switch ((string)action["kind"])
    {
        case "weekly": NativeFinance.Weekly(w,reasons,scratch); break;
        case "service": NativeFinance.Service(w,reasons,scratch); break;
        case "newLoan": NativeFinance.NewLoan(w,reasons,scratch,(JObject)arg); break;
        case "bankOp": NativeFinance.BankOp(w,reasons,scratch,(int)arg[0],(int)arg[1],(int)arg[2],(int)arg[3],(double)arg[4]); break;
        default: throw new InvalidOperationException();
    }
}
Console.WriteLine(new JObject {["state"]=w.Capture().State,["reasons"]=reasons}.ToString(Formatting.None));
