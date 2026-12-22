using System;
using Ledger.Simulation;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

var input=GameTables.ReadJson(Console.ReadLine());
var w=new NativeWorld(new SaveEnvelope((JObject)input["save"]),NativeData.Load(args[0],args[1]));
var reader=new BudgetViews();
var answers=new JArray();
int n=(int)input["n"];
if(Array.IndexOf(args,"--opening-only")>=0)
{
    var opening=w.Capture().Serialize();
    reader.Record(w,n,null,new JArray());
    answers.Add(CheckOverview());
    if(opening!=w.Capture().Serialize()) throw new InvalidOperationException("Budget opening changed the save");
    Console.WriteLine(answers.ToString(Formatting.None));
    return;
}
for(int week=0;week<=(int)input["weeks"];week++)
{
    w.State["week"]=week;
    w.Column<double>(w.State["flows"]["spendWeek"])[18*n+9]=10000+week;
    w.Column<double>(w.State["flows"]["taxWeek"])[6*n]=10+week;
    var before=w.Capture().Serialize();
    var reasons=(JArray)input["events"][week];
    reader.Record(w,n,new JObject(),reasons);
    if(week==0 || week==3 || week==(int)input["weeks"])
    {
        var view=new JObject();
        foreach(var panel in new[]{null,"budget","debt","debt|12345"}) reader.Read(w,n,panel,view);
        answers.Add(view);
        CheckOverview();
    }
    if(before!=w.Capture().Serialize()) throw new InvalidOperationException("Budget inspection changed the save");
}
Console.WriteLine(answers.ToString(Formatting.None));

JObject CheckOverview()
{
    var overview=new JObject();
    reader.Read(w,n,"budget",overview,omitReturns:true);
    var full=new JObject();
    reader.Read(w,n,"budget",full);
    var books=(JObject)full["books"];
    if((bool?)books["returnsKnown"]!=true || books["types"]==null || books["sites"]==null || books["coming"]==null)
        throw new InvalidOperationException("Investment detail unavailable after Budget overview");
    books["returnsKnown"]=false;
    books.Remove("coming");
    books.Remove("sites");
    books["types"]=null;
    if(books["finance"] is JObject finance)
        foreach(string key in new[]{"banks","exchange","pins","neighbours","cards"}) finance.Remove(key);
    if(!JToken.DeepEquals(full,overview)) throw new InvalidOperationException("Budget overview differs from retained Investment fields");
    var back=new JObject();
    reader.Read(w,n,"budget",back,omitReturns:true);
    if(!JToken.DeepEquals(overview,back)) throw new InvalidOperationException("Budget overview changed after Investment");
    return overview;
}
