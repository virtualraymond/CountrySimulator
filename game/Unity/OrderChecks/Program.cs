using System;
using System.Globalization;
using System.IO;
using Ledger.Simulation;
using Newtonsoft.Json.Linq;

string line;
while ((line=Console.ReadLine())!=null)
{
    var packet=GameTables.ReadJson(line);
    var result=RouteOrders.Apply(packet);
    var basis=new JArray();
    foreach (var row in packet["basis"])
        basis.Add(RouteOrders.Basis((bool)row[0],(double)row[1],(double)row[2],(double)row[3]));
    result["basis"]=basis;
    using var text=new StringWriter(CultureInfo.InvariantCulture);
    using var writer=new SaveWriter(text);
    result.WriteTo(writer);
    Console.WriteLine(text.ToString());
}
