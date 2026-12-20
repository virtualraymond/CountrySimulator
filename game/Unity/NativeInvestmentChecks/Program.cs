using System;
using System.IO;
using Ledger.Simulation;
using Newtonsoft.Json.Linq;

var data = NativeData.Load(args[0],args[1]);
var world = new NativeWorld(new SaveEnvelope(File.ReadAllText(args[2])),data);
var result = new JArray();
for(int week=0;week<4;week++)
{
    world.State["week"]=week;
    var scratch=new JObject();
    NativeInvestment.RecordProfits(world,scratch);
    NativeInvestment.NotePoolIn(world);
    NativeInvestment.UpdatePipeline(world);
    NativeInvestment.CompactSites(world,scratch);
    var prices=new JArray();
    foreach(var row in NativeData.Tables(data)["buildings"].Rows)
        prices.Add(NativeInvestment.ProjectCost(world,(string)row["id"],0,1));
    var quotes=new JArray();
    foreach(var offer in JObject.Parse(File.ReadAllText(args[2]))["offers"])
        quotes.Add(NativeInvestment.PrivateQuote(world,0,(JObject)offer["c"],(double)offer["budget"]));
    var snapshot=world.Capture().State;
    result.Add(new JObject { ["quotes"]=quotes, ["invest"]=snapshot["invest"], ["ring"]=snapshot["banks"]["profitRing"],
        ["sites"]=snapshot["sites"], ["loans"]=snapshot["credit"]["loans"], ["prices"]=prices });
}
var reasons=new JArray();
var labels=new JArray();
var planning=new JObject();
foreach(string label in NativeInvestment.Plan(world,reasons,planning)) labels.Add(label);
var state=world.Capture().Snapshot();
result.Add(new JObject { ["ownerPlan"]=planning["ownerPlan"], ["labels"]=labels, ["reasons"]=reasons, ["rng"]=state["rng"], ["sites"]=state["state"]["sites"],
    ["invest"]=state["state"]["invest"], ["loans"]=state["state"]["credit"]["loans"], ["owners"]=state["state"]["nations"]["ownersCash"] });
File.WriteAllText(args[3],result.ToString(Newtonsoft.Json.Formatting.None));
