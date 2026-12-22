using System;
using System.Linq;
using Ledger.Simulation;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;
Console.InputEncoding=Console.OutputEncoding=new System.Text.UTF8Encoding(false);
var w=new NativeWorld(new SaveEnvelope(Console.In.ReadToEnd()),NativeData.Load(args[0],args[1]));
var views=new ConstructionViews();
var scratch=new JObject();
var reasons=new JArray();
var view=new JObject();
for (int i=0;i<6;i++)
{
    w.State["week"]=i;
    if (w.State["sites"] is JArray sites && sites.Count>0)
    {
        sites[0]["age"]=i+1;
        sites[0]["cpLast"]=i+1;
    }
    views.Record(w,0,scratch,reasons);
}
var before=w.Capture().Serialize();
views.Read(w,0,null,view);
if (view.Count!=0) throw new Exception("Unrelated reader changed");
views.Read(w,0,"construction",view);
if(!JToken.DeepEquals(views.Estimates(w,0,null),view["construction"]["returns"]))
    throw new Exception("Manual estimates changed investment results");
try
{
    views.Estimates(w,0,()=>true);
    throw new Exception("Cancelled estimates completed");
}
catch(OperationCanceledException){}
foreach(string route in new[]{"construction-queue","construction-returns","construction-planner"})
{
    var compact=new JObject();
    views.Read(w,0,route,compact);
    var q=(JObject)compact["construction"];
    if((q["states"]!=null)!=(route=="construction-planner") || (q["returns"]!=null)!=(route=="construction-returns"))
        throw new Exception("Wrong construction sections for "+route);
    foreach(var field in ((JObject)view["construction"]).Properties())
    {
        if(route!="construction-planner" && field.Name is "states" or "later" or "sold" or "missing" or "builtByType")continue;
        if(field.Name=="returns" && route!="construction-returns")continue;
        if(field.Name=="states")
        {
            var expected=(JArray)field.Value.DeepClone();
            foreach(JObject state in expected)
                if(!state.Remove("choices"))throw new Exception("Full report missing choices");
            if(q["states"].Any(state=>state["choices"]!=null))throw new Exception("Planner quoted an unselected building");
            if(!JToken.DeepEquals(q["states"],expected))throw new Exception("Planner overview changed");
            if(expected.Count==0)continue;
            var reader=new BuildingViews(views);
            var states=(JArray)field.Value;
            var types=states[0]["choices"].Select(x=>(string)x["type"]).ToArray();
            if(!types.SequenceEqual(q["types"].Values<string>()))throw new Exception("Planner type order changed");
            if(!types.Where(type=>!NativeConstruction.BuildingOpen(w,0,type)).SequenceEqual(q["lockedTypes"].Values<string>()))
                throw new Exception("Planner national locks changed");
            foreach(string type in types.Take(1).Concat(types.Where(t=>t is "railway" or "farm")).Distinct())
            {
                var forecast=reader.PlannerForecast(w,0,type,null);
                var legacy=new JObject();
                reader.Read(w,0,"plan/"+type,legacy);
                foreach(JObject quote in forecast["states"])
                {
                    var state=states.Single(x=>(string)x["state"]==(string)quote["state"]);
                    var choice=(JObject)state["choices"].Single(x=>(string)x["type"]==type);
                    foreach(var item in choice.Properties())
                        if(!JToken.DeepEquals(quote[item.Name],item.Value))
                            throw new Exception("Selected "+type+" changed "+item.Name);
                    quote.Remove("type");
                    quote.Remove("room");
                }
                if(!JToken.DeepEquals(forecast,legacy["plan"]))throw new Exception("Selected forecast changed "+type);
            }
            if(types.Length>0)
            {
                try
                {
                    reader.PlannerForecast(w,0,types[0],()=>true);
                    throw new Exception("Obsolete forecast completed");
                }
                catch(OperationCanceledException){}
            }
            continue;
        }
        if(!JToken.DeepEquals(q[field.Name],field.Value))throw new Exception(route+" changed "+field.Name);
    }
}
if (before!=w.Capture().Serialize()) throw new Exception("Construction view changed campaign");
CheckInPlace();
Console.WriteLine(view["construction"].ToString(Formatting.None));

// Reports read a ready world in place. They must leave no trace, and must match
// a report built on a private copy. Worlds without rail columns keep the copy.
void CheckInPlace()
{
    var tables=NativeData.Tables(w.Data);
    bool legacy=!NativeConstruction.RailReady(w);
    if(legacy && w.State["legs"]["railOwn"] is JObject) throw new Exception("Legacy rail check");
    for(int s=0;legacy && !NativeConstruction.RailReady(w) && s<tables["states"].Count;s++) NativeConstruction.LegsAt(w,tables,s);
    if(!NativeConstruction.RailReady(w)) throw new Exception("Rail columns missing");
    // The fixture sites omit the nation that campaign sites always carry.
    foreach(var site in w.State["sites"] as JArray ?? new JArray()) site["nation"]??=0;
    var ready=w.Capture().Serialize();
    var notes=System.Linq.Enumerable.ToArray(w.State.Annotations<object>());
    string Report(NativeWorld world,string panel)
    {
        var result=new JObject();
        if(panel=="budget") new BudgetViews().Read(world,0,panel,result);
        else if(panel.StartsWith("plan/")) new BuildingViews(views).Read(world,0,panel,result);
        else views.Read(world,0,panel,result);
        return result.ToString(Formatting.None);
    }
    foreach(string panel in new[]{"construction","plan/railway","plan/farm","budget"})
    {
        string copied=Report(w.Fork(),panel);
        if(copied!=Report(w,panel) || copied!=Report(w,panel)) throw new Exception(panel+" differs in place");
        if(ready!=w.Capture().Serialize()) throw new Exception(panel+" changed campaign");
        if(!System.Linq.Enumerable.SequenceEqual(notes,w.State.Annotations<object>())) throw new Exception(panel+" left planning data on the world");
    }
    using(var inspection=new NativeInvestment.Inspection(w))
        if(!ReferenceEquals(inspection.World,w)) throw new Exception("Ready world was copied");
}
