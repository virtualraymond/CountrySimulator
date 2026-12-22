using System;
using System.Linq;
using System.IO;
using System.IO.Compression;
using Ledger.Simulation;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

var data=NativeData.Load(args[0],args[1]);
using var file=File.OpenRead(Path.Combine(args[0],args[1]+".opening.gz"));
using var reader=new StreamReader(new GZipStream(file,CompressionMode.Decompress));
var w=new NativeWorld(new SaveEnvelope(reader.ReadToEnd()),data);
var extra=JObject.Parse(Console.In.ReadToEnd());
if(extra.HasValues)
{
    w.State["fiscal"]["queue"]=extra["queue"];
    w.State["sites"]=extra["sites"];
    foreach(var order in extra["inbox"]) w.Inbox.Add(order);
}
var initial=w.Capture().Snapshot();
var view=new JObject();
var buildings=new BuildingViews();
buildings.Read(w,0,"buildings",view);
JObject ReadBuildings(string panel)
{
    var report=new JObject();
    buildings.Read(w,0,panel,report);
    return report;
}
var directory=ReadBuildings("buildings-directory");
var domestic=view["buildings"].OfType<JObject>().ToArray();
var visible=domestic.Where(b=>(bool?)b["plot"]!=true && (string)b["type"]!="plots" &&
    b["into"]?.Type is null or JTokenType.Null).ToArray();
if(!JToken.DeepEquals(directory["directory"],view["directory"]) ||
    !JToken.DeepEquals(directory["retooling"],view["retooling"]) ||
    directory["methodInputs"]!=null || directory["methodLocks"]!=null ||
    visible.Length!=directory["buildings"].Count())throw new Exception("Directory scope changed");
for(int i=0;i<visible.Length;i++)
{
    var compact=directory["buildings"][i];
    if(compact["nat"]!=null)throw new Exception("Directory includes nationalization details");
    foreach(string field in new[]{"id","state","type","levels","built","method","ownerType","ownerNation",
        "closed","mothballed","short","cash","sale","subsidised"})
        if(!JToken.DeepEquals(compact[field],visible[i][field]))throw new Exception("Directory differs on "+field);
    CheckAccount(visible[i]["acct"],compact["acct"]);
}
static void CheckAccount(JToken full,JToken compact)
{
    if(full is JObject account)
    {
        var expected=new JObject();
        foreach(string key in new[]{"revenue","inputs","wages","profit"})
            if(account[key] is JToken value)expected[key]=value;
        if(!JToken.DeepEquals(expected,compact))throw new Exception("Directory account scope or values changed");
    }
    else if(!JToken.DeepEquals(full,compact))throw new Exception("Directory account availability changed");
}
foreach(var raw in new JToken[]{null,JValue.CreateNull(),new JObject(),
    new JObject { ["revenue"]=0,["inputs"]=null,["profit"]=-2.25,["made"]=7 }})
    CheckAccount(raw,BuildingViews.DirectoryAccount(raw));
var typed=new JObject { ["other"]=4 };
WeeklyAccount.Reset(typed,false);
WeeklyAccount.Put(typed,WeeklyAccount.Field.Revenue,12.5);
WeeklyAccount.Put(typed,WeeklyAccount.Field.Inputs,10);
WeeklyAccount.Put(typed,WeeklyAccount.Field.Wages,3);
WeeklyAccount.Put(typed,WeeklyAccount.Field.Profit,-.5);
CheckAccount(WeeklyAccount.View(typed),BuildingViews.DirectoryAccount(typed));
var finished=visible.First(b=>(double?)b["levels"]>0);
string finishedId=(string)finished["id"],finishedType=(string)finished["type"];
int finishedState=(int)finished["state"];
string sid=(string)NativeData.Tables(data)["states"][finishedState]["id"];
var detail=ReadBuildings("building-site/"+finishedId);
var project=ReadBuildings("project/"+finishedType+"/"+sid);
if((string)project["finishedSite"]!=finishedId || project["construction"]!=null ||
    !JToken.DeepEquals(project["buildings"],detail["buildings"]))throw new Exception("Completed project did not open its site");
