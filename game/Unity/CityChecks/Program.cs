using System;
using System.Globalization;
using System.IO;
using System.Linq;
using Ledger.Simulation;
using Newtonsoft.Json.Linq;

var catalog=JArray.Parse(File.ReadAllText(Path.Combine(args[0],"catalog.json")));
var tables=new GameTables(File.ReadAllText(Path.Combine(args[0],"aurelith.json")),(string)catalog.Single(entry => (string)entry["id"] == "aurelith")["hash"]);
string line;
while ((line=Console.ReadLine())!=null)
{
    var packet=GameTables.ReadJson(line);
    var raw=(string)packet["fixture"];
    var source=raw==null?tables:new GameTables(raw,GameTables.HashText(raw));
    var result=City.Run(packet,source);
    using var text=new StringWriter(CultureInfo.InvariantCulture);
    using var writer=new SaveWriter(text);
    result.WriteTo(writer);
    Console.WriteLine(text.ToString());
}
