using System;
using System.IO;
using System.Linq;
using Ledger.Simulation;
using Newtonsoft.Json.Linq;

var w = new NativeWorld(new SaveEnvelope(File.ReadAllText(args[1])), NativeData.Load(args[0],"aurelith"));
if (NativeOrders.Kinds.Contains("buyLicence") || w.Inbox.Any(c => (string)c["kind"] == "buyLicence"))
    throw new InvalidOperationException("Retired purchase command still available or queued");
if (w.OpeningCount != null && (w.OpeningCount != 1 || w.Inbox.Count != 2 ||
    (string)w.Inbox[0]["kind"] != "setResearchAuto" || (string)w.Inbox[1]["kind"] != "setAutoMethods"))
    throw new InvalidOperationException("Legacy purchase changed the opening command boundary");
var reasons = new JArray();
var scratch = new JObject();
scratch.AddAnnotation(NativeData.Tables(w.Data));
NativeOrders.Dispatch(w, reasons, scratch, JObject.Parse(File.ReadAllText(args[2])));
var alerts = (JArray)w.State["alerts"];
if ((string)alerts.Last?["kind"] != "command-unknown" || (string)alerts.Last?["command"] != "buyLicence")
    throw new InvalidOperationException("New purchase was not rejected");
NativeResearch.Run(w, reasons, scratch);
File.WriteAllText(args[3],w.Capture().Serialize());
File.WriteAllText(args[4],reasons.ToString());
