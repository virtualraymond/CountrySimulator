using System;
using System.Globalization;
using System.IO;
using Ledger.Simulation;
using Newtonsoft.Json.Linq;

string line;
while ((line=Console.ReadLine())!=null)
{
    var packet=GameTables.ReadJson(line);
    var result=ServiceClearing.Run(packet);
    using var text=new StringWriter(CultureInfo.InvariantCulture);
    using var writer=new SaveWriter(text);
    result.WriteTo(writer);
    Console.WriteLine(text.ToString());
}
