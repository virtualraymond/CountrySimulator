using System;
using System.IO;
using Ledger.Simulation;
using Newtonsoft.Json.Linq;

static void Check(bool pass, string message)
{
    if (!pass) throw new Exception(message);
}

var save = new SaveEnvelope(@"{
  'format':'lon-save','saveVersion':1,'nation':'ONE','gameVersion':'test','tablesHash':null,
  'seed':'native','rng':{'seed':'native','streams':{}},'inbox':[{'kind':'first'}],
  'week':8,'state':{'week':8,'dayOfWeek':3,'institutionDays':3,
    'dims':{'nGoods':0,'nStates':0,'nNations':1}},
  'ids':{'goods':[],'states':[],'nations':['ONE']},'openingCount':1,'extension':42
}");
const string raw=@"{
 'nations':{'table':'nations','schemaVersion':1,'rows':[{'id':'ONE'}],'index':{'ONE':0}},
 'buildings':{'table':'buildings','schemaVersion':1,'rows':[{'id':'mill','buildLabourWeeks':2}],'index':{'mill':0}}}";
var tables=new GameTables(raw,GameTables.HashText(raw));
var cases = JArray.Parse(Console.In.ReadToEnd());
foreach (JObject test in cases)
{
    var w=new NativeWorld(save,JObject.Parse(raw));
    w.State.Merge(test["start"], new Newtonsoft.Json.Linq.JsonMergeSettings { MergeArrayHandling=MergeArrayHandling.Replace });
    w.State["states"]=new JObject { ["nation"]=w.AddColumn(new int[] {0}) };
    if (test["action"]!=null)
    {
        var reasons = new JArray();
        string action=(string)test["action"];
        if (action=="weekly") NativeFirms.Run(w,reasons,new JObject());
        else if (action=="nationalize") NativeOrders.Ownership(w,(JObject)test["cmd"],reasons,new JObject(),tables);
        else
        {
            var why=JArray.Parse("[{'factor':'player_order','value':1}]");
            NativeFirms.MothballLevel(w,reasons,new JObject(),0,why);
            NativeFirms.ReopenLevel(w,reasons,new JObject(),0,why);
        }
        test["actual"]=new JObject {["buildings"]=w.State["buildings"],["credit"]=w.State["credit"],
            ["reasons"]=reasons,["alerts"]=w.State["alerts"]};
        continue;
    }
    Check(NativeFirms.UpgradeShares(w)==(int)test["count"],"merge count");
    foreach (JObject b in w.State["buildings"])
    {
        if ((bool?)b["closed"]==true) continue;
        NativeFirms.NormShares(w,b);
        NativeFirms.ReconcileCash(b);
        NativeFirms.SyncOwner(b,8);
    }
    foreach (string key in new[]{"buildings","sites","credit"}) test["start"][key]=w.State[key];
}
Console.WriteLine(cases.ToString(Newtonsoft.Json.Formatting.None));
