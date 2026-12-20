using System;
using Ledger.Simulation;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

var data = NativeData.Load(args[0], args[1]);
string line;
while ((line = Console.ReadLine()) != null)
{
    var test = GameTables.ReadJson(line);
    var w = new NativeWorld(new SaveEnvelope(test["save"].ToString(Formatting.None)), data);
    var reasons = new JArray();
    if (test["scratch"] is JObject scratch)
    {
        NativePolitics.Events(w, reasons, scratch);
        Console.WriteLine(new JObject { ["state"] = w.Capture().State, ["reasons"] = reasons }.ToString(Formatting.None));
        continue;
    }
    var before = w.Capture().Serialize();
    var views = new SocietyViews();
    int n = (int)test["n"];
    views.Record(w, n, new JObject(), reasons);
    var result = new JArray();
    foreach (string panel in new[] { "ui/interests", "radicals", "oligs", null })
    {
        var view = new JObject();
        views.Read(w, n, panel, view);
        if (panel != null)
        {
            string route = panel.StartsWith("ui/") ? panel : "ui/" + panel;
            var clicked = new JObject();
            views.Read(w, n, route + "|", clicked);
            if (!JToken.DeepEquals(view, clicked)) throw new Exception("Sidebar navigation mismatch " + route);
        }
        result.Add(view);
    }
    if (w.Capture().Serialize() != before) throw new Exception("Inspection modified campaign state");
    Console.WriteLine(result.ToString(Formatting.None));
}
