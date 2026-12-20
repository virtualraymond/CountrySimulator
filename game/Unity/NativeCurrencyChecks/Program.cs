using System;
using Ledger.Simulation;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

var fixture=GameTables.ReadJson(Console.ReadLine());
var w=new NativeWorld(new SaveEnvelope((JObject)fixture["save"]),(JObject)fixture["tables"]);
var reasons=new JArray();
var scratch=new JObject();
switch((string)fixture["action"])
{
    case "week":
        NativeCurrency.WeeklyCurrency(w,reasons,scratch);
        NativeCurrency.CentralBank(w,reasons,scratch);
        NativeCurrency.WeeklyBonds(w,reasons,scratch);
        break;
    case "ship":
        NativeCurrency.ShipMetal(w,reasons,scratch,0,1,100);
        NativeCurrency.ShipMetal(w,reasons,scratch,1,-1,120);
        NativeCurrency.ShipMetal(w,reasons,scratch,-1,0,20);
        break;
    case "borrow":
        NativeCurrency.Issue(w,reasons,scratch,0,750,"20y","gold");
        NativeCurrency.RedeemEarly(w,reasons,scratch,0,10);
        NativeCurrency.MintMoney(w,reasons,scratch,0,55,4,0);
        NativeCurrency.DefaultOn(w,reasons,scratch,0,"partial");
        break;
    default: throw new ArgumentException("Unknown case");
}
Console.WriteLine(new JObject {["state"]=w.Capture().State,["reasons"]=reasons}.ToString(Formatting.None));
