using System;
using System.IO;
using Ledger.Player;
using Ledger.Simulation;
using Newtonsoft.Json.Linq;

internal static class WeeklyChecks
{
    public static void Run(string root)
    {
        var entry = (JObject)JArray.Parse(File.ReadAllText(Path.Combine(root, "catalog.json")))[0];
        var setup = new CampaignSetup(root, entry);
        var start = new SaveEnvelope(File.ReadAllText(Path.Combine(root, "initial.json")));
        var slots = new SaveSlots(Path.Combine(root,"slots"));
        using var session = new CampaignSession(root,root,slots,setup,start,true);
        for (int week = 0; week < 13; ++week)
        {
            if (week % 2 == 0)
            {
                for (int day = 0; day < 6; ++day) session.Advance(false);
                if (week == 0) session.Inspect("markets");
                session.Advance(false);
            }
            else session.Advance(true);
            if (session.Warning != null) throw new Exception(session.Warning);
            File.WriteAllText(Path.Combine(root, "week-" + week + ".json"), session.Snapshot().Serialize());
        }
    }
}
