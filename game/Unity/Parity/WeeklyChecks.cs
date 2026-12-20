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
            if (week == 3)
            {
                using var probe = new CampaignSession(root,root,slots,setup,session.Snapshot(),false);
                JObject Order(bool on) => new JObject { ["kind"]="debug_free_freight",["nation"]=start.Nation,["args"]=new JObject { ["on"]=on } };
                probe.Issue(Order(true));
                var checkpoints = new SaveEnvelope[6];
                for (int d=0;d<6;d++)
                {
                    probe.Advance(false);
                    if (d==0) probe.Issue(Order(false));
                    probe.Inspect("markets");
                    checkpoints[d]=probe.Snapshot();
                    File.WriteAllText(Path.Combine(root,"interim-"+d+".json"),checkpoints[d].Serialize());
                }
                probe.Advance(false);
                var final=probe.Snapshot();
                if ((bool?)final.State["trade"]?["freeFreight"]!=true || (string)final.Inbox.Last?["kind"]!="debug_free_freight")
                    throw new Exception("Opening and deferred orders crossed the weekly boundary");
                foreach(var checkpoint in checkpoints)
                {
                    using var replay = new CampaignSession(root,root,slots,setup,checkpoint,false);
                    replay.Advance(true);
                    if (!JToken.DeepEquals(JObject.Parse(final.Serialize()),JObject.Parse(replay.Snapshot().Serialize())))
                        throw new Exception("Different result resuming day "+checkpoint.State["dayOfWeek"]);
                }
                Console.WriteLine("All six month-end checkpoints matched with deferred orders");
            }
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
