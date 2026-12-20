using System.IO;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed partial class RandomStreams
    {
        public RandomStreams Fork() => new RandomStreams(Seed, Capture());

        internal JObject CaptureWords()
        {
            var result = new JObject();
            foreach (var pair in Capture()) result.Add(pair.Key, new JArray(pair.Value));
            return result;
        }

        public JObject CaptureState() => new JObject { ["seed"] = Seed, ["streams"] = CaptureWords() };

        public static RandomStreams Restore(JObject rng)
        {
            if (rng?["seed"]?.Type != JTokenType.String || !(rng["streams"] is JObject saved))
                throw new InvalidDataException("Invalid random streams");
            var result = new RandomStreams((string)rng["seed"]);
            foreach (var pair in saved.Properties())
            {
                if (!(pair.Value is JArray a) || a.Count != 4)
                    throw new InvalidDataException("Invalid stream " + pair.Name);
                var words = new uint[4];
                for (int i = 0; i < words.Length; i++)
                {
                    // JSON.parse reads both 1 and 1e0 as the same number.
                    var word = a[i];
                    double n = word.Type == JTokenType.Integer || word.Type == JTokenType.Float
                        ? (double)word : double.NaN;
                    if (!(n >= 0 && n <= uint.MaxValue && n == (uint)n))
                        throw new InvalidDataException("Invalid stream " + pair.Name);
                    words[i] = (uint)n;
                }
                // Saved words have already been warmed up.
                result.streams.Add(pair.Name, new Stream(words));
            }
            return result;
        }
    }
}
