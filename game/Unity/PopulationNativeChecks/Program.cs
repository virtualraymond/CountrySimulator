using System.IO;
using Ledger.Simulation;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

var w=new NativeWorld(new SaveEnvelope(File.ReadAllText(args[2])),NativeData.Load(args[0],args[1]));
var reasons=new JArray();
var scratch=new JObject();
NativePopulation.Weekly(w,reasons,scratch);
if (args[4]=="month") NativePopulation.Run(w,reasons,scratch);
File.WriteAllText(args[3],"{\"save\":"+w.Capture().Serialize()+",\"reasons\":"+reasons.ToString(Formatting.None)+"}");
