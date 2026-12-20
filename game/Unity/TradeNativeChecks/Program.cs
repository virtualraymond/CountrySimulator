using System;
using System.Linq;
using Ledger.Simulation;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

var input=GameTables.ReadJson(Console.In.ReadToEnd());
var data=(JObject)input["data"];
string raw=data.ToString(Formatting.None);
var tables=new GameTables(raw,GameTables.HashText(raw));
data.AddAnnotation(tables);
data.Merge(input["parameters"]);
var w=new NativeWorld(new SaveEnvelope((JObject)input["save"]),data);
var reasons=new JArray();
var scratch=new JObject();
NativeTrade.EnsureCentres(w);
foreach(JObject cmd in input["orders"]) NativeOrders.Trade(w,cmd,reasons,scratch,tables);
NativeTrade.Expire(w,reasons,scratch);
NativeTrade.Overseas(w,reasons,scratch);
NativeTrade.ChargeTariff(w,reasons,scratch,0,123.456,.1,1);
NativeTrade.PaySubsidy(w,reasons,scratch,0,0,321.654,.2,1,"import");
NativeTrade.ChargeExportTariff(w,reasons,scratch,0,0,42,.15,1);
NativeTrade.NoteTrade(w,0,1,1,19.23);
NativeTrade.Month(w,reasons,scratch);

foreach(var lot in input["lots"])
{
    int r=(int)lot["r"],g=(int)lot["g"];
    if((int)lot["side"]>0) NativeTrade.SellTo(w,reasons,scratch,r,g,13.25,0);
    else NativeTrade.BuyFrom(w,reasons,scratch,r,g,26003.125,0);
}
NativeTrade.PayAcross(w,reasons,scratch,4,0,4,1,123.45,"redeem");

var centres=(JArray)w.State["buildings"];
foreach(var b in centres.Reverse().ToList())
    if((string)b["type"]=="trade_centre") { b.Remove();break; }
NativeTrade.EnsureCentres(w);
Console.Write(new JObject {["state"]=w.Capture().State,["rng"]=JObject.FromObject(w.Random.Capture()),["reasons"]=reasons}.ToString(Formatting.None));
