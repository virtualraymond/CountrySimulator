using System;
using System.IO;
using System.IO.Compression;
using Ledger.Simulation;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

using var file = File.OpenRead(Path.Combine(args[0],args[1]+".opening.gz"));
using var input = new StreamReader(new GZipStream(file,CompressionMode.Decompress));
var world = new NativeWorld(new SaveEnvelope(args[1] == "aurelith" ? Console.In.ReadToEnd() : input.ReadToEnd()),NativeData.Load(args[0],args[1]));
int nation = int.Parse(args[2]);
var before = world.Capture().Serialize();
var registry = new JObject();
IndustryDirectory.Read(world,nation,registry);
var result = new JObject { ["registry"]=registry, ["facts"]=IndustryDirectory.Facts(world,nation) };
if (world.Capture().Serialize() != before) throw new Exception("Inspection mutated the campaign");
Console.Write(result.ToString(Formatting.None));
