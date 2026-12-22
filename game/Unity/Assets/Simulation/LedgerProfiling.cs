using System;
using System.Diagnostics;
#if LEDGER_PROFILE
using System.Collections.Generic;
using System.IO;
#endif

namespace LedgerProfiling
{
    [Conditional("LEDGER_PROFILE")]
    [AttributeUsage(AttributeTargets.Method | AttributeTargets.Constructor)]
    public sealed class ProfileAttribute : Attribute
    {
        public bool DeepOnly { get; set; }
        public ProfileAttribute(bool deepOnly = false) => DeepOnly = deepOnly;
    }

    [Conditional("LEDGER_PROFILE")]
    [AttributeUsage(AttributeTargets.Method | AttributeTargets.Constructor)]
    public sealed class NoProfileAttribute : Attribute { }

#if LEDGER_PROFILE
    public static class Counter
    {
        [Conditional("LEDGER_PROFILE")]
        public static void Add(Metric metric, long count = 1) => Probe.Add(metric, count);
    }

    // Begin/End bracket a joined batch. Workers register once per week.
    public static class Probe
    {
        static readonly List<Worker> Workers = new List<Worker>();
        [ThreadStatic] static Worker local;
        static volatile bool active;
        static bool deep, allocations;
        static string directory;
        static int epoch, week, gc0, gc1, gc2;
        static long start;
#if LEDGER_PROBE_TEST
        internal static int PathLimit = 65536;
#else
        const int PathLimit = 65536;
#endif

        internal sealed class Stats
        {
            internal long Calls, Total, Self, Max, Bytes, Suspensions;
            internal readonly long[] Histogram = deep ? new long[63] : null;
        }

        internal sealed class Route
        {
            internal string Name;
            internal long Calls, Total;
        }

        internal sealed class Worker
        {
            internal readonly int Epoch = epoch, Thread = Environment.CurrentManagedThreadId;
            internal Frame Top, Free;
            internal int Outstanding;
            internal long Bytes, LostPaths, LostSlow;
            internal readonly Dictionary<int, Stats> Methods = new Dictionary<int, Stats>();
            internal readonly Dictionary<(int, Metric), long> Metrics = new Dictionary<(int, Metric), long>();
            internal readonly Dictionary<(Route, int), Route> Paths = new Dictionary<(Route, int), Route>();
            internal readonly (long ticks, int id, Route path)[] Slow = new (long, int, Route)[16];
            internal int Used, Min;

            internal Route Resolve(int id)
            {
                var parent = Top?.Path;
                if (Top != null && parent == null) return null;
                if (Paths.TryGetValue((parent, id), out var path)) return path;
                if (Paths.Count == PathLimit) return null;
                path = new Route { Name = parent == null ? id.ToString() : parent.Name + ">" + id };
                Paths.Add((parent, id), path);
                return path;
            }

            internal void Sample(Frame f)
            {
                int bucket = 0;
                while ((1L << bucket) < f.Elapsed && bucket < 62) bucket++;
                f.Data.Histogram[bucket]++;
                if (f.Path == null) LostPaths++;
                else
                {
                    f.Path.Calls++;
                    f.Path.Total += f.Elapsed;
                }
                if (Used == Slow.Length)
                {
                    LostSlow++;
                    if (f.Elapsed <= Slow[Min].ticks) return;
                }
                int slot = Used < Slow.Length ? Used++ : Min;
                Slow[slot] = (f.Elapsed, f.Id, f.Path);
                if (Used == Slow.Length)
                    for (int i = 0; i < Used; i++)
                        if (Slow[i].ticks < Slow[Min].ticks) Min = i;
            }
        }

        // A paused iterator retains its frame while unrelated work uses the stack.
        internal sealed class Frame
        {
            internal Worker Owner;
            internal Frame Parent;
            internal Stats Data;
            internal Route Path;
            internal int Id;
            internal long Started, Before, Elapsed, Children, Bytes;

            internal void Resume()
            {
                Parent = Owner.Top;
                Owner.Top = this;
                Before = ReadBytes();
                Started = Now();
            }

            internal void Pop()
            {
                long segment = Now() - Started;
                long bytes = ReadBytes() - Before;
                if (Owner.Top != this) throw new InvalidOperationException("Unbalanced profile scope");
                Owner.Top = Parent;
                Elapsed += segment;
                Bytes += bytes;
                if (Parent != null) Parent.Children += segment;
                else Owner.Bytes += bytes;
            }
        }

        public readonly struct Scope : IDisposable
        {
            readonly Frame frame;
            internal Scope(Frame f) => frame = f;
            public void Pause()
            {
                if (frame == null) return;
                frame.Pop();
                frame.Data.Suspensions++;
            }
            public void Resume() => frame?.Resume();
            public void Dispose()
            {
                var f = frame;
                if (f == null) return;
                f.Pop();
                var data = f.Data;
                data.Calls++;
                data.Total += f.Elapsed;
                data.Self += f.Elapsed - f.Children;
                data.Bytes += f.Bytes;
                data.Max = Math.Max(data.Max, f.Elapsed);
                var owner = f.Owner;
                if (deep) owner.Sample(f);
                owner.Outstanding--;
                f.Parent = owner.Free;
                owner.Free = f;
            }
        }

#if LEDGER_PROBE_TEST
        [ThreadStatic] public static long? TestTicks;
        static long Now() => TestTicks ?? Stopwatch.GetTimestamp();
#else
        static long Now() => Stopwatch.GetTimestamp();
#endif
        static int Collections(int generation)
        {
            try { return generation <= GC.MaxGeneration ? GC.CollectionCount(generation) : -1; }
            catch (NotSupportedException) { return -1; }
            catch (NotImplementedException) { return -1; }
        }

