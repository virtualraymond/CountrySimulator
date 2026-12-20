using Newtonsoft.Json.Linq;
using Ledger.Simulation;
using System;
using System.IO;
using System.IO.Compression;
var dir=args[0];var map=args[1];
using var stream=new StreamReader(new GZipStream(File.OpenRead(Path.Combine(dir,map+".opening.gz")),CompressionMode.Decompress));
var w=new NativeWorld(new SaveEnvelope(stream.ReadToEnd()),NativeData.Load(dir,map));
var r=new ExplanationViews();r.BindPoliticsFixture(w);var a=new JArray();
var fixtures=JObject.Parse(Console.ReadLine());
foreach(var key in fixtures["ids"])a.Add(r.Explain((string)key));
var p=w.State["politics"];p["campaign"][0]=fixtures["campaign"];p["mov"]=fixtures["mov"];w.State["diplo"]["blocs"]=fixtures["blocs"];
foreach(var key in fixtures["active"])a.Add(r.Explain((string)key));
Console.Write(a.ToString(Newtonsoft.Json.Formatting.None));
namespace Ledger.Simulation{public sealed partial class ExplanationViews { internal void BindPoliticsFixture(NativeWorld w)=>Bind(w,0); }}
