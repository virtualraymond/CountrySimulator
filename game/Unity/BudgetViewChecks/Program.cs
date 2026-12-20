using System;
using Ledger.Simulation;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

var input=GameTables.ReadJson(Console.ReadLine());
var w=new NativeWorld(new SaveEnvelope((JObject)input["save"]),NativeData.Load(args[0],args[1]));
var reader=new BudgetViews();
var answers=new JArray();
int n=(int)input["n"];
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
    }
    if(before!=w.Capture().Serialize()) throw new InvalidOperationException("Budget inspection changed the save");
}
Console.WriteLine(answers.ToString(Formatting.None));
