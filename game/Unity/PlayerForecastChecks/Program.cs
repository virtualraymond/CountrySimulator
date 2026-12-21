using System;
using System.IO;
using Ledger.Simulation;
using Newtonsoft.Json.Linq;

var data=NativeData.Load(args[0],args[1]);
if (args[2]=="alerts")
{
    var t=NativeData.Tables(data);
    var input=JObject.Parse(File.ReadAllText(args[3]));
    string nation=(string)input["nation"];
    // JSON fixtures cannot preserve a typed null string from the live simulation.
    foreach(string kind in new[]{"override-expiring","override-expired"})
    {
        var leg=new JObject { ["kind"]=kind, ["nation"]=nation, ["override"]="close_leg", ["good"]=new JValue((string)null) };
        string suffix=kind=="override-expiring"?" ends in 2 weeks":" has ended";
        if((string)AlertViews.Info(t,nation,leg)["text"]!="Your close leg"+suffix)
            throw new InvalidDataException("Route override gained a phantom good.");
    }
    var tax=new JObject { ["kind"]="law-enacted", ["nation"]=nation, ["tax"]="income" };
    string TaxMessage()=>(string)AlertViews.Info(t,nation,tax)["text"];
    string expected=TaxMessage();
    foreach(var absent in new JToken[]{new JValue((string)null),JValue.CreateNull(),new JValue("")})
    {
        tax["law"]=absent;
        if(TaxMessage()!=expected)throw new InvalidDataException("Absent law changed the tax alert.");
    }
    tax["law"]="test_law";
    if(!TaxMessage().EndsWith(" enacted test law",StringComparison.Ordinal))
        throw new InvalidDataException("Named law lost in the alert.");
    var result=new JObject();
    var presenter=new AlertViews();
    var rows=new JArray();
    foreach (JObject alert in input["alerts"]) rows.Add(AlertViews.Info(t,nation,alert));
    result["rows"]=rows;
    foreach (JObject step in input["steps"])
        presenter.Standing(t,nation,result,(int)step["week"],(JArray)step["triage"]);
    File.WriteAllText(args[4],result.ToString(Newtonsoft.Json.Formatting.None));
    return;
}
var w=new NativeWorld(new SaveEnvelope(File.ReadAllText(args[2])),data);
int n=NativeData.Tables(data)["nations"].IndexOf(w.Nation);
var forecast=new NativeForecast();
var market=new MarketViews();
var results=new JArray();
forecast.Seed(w);
market.Record(w,n,null,null);
foreach (JObject row in JArray.Parse(File.ReadAllText(args[3])))
{
    w.State["week"]=row["week"];
    foreach (var patch in row["updates"])
    {
        var values=w.Column(w.State[(string)patch[0]][(string)patch[1]]);
        values.SetValue(patch[3].ToObject(values.GetType().GetElementType()),(int)patch[2]);
    }
    var warnings=forecast.Update(w,n,null,null);
    market.Record(w,n,null,null);
    var entry=new JObject { ["warnings"]=warnings };
    if ((bool)row["inspect"])
    {
        var view=new JObject();
        string before=w.Capture().Serialize();
        market.Read(w,n,"markets",view);
        market.Read(w,n,null,view);
        if (before!=w.Capture().Serialize()) throw new Exception("Market inspection mutated the campaign");
        entry["view"]=view;
        entry["alerts"]=NativeForecast.Alerts(w,n,warnings);
    }
    results.Add(entry);
}
File.WriteAllText(args[4],results.ToString(Newtonsoft.Json.Formatting.None));
