using System;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;
using Ledger.Simulation;

var packet = JObject.Parse(Console.In.ReadToEnd());
var w = new NativeWorld(new SaveEnvelope((JObject)packet["save"]), NativeData.Load(args[0], args[1]));
var scratch = (JObject)packet["scratch"];
var reasons = new JArray();
NativeWages.Pay(w, reasons, scratch);
NativeWages.Update(w, reasons, scratch);
NativeWages.Records(w, reasons, scratch, (bool)packet["close"]);
Console.Write(new JObject {
    ["state"] = w.Capture().State, ["reasons"] = reasons, ["paid"] = scratch["lab"]["svcPaid"]
}.ToString(Formatting.None));