var peers=domestic.Where(b=>(string)b["type"]==finishedType).ToArray();
if((string)detail["selectedBuilding"]!=finishedId || detail["directory"]!=null ||
    detail["buildings"].Count()!=peers.Length || detail["methodInputs"].Count()!=1 ||
    !JToken.DeepEquals(detail["methodInputs"][finishedState.ToString()],view["methodInputs"][finishedState.ToString()]) ||
    !JToken.DeepEquals(detail["methodLocks"],view["methodLocks"]))throw new Exception("Site scope changed");
for(int i=0;i<peers.Length;i++)
{
    var row=detail["buildings"][i];
    if((string)row["id"]!=(string)peers[i]["id"] ||
        ((double?)row["acct"]?["profit"]??0)!=((double?)peers[i]["acct"]?["profit"]??0) ||
        (peers[i]==finished ? !JToken.DeepEquals(row,finished) : row["state"]!=null))
        throw new Exception("Site actions or domestic balance ranking changed");
}
var missing=ReadBuildings("building-site/__removed__");
if(!JToken.DeepEquals(missing["buildings"],view["buildings"]))throw new Exception("Missing site lost its picker");
var absent=NativeData.Tables(data).Rows("buildings").Select(b=>(string)b["id"]).First(type=>
    !domestic.Any(b=>(int)b["state"]==finishedState && (string)b["type"]==type && (double?)b["levels"]>0));
var pending=ReadBuildings("project/"+absent+"/"+sid);
if(pending["buildings"]!=null || pending["finishedSite"]!=null || pending["construction"]?["sites"]==null ||
    pending["construction"]?["queue"]==null || pending["construction"]?["returns"]!=null)
    throw new Exception("Unfinished project needs only queue data");

view["funding"]=BuildingViews.Plan(w,0,null);
foreach(string type in new[]{"farm","railway","port","school","coalmine","garment","mill"})
{
    var row=NativeData.Tables(data).Find("buildings",type);
    if(row==null || (extra.HasValues && type!="farm")) continue;
    var panel=new JObject();
    buildings.Read(w,0,"plan/"+type,panel);
    view[type]=panel["plan"];
    var full=panel["plan"];
    var national=BuildingViews.DirectPlan(w,0,type,null);
    if(!JToken.DeepEquals(full["queue"],national["queue"]) || full["states"].Count()!=national["states"].Count())
        throw new Exception("Direct order destinations differ for "+type);
    int index=0;
    foreach(var original in full["states"])
    {
        string state=(string)original["state"];
        var local=BuildingViews.DirectPlan(w,0,type,state);
        if(local["states"].Count()!=1)throw new Exception("Single-state quote widened");
        foreach(var result in new[]{national,local})
        {
            int at=result==national?index:0;
            var quote=result["states"][at];
            var investor=result["investors"]["states"][at];
            foreach(string key in new[]{"state","reason","leg","queued","building","built"})
            {
                if(result==local && key is "queued" or "building" or "built")continue;
                if(!JToken.DeepEquals(original[key]??JValue.CreateNull(),quote[key]??JValue.CreateNull()))
                    throw new Exception($"Direct quote differs for {type} {state} {key}");
            }
            foreach(string key in new[]{"state","hold","room","cap","expand","bal"})
            {
                if(result==local && key is "expand" or "bal")continue;
                if(!JToken.DeepEquals(full["investors"]["states"][index][key],investor[key]))
                    throw new Exception($"Direct investor differs for {type} {state} {key}");
            }
        }
        index++;
    }
}
if(!JToken.DeepEquals(initial,w.Capture().Snapshot())) throw new Exception("Inspection changed the world");
Console.WriteLine(view.ToString(Formatting.None));
