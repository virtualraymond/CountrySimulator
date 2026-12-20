using System;
using System.Collections.Generic;

namespace Ledger.Simulation
{
    public sealed partial class RandomStreams
    {
        public string Seed { get; }
        readonly Dictionary<string, Stream> streams = new Dictionary<string, Stream>(StringComparer.Ordinal);

        public RandomStreams(string seed, IDictionary<string, uint[]> saved = null)
        {
            Seed = seed;
            if (saved != null)
                foreach (var pair in saved) streams.Add(pair.Key, new Stream(pair.Value));
        }

        public SortedDictionary<string, uint[]> Capture()
        {
            var snapshot = new SortedDictionary<string, uint[]>(StringComparer.Ordinal);
            foreach (var pair in streams) snapshot.Add(pair.Key, pair.Value.Capture());
            return snapshot;
        }

        public Stream this[string name]
        {
            get
            {
                if (!streams.TryGetValue(name, out var stream))
                {
                    stream = new Stream(InitialWords(Seed + "/" + name));
                    for (int i = 0; i < 12; i++) stream.NextU32();
                    streams.Add(name, stream);
                }
                return stream;
            }
        }

        // cyrb128 over UTF-16 code units, exactly as in core/rng.js.
        static uint[] InitialWords(string text)
        {
            unchecked
            {
                uint a = 1779033703, b = 3144134277, c = 1013904242, d = 2773480762;
                foreach (char k in text)
                {
                    a = b ^ (a ^ k) * 597399067;
                    b = c ^ (b ^ k) * 2869860233;
                    c = d ^ (c ^ k) * 951274213;
                    d = a ^ (d ^ k) * 2716044179;
                }
                a = (c ^ (a >> 18)) * 597399067;
                b = (d ^ (b >> 22)) * 2869860233;
                c = (a ^ (c >> 17)) * 951274213;
                d = (b ^ (d >> 19)) * 2716044179;
                a ^= b ^ c ^ d;
                return new[] { a, b ^ a, c ^ a, d ^ a };
            }
        }

        public sealed class Stream
        {
            uint a, b, c, d;
            internal Stream(uint[] words)
            {
                if (words.Length != 4) throw new ArgumentException("Expected four sfc32 words");
                a = words[0]; b = words[1]; c = words[2]; d = words[3];
            }

            internal uint[] Capture() => new[] { a, b, c, d };

            public uint NextU32()
            {
                unchecked
                {
                    uint t = a + b + d++;
                    a = b ^ (b >> 9);
                    b = c + (c << 3);
                    c = ((c << 21) | (c >> 11)) + t;
                    return t;
                }
            }

            public double Next() => NextU32() / 4294967296.0;
            public int Int(int n) => (int)Math.Floor(Next() * n);
            public double Range(double lo, double hi) => lo + (hi - lo) * Next();
            public bool Chance(double probability) => Next() < probability;
            public T Pick<T>(IReadOnlyList<T> values) => values[Int(values.Count)];
            public double Normal() => Math.Sqrt(-2 * DMath.Log(1 - Next())) * DMath.Cos(2 * Math.PI * Next());
        }
    }
}
