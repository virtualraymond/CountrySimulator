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
var w = new NativeWorld(save);
var cases = JArray.Parse(Console.In.ReadToEnd());
foreach (JObject test in cases)
{
    w.State.Merge(test["start"], new Newtonsoft.Json.Linq.JsonMergeSettings { MergeArrayHandling=MergeArrayHandling.Replace });
    w.State["states"]=new JObject { ["nation"]=w.AddColumn(new int[] {0}) };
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
