using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using Ledger.Simulation;
using Newtonsoft.Json.Linq;

static class SavedState
{
    // One line for each saved value, so two versions can be compared.
    internal static int Run(string[] args)
    {
        string content=args[1],map=args[2]; int weeks=int.Parse(args[3]);
        var catalog=JArray.Parse(File.ReadAllText(Path.Combine(content,"catalog.json")));
        var setup=new CampaignSetup(content,catalog.OfType<JObject>().Single(x=>(string)x["id"]==map));
        var world=new NativeWorld(SaveEnvelope.NewGame(content,setup,(string)setup.Nations.First()["id"],"1","standard",false),NativeData.Load(content,setup));
        NativeRoutes.EnableTable(world); NativeMigration.EnableOrigins(world); world.EnableAccountRows();
        using var tx=new Transactions(world,w=>NativeWeek.Run(w,new JArray()),reuseColumns:true);
        for(int d=0;d<7*weeks;d++)tx.StepDay();
        string text=tx.Snapshot().Serialize();
        if(args.Length>5)File.WriteAllText(args[5],text);
        var lines=new List<string>();
        void Walk(string path,JToken x)
        {
            // Columns and rows are single values here. Objects open up.
            if(x is JObject o && o["$col"]==null && o["type"]==null && o["$type"]==null && path.Count(c=>c=='/')<4)
                foreach(var p in o.Properties())Walk(path+"/"+p.Name,p.Value);
            else if(path.EndsWith("/trade/routes") && x is JArray rows)
                foreach(var name in rows.OfType<JObject>().SelectMany(r=>r.Properties().Select(p=>p.Name)).Distinct().OrderBy(n=>n,StringComparer.Ordinal))
                    lines.Add(path+"/"+name+" "+GameTables.HashText(string.Join("|",rows.Select(r=>r[name]?.ToString(Newtonsoft.Json.Formatting.None)??"-"))).Substring(0,16));
            else lines.Add(path+" "+GameTables.HashText(x.ToString(Newtonsoft.Json.Formatting.None)).Substring(0,16));
        }
        Walk("",JToken.Parse(text));
        File.WriteAllLines(args[4],lines);
        Console.WriteLine($"{lines.Count} values after {weeks} weeks");
        return 0;
    }
}
