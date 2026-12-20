using System;
using System.Globalization;
using System.IO;
using Ledger.Simulation;
using Newtonsoft.Json.Linq;

string line;
while ((line=Console.ReadLine())!=null)
{
    var result=SwitchFunding.Run(GameTables.ReadJson(line));
    using var text=new StringWriter(CultureInfo.InvariantCulture);
    using var writer=new SaveWriter(text);
    result.WriteTo(writer);
    Console.WriteLine(text.ToString());
}
