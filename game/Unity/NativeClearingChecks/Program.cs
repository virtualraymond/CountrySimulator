using System;
using Ledger.Simulation;
using Ledger.Simulation.Markets;
using Newtonsoft.Json.Linq;
var cases = JArray.Parse(Console.In.ReadToEnd());
var output = new JArray();
foreach (var x in cases)
{
    var data = (JObject)x["data"];
    var text = data.ToString();
    data.AddAnnotation(new GameTables(text, GameTables.HashText(text)));
    var w = new NativeWorld(new SaveEnvelope((JObject)x["save"]), data);
    var reasons = new JArray();
    var scratch = new JObject();
    var b = new OrderBook();
    b.Reset(0,0,false);
    b.AddSell(Holder.Treasury,0,10,-4,10d / 13);
    b.AddBuy(Holder.Site,0,(double)x["qty"],10,BuyerClass.Site);
    b.ClearUniform(2,new PriceCurve(13),NativeClearing.Policy(w,reasons,scratch,b),2);
    NativeClearing.SettleBook(w,reasons,scratch,b,b.Price);
    output.Add(new JObject { ["state"] = w.Capture().State, ["reasons"] = reasons, ["price"] = b.Price });
}
Console.Write(output);
