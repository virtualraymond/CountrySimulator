using System;
using System.IO;
using Ledger.Simulation;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

var catalog = JArray.Parse(File.ReadAllText(Path.Combine(args[0],"catalog.json")));
var tables = new GameTables(File.ReadAllText(Path.Combine(args[0],"aurelith.json")), (string)catalog[0]["hash"]);
string line;
while ((line = Console.ReadLine()) != null)
{
    if (args.Length > 1 && args[1] == "packet")
    {
        Console.WriteLine(WeeklySettlement.Production(line,tables));
        continue;
    }
    var save = new SaveEnvelope(line);
    var reasons = new JArray();
    if ((save.Random.Seed.Length & 1) == 0) Harvest.Run(save,tables,reasons);
    else Harvest.Run(save.State,save.Random,tables,reasons);
    var native = new NativeWorld(new SaveEnvelope(line));
    var nativeReasons = new JArray();
    Harvest.Run(native.State, native.Random, tables, nativeReasons, native);
    var restored = native.Capture();
    if (!JToken.DeepEquals(nativeReasons, reasons) || !JToken.DeepEquals(restored.Snapshot(), save.Snapshot()))
        throw new InvalidDataException("Native harvest diverged for " + save.Random.Seed);
    Console.WriteLine(new JObject {
        ["world"] = restored.State, ["reasons"] = reasons,
        ["streams"] = JObject.FromObject(restored.Random.Capture())
    }.ToString(Formatting.None));
}
