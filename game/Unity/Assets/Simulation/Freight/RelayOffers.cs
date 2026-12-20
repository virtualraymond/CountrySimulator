using System;
using System.Collections.Generic;
using System.IO;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    // Multi-source freight advertising. Equal-cost offers must leave the heap
    // in exactly the browser order because each stop admits only keep sources.
    public static class RelayOffers
    {
        const int Sea = 5;

        struct Edge
        {
            public int To, Leg, Mode;
            public double Cost;
        }

        sealed class Graph
        {
            public readonly int[] Start, Nation;
            public readonly Edge[] Edges;
            public readonly int[][] Ports, Domestic;
            public readonly double[] Coast;
            public readonly double[][] Sail;
            public readonly (int Zone, double Fee)[][] Home;

            static int[][] Groups(BinaryReader input)
            {
                int count = input.ReadInt32();
                if (count < 0) return null;
                var groups = new int[count][];
                for (int i = 0; i < count; i++)
                {
                    var ports = groups[i] = new int[input.ReadInt32()];
                    for (int j = 0; j < ports.Length; j++) ports[j] = input.ReadInt32();
                }
                return groups;
            }

            public Graph(BinaryReader input, int n)
            {
                Start = new int[n + 1];
                for (int i = 0; i <= n; i++) Start[i] = input.ReadInt32();
                Edges = new Edge[Start[n]];
                for (int i = 0; i < Edges.Length; i++)
                    Edges[i] = new Edge { To = input.ReadInt32(), Leg = input.ReadInt32(),
                        Cost = input.ReadDouble(), Mode = input.ReadSByte() };
                Ports = Groups(input);
                Domestic = Groups(input);
                Nation = new int[n];
                Coast = new double[n];
                Sail = new double[n][];
                Home = new (int, double)[n][];
                for (int i = 0; i < n; i++)
                {
                    Nation[i] = input.ReadInt32();
                    Coast[i] = input.ReadDouble();
                    int count = input.ReadInt32();
                    if (count < 0) continue;
                    Sail[i] = new double[Ports.Length];
                    for (int z = 0; z < Ports.Length; z++) Sail[i][z] = input.ReadDouble();
                    Home[i] = new (int, double)[count];
                    for (int j = 0; j < count; j++) Home[i][j] = (input.ReadInt32(), input.ReadDouble());
                }
            }
        }

        struct Offer
        {
            public int Stop, Source, Previous, Edge, Mode, Land;
            public double Cost;
            public bool Sailed;
        }

        sealed class Search
        {
            readonly int n, keep, maxLand, stride, first;
            readonly double? margin;
            readonly Graph graph;
            readonly int seaEnd;
            readonly int[] counts, sources;
            readonly double[] ask, bid;
            readonly List<Offer> heap = new List<Offer>();
            readonly List<Offer> path = new List<Offer>();

            public Search(Graph graph, int n, int keep, int maxLand, int stride, int first, double? margin)
            {
                this.graph = graph;
                this.n = n;
                this.keep = keep;
                this.maxLand = maxLand;
                this.stride = stride;
                this.first = first;
                this.margin = margin;
                seaEnd = n + graph.Ports.Length;
                int books = seaEnd + (graph.Domestic == null ? 0 : n + graph.Domestic.Length);
                counts = new int[books];
                sources = new int[checked(books * keep)];
                ask = new double[n];
                bid = new double[n];
            }

            int Book(int v, int source)
            {
                if (graph.Domestic != null && v < n && graph.Nation[v] == graph.Nation[source]) return seaEnd + v;
                return v >= seaEnd ? v + n : v;
            }

            bool Full(int id, int source)
            {
                int count = counts[id];
                if (count >= keep) return true;
                for (int i = 0; i < count; i++)
                    if (sources[id * keep + i] == source) return true;
                return false;
            }

            void Push(int v, double cost, int source, int prev, int edge, int mode, int land, bool sailed)
            {
                if (double.IsInfinity(cost) || double.IsNaN(cost) || Full(Book(v, source), source)) return;
                int i = heap.Count;
                heap.Add(default);
                while (i > 0)
                {
                    int parent = (i - 1) >> 1;
                    if (heap[parent].Cost <= cost) break;
                    heap[i] = heap[parent];
                    i = parent;
                }
                heap[i] = new Offer { Stop = v, Cost = cost, Source = source, Previous = prev,
                    Edge = edge, Mode = mode, Land = land, Sailed = sailed };
            }

            Offer Pop()
            {
                var top = heap[0];
                int end = heap.Count - 1;
                var last = heap[end];
                heap.RemoveAt(end);
                if (end == 0) return top;
                int i = 0;
                while (2 * i + 1 < end)
                {
                    int child = 2 * i + 1;
                    if (child + 1 < end && heap[child + 1].Cost < heap[child].Cost) child++;
                    if (last.Cost <= heap[child].Cost) break;
                    heap[i] = heap[child];
                    i = child;
                }
                heap[i] = last;
                return top;
            }

            public void Relay(int good, BinaryReader input, BinaryWriter output)
            {
                Array.Clear(counts, 0, counts.Length);
                path.Clear();
                double bulk = input.ReadDouble();
                var discount = new double[input.ReadInt32()];
                for (int i = 0; i < discount.Length; i++) discount[i] = input.ReadDouble();
                for (int s = 0; s < n; s++)
                {
                    int flags = input.ReadByte();
                    ask[s] = (flags & 1) != 0 ? input.ReadDouble() : double.PositiveInfinity;
                    bid[s] = (flags & 2) != 0 ? input.ReadDouble() : 0;
                    if (ask[s] < double.PositiveInfinity) Push(s, ask[s], s, -1, -1, -1, 0, false);
                }
                while (heap.Count != 0)
                {
                    var a = Pop();
                    int v = a.Stop, src = a.Source, book = Book(v, src);
                    if (Full(book, src)) continue;
                    sources[book * keep + counts[book]++] = src;
                    if (v >= n)
                    {
                        // Sea hubs are virtual. The returned path names the two actual ports.
                        var targets = v < seaEnd ? graph.Ports[v - n] : graph.Domestic[v - seaEnd];
                        foreach (int port in targets)
                            if (port != path[a.Previous].Stop)
                                Push(port, a.Cost + bulk * graph.Coast[port], src, a.Previous, -1, Sea, a.Land, true);
                        continue;
                    }
                    if (v != src && v % stride == first && bid[v] > 0)
                    {
                        int origin = graph.Nation[src];
                        double subsidy = discount.Length != 0 && origin != graph.Nation[v] ?
                            ((uint)origin < (uint)discount.Length ? discount[origin] : double.NaN) : 0;
                        if (!margin.HasValue || ask[src] * (1 + margin.Value - subsidy) < bid[v])
                        {
                            output.Write(good);
                            output.Write(v);
                            output.Write(src);
                            output.Write(a.Land + (a.Sailed ? 1 : 0));
                            for (var b = a; b.Previous >= 0; b = path[b.Previous])
                            {
                                output.Write(b.Edge);
                                output.Write(b.Mode);
                                output.Write(path[b.Previous].Stop);
                            }
                        }
                    }

                    int previous = path.Count;
                    path.Add(a);
                    if (a.Land < maxLand)
                    {
                        for (int i = graph.Start[v]; i < graph.Start[v + 1]; i++)
                        {
                            var edge = graph.Edges[i];
                            if (edge.Mode >= 0)
                                Push(edge.To, a.Cost + bulk * edge.Cost, src, previous, edge.Leg, edge.Mode, a.Land + 1, a.Sailed);
                        }
                    }
                    if (a.Sailed || graph.Sail[v] == null) continue;
                    for (int z = 0; z < graph.Ports.Length; z++)
                        Push(n + z, a.Cost + bulk * graph.Sail[v][z], src, previous, -1, Sea, a.Land, true);
                    if (graph.Domestic != null && graph.Nation[v] == graph.Nation[src])
                        foreach (var link in graph.Home[v])
                            Push(seaEnd + link.Zone, a.Cost + bulk * link.Fee, src, previous, -1, Sea, a.Land, true);
                }
            }
        }

        public static JObject Run(JObject packet)
        {
            using var input = new BinaryReader(new MemoryStream(Convert.FromBase64String((string)packet["data"])));
            int n = input.ReadInt32(), keep = input.ReadInt32(), maxLand = input.ReadInt32();
            int stride = input.ReadInt32(), first = input.ReadInt32();
            double? margin = input.ReadInt32() != 0 ? input.ReadDouble() : (double?)null;
            var graphs = new Search[input.ReadInt32()];
            for (int i = 0; i < graphs.Length; i++)
                graphs[i] = new Search(new Graph(input, n), n, keep, maxLand, stride, first, margin);
            using var buffer = new MemoryStream();
            using var output = new BinaryWriter(buffer);
            int goods = input.ReadInt32();
            for (int i = 0; i < goods; i++)
            {
                int good = input.ReadInt32(), graph = input.ReadInt32();
                graphs[graph].Relay(good, input, output);
            }
            if (input.BaseStream.Position != input.BaseStream.Length) throw new InvalidDataException("Relay packet length");
            return new JObject { ["data"] = Convert.ToBase64String(buffer.GetBuffer(), 0, (int)buffer.Length) };
        }
    }
}
