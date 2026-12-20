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

    static void Main(string[] args)
    {
        Console.InputEncoding = Console.OutputEncoding = new System.Text.UTF8Encoding(false);
        var data = GameTables.ReadJson(Console.ReadLine());
        var save = new SaveEnvelope(Console.ReadLine());
        var world = new NativeWorld(save, data);
        if (args.Length > 0 && args[0] == "laws")
        {
            var text = data.ToString(Formatting.None);
            data.AddAnnotation(new GameTables(text, GameTables.HashText(text)));
            data.Merge(GameTables.ReadJson(Console.ReadLine()));
            var laws = new LawViews();
            string before = world.Capture().Serialize();
            var report = new JObject();
            laws.Record(world,0,new JObject(),new JArray());
            laws.Read(world,0,null,report);
            Require(report.Count == 0);
            laws.Read(world,0,"laws",report);
            Require(before == world.Capture().Serialize());
            Console.WriteLine(report.ToString(Formatting.None));
            return;
        }
        if (args.Length > 0 && args[0] == "services")
        {
            var text = data.ToString(Formatting.None);
            data.AddAnnotation(new GameTables(text, GameTables.HashText(text)));
            data.Merge(GameTables.ReadJson(Console.ReadLine()));
            var reasons = new JArray();
            var scratch = new JObject();
            NativePublicServices.Run(world,reasons,scratch);
            NativePublicServices.Works(world,reasons,scratch,0,1);
            Console.WriteLine(world.Capture().Serialize());
            Console.WriteLine(reasons.ToString(Formatting.None));
            return;
        }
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
        // A failed day must discard even a finished background checkpoint.
        IEnumerable<string> FailDay(NativeWorld w)
        {
            if (w != null) throw new InvalidDataException("day");
            yield return "unreachable";
        }
        using (var rejected = new Transactions(world, FailDay))
        {
            string opening = rejected.Snapshot().Serialize();
            try { rejected.StepDay(); throw new Exception("Missed daily fault"); }
            catch (InvalidDataException error) when (error.Message == "day") { }
            Require(opening == rejected.Snapshot().Serialize());
        }
        using var live = new Transactions(world, Settle);
        string checkpoint = null;
        for (int day = live.Next.DayOfWeek; day < 6; ++day)
        {
            Require(live.StepDay() == day.ToString());
            Require(ReferenceEquals(world, live.Published));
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
