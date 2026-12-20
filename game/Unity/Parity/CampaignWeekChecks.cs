using System;
using System.IO;
using System.Linq;
using Ledger.Player;
using Ledger.Simulation;
using Newtonsoft.Json.Linq;

internal static class CampaignWeekChecks
{
    public static void Run(string root, int weeks)
    {
        var entries = JArray.Parse(File.ReadAllText(Path.Combine(root, "catalog.json")));
        var start = new SaveEnvelope(File.ReadAllText(Path.Combine(root, "campaign-opening.json")));
        var entry = entries.OfType<JObject>().Single(x => (string)x["hash"] == start.TablesHash);
        var setup = new CampaignSetup(root, entry);
        if (start.TablesHash != setup.Tables.Hash || (int)start.State["week"] != 0)
            throw new InvalidDataException("Expected matching campaign opening");
        var slots = new SaveSlots(Path.Combine(root, "slots"));
        using var session = new CampaignSession(root, root, slots, setup, start, false);
        for (int day = 0; day < weeks * 7; day++)
        {
            session.Advance(false);
            if (session.Warning != null) throw new InvalidOperationException(session.Warning);
            if (session.Clock.Next.Index != day + 1) throw new InvalidDataException("Campaign cursor mismatch");
            if (day % 7 == 6)
            {
                int week = day / 7 + 1;
                File.WriteAllText(Path.Combine(root, $"campaign-native-{week}.json"), session.Snapshot().Serialize());
                File.Move(Path.Combine(root,"campaign-events.json"), Path.Combine(root,$"events-{week}.json"));
            }
        }
    }
}