        static int Delta(int generation, int previous)
        {
            int current = Collections(generation);
            return current < 0 || previous < 0 ? -1 : current - previous;
        }

        // Some Unity profiles omit this member or strip it in IL2CPP.
        // Resolve once and verify the counter advances before trusting samples.
        static Func<long> readAllocated;
        static long ReadBytes() => allocations ? readAllocated() : 0;

        static bool TryAllocations()
        {
            try
            {
                var method = typeof(GC).GetMethod("GetAllocatedBytesForCurrentThread", Type.EmptyTypes);
                if (method == null) return false;
                readAllocated = (Func<long>)Delegate.CreateDelegate(typeof(Func<long>), method);
                long before = readAllocated();
                var control = new byte[128];
                long after = readAllocated();
                GC.KeepAlive(control);
                return before >= 0 && after - before >= 128;
            }
            catch (NotSupportedException) { return false; }
            catch (NotImplementedException) { return false; }
            catch (MissingMethodException) { return false; }
        }

        // One worker per thread per week.
        static Worker Current()
        {
            var w = local;
            if (w == null || w.Epoch != epoch)
            {
                local = w = new Worker();
                lock (Workers) Workers.Add(w);
            }
            return w;
        }

        public static Scope Enter(int id)
        {
            if (!active) return default;
            var w = Current();
            var f = w.Free;
            if (f == null) f = new Frame { Owner = w };
            else w.Free = f.Parent;
            if (!w.Methods.TryGetValue(id, out var data)) w.Methods.Add(id, data = new Stats());
            f.Data = data;
            f.Id = id;
            if (deep) f.Path = w.Resolve(id);
            f.Elapsed = f.Children = f.Bytes = 0;
            w.Outstanding++;
            f.Resume();
            return new Scope(f);
        }

        internal static void Add(Metric metric, long count)
        {
            if (!active) return;
            var w = Current();
            var key = (w.Top?.Id ?? -1, metric); // -1: outside every method scope.
            w.Metrics.TryGetValue(key, out long value);
            w.Metrics[key] = value + count;
        }

        static string FileName(string name) => Path.Combine(directory, name + ".csv");
        static void Header(string name, string fields) => File.WriteAllText(FileName(name), "week," + fields + "\n");

        public static void Start(string outputDirectory, bool deep)
        {
            if (active) throw new InvalidOperationException("Week already open");
            directory = outputDirectory;
            Probe.deep = deep;
            Directory.CreateDirectory(directory);
            allocations = deep && TryAllocations();
            Header("weeks", "wall_ns,gc0,gc1,gc2,deep,allocated_bytes,dropped_paths,dropped_slow");
            Header("methods", "thread,id,calls,total_ns,self_ns,max_ns,allocated_bytes,suspensions");
            Header("metrics", "thread,id,metric,count");
            Header("histogram", "thread,id,upper_ns,count");
            Header("paths", "thread,path,calls,total_ns");
            Header("slow", "thread,id,total_ns,path");
        }

        public static void BeginWeek(int week)
        {
            if (active || directory == null) throw new InvalidOperationException("Invalid week start");
            Probe.week = week;
            Workers.Clear();
            epoch++;
            gc0 = Collections(0);
            gc1 = Collections(1);
            gc2 = Collections(2);
            start = Now();
            active = true;
        }

        static long Ns(long ticks) => (long)Math.Round(ticks * (1e9 / Stopwatch.Frequency));

        public static void EndWeek()
        {
            if (!active) throw new InvalidOperationException("No open week");
            active = false;
            long wall = Ns(Now() - start);
            int a = Delta(0, gc0), b = Delta(1, gc1), c = Delta(2, gc2);
            long bytes = 0, pathsLost = 0, slowLost = 0;
            foreach (var w in Workers)
                if (w.Outstanding != 0) throw new InvalidOperationException("Open scopes at week boundary");
            using (var methods = File.AppendText(FileName("methods")))
            using (var metrics = File.AppendText(FileName("metrics")))
            using (var hist = File.AppendText(FileName("histogram")))
            using (var paths = File.AppendText(FileName("paths")))
            using (var slow = File.AppendText(FileName("slow")))
            foreach (var w in Workers)
            {
                bytes += w.Bytes;
                pathsLost += w.LostPaths;
                slowLost += w.LostSlow;
                string prefix = $"{week},{w.Thread},";
                foreach (var pair in w.Methods)
                {
                    var s = pair.Value;
                    methods.WriteLine($"{prefix}{pair.Key},{s.Calls},{Ns(s.Total)},{Ns(s.Self)},{Ns(s.Max)},{(allocations ? s.Bytes : -1)},{s.Suspensions}");
                    if (!deep) continue;
                    for (int i = 0; i < s.Histogram.Length; i++)
                        if (s.Histogram[i] != 0) hist.WriteLine($"{prefix}{pair.Key},{Ns(1L << i)},{s.Histogram[i]}");
                }
                foreach (var pair in w.Metrics)
                    metrics.WriteLine($"{prefix}{pair.Key.Item1},{pair.Key.Item2},{pair.Value}");
                foreach (var path in w.Paths.Values)
                    paths.WriteLine($"{prefix}{path.Name},{path.Calls},{Ns(path.Total)}");
                for (int i = 0; i < w.Used; i++)
                {
                    var sample = w.Slow[i];
                    slow.WriteLine($"{prefix}{sample.id},{Ns(sample.ticks)},{sample.path?.Name ?? sample.id.ToString()}");
                }
            }
            File.AppendAllText(FileName("weeks"), $"{week},{wall},{a},{b},{c},{(deep ? 1 : 0)},{(allocations ? bytes : -1)},{pathsLost},{slowLost}\n");
        }
    }
#endif
}
