using System;
using Ledger.Simulation;
using Newtonsoft.Json.Linq;

var text = Console.ReadLine();
var data = new JObject();
data.AddAnnotation(new GameTables(text, GameTables.HashText(text)));
string line;
while ((line = Console.ReadLine()) != null)
{
    var w = new NativeWorld(new SaveEnvelope(line), data);
    var ledger = NativeLedger.Begin(w);
    if (Console.ReadLine() == "fault")
    {
        void Add(string section, string key, double amount)
        {
            var a = w.Column(w.State[section][key]);
            a.SetValue(Convert.ChangeType(Convert.ToDouble(a.GetValue(0)) + amount, a.GetType().GetElementType()), 0);
        }
        Add("stocks","qty",13);
        Add("stocks","inTransit",23);
        Add("nations","treasury",1000000);
        Add("households","cash",double.NaN);
    }
    try
    {
        ledger.End(w);
        Console.WriteLine("[]");
    }
    catch (NativeLedgerException ex)
    {
        Console.WriteLine(ex.Breaks.ToString(Newtonsoft.Json.Formatting.None));
    }
}
