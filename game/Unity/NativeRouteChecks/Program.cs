using Ledger.Simulation;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;
using System;

Console.InputEncoding = Console.OutputEncoding = new System.Text.UTF8Encoding(false);
var input = GameTables.ReadJson(Console.In.ReadToEnd());
var json = input["tables"].ToString(Formatting.None);
var data = (JObject)input["tables"];
data.AddAnnotation(new GameTables(json, GameTables.HashText(json)));
var world = new NativeWorld(new SaveEnvelope((JObject)input["save"]),data);
var scratch = new JObject { ["inventory"] = world.State["inventory"] ?? NativeTraders.Inventory(world) };
var reasons = new JArray();
NativeRoutes.Run(world,reasons,scratch);
Console.Write(new JObject { ["routes"] = world.State["trade"]["routes"], ["reasons"] = reasons }.ToString(Formatting.None));
