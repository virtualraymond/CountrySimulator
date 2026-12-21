using System;
using System.Globalization;
using System.IO;
using Ledger.Simulation;
using Newtonsoft.Json.Linq;

var catalog=JArray.Parse(File.ReadAllText(Path.Combine(args[0],"catalog.json")));
var tables=new GameTables(File.ReadAllText(Path.Combine(args[0],"aurelith.json")),(string)System.Linq.Enumerable.First(catalog,row=>(string)row["id"]=="aurelith")["hash"]);
string line;
while ((line=Console.ReadLine())!=null)
{
    var packet=GameTables.ReadJson(line);
    var result=FlowPlanning.Plan(packet,tables);
    var checks=new JArray();
    foreach (var v in packet["checks"])
        checks.Add(new JArray(FlowPlanning.TargetFlow((double)v[0],(double)v[1],(double)v[2],(double)v[3]),
            FlowPlanning.StepFlow((double)v[0],(double)v[1],(bool)v[4],(bool)v[5],(bool)v[6]),
            FlowPlanning.CashScale((double)v[0],(double)v[1])));
    result["checks"]=checks;
    using var text=new StringWriter(CultureInfo.InvariantCulture);
    using var writer=new SaveWriter(text);
    result.WriteTo(writer);
    Console.WriteLine(text.ToString());
}
