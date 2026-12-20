using System;
using System.IO;
using System.Linq;
using Ledger.Player;
using Ledger.Simulation;
using Newtonsoft.Json.Linq;

internal static class CampaignWeekChecks
{
    public static void Run(string root, int weeks, bool reload, bool fault=false)
    {
        var entries = JArray.Parse(File.ReadAllText(Path.Combine(root, "catalog.json")));
        var start = new SaveEnvelope(File.ReadAllText(Path.Combine(root, "campaign-opening.json")));
        var entry = entries.OfType<JObject>().Single(x => (string)x["hash"] == start.TablesHash);
        var setup = new CampaignSetup(root, entry);
        if (start.TablesHash != setup.Tables.Hash || (int)start.State["week"] != 0)
            throw new InvalidDataException("Expected matching campaign opening");
        var slots = new SaveSlots(Path.Combine(root, "slots"));
        string ordersFile = Path.Combine(root,"player-orders.json");
        var orders = File.Exists(ordersFile) ? JObject.Parse(File.ReadAllText(ordersFile)) : null;
        CampaignSession Open(SaveEnvelope save)
        {
            var game = new CampaignSession(root, root, slots, setup, save, false);
            game.Observe = (reasons, alerts) => File.WriteAllText(Path.Combine(root,"campaign-events.json"),
                new JObject { ["reasons"]=reasons, ["alerts"]=alerts }.ToString(Newtonsoft.Json.Formatting.None));
            if (fault) game.BeforeStage = (w, phase) =>
            {
                if (phase == "ai") w.Column<double>(w.State["flows"]["made"])[0] += 1e10;
            };
            return game;
        }
        var session = Open(start);
        try
        {
            if(fault)
            {
                for(int i=0;i<6;i++) session.Advance(false);
                try
                {
                    session.Advance(false);
                    throw new Exception("Week published despite missing goods");
                }
                catch(NativeLedgerException e) when((string)e.Breaks[0]["check"]=="goods")
                {
                    if(session.Clock.Next.Index!=6 || (int)session.View["week"]!=0)
                        throw new Exception("Failed ledger moved the campaign");
                    try { session.Advance(false); }
                    catch(InvalidOperationException retry) when(retry.Message=="Cannot repeat a running or failed day")
                    {
                        Console.WriteLine("Ledger rejected missing goods before publication and prevented a double settlement");
                        return;
                    }
                    throw new Exception("Failed day could be repeated");
                }
            }
            for (int day = 0; day < weeks * 7; day++)
            {
                if (orders?[day.ToString()] is JArray commands)
                {
                    foreach (JObject cmd in commands)
                    {
                        session.Issue(cmd);
                        if (cmd["seq"] != null || cmd["args"]?["receiptId"] != null)
                            throw new InvalidDataException("The submitted command was mutated");
                    }
                    if (day > 0) session.Inspect("markets");
                }
                session.Advance(false);
                if (session.Warning != null) throw new InvalidOperationException(session.Warning);
                if (session.Clock.Next.Index != day + 1) throw new InvalidDataException("Campaign cursor mismatch");
                if (day % 7 == 6)
                {
                    int week = day / 7 + 1;
                    File.WriteAllText(Path.Combine(root, $"campaign-native-{week}.json"), session.Snapshot().Serialize());
                    if (orders != null)
                        File.WriteAllText(Path.Combine(root,$"receipt-{week}.txt"),(string)session.View["result"]);
                    File.Move(Path.Combine(root,"campaign-events.json"), Path.Combine(root,$"events-{week}.json"));
                }
                // Restart after a different workday each week, including all six
                // boundaries and the day before the first month closes.
                else if (reload && day % 7 == (day / 7 + 2) % 6)
                {
                    string path=Path.Combine(root,"checkpoint.json");
                    File.WriteAllText(path,session.Snapshot().Serialize());
                    session.Dispose();
                    session=Open(new SaveEnvelope(File.ReadAllText(path)));
                    if (session.Clock.Next.Index != day+1) throw new InvalidDataException("Reloaded at the wrong day");
                    Console.WriteLine($"Resumed week {day/7+1} after day {day%7+1}");
                }
            }
        }
        finally { session.Dispose(); }
    }
}
