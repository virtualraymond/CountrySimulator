using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    // Plain state is mutable JSON. A column marker points to one typed buffer,
    // including when Newtonsoft clones a marker assigned to another parent.
    public sealed class NativeWorld
    {
        const string Key = "$nativeColumn";
        readonly Dictionary<long, Array> columns = new Dictionary<long, Array>();
        readonly Dictionary<Array, long> identities = new Dictionary<Array, long>();
        static long sequence;
        readonly SaveEnvelope envelope;
        readonly JObject root;
        public JObject State => envelope.State;
        public JArray Inbox => envelope.Inbox;
        public RandomStreams Random => envelope.Random;
        public string Nation => envelope.Nation;
        // Static tables are shared by all transaction forks. Treat as read-only.
        public JObject Data { get; }
        public int? OpeningCount
        {
            get => (int?)root["openingCount"];
            set
            {
                if (value.HasValue) root["openingCount"] = value.Value;
                else root.Remove("openingCount");
            }
        }

        // JContainer skips replacement of approximately equal floating values.
        // Clear the slot in place to retain property order and exact browser bits.
        public static void Put(JToken row, object key, double value)
        {
            if (row[key]?.Type == JTokenType.Float) row[key] = null;
            row[key] = value;
        }

        public NativeWorld(SaveEnvelope save, JObject data = null)
            : this(save.Snapshot(), data ?? new JObject(), null) { }

        static List<JObject> Markers(JObject tree) =>
            tree.Descendants().OfType<JObject>().Where(o => o["$ta"] != null).ToList();

        NativeWorld(JObject snapshot, JObject data, NativeWorld source)
        {
            Data = data;
            root = snapshot;
            envelope = new SaveEnvelope(root);
            foreach (var marker in Markers(root))
            {
                if (source == null)
                {
                    var values = SaveArrays.Decode(marker);
                    marker.Replace(AddColumn(values, (string)marker["$ta"]));
                }
                else
                {
                    long id = (long)marker[Key];
                    if (columns.ContainsKey(id)) continue;
                    var clone = (Array)source.Column(marker).Clone();
                    columns.Add(id, clone);
                    identities.Add(clone, id);
                }
            }
        }

        public Array Column(JToken marker)
        {
            if (!(marker is JObject obj) || !(obj[Key]?.Type == JTokenType.Integer) ||
                !columns.TryGetValue((long)obj[Key], out var buffer))
                throw new InvalidDataException("Unknown native column at " + marker?.Path);
            return buffer;
        }

        public T[] Column<T>(JToken marker)
        {
            var values = Column(marker);
            if (values.GetType() != typeof(T[]))
                throw new InvalidDataException("Expected " + typeof(T).Name + " column at " + marker.Path);
            return (T[])values;
        }

        public JObject AddColumn(Array values, string name = null)
        {
            var kind = SaveArrays.NameOf(values, name);
            if (!identities.TryGetValue(values, out long id))
            {
                id = System.Threading.Interlocked.Increment(ref sequence);
                columns.Add(id, values);
                identities.Add(values, id);
            }
            return new JObject { ["$ta"] = kind, [Key] = id };
        }

        public NativeWorld Fork() => new NativeWorld(envelope.Snapshot(), Data, this);

        public SaveEnvelope Capture()
        {
            var copy = envelope.Snapshot();
            foreach (var marker in Markers(copy))
                marker.Replace(SaveArrays.Encode((string)marker["$ta"], Column(marker)));
            return new SaveEnvelope(copy);
        }
    }
}
