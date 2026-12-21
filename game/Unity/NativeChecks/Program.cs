using System;
using System.IO;
using System.Linq;
using Ledger.Simulation;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

// This project deliberately excludes CampaignSession and the worker.
internal static class Program
{
    static void Main(string[] args)
    {
        string FileAt(string name) => Path.Combine(args[0], name + ".json");
        var catalog = JArray.Parse(File.ReadAllText(Path.Combine(args[1],"catalog.json")));
        var setup = new CampaignSetup(args[1], catalog.OfType<JObject>().Single(row => (string)row["id"] == args[2]));
        var tables = NativeData.Load(args[1],setup);
        if(args[0]=="--spot")
        {
            SameWeekFreight.Run(args[1],setup,tables);
            return;
        }
        NativeWorld Load(string name) => new NativeWorld(new SaveEnvelope(File.ReadAllText(FileAt(name))), tables);
        var world = Load("opening");
        void Capture(string name) => File.WriteAllText(FileAt(name), world.Capture().Serialize());
        Capture("save");
        Console.WriteLine("ready");
        while (Console.ReadLine() is string line)
        {
            var options = GameTables.ReadJson(line);
            if (options["overview"] is JToken nation)
            {
                var view = CampaignOverview.Read(world, (int)nation, "", args[2] == "earth1836");
                File.WriteAllText(FileAt("overview"), view.ToString(Formatting.None));
                Console.WriteLine("overview");
                continue;
            }
            if (options["roundtrip"] is JArray names)
            {
                foreach (string name in names)
                {
                    world = Load(name);
                    Capture("copy-" + name);
                }
                Console.WriteLine("copied");
                continue;
            }
#if NATIVE_WEEK
            foreach (var cmd in (JArray)options["orders"]) world.Inbox.Add(cmd);
            var reasons = new JArray();
            var trace = new JArray();
            void Boundary(string id)
            {
                if ((bool)options["trace"]) Capture("phase-" + trace.Count);
                trace.Add(id);
            }
            var audit=options["freightAudit"] as JObject;
            if(audit!=null)world.FreightAudit=new NativeFreightAudit((string)audit["run"],
                (audit["routes"] as JArray??new JArray()).Values<string>());
            try
            {
                foreach (var label in NativeWeek.Run(world, reasons, Boundary)) Boundary("yield:" + label);
                if(audit!=null)
                {
                    var result=world.FreightAudit.Result;
                    FreightAuditFixture.Check(result,audit);
                    File.WriteAllText(FileAt("freight-audit"),result.ToString(Formatting.None));
                }
            }
            finally { world.FreightAudit=null; }
            var alerts = (JArray)world.State["alerts"];
            File.WriteAllText(FileAt("events"), new JObject {
                ["reasons"] = reasons, ["alerts"] = alerts, ["trace"] = trace
            }.ToString(Formatting.None));
            alerts.Clear();
            Capture("save");
            if ((bool)options["reload"])
            {
                // Match openEnvelope, including upgrades, defaults and government refresh.
                // Raw storage roundtrips above intentionally bypass campaign migrations.
                var save = new SaveEnvelope(File.ReadAllText(FileAt("save")));
                world = new NativeWorld(NativeSaveReader.Open(save,args[1],setup,tables,new JArray()),tables);
            }
            Console.WriteLine("settled");
#else
            throw new InvalidOperationException("NativeWeek.cs missing. Only --roundtrip is available.");
#endif
        }
    }
}
