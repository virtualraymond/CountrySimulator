using System;
using System.IO;
using System.Linq;
using Ledger.Player;
using Ledger.Simulation;
using Newtonsoft.Json.Linq;

internal static class WeeklyChecks
{
    public static void Run(string root)
    {
        var content = Directory.GetParent(root).FullName;
        var entry = JArray.Parse(File.ReadAllText(Path.Combine(content, "catalog.json")))
            .OfType<JObject>().Single(e => (string)e["id"] == "aurelith");
        var setup = new CampaignSetup(content, entry);
        var start = new SaveEnvelope(File.ReadAllText(Path.Combine(root, "initial.json")));
        var slots = new SaveSlots(Path.Combine(root,"slots"));
        using var session = new CampaignSession(content,root,slots,setup,start,true);
        for (int week = 0; week < 13; ++week)
        {
            if (week == 3)
            {
                using var probe = new CampaignSession(content,root,slots,setup,session.Snapshot(),false);
                JObject Order(bool on) => new JObject { ["kind"]="set_private_ban",["nation"]=start.Nation,["args"]=new JObject { ["on"]=on } };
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
                if ((int?)final.State["invest"]?["banPrivate"]!=1 || (string)final.Inbox.Last?["kind"]!="set_private_ban")
                    throw new Exception("Opening and deferred orders crossed the weekly boundary");
                File.WriteAllText(Path.Combine(root,"settled.json"),final.Serialize());
                foreach(var checkpoint in checkpoints)
                {
                    using var replay = new CampaignSession(content,root,slots,setup,checkpoint,false);
                    replay.Advance(true);
                    File.WriteAllText(Path.Combine(root,"resume-"+checkpoint.State["dayOfWeek"]+".json"),replay.Snapshot().Serialize());
                }
                probe.Advance(true);
                var deferred = probe.Snapshot();
                if ((int?)deferred.State["invest"]?["banPrivate"] != 0 ||
                    deferred.Inbox.Any(c => (string)c["kind"] == "set_private_ban"))
                    throw new Exception("Deferred order did not clear at the following settlement");
                File.WriteAllText(Path.Combine(root,"deferred.json"),deferred.Serialize());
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
