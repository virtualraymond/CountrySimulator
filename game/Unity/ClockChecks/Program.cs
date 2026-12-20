using System;
using System.IO;
using System.Linq;
using System.Collections.Generic;
using Ledger.Simulation;
using Newtonsoft.Json.Linq;

static class Program
{
    static void Check(bool test, string message)
    {
        if (!test) throw new Exception(message);
    }

    static bool MonthEnd(int week)
    {
#if PORT
        return new GameDate(week).MonthEnd;
#else
        int w = week % 13;
        return w == 3 || w == 7 || w == 12;
#endif
    }

    sealed class Probe : IDailySystems
    {
        public readonly List<string> log = new List<string>();
        public int months, weeks, prepared, cursor;
        public bool fail;
        public void PrepareStates(SimulationDay day, int first, int end)
        {
            Check(first == cursor && end > first && end - first <= 110, "invalid state slice");
            cursor = end;
            prepared += end - first;
        }
        public void Apply(SimulationDay day, DailyAction action, JObject data)
        {
            log.Add(day.Index + "/" + action + "/" + data["id"]);
            if (fail) throw new ApplicationException();
        }
        public void SettleWeek(int week)
        {
            Check(weeks == week, "wrong settlement week");
            weeks++;
        }
        public void DecideMonth(int week)
        {
            Check(weeks == week + 1 && week == months / 3 * 13 + new[] {3,7,12}[months % 3], "month timing");
            months++;
        }
        public void FinishWeek(int week)
        {
            Check(weeks == week + 1, "finish before settlement");
            cursor = 0;
        }
    }

    static JObject World(int n = 769) => new JObject {
        ["week"] = 0, ["dims"] = new JObject { ["nStates"] = n }
    };

    static void Main(string[] args)
    {
        var probe = new Probe();
        var state = World();
        var clock = new DailyClock(state, probe, MonthEnd);
        for (int i = 0; i < 65 * 52 * 7; i++)
        {
            Check(clock.Next.Index == i, "day skipped");
            clock.StepDay();
            Check(probe.weeks == (i+1)/7, "extra settlement");
        }
        Check(probe.months == 780 && probe.prepared == 769 * 52 * 65, "calendar totals");
        Check(state["dayOfWeek"] == null && (int)state["week"] == 3380, "legacy week shape");
        for (int n = 0; n < 10; n++)
        {
            var small = new Probe();
            new DailyClock(World(n), small, MonthEnd).FinishCurrentWeek();
            Check(small.prepared == n && small.weeks == 1, "small map");
        }

        var speed = new Probe();
        clock = new DailyClock(World(), speed, MonthEnd);
        for (int i = 0; i < 60; i++) clock.Advance(1.0/60, 5);
        Check(clock.Next.Index == 35, "speed III cadence");
        Check(clock.Advance(400, 0) == 0 && clock.Advance(0, 5) == 0, "pause backlog");
        Check(clock.Advance(0, double.PositiveInfinity, 2) == 2, "maximum speed budget");
        clock.FinishCurrentWeek();
        Check(speed.weeks == 6 && clock.Next.Index == 42, "midweek step");

        // Speed IV needs multiple ticks on a typical frame.
        clock = new DailyClock(World(), new Probe(), MonthEnd);
        for (int i = 0; i < 60; i++) clock.Advance(1.0/60, 20, 7);
        Check(clock.Next.Index == 140, "speed IV cadence");
        Check(clock.Advance(80, 5, 7) == 7 && clock.Advance(0, 5) == 0, "bounded catch-up");

        var events = new Probe();
        state = World();
        clock = new DailyClock(state, events, MonthEnd);
        var due = new SimulationDay(0, 4);
        var data = new JObject { ["id"] = 1 };
        clock.Schedule(due, DailyAction.Event, data);
        clock.Schedule(due, DailyAction.Shipment, data);
        clock.Schedule(due, DailyAction.Movement, data);
        data["id"] = 2;
        clock.Schedule(due, DailyAction.Event, data);
        for (int i = 0; i < 4; i++) clock.StepDay();
        Check(events.log.Count == 0, "early delivery");
        state = JObject.Parse(state.ToString());
        clock = new DailyClock(state, events, MonthEnd);
        clock.FinishCurrentWeek();
        Check(string.Join(",",events.log) == "4/Shipment/1,4/Movement/1,4/Event/1,4/Event/2", "queue order");
        Check(state["dailyQueue"] == null && events.prepared == 769, "repeated after reload");
        try { clock.Schedule(due, DailyAction.Event, data); throw new Exception("late action accepted"); }
        catch (ArgumentOutOfRangeException) {}
        events.fail = true;
        clock.Schedule(clock.Next, DailyAction.Shipment, data);
        try { clock.StepDay(); throw new Exception("expected delivery failure"); }
        catch (ApplicationException) {}
        try { clock.StepDay(); throw new Exception("retried failed payment"); }
        catch (InvalidOperationException) {}

        Console.WriteLine("23660 days, 3380 weeks, 780 monthly decisions, 769 states. Timing and queue checks passed.");
#if PORT
        int count = 0;
        string tutorials = args.Length > 0 ? args[0] :
            Path.GetFullPath(Path.Combine(AppContext.BaseDirectory, "../../../../../data/tutorial"));
        foreach (string path in Directory.GetFiles(tutorials, "ch*.json"))
        {
            var save = new SaveEnvelope(File.ReadAllText(path));
            var original = save.State.DeepClone();
            var systems = new Probe();
            var first = new DailyClock(save.State, systems, MonthEnd);
            first.Schedule(new SimulationDay(0, 5), DailyAction.Event, data);
            for (int i = 0; i < 3; i++) first.StepDay();
            var loaded = new SaveEnvelope(save.Serialize());
            // A fresh process rebuilds the cursor from the saved day.
            systems = new Probe { cursor = (int)loaded.State["dims"]["nStates"] * 3 / 7 };
            var restored = new DailyClock(loaded.State, systems, MonthEnd);
            Check(restored.Next.Index == 3, path);
            restored.FinishCurrentWeek();
            original["week"] = 1;
            Check(JToken.DeepEquals(original, loaded.State) && systems.log.Single() == "5/Event/2", path);
            count++;
        }
        Check(count > 0, "no tutorials");
        Console.WriteLine(count + " Unity save round trips passed.");
#endif
    }
}
