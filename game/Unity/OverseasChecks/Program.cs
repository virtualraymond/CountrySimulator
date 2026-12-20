using System;
using System.IO;
using System.Globalization;
using Ledger.Simulation;
using Newtonsoft.Json.Linq;

var catalog=JArray.Parse(File.ReadAllText(Path.Combine(args[0],"catalog.json")));
var tables=new GameTables(File.ReadAllText(Path.Combine(args[0],"aurelith.json")),(string)catalog[0]["hash"]);
string line;
while ((line=Console.ReadLine())!=null)
{
    var result=Overseas.Weekly(GameTables.ReadJson(line),tables);
    using var text=new StringWriter(CultureInfo.InvariantCulture);
    using var writer=new SaveWriter(text);
    result.WriteTo(writer);
    Console.WriteLine(text.ToString());
}
