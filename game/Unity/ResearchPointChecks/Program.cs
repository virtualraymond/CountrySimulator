using System;
using System.Globalization;
using System.IO;
using Ledger.Simulation;
using Newtonsoft.Json.Linq;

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
    var result=(string)packet["phase"]=="researchBegin" ? ResearchPoints.Begin(packet) : ResearchPoints.Spend(packet,tables);
    using var text=new StringWriter(CultureInfo.InvariantCulture);
    using var writer=new SaveWriter(text);
    result.WriteTo(writer);
    Console.WriteLine(text.ToString());
}
