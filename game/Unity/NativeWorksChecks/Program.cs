using System;
using System.IO;
using System.IO.Compression;
using System.Linq;
using Ledger.Simulation;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

var data=NativeData.Load(args[0],args[1]);
using var source=new GZipStream(File.OpenRead(Path.Combine(args[0],args[1]+".opening.gz")),CompressionMode.Decompress);
using var reader=new StreamReader(source);
var save=new SaveEnvelope(reader.ReadToEnd());
string line;
while((line=Console.ReadLine())!=null)
{
    var test=GameTables.ReadJson(line);
    int n=(int)test["n"];
    var w=new NativeWorld(save,data);
    var reasons=new JArray();
    var scratch=new JObject();
    var a=w.State["ai"];
    var d=(JObject)test["d"];
    if ((bool?)test["fill"]==true)
    {
        int before=w.State["sites"].Count();
        a["autoBuild"]=w.AddColumn(Enumerable.Repeat((byte)1,(int)w.State["dims"]["nNations"]).ToArray());
        w.State["setup"]["player"]=n;
        w.Column<double>(w.State["nations"]["treasury"])[n]=1e12;
        NativeWorks.FillGovernment(w,reasons,scratch,n);
        var fill=new JObject { ["reasons"]=reasons,["sites"]=new JArray(w.State["sites"].Skip(before)
            .Select(b=>new JArray(b["state"],b["type"],b["size"],b["cost"]))) };
        Console.WriteLine(fill.ToString(Formatting.None));
        continue;
    }
    int week=(int)test["week"];
    if(week>0)
    {
        w.State["week"]=week;
        w.Column<sbyte>(a["band"])[n]=(sbyte)test["band"];
    }
    int units=NativeWorks.Run(w,reasons,scratch,n,d);
    var output=new JObject { ["units"]=units, ["inbox"]=w.Inbox, ["reasons"]=reasons,
        ["score"]=w.Column<double>(a["planR"])[n], ["type"]=a["planType"][n], ["state"]=w.Column<int>(a["planState"])[n],
        ["intents"]=a["intents"][n], ["recent"]=a["recent"][n], ["rng"]=w.Random.CaptureState() };
    Console.WriteLine(output.ToString(Formatting.None));
}
