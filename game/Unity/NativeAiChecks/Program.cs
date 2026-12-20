using System;
using System.IO;
using System.IO.Compression;
using Ledger.Simulation;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

var data=NativeData.Load(args[0],args[1]);
using var file=File.OpenRead(Path.Combine(args[0],args[1]+".opening.gz"));
using var reader=new StreamReader(new GZipStream(file,CompressionMode.Decompress));
var w=new NativeWorld(new SaveEnvelope(reader.ReadToEnd()),data);
var reasons=new JArray();
var tables=NativeData.Tables(data);
for(int n=0;n<tables["nations"].Count;n++)
    if((bool?)tables["nations"][n]["playable"]==false)
        data["nations"]["rows"][n]["playable"]=tables["nations"][n]["playable"]=true;
var a=w.State["ai"];
a["override"]=new JObject { ["lead"]=new JArray(-1) };
a["deferred"]=new JArray(new JObject { ["n"]=0, ["desk"]="trade_watch" });
var bank=w.Column(w.State["nations"]["banking"]); bank.SetValue(Convert.ChangeType(3,bank.GetType().GetElementType()),0);
for(int i=0;i<52;i++)
{
    w.State["week"]=i;
    if(i==4) for(int j=0;j<401;j++) ((JArray)a["deferred"]).Add(new JObject { ["n"]=0, ["desk"]="crisis" });
    w.Column<double>(w.State["flows"]["treasuryOut"])[0]=i+.5;
    NativeAi.Schedule(w,reasons,new JObject(),(w,r,s,n,d,m)=>1,
        (w,r,s,n,k,d)=>1,(w,r,s,n,k,d)=>1,(w,r,s,n,d)=>1,(w,r,s,n,d)=>1,(w,r,s,n,d)=>{});
}
Console.WriteLine(new JObject { ["ai"]=w.Capture().State["ai"], ["reasons"]=reasons,
    ["alerts"]=w.State["alerts"], ["inbox"]=w.Inbox }.ToString(Formatting.None));
