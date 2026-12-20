using System;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;
using Ledger.Simulation;

var packet = JObject.Parse(Console.In.ReadToEnd());
var w = new NativeWorld(new SaveEnvelope((JObject)packet["save"]), NativeData.Load(args[0], args[1]));
var scratch = new JObject();
var reasons = new JArray();
var outcomes = new JArray();
foreach (var action in packet["actions"])
{
    int b = (int)action["b"], n = (int)action["n"];
    var row = (JObject)w.State["buildings"][b];
    double amount = (double)action["x"];
    switch ((string)action["kind"])
    {
        case "cover":
            outcomes.Add(NativeDividends.Cover(w, reasons, scratch, b, amount,
                action["share"] != null ? (JObject)row["shares"][(int)action["share"]] : null));
            break;
        case "government":
            outcomes.Add(NativeDividends.PayGovDividend(w, reasons, scratch, b, n, amount));
            break;
        case "private":
            outcomes.Add(NativeDividends.Split(w, (string)row["type"], (int)row["state"], n, row));
            outcomes.Add(NativeDividends.PayDividend(w, reasons, scratch, b, n, amount));
            break;
        default: throw new ArgumentException();
    }
}
Console.Write(new JObject {
    ["state"] = w.Capture().State, ["reasons"] = reasons, ["outcomes"] = outcomes
}.ToString(Formatting.None));
