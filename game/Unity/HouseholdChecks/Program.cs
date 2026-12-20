using System;
using System.IO;
using Ledger.Simulation;
using Ledger.Simulation.Markets;
using Newtonsoft.Json.Linq;

var w = new NativeWorld(new SaveEnvelope(File.ReadAllText(args[2])), NativeData.Load(args[0],args[1]));
var reasons = new JArray();
int count = w.Column(w.State["households"]["heads"]).Length;
var scratch = new JObject { ["lab"] = new JObject { ["svcPaid"] = new JArray(new double[count]) } };
NativeHouseholds.SetBudgets(w,reasons,scratch);
var book = new OrderBook();
var orders = new JArray();
foreach (bool service in new[]{false,true})
{
    var t = NativeData.Tables(w.Data);
    int width = service ? HouseholdBudget.PricesFor(t).NK : t["goods"].Count;
    for (int s=0;s<t["states"].Count;s++)
    for (int k=0;k<width;k++)
    {
        book.Reset(s,k,service);
        NativeHouseholds.PostBuys(w,reasons,scratch,book);
        foreach (var o in book.Buyers)
        {
            orders.Add(new JArray(o.Id,k,o.Quantity,o.Bid,(int)o.Class));
            NativeHouseholds.NoteBuy(w,reasons,scratch,o.Id,k,o.Quantity,o.Quantity*.6,o.Quantity*.2);
        }
    }
}
NativeHouseholds.AfterMarket(w,scratch,true);
NativeHouseholds.PlanServants(w,scratch);
var state = w.Capture().State;
File.WriteAllText(args[3],new JObject{["households"]=state["households"],["labour"]=state["labour"],
    ["dutyBase"]=state["flows"]["dutyBase"],["orders"]=orders,["reasons"]=reasons}.ToString(Newtonsoft.Json.Formatting.None));
