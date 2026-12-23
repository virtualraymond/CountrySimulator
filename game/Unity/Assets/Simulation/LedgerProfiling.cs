using System;
using System.Diagnostics;
#if LEDGER_PROFILE
using System.Collections.Generic;
using System.IO;
using System.Text;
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

    public static class Counter
    {
        [Conditional("LEDGER_PROFILE")]
        public static void Add(Metric metric, long count = 1)
        {
#if LEDGER_PROFILE
            Probe.Add(metric, count);
#endif
        }
    }

    // Timer slots of the weekly stage trace. Values fix the order of the pair lines.
    public enum Timer
    {
        NativeHouseholds_SetBudgets = 1,
        NativePosting_PostSells = 2,
        NativeTraders_PostSells = 3,
        Stores_sell = 4,
        Stores_buy = 5,
        NativePosting_PostBuys = 6,
        NativeHouseholds_PostBuys = 7,
        NativeTraders_PostBuys = 8,
        PostSites = 9,
        book_ClearUniform = 10,
        observe = 11,
        SettleBook = 12,
        RecordSales = 13,
        grid_RecordMarket = 14,
        grid_UpdatePrice = 15,
        NativeServices_Run = 16,
        NativeFreight_Dispatch = 17,
        NativePosting_Settle = 18,
        NativeTraders_Settle = 19,
        Needs = 20,
        Decide = 21,
        NativeAllocation_Separate = 22,
        NativeAllocation_Match = 23,
        NativeAllocation_Plots = 24,
        NativeAllocation_Groups = 25,
        NativeWages_Pay = 26,
        NativeWages_Update = 27,
        Land = 28,
        PoolPlanner_Run = 29,
        NativeServices_MonthEnd = 30,
        candidates = 70
    }

    // Weekly stage and call timers, appended to CHECK_PLAY/stages.txt.
    public static class Stage
    {
#if LEDGER_PROFILE
        const int Slots = 80;
        static readonly long[] totals = new long[Slots], maximum = new long[Slots], calls = new long[Slots];
        // A read thread may scan candidates while the week runs, so starts are per thread.
        [ThreadStatic] static long[] started;
        static readonly Stopwatch clock = new Stopwatch();
        static long prev;
        static int gc;
        static string stage;
        static string paused;
        static readonly StringBuilder output = new StringBuilder();
        static readonly Dictionary<int, string> keys = new Dictionary<int, string>
        {
            { (int)Timer.NativeHouseholds_SetBudgets, "NativeHouseholds.SetBudgets" },
            { (int)Timer.NativePosting_PostSells, "NativePosting.PostSells" },
            { (int)Timer.NativeTraders_PostSells, "NativeTraders.PostSells" },
            { (int)Timer.Stores_sell, "Stores.sell" },
            { (int)Timer.Stores_buy, "Stores.buy" },
            { (int)Timer.NativePosting_PostBuys, "NativePosting.PostBuys" },
            { (int)Timer.NativeHouseholds_PostBuys, "NativeHouseholds.PostBuys" },
            { (int)Timer.NativeTraders_PostBuys, "NativeTraders.PostBuys" },
            { (int)Timer.PostSites, "PostSites" },
            { (int)Timer.book_ClearUniform, "book.ClearUniform" },
            { (int)Timer.observe, "observe" },
            { (int)Timer.SettleBook, "SettleBook" },
            { (int)Timer.RecordSales, "RecordSales" },
            { (int)Timer.grid_RecordMarket, "grid.RecordMarket" },
            { (int)Timer.grid_UpdatePrice, "grid.UpdatePrice" },
            { (int)Timer.NativeServices_Run, "NativeServices.Run" },
            { (int)Timer.NativeFreight_Dispatch, "NativeFreight.Dispatch" },
            { (int)Timer.NativePosting_Settle, "NativePosting.Settle" },
            { (int)Timer.NativeTraders_Settle, "NativeTraders.Settle" },
            { (int)Timer.Needs, "Needs" },
            { (int)Timer.Decide, "Decide" },
            { (int)Timer.NativeAllocation_Separate, "NativeAllocation.Separate" },
            { (int)Timer.NativeAllocation_Match, "NativeAllocation.Match" },
            { (int)Timer.NativeAllocation_Plots, "NativeAllocation.Plots" },
            { (int)Timer.NativeAllocation_Groups, "NativeAllocation.Groups" },
            { (int)Timer.NativeWages_Pay, "NativeWages.Pay" },
            { (int)Timer.NativeWages_Update, "NativeWages.Update" },
            { (int)Timer.Land, "Land" },
            { (int)Timer.PoolPlanner_Run, "PoolPlanner.Run" },
            { (int)Timer.NativeServices_MonthEnd, "NativeServices.MonthEnd" },
            { (int)Timer.candidates, "candidates" }
        };
#endif

        [Conditional("LEDGER_PROFILE")]
        public static void Start()
        {
#if LEDGER_PROFILE
            Array.Clear(totals, 0, Slots);
            Array.Clear(calls, 0, Slots);
            Array.Clear(maximum, 0, Slots);
            output.Clear();
            stage = null;
            Mark("opening");
#endif
        }

        [Conditional("LEDGER_PROFILE")]
        public static void Mark(string next)
        {
#if LEDGER_PROFILE
            long ticks = clock.ElapsedTicks, total = GC.GetTotalMemory(false);
            int count = GC.CollectionCount(0);
            if (stage != null)
                output.AppendLine($"{stage} {ticks * 1000.0 / Stopwatch.Frequency:F3} {(total - prev) / 1e6:F3} {count - gc}");
            stage = next;
            prev = GC.GetTotalMemory(false);
            gc = count;
            clock.Restart();
#endif
        }

        // A paused step resumes under its own label rather than the day's.
        [Conditional("LEDGER_PROFILE")]
        public static void Resume()
        {
#if LEDGER_PROFILE
            if (paused != null && stage != null && stage.StartsWith("day", StringComparison.Ordinal)) Mark(paused);
#endif
        }

        [Conditional("LEDGER_PROFILE")]
        public static void Begin(Timer t)
        {
#if LEDGER_PROFILE
            (started ??= new long[Slots])[(int)t] = Stopwatch.GetTimestamp();
#endif
        }

        [Conditional("LEDGER_PROFILE")]
        public static void End(Timer t)
        {
#if LEDGER_PROFILE
            int j = (int)t;
            long d = Stopwatch.GetTimestamp() - started[j];
            totals[j] += d;
            calls[j]++;
            if (d > maximum[j]) maximum[j] = d;
#endif
        }

        [Conditional("LEDGER_PROFILE")]
        public static void Finish()
        {
#if LEDGER_PROFILE
            if (stage != null && !stage.StartsWith("day", StringComparison.Ordinal)) paused = stage;
            Mark(null);
            for (int j = 0; j < Slots; j++)
                if (calls[j] > 0)
                    output.AppendLine($"pair {keys[j]} {totals[j] * 1000.0 / Stopwatch.Frequency:F5} {calls[j]} {maximum[j] * 1000.0 / Stopwatch.Frequency:F5}");
            File.AppendAllText(Path.Combine(Environment.GetEnvironmentVariable("CHECK_PLAY"), "stages.txt"),
                output.ToString() + "heap " + GC.GetTotalMemory(false) + "\n");
#endif
        }
    }

