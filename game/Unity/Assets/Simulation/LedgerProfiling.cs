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
