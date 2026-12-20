using System;
using System.Collections.Generic;
using System.IO;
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
        internal interface ITradeRows
        {
            ITradeRows Fork();
            JArray Export(bool save, int? good=null, int? state=null, string key=null, bool overseas=false);
        }

        internal static JArray RouteView(JToken marker, int? good=null, int? state=null, string key=null, bool overseas=false) =>
            marker?.Annotation<ITradeRows>()?.Export(false,good,state,key,overseas) ?? marker as JArray ?? new JArray();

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
            // JContainer can discard nearly equal doubles on replacement.
            if (row[key] is JValue old && old.Type==JTokenType.Float)
            {
                old.Value=value;
                return;
            }
            row[key] = value;
        }

        public NativeWorld(SaveEnvelope save, JObject data = null)
            : this(save.Snapshot(), data ?? new JObject(), null) { }

        // Follow sibling links without allocating a descendant iterator for
        // each property. Capture replaces markers, so collect before writing.
        static List<JObject> Markers(JObject tree)
        {
            var result = new List<JObject>();
            void Visit(JContainer parent)
            {
                for (var node = parent.First; node != null; node = node.Next)
                {
                    if (node is JObject row && row["$ta"] != null) result.Add(row);
                    if (node is JContainer child) Visit(child);
                }
            }
            Visit(tree);
            return result;
        }

        // Mixed columns occur in shared code such as policy and population.
        // Use exact element types because signed and unsigned arrays can
        // satisfy the same CLR array type test. Keep conversion rounding.
        internal static double NumberAt(Array column, int index)
        {
            var type = column.GetType();
            if (type == typeof(double[])) return ((double[])column)[index];
            if (type == typeof(int[])) return ((int[])column)[index];
            if (type == typeof(byte[])) return ((byte[])column)[index];
            if (type == typeof(sbyte[])) return ((sbyte[])column)[index];
            if (type == typeof(float[])) return ((float[])column)[index];
            if (type == typeof(short[])) return ((short[])column)[index];
            if (type == typeof(ushort[])) return ((ushort[])column)[index];
            if (type == typeof(uint[])) return ((uint[])column)[index];
            return Convert.ToDouble(column.GetValue(index));
        }

        internal static int IntegerAt(Array column, int index) =>
            Convert.ToInt32(NumberAt(column, index));

        NativeWorld(JObject snapshot, JObject data, NativeWorld source)
        {
            Data = data;
            root = snapshot;
            envelope = new SaveEnvelope(root);
            if (source?.State["trade"]?["routes"]?.Annotation<ITradeRows>() is ITradeRows routes)
            {
                var marker = State["trade"]["routes"];
                marker.RemoveAnnotations<ITradeRows>();
                marker.AddAnnotation(routes.Fork());
            }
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
            if (!(marker is JObject obj) || !(obj[Key] is JValue id) || id.Type != JTokenType.Integer ||
                !columns.TryGetValue((long)id, out var buffer))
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
            if (State["trade"]?["routes"]?.Annotation<ITradeRows>() is ITradeRows routes)
                copy["state"]["trade"]["routes"] = routes.Export(true);
            return new SaveEnvelope(copy);
        }
    }
}
