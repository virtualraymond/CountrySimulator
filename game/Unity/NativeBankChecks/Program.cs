using System;
using Ledger.Simulation;
using Newtonsoft.Json.Linq;
using Newtonsoft.Json;

var input=GameTables.ReadJson(Console.ReadLine());
var w=new NativeWorld(new SaveEnvelope((JObject)input["save"]),(JObject)input["data"]);
// Exercise a separate world so synthetic duplicate IDs cannot affect economic fixtures.
if(input["actions"] is JArray actions && actions.Count==1 && (string)actions[0]["kind"]=="service")
{
    var probe=new NativeWorld(w.Capture(),(JObject)input["data"]);
    var loans=new JArray();
    probe.State["credit"]["loans"]=loans;
    for(int i=20;i>=0;i--) loans.Add(new JObject { ["id"]=i });
    var duplicate=new JObject { ["id"]=7 };
    loans.Add(duplicate);
    NativeFinance.DrawLookup lookup=default;
    void Match(int id,JObject expected)
    {
        if(!ReferenceEquals(lookup.Find(probe,id),expected) || !ReferenceEquals(NativeFinance.LoanById(probe,id),expected))
            throw new InvalidOperationException("Wrong loan identity for "+id);
    }
    Match(-1,null); Match(7,duplicate); Match(7,duplicate); Match(42,null);
    var newest=new JObject { ["id"]=7 };
    loans.Add(newest); Match(7,newest);
    newest.Remove();
    lookup=default;
    Match(7,duplicate);
}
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
