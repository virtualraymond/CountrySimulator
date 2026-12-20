using System;
using System.IO;
using System.Collections.Generic;
using Ledger.Simulation;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

class Program
{
    static void Require(bool ok)
    {
        if (!ok) throw new Exception("Unexpected transaction state");
    }

    static void Main()
    {
        var data = GameTables.ReadJson(Console.ReadLine());
        var save = new SaveEnvelope(Console.ReadLine());
        var world = new NativeWorld(save, data);
        bool fault = true;
        IEnumerable<string> Settle(NativeWorld w)
        {
            Require((int)w.State["dayOfWeek"] == 6 && (int)w.State["institutionDays"] == 6);
            Require(w.Inbox.Count == 1 && (string)w.Inbox[0]["kind"] == "opening" && w.OpeningCount == null);
            w.Inbox.Clear();
            w.Inbox.Add(new JObject { ["kind"] = "ai" });
            w.Random["finance"].Int(4);
            w.Column<int>(w.State["test"])[0]++;
            for (int i = 0; i < 6; ++i) yield return i.ToString();
            Transactions.AdvanceServices(w, 1, false);
            Transactions.AdvanceServices(w, 1, true);
            if (fault) throw new InvalidDataException("ledger");
            w.State["week"] = (int)w.State["week"] + 1;
            w.State.Remove("dayOfWeek");
            w.State.Remove("institutionDays");
        }
        world.State["test"] = world.AddColumn(new int[] { 42 });
        world.Inbox.Add(new JObject { ["kind"] = "opening" });
        using var live = new Transactions(world, Settle);
        string checkpoint = null;
        for (int day = live.Next.DayOfWeek; day < 6; ++day)
        {
            Require(live.StepDay() == day.ToString());
            live.Issue(new JObject { ["kind"] = "late" + day });
            checkpoint = live.Snapshot().Serialize();
            Console.WriteLine(checkpoint);
            using var restored = new Transactions(new NativeWorld(new SaveEnvelope(checkpoint), data), Settle);
            while (!restored.Next.WeekEnd) restored.StepDay();
            string before = restored.Snapshot().Serialize();
            try { restored.StepDay(); throw new Exception("Missed fault"); }
            catch (InvalidDataException error) when (error.Message == "ledger") { }
            Require(before == restored.Snapshot().Serialize());
            fault = false;
            Require(restored.StepDay() == null);
            Require((string)restored.Published.Inbox[0]["kind"] == "ai");
            Require(restored.Published.Column<int>(restored.Published.State["test"])[0] == 43);
            fault = true;
        }
        fault = false;
        Require(live.StepDay() == null);
        Console.WriteLine(live.Snapshot().Serialize());
        using var replay = new Transactions(new NativeWorld(new SaveEnvelope(checkpoint), data), Settle);
        Require(replay.StepDay() == null && replay.Snapshot().Serialize() == live.Snapshot().Serialize());
    }
}
