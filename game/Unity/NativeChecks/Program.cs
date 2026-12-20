using System;
using System.IO;
using Ledger.Simulation;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

// This project deliberately excludes CampaignSession and the worker.
internal static class Program
{
    static void Main(string[] args)
    {
        string FileAt(string name) => Path.Combine(args[0], name + ".json");
        var tables = GameTables.ReadJson(File.ReadAllText(args[1]));
        NativeWorld Load(string name) => new NativeWorld(new SaveEnvelope(File.ReadAllText(FileAt(name))), tables);
        var world = Load("opening");
        void Capture(string name) => File.WriteAllText(FileAt(name), world.Capture().Serialize());
        Capture("save");
        Console.WriteLine("ready");
        while (Console.ReadLine() is string line)
        {
            var options = GameTables.ReadJson(line);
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
            foreach (var label in NativeWeek.Run(world, reasons, Boundary)) Boundary("yield:" + label);
            var alerts = (JArray)world.State["alerts"];
            File.WriteAllText(FileAt("events"), new JObject {
                ["reasons"] = reasons, ["alerts"] = alerts, ["trace"] = trace
            }.ToString(Formatting.None));
            alerts.Clear();
            Capture("save");
            if ((bool)options["reload"]) world = Load("save");
            Console.WriteLine("settled");
#else
            throw new InvalidOperationException("NativeWeek.cs missing. Only --roundtrip is available.");
#endif
        }
    }
}
