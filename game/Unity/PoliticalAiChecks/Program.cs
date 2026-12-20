using System;
using System.IO;
using Ledger.Simulation;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

var data = NativeData.Load(args[0],"aurelith");
string line;
while ((line=Console.ReadLine())!=null)
{
    var input=JObject.Parse(line);
    var w=new NativeWorld(new SaveEnvelope((JObject)input["save"]),data);
    var reasons=new JArray();
    var scratch=new JObject();
    var desk=(string)input["desk"];
    var d=(JObject)input["dials"];
    int cost=NativePoliticalAi.Cost(w,reasons,scratch,0,desk,d);
    int units=NativePoliticalAi.Run(w,reasons,scratch,0,desk,d);
    Console.WriteLine(new JObject {
        ["cost"]=cost, ["units"]=units, ["commands"]=w.Inbox, ["reasons"]=reasons,
        ["recent"]=w.State["ai"]["recent"][0], ["cardDone"]=w.Column<byte>(w.State["ai"]["cardDone"])[0]
    }.ToString(Formatting.None));
}
