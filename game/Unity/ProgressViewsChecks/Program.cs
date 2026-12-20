using System;
using System.IO;
using Newtonsoft.Json.Linq;
using Ledger.Simulation;

var data=NativeData.Load(args[0],args[1]);
var views=new ProgressViews();
string line;
while ((line=Console.ReadLine())!=null)
{
    var input=JObject.Parse(line);
    var w=new NativeWorld(new SaveEnvelope((JObject)input["save"]),data);
    var before=w.Capture().Serialize();
    int n=(int)input["n"];
    views.Record(w,n,new JObject(),(JArray)input["reasons"]);
    var output=new JObject();
    foreach (string panel in input["panels"].Values<string>())
    {
        var view=new JObject();
        views.Read(w,n,panel,view);
        output[panel]=view;
    }
    if (before!=w.Capture().Serialize()) throw new Exception("Inspection mutated the save");
    Console.WriteLine(output.ToString(Newtonsoft.Json.Formatting.None));
}

var notes=new JArray();
for (int i=0;i<501;i++) notes.Add(new JObject { ["kind"]="alert" });
views.RecordNotes(notes);
if (views.Note(0)!=null || (int)views.Note(500)["index"]!=500 || (int)notes[500]["journalIndex"]!=500)
    throw new Exception("Alert retention or index mismatch");

// Isolate panel rendering from the event engine. Test cases supply eligibility.
namespace Ledger.Simulation
{
    static class NativeEvents
    {
        public static bool Stale(NativeWorld w,JObject c) => false;
        public static JArray OfferedChoices(NativeWorld w,JObject c) => (JArray)c["offered"];
    }
    static class NativeBlocs
    {
        public static JObject CardView(NativeWorld w,JObject card) => throw new InvalidDataException();
    }
}
