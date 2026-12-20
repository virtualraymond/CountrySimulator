using System;
using System.IO;
using Ledger.Simulation;
using Newtonsoft.Json.Linq;

var w = new NativeWorld(new SaveEnvelope(File.ReadAllText(args[2])), NativeData.Load(args[0],args[1]));
var log = new JArray();
var work = new JObject();
work.AddAnnotation(NativeData.Tables(w.Data));
if (new GameDate((int)w.State["week"]).MonthEnd) NativeResearch.Run(w,log,work);
else NativeResearch.Weekly(w,log,work);
File.WriteAllText(args[3],w.Capture().Serialize());
File.WriteAllText(args[4],log.ToString(Newtonsoft.Json.Formatting.None));
