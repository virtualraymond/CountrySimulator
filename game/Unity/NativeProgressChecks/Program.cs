using System;
using System.IO;
using Newtonsoft.Json.Linq;
using Ledger.Simulation;

var data=NativeData.Load(args[0],args[1]);
string line;
while ((line=Console.ReadLine())!=null)
{
    var w=new NativeWorld(new SaveEnvelope(line),data);
    var reasons=new JArray();
    var scratch=new JObject();
    NativeProgress.Run(w,reasons,scratch);
    var world=w.Capture().State;
    var result=new JObject { ["progress"]=world["progress"], ["verdict"]=world["verdict"],
        ["alerts"]=world["alerts"], ["reasons"]=reasons, ["fire"]=scratch["fire"] };
    Console.WriteLine(result.ToString(Newtonsoft.Json.Formatting.None));
}

// Isolate weekly progress from adjacent stage owners. The matching JS fixture
// omits services and triggers, and never redeems bonds or rewrites laws.
namespace Ledger.Simulation
{
    static class NativeEvents
    {
        public static void Run(NativeWorld w,JArray reasons,JObject scratch,bool fire) => scratch["fire"]=fire;
    }
    static class NativePublicServices
    {
        public static void Run(NativeWorld w,JArray reasons,JObject scratch) {}
    }
    static class NativeMovements
    {
        public static void PushLaws(NativeWorld w,JArray reasons,JObject scratch,int n,int steps) => throw new InvalidDataException();
    }
    static class NativeCurrency
    {
        public static double RedeemBond(NativeWorld w,JObject b,double amount,JArray reasons,JObject scratch) => throw new InvalidDataException();
    }
}
