using System;
using System.IO;
using System.Linq;
using Ledger.Player;
using Ledger.Simulation;
using Newtonsoft.Json.Linq;

internal static class ExportChecks
{
    static void Require(bool ok, string message)
    {
        if (!ok) throw new InvalidDataException(message);
    }

    public static void Run(string content, string root)
    {
        var catalog = JArray.Parse(File.ReadAllText(Path.Combine(content, "catalog.json")));
        var slots = new SaveSlots(root);
        SaveEnvelope Import(string file) => slots.Import(File.ReadAllBytes(Path.Combine(root, file)), null);
        var source = slots.List().Single();
        Require(source.DayOfWeek == 1, "browser sidecar day");
        var slot = slots.Load(source.Slot, null);
        var named = slot.ResolveMap(content, catalog, source.Map);
        Require(named != null && (string)named["id"] == source.Map, "missing slot map");
        var setup = new CampaignSetup(content, named);
        Require(slot.Serialize() == Import("day1.lonsave").Serialize(), "browser slot and export differ");
        Require(slot.Serialize() == Import("plain.json").Serialize(), "plain export differs");
        Require(SaveSlots.ExportName(slot) == File.ReadAllText(Path.Combine(root, "name.txt")), "export file name");
        foreach (string name in new[] { "v1", "future", "gap" })
        {
            try { Import(name+".json"); }
            catch (InvalidDataException) { continue; }
            throw new Exception("accepted unsupported save "+name);
        }
        var others = new JArray(catalog.Where(e => e != named));
        Require(slot.ResolveMap(content, others, null) == null, "uninstalled map accepted");
        foreach (string name in new[] { "unknown", "conflict" })
            Require(Import(name+".json").ResolveMap(content, catalog, null) == null, "accepted "+name+" geography");
        for (int day = 1; day <= 6; day++)
        {
            var save = Import("day"+day+".lonsave");
            Require(save.ResolveMap(content, catalog, null) == named, "wrong export map on day "+day);
            if (day == 2)
                Require(save.ResolveMap(content, new JArray(named,named), null) == null, "ambiguous old map accepted");
            using var session = new CampaignSession(content, root, slots, setup, save, false);
            Require(session.Clock.Next.DayOfWeek == day, "lost day cursor");
            var meta = slots.SaveManual(day+1, session.Snapshot(), setup.Map);
            Require(meta.DayOfWeek == day, "manual slot day");
            session.Advance(true);
            slots.SaveManual(day+7, session.Snapshot(), setup.Map);
            if (day == 6)
            {
                session.Advance(true);
                slots.SaveManual(14, session.Snapshot(), setup.Map);
            }
        }
    }
}
