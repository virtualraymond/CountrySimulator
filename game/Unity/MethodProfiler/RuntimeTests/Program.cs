using LedgerProfiling;
using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Threading;

string output = Directory.CreateTempSubdirectory("probe-").FullName;
string[][] Rows(string name) => File.ReadLines(Path.Combine(output, name + ".csv"))
    .Skip(1).Select(line => line.Split(',')).ToArray();
void Check(bool ok, string reason)
{
    if (!ok) throw new Exception(reason);
}
try
{
    using (Probe.Enter(99)) Counter.Add(Metric.Items);
    foreach (bool deep in new[] { false, true })
    {
        Probe.Start(output, deep);
        Probe.BeginWeek(1);
        using (var outer = Probe.Enter(1))
        {
            using (var inner = Probe.Enter(2))
            {
                inner.Pause();
                outer.Pause();
                using (Probe.Enter(3)) Thread.Sleep(20);
                outer.Resume();
                inner.Resume();
                Counter.Add(Metric.Items, 7);
            }
        }
        var worker = new Thread(() =>
        {
            for (int i = 0; i < 40; i++)
                using (Probe.Enter(1)) Counter.Add(Metric.Items);
        });
        worker.Start();
        worker.Join();
        Probe.EndWeek();
        Probe.BeginWeek(2);
        try { using (Probe.Enter(4)) { GC.KeepAlive(new byte[8192]); throw new ApplicationException(); } }
        catch (ApplicationException) { }
        Probe.EndWeek();
        using (Probe.Enter(99)) Counter.Add(Metric.Items);
        var rows = Rows("methods");
        long allocated = long.Parse(rows.Single(r => r[2] == "4")[7]);
        Check(deep ? allocated >= 8192 : allocated == -1, "allocation calibration");
        Check(rows.Length == 5 && Rows("weeks").Length == 2, "week isolation");
        var parent = rows.Single(r => r[2] == "1" && r[3] == "1");
        var child = rows.Single(r => r[2] == "2");
        Check(parent[8] == "1" && child[8] == "1", "suspension count");
        Check(Math.Abs(long.Parse(parent[4]) - long.Parse(parent[5]) - long.Parse(child[4])) <= 1, "self time");
        Check(long.Parse(parent[4]) < long.Parse(Rows("weeks")[0][1]) - 10000000, "pause exclusion");
        Check(rows.Single(r => r[3] == "40")[1] != parent[1], "thread isolation");
        Check(Rows("metrics").Sum(r => int.Parse(r[4])) == 47, "metrics");
        Check(Rows("histogram").Sum(r => int.Parse(r[4])) == (deep ? 44 : 0), "histogram");
        Check(Rows("paths").Any(r => r[2] == "1>2") == deep, "nested route");
        Check(Rows("slow").Length == (deep ? 20 : 0), "sample limit");
        Check(Rows("weeks")[0][8] == (deep ? "24" : "0"), "discard count");
    }
    Probe.Start(output, false);
    Probe.BeginWeek(1);
    Counter.Add(Metric.Items, 3);
    using (Probe.Enter(5)) Counter.Add(Metric.Items, 2);
    Probe.EndWeek();
    var scoped = Rows("metrics");
    Check(scoped.Length == 2 && scoped.Single(r => r[2] == "-1")[4] == "3", "counter outside scopes");
    Check(scoped.Single(r => r[2] == "5")[4] == "2", "counter inside scope");
    long ms = System.Diagnostics.Stopwatch.Frequency / 1000;
    Probe.Start(output, true);
    Probe.TestTicks = 0;
    Probe.BeginWeek(1);
    using (var barrier = new Barrier(2))
    {
        var peer = new Thread(() =>
        {
            Probe.TestTicks = 0;
            using (Probe.Enter(1))
            {
                barrier.SignalAndWait();
                Probe.TestTicks = 10 * ms;
            }
        });
        peer.Start();
        using (Probe.Enter(1))
        {
            barrier.SignalAndWait();
            Probe.TestTicks = 2 * ms;
            using (Probe.Enter(2)) Probe.TestTicks = 6 * ms;
            Probe.TestTicks = 10 * ms;
        }
        peer.Join();
    }
    using (Probe.Enter(3))
    {
        Probe.TestTicks = 12 * ms;
        using (Probe.Enter(3)) Probe.TestTicks = 16 * ms;
        Probe.TestTicks = 20 * ms;
    }
    Probe.EndWeek();
    var exact = Rows("methods");
    Check(exact.Count(r => r[2] == "1" && r[4] == "10000000") == 2, "overlapping workers");
    Check(exact.Single(r => r[2] == "2")[4] == "4000000", "child time");
    Check(exact.Any(r => r[2] == "1" && r[5] == "6000000"), "parent self time");
    var recursive = exact.Single(r => r[2] == "3");
    Check(recursive[3] == "2" && recursive[4] == "14000000" && recursive[5] == "10000000", "recursion");
    Probe.PathLimit = 2;
    Probe.Start(output, true);
    Probe.BeginWeek(1);
    using (Probe.Enter(1))
    {
        using (Probe.Enter(2)) { }
        using (Probe.Enter(3))
            using (Probe.Enter(4)) { }
        using (Probe.Enter(3)) { }
        using (Probe.Enter(2)) { }
    }
    Probe.EndWeek();
    Probe.BeginWeek(2);
    using (Probe.Enter(3)) { }
    Probe.EndWeek();
    var paths = Rows("paths");
    Check(paths.Length == 3 && paths.Single(r => r[2] == "1>2")[3] == "2", "reuse at path limit");
    Check(paths.Single(r => r[0] == "2")[2] == "3", "weekly path reset");
    Check(Rows("weeks")[0][7] == "3" && Rows("weeks")[0][8] == "0", "path overflow independent of slow samples");
    Check(Rows("slow").Length == 7 && Rows("methods").Sum(r => int.Parse(r[3])) == 7, "uncapped totals");
    Probe.PathLimit = 65536;
    IEnumerable<int> Iterate()
    {
        using var scope = Probe.Enter(70);
        scope.Pause();
        try { yield return 1; }
        finally { scope.Resume(); }
        Probe.TestTicks += ms;
    }
    void Recurse(int depth)
    {
        using (Probe.Enter(100 + depth))
            if (depth < 100) Recurse(depth + 1);
    }
    Probe.Start(output, true);
    Probe.BeginWeek(1);
    using (var items = Iterate().GetEnumerator())
    {
        using (Probe.Enter(1))
        {
            Check(items.MoveNext(), "iterator yield");
            // Alternating children and frame reuse beside a paused frame.
            for (int i = 0; i < 3; i++)
            {
                using (Probe.Enter(2)) { }
                using (Probe.Enter(4)) { }
            }
        }
        // Grows frames, statistics and path nodes while the iterator is paused.
        Recurse(0);
        using (Probe.Enter(3)) Check(!items.MoveNext(), "iterator end");
    }
    Probe.EndWeek();
    var interleaved = Rows("methods");
    var resumed = interleaved.Single(r => r[2] == "70");
    Check(resumed[3] == "1" && resumed[4] == "1000000" && resumed[8] == "1", "paused iterator");
    var resumer = interleaved.Single(r => r[2] == "3");
    Check(resumer[4] == "1000000" && resumer[5] == "0", "resumed under another caller");
    Check(string.Join(",", interleaved.Take(4).Select(r => r[2])) == "1,70,2,4" &&
        interleaved.Last()[2] == "3", "first-seen method order");
    var routes = Rows("paths");
    Check(routes.Length == 106 && routes[1][2] == "1>70" && routes[1][3] == "1", "path order");
    Check(routes.Single(r => r[2] == "1>2")[3] == "3" && routes.Single(r => r[2] == "1>4")[3] == "3", "alternating children");
    Check(routes.Any(r => r[2] == string.Join(">", Enumerable.Range(100, 101))), "deep path name");
    Probe.Start(output, true);
    Probe.BeginWeek(1);
    for (int id = 0; id < 19; id++)
        using (Probe.Enter(id))
            Probe.TestTicks += (id == 16 ? 1 : id == 17 ? 100 : id == 18 ? 50 : id + 1) * ms;
    Probe.EndWeek();
    Check(string.Join(",", Rows("slow").Select(r => r[2])) ==
        "17,18," + string.Join(",", Enumerable.Range(2, 14)), "slow sample replacement order");
    Check(Rows("weeks")[0][8] == "3", "slow sample drops");
    Console.WriteLine("Runtime checks passed.");
}
finally { Directory.Delete(output, true); }

namespace LedgerProfiling { public enum Metric { Items } }
