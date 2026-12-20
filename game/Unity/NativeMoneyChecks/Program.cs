using System;
using Ledger.Simulation;
using Newtonsoft.Json.Linq;

var input = JObject.Parse(Console.In.ReadToEnd());
var w = new NativeWorld(new SaveEnvelope((JObject)input["save"]));
var payments = new JArray();
foreach (JArray a in input["actions"])
{
    int b = (int)a[1], c = (int)a[2], d = (int)a[3];
    object basis = a.Count < 6 ? null : a[5]?.Type == JTokenType.String ? (object)(string)a[5] : a[5];
    if (basis as string == "covered") basis = (Func<int,bool>)(p => p == 1);
    switch ((string)a[0])
    {
        case "in": payments.Add(NativeMoney.HhPayIn(w,b,c,d,(double)a[4],basis)); break;
        case "out": payments.Add(NativeMoney.HhPayOut(w,b,c,d,(double)a[4],basis,(int)a[6])); break;
        case "pay": NativeMoney.Pay(w,b,c,d,(int)a[4],(double)a[5],(string)a[6]); break;
        case "issue": NativeMoney.IssueSubsistence(w,b,c,d,(double)a[4]); break;
        case "group": NativeMoney.PayToGroup(w,b,c,d,(int)a[4],(double)a[5],true); break;
        case "bad":
            try { NativeMoney.Pay(w,b,c,d,0,5); throw new Exception("Accepted invalid payee"); }
            catch (ArgumentOutOfRangeException) { }
            break;
    }
}
Console.WriteLine(new JObject { ["state"] = w.Capture().State, ["payments"] = payments });
