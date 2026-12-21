using System;
using System.Globalization;
using System.IO;
using Ledger.Simulation;
using Newtonsoft.Json.Linq;

if(args.Length>1 && args[1]=="--investment")
{
    Console.WriteLine(NativeServices.InvestmentChecks(args[0]).ToString());
    return;
}

var gaps=JArray.Parse(@"[
    { 'cargo':5, 'budget':8, 'missing':[{'cell':0,'units':5}] },
    { 'cargo':7, 'budget':3, 'missing':[{'cell':0,'units':7},{'cell':1,'units':14}] }
]");
var opportunities=CarrierNeeds.Opportunities(gaps,2,new[]{"haulage","shipping"});
if((double)opportunities[0]["single"]!=5 || (double)opportunities[1]["single"]!=0 ||
   (double)opportunities[0]["joint"]!=7 || (double)opportunities[1]["jointBudget"]!=3 ||
   CarrierNeeds.Additional(100,70,40)!=30 || CarrierNeeds.Additional(100,70,10)!=10)
    throw new Exception("Independent and coordinated investment");
var catalog=JArray.Parse(File.ReadAllText(Path.Combine(args[0],"catalog.json")));
GameTables tables=null;
string loaded=null;
string line;
while ((line=Console.ReadLine())!=null)
{
    var packet=GameTables.ReadJson(line);
    var id=(string)packet["map"];
    if (id!=loaded)
    {
        var map=System.Linq.Enumerable.First(catalog,row=>(string)row["id"]==id);
        tables=new GameTables(File.ReadAllText(Path.Combine(args[0],id+".json")),(string)map["hash"]);
        loaded=id;
    }
    var result=CarrierNeeds.Run(packet,tables);
    using var text=new StringWriter(CultureInfo.InvariantCulture);
    using var writer=new SaveWriter(text);
    result.WriteTo(writer);
    Console.WriteLine(text.ToString());
}