#if LEDGER_PROFILE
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

        // The hot path (Enter, Pause, Resume, Dispose, Sample) writes only values into
        // existing arrays and objects, so IL2CPP issues no GC write barriers there.
        // Reference stores happen only when a row is first seen or an array grows.
        internal struct StatsRow
        {
            internal bool Seen;
            internal long Calls, Total, Self, Max, Bytes, Suspensions;
            internal long[] Histogram;
        }

        // Parent is -1 outside every scope. While a frame is free it links the free list.
        internal struct FrameRow
        {
            internal int Id, Parent, Path;
            internal long Started, Before, Elapsed, Children, Bytes;
        }

        // Nodes stay in creation order, so a parent precedes its children.
        // LastChild is a node index + 1; zero means none.
        internal struct RouteRow
        {
            internal int Parent, Id, LastChildId, LastChild;
            internal long Calls, Total;
        }

        // Growing an array replaces it: never hold a ref to an element across growth.
        internal sealed class Worker
        {
            internal readonly int Epoch = epoch, Thread = Environment.CurrentManagedThreadId;
            internal int Top = -1, Free = -1, FrameCount, SeenCount, RouteCount;
            internal int Outstanding;
            internal long Bytes, LostPaths, LostSlow;
            internal StatsRow[] Stats = new StatsRow[64];
            internal int[] Seen = new int[64]; // Method ids in first-seen order.
            internal FrameRow[] Frames = new FrameRow[32];
            internal RouteRow[] Routes = new RouteRow[64];
            int[] roots = new int[64]; // By method id: node index + 1.
            readonly Dictionary<long, int> children = new Dictionary<long, int>();
            internal readonly Dictionary<(int, Metric), long> Metrics = new Dictionary<(int, Metric), long>();
            internal readonly (long ticks, int id, int path)[] Slow = new (long, int, int)[16];
            internal int Used, Min;

            static int Larger(int length, int index) => Math.Max(length * 2, index + 1);

            internal int Rent()
            {
                int frame = Free;
                if (frame >= 0) Free = Frames[frame].Parent;
                else
                {
                    if (FrameCount == Frames.Length) Array.Resize(ref Frames, FrameCount * 2);
                    frame = FrameCount++;
                }
                return frame;
            }

            internal void See(int id)
            {
                if (id >= Stats.Length) Array.Resize(ref Stats, Larger(Stats.Length, id));
                if (Stats[id].Seen) return;
                if (deep) Stats[id].Histogram = new long[63];
                if (SeenCount == Seen.Length) Array.Resize(ref Seen, SeenCount * 2);
                Seen[SeenCount++] = id;
                Stats[id].Seen = true;
            }

            // Returns the node for id below the top frame, or -1 when the path is not stored.
            internal int Resolve(int id)
            {
                int parent = -1;
                long key = 0;
                if (Top >= 0)
                {
                    parent = Frames[Top].Path;
                    if (parent < 0) return -1;
                    if (Routes[parent].LastChild != 0 && Routes[parent].LastChildId == id)
                        return Routes[parent].LastChild - 1;
                    key = ((long)parent << 32) | (uint)id;
                    if (children.TryGetValue(key, out int child))
                    {
                        Cache(parent, id, child);
                        return child;
                    }
                }
                else if (id < roots.Length && roots[id] != 0) return roots[id] - 1;

                if (RouteCount == PathLimit) return -1;
                if (RouteCount == Routes.Length) Array.Resize(ref Routes, RouteCount * 2);
                int node = RouteCount++;
                Routes[node].Parent = parent;
                Routes[node].Id = id;
                if (parent < 0)
                {
                    if (id >= roots.Length) Array.Resize(ref roots, Larger(roots.Length, id));
                    roots[id] = node + 1;
                }
                else
                {
                    children.Add(key, node);
                    Cache(parent, id, node);
                }
                return node;
            }

            void Cache(int parent, int id, int child)
            {
                Routes[parent].LastChildId = id;
                Routes[parent].LastChild = child + 1;
            }

            // A paused iterator retains its frame while unrelated work uses the stack.
            internal void Resume(int frame)
            {
                ref var f = ref Frames[frame];
                f.Parent = Top;
                Top = frame;
                f.Before = ReadBytes();
                f.Started = Now();
            }

            internal void Pop(int frame)
            {
                ref var f = ref Frames[frame];
                long segment = Now() - f.Started;
                long bytes = ReadBytes() - f.Before;
                if (Top != frame) throw new InvalidOperationException("Unbalanced profile scope");
                Top = f.Parent;
                f.Elapsed += segment;
                f.Bytes += bytes;
                if (f.Parent >= 0) Frames[f.Parent].Children += segment;
                else Bytes += bytes;
            }

            internal void Sample(int frame)
            {
                ref var f = ref Frames[frame];
                long elapsed = f.Elapsed;
                int bucket = 0;
                while ((1L << bucket) < elapsed && bucket < 62) bucket++;
                Stats[f.Id].Histogram[bucket]++;
                if (f.Path < 0) LostPaths++;
                else
                {
                    Routes[f.Path].Calls++;
                    Routes[f.Path].Total += elapsed;
                }
                if (Used == Slow.Length)
                {
                    LostSlow++;
                    if (elapsed <= Slow[Min].ticks) return;
                }
                int slot = Used < Slow.Length ? Used++ : Min;
                Slow[slot] = (elapsed, f.Id, f.Path);
                if (Used == Slow.Length)
                    for (int i = 0; i < Used; i++)
                        if (Slow[i].ticks < Slow[Min].ticks) Min = i;
            }
        }

        public readonly struct Scope : IDisposable
        {
            readonly Worker worker;
            readonly int frame;
            internal Scope(Worker w, int f)
            {
                worker = w;
                frame = f;
            }
            public void Pause()
            {
                var w = worker;
                if (w == null) return;
                w.Pop(frame);
                w.Stats[w.Frames[frame].Id].Suspensions++;
            }
            public void Resume() => worker?.Resume(frame);
            public void Dispose()
            {
                var w = worker;
                if (w == null) return;
                w.Pop(frame);
                ref var f = ref w.Frames[frame];
                ref var data = ref w.Stats[f.Id];
                data.Calls++;
                data.Total += f.Elapsed;
                data.Self += f.Elapsed - f.Children;
                data.Bytes += f.Bytes;
                data.Max = Math.Max(data.Max, f.Elapsed);
                if (deep) w.Sample(frame);
                w.Outstanding--;
                f.Parent = w.Free;
                w.Free = frame;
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
            int frame = w.Rent();
            w.See(id);
            int path = deep ? w.Resolve(id) : -1;
            ref var f = ref w.Frames[frame];
            f.Id = id;
            f.Path = path;
            f.Elapsed = f.Children = f.Bytes = 0;
            w.Outstanding++;
            w.Resume(frame);
            return new Scope(w, frame);
        }

        internal static void Add(Metric metric, long count)
        {
            if (!active) return;
            var w = Current();
            var key = (w.Top >= 0 ? w.Frames[w.Top].Id : -1, metric); // -1: outside every method scope.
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
                for (int m = 0; m < w.SeenCount; m++)
                {
                    int id = w.Seen[m];
                    var s = w.Stats[id];
                    methods.WriteLine($"{prefix}{id},{s.Calls},{Ns(s.Total)},{Ns(s.Self)},{Ns(s.Max)},{(allocations ? s.Bytes : -1)},{s.Suspensions}");
                    if (!deep) continue;
                    for (int i = 0; i < s.Histogram.Length; i++)
                        if (s.Histogram[i] != 0) hist.WriteLine($"{prefix}{id},{Ns(1L << i)},{s.Histogram[i]}");
                }
                foreach (var pair in w.Metrics)
                    metrics.WriteLine($"{prefix}{pair.Key.Item1},{pair.Key.Item2},{pair.Value}");
                var names = new string[w.RouteCount];
                for (int i = 0; i < names.Length; i++)
                {
                    var path = w.Routes[i];
                    names[i] = path.Parent < 0 ? path.Id.ToString() : names[path.Parent] + ">" + path.Id;
                    paths.WriteLine($"{prefix}{names[i]},{path.Calls},{Ns(path.Total)}");
                }
                for (int i = 0; i < w.Used; i++)
                {
                    var sample = w.Slow[i];
                    slow.WriteLine($"{prefix}{sample.id},{Ns(sample.ticks)},{(sample.path < 0 ? sample.id.ToString() : names[sample.path])}");
                }
            }
            File.AppendAllText(FileName("weeks"), $"{week},{wall},{a},{b},{c},{(deep ? 1 : 0)},{(allocations ? bytes : -1)},{pathsLost},{slowLost}\n");
        }
    }
#endif
}
