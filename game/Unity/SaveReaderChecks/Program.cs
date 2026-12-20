using System;
using System.IO;
using Ledger.Simulation;
using Newtonsoft.Json.Linq;

Console.InputEncoding = new System.Text.UTF8Encoding(false);
Console.OutputEncoding = new System.Text.UTF8Encoding(false);
if (args.Length == 3 && args[1] == "exports") { ExportChecks.Run(args[0], args[2]); return; }
var setup = new CampaignSetup(args[0],JObject.Parse(Console.ReadLine()));
var data = NativeData.Load(args[0],setup);
string line;
while ((line = Console.ReadLine()) != null)
{
    try
    {
        var input = new SaveEnvelope(line);
        var notes = new JArray();
        var output = NativeSaveReader.Open(input,args[0],setup,data,notes);
        Console.WriteLine("{\"save\":"+output.Serialize()+",\"notes\":"+notes.ToString(Newtonsoft.Json.Formatting.None)+"}");
    }
    catch(InvalidDataException e)
    {
        Console.WriteLine(new JObject {["error"]=e.Message}.ToString(Newtonsoft.Json.Formatting.None));
    }
}
