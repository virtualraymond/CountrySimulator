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

        // A fork creates a new set of handles. Bind those exact instances
        // directly and leave aliases created by JSON assignment on the id path.
        sealed class ByReference : IEqualityComparer<JToken>
        {
            public bool Equals(JToken a,JToken b)=>ReferenceEquals(a,b);
            public int GetHashCode(JToken token)=>System.Runtime.CompilerServices.RuntimeHelpers.GetHashCode(token);
        }
        readonly Dictionary<JToken,Array> handles=new Dictionary<JToken,Array>(768,new ByReference());
        readonly Dictionary<long, Array> columns = new Dictionary<long, Array>();
        readonly Dictionary<Array, long> identities = new Dictionary<Array, long>();
        static long sequence;
        readonly Dictionary<long,TradeColumn> tradeColumns=new Dictionary<long,TradeColumn>();

        // Nation x state x good grids have millions of empty positions. Keep
        // the logical index, but only retain entries different from the default.
        internal sealed class TradeColumn
        {
            double[] dense;
            Dictionary<int,double> entries;
            readonly double empty;
            internal readonly int Length;
            internal bool Sparse => entries!=null;
            internal IEnumerable<int> Keys => entries.Keys;

            internal TradeColumn(int length)
            {
                Length=length;
                entries=new Dictionary<int,double>();
            }

            internal void Clear()
            {
                if(dense!=null)Array.Clear(dense,0,Length);
                else if(empty==0)entries.Clear();
                else Array.Clear(Materialize(),0,Length);
            }

            internal TradeColumn(double[] values,bool compact)
            {
                Length=values.Length;
                dense=values;
                if (!compact || Length<4096) return;
                int negatives=0;
                for(int i=0;i<Length;i++) if(values[i]==-1) negatives++;
                empty=negatives>Length/2 ? -1 : 0;
                var map=new Dictionary<int,double>();
                for(int i=0;i<Length;i++)
                {
                    double x=values[i];
                    if (x==empty && (x!=0 || BitConverter.DoubleToInt64Bits(x)==0)) continue;
                    if (map.Count>Length/8) return;
                    map.Add(i,x);
                }
                dense=null;
                entries=map;
            }

            TradeColumn(TradeColumn source)
            {
                Length=source.Length; empty=source.empty;
                entries=new Dictionary<int,double>(source.entries);
            }
            internal TradeColumn Fork() => new TradeColumn(this);

            internal double this[int i]
            {
                get
                {
                    if (dense!=null) return dense[i];
                    if ((uint)i>=(uint)Length) throw new IndexOutOfRangeException();
                    return entries.TryGetValue(i,out double value) ? value : empty;
                }
                set
                {
                    if (dense!=null) { dense[i]=value; return; }
                    if ((uint)i>=(uint)Length) throw new IndexOutOfRangeException();
                    if (value==empty && (value!=0 || BitConverter.DoubleToInt64Bits(value)==0)) entries.Remove(i);
                    else entries[i]=value;
                }
            }

            internal IEnumerable<int> Positions()
            {
                if (!Sparse || empty!=0) return System.Linq.Enumerable.Range(0,Length);
                var keys=new int[entries.Count];
                entries.Keys.CopyTo(keys,0);
                Array.Sort(keys);
                return keys;
            }

            internal bool ZeroDefault => Sparse && empty==0;

            internal void RollMonth(TradeColumn month,int slot,double[] year)
            {
                int start=slot*month.Length;
                Array.Clear(year,0,year.Length);
                if (ZeroDefault && month.ZeroDefault)
                {
                    // Traverse months in the same order as the browser, even
                    // when a prior year's slot is being replaced.
                    foreach (int i in Positions())
                        if (i>=start && i<start+month.Length) entries.Remove(i);
                    foreach (var pair in month.entries) entries[start+pair.Key]=pair.Value;
                    month.entries.Clear();
                    foreach (int i in Positions()) year[i%month.Length]+=entries[i];
                    return;
                }

                var ring=Materialize();
                var values=month.Materialize();
                Array.Copy(values,0,ring,start,values.Length);
                for(int m=0;m<12;m++)
                    for(int i=0;i<year.Length;i++) year[i]+=ring[m*values.Length+i];
                Array.Clear(values,0,values.Length);
            }

            internal double[] Expand()
            {
                if (dense!=null) return dense;
                var values=new double[Length];
                if (empty!=0) Array.Fill(values,empty);
                foreach(var pair in entries) values[pair.Key]=pair.Value;
                return values;
            }

            internal double[] Materialize()
            {
                dense=Expand();
                entries=null;
                return dense;
            }
        }

        internal void CompactTrade()
        {
            // A legacy import may contain several handles for one sparse grid.
            handles.Clear();
            if (!(State["trade"] is JObject trade)) return;
            var book=trade["book"] as JObject;
            foreach (var token in new[]{trade["held"],trade["inAvg"],trade["landed"],trade["soldAvg"],
                                         book?["month"],book?["ring"]})
            {
                if (!(token is JObject marker)) continue;
                long id=(long)marker[Key];
                if (tradeColumns.ContainsKey(id)) continue;
                var values=Column<double>(marker);
                var data=new TradeColumn(values,true);
                tradeColumns.Add(id,data);
                if (!data.Sparse) continue;
                columns.Remove(id);
                identities.Remove(values);
            }
        }

        internal JObject SparseDoubles(int length)
        {
            long id=System.Threading.Interlocked.Increment(ref sequence);
            tradeColumns.Add(id,new TradeColumn(length));
            return new JObject { ["$ta"]="Float64Array", [Key]=id };
        }

        internal TradeColumn TradeValues(JToken marker)
        {
            if (marker==null || marker.Type==JTokenType.Null) return null;
            long id=(long)marker[Key];
            if(tradeColumns.TryGetValue(id,out var data)) return data;
            return tradeColumns[id]=new TradeColumn(Column<double>(marker),false);
        }

        internal TradeColumn SparseTrade(JToken marker) =>
            tradeColumns.TryGetValue((long)marker[Key],out var column) && column.Sparse ? column : null;

        internal NativePaths.RouteStorage RouteBuffers;
        internal HouseholdBudget.Workspace BudgetBuffers;
        internal NativeMigration.OriginBook Origins;
        internal bool LiveAccounts {get;private set;}
        public void EnableAccountRows()
        {
            LiveAccounts=true;
            BuildingMetrics.Enable(State["buildings"]);
        }
        readonly SaveEnvelope envelope;
        readonly JObject root;
        internal interface ITradeRows
        {
            ITradeRows Fork();
            JArray Export(bool save, int? good=null, int? state=null, string key=null, bool overseas=false);
        }

        internal static JArray RouteView(JToken marker, int? good=null, int? state=null, string key=null, bool overseas=false) =>
            marker?.Annotation<ITradeRows>()?.Export(false,good,state,key,overseas) ?? marker as JArray ?? new JArray();

        public JObject State { get; }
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
                // Unchanged values need no boxed replacement. Compare the bits
                // so signed zero and small real changes are still written.
                if(old.Value is double prior && BitConverter.DoubleToInt64Bits(prior)==BitConverter.DoubleToInt64Bits(value))return;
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
        // Resolve a marker once for a pass. Some test and preview inputs
        // supply literal rows, and missing optional columns use the caller's default.
        internal readonly struct NumericColumn
        {
            readonly Array values;
            readonly double[] doubles;
            readonly JArray literal;
            internal NumericColumn(NativeWorld world,JToken token)
            {
                literal=token as JArray;
                values=token is JObject ? world.Column(token) : null;
                doubles=values as double[];
            }
            internal double At(int index,double fallback=0)
            {
                if(doubles!=null)return index<doubles.Length?doubles[index]:fallback;
                if(values!=null)return index<values.Length?NumberAt(values,index):fallback;
                return literal!=null && index<literal.Count ? (double?)literal[index]??fallback : fallback;
            }
        }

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

        // Read-only consumers can borrow matching columns. Resolve conversions
        // without boxing each entry or relying on signed array covariance.
        internal static double[] Numbers(Array values)
        {
            if(values is double[] doubles)return doubles;
            var result=new double[values.Length];
            for(int i=0;i<result.Length;i++)result[i]=NumberAt(values,i);
            return result;
        }

        internal static int[] Integers(Array values)
        {
            if(values.GetType()==typeof(int[]))return (int[])values;
            var result=new int[values.Length];
            for(int i=0;i<result.Length;i++)result[i]=IntegerAt(values,i);
            return result;
        }

        // Legacy packet readers still distinguish integers from floats.
        internal static JArray NumericRows(Array values)
        {
            var rows=new JArray();
            if(values is double[] doubles)
                foreach(double value in doubles)rows.Add(new JValue(value));
            else if(values is float[] singles)
                foreach(float value in singles)rows.Add(new JValue(value));
            else
                for(int i=0;i<values.Length;i++)rows.Add(new JValue((long)NumberAt(values,i)));
            return rows;
        }

        internal static bool AnyPositive(Array values)
        {
            for(int i=0;i<values.Length;i++)if(NumberAt(values,i)>0)return true;
            return false;
        }

        internal static int IntegerAt(Array column, int index) =>
            Convert.ToInt32(NumberAt(column, index));

        // Only CampaignSession retires its old publication at a successful
        // close. Exclude scratch and replaced columns by matching stable ids.
        internal Dictionary<long,Array> RetireFor(NativeWorld next)
        {
            var buffers=new Dictionary<long,Array>(columns.Count);
            foreach(var pair in columns)
                if(pair.Value.Length>=1024 && next.columns.ContainsKey(pair.Key) &&
                    !next.identities.ContainsKey(pair.Value))buffers.Add(pair.Key,pair.Value);
            return buffers;
        }

        NativeWorld(JObject snapshot, JObject data, NativeWorld source,Dictionary<long,Array> buffers=null)
        {
            Data = data;
            root = snapshot;
            envelope = new SaveEnvelope(root);
            State = envelope.State;
            Origins=source?.Origins?.Fork();
            if(source?.LiveAccounts==true)
            {
                LiveAccounts=true;
                WeeklyAccount.Fork(source.State["buildings"],State["buildings"]);
                if(source.State["politics"]?["ideology"] is JArray previous)
                    for(int i=0;i<previous.Count;i++)
                        if(previous[i].Annotation<GovernmentRefresh.Positions>() is GovernmentRefresh.Positions rows)
                        {
                            var marker=State["politics"]["ideology"][i];
                            marker.RemoveAnnotations<GovernmentRefresh.Positions>();
                            marker.AddAnnotation(rows);
                        }
            }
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
                    if (columns.ContainsKey(id) || tradeColumns.ContainsKey(id)) continue;
                    if (source.tradeColumns.TryGetValue(id,out var trade) && trade.Sparse)
                    {
                        tradeColumns.Add(id,trade.Fork());
                        continue;
                    }
                    var original=source.Column(marker);
                    Array clone;
                    if(buffers!=null && buffers.TryGetValue(id,out var spare) &&
                        spare.Length==original.Length && spare.GetType()==original.GetType())
                    {
                        Array.Copy(original,spare,original.Length);
                        clone=spare;
                    }
                    else clone=(Array)original.Clone();
                    handles.Add(marker,clone);
                    columns.Add(id, clone);
                    identities.Add(clone, id);
                }
            }
        }

        public Array Column(JToken marker)
        {
            if(marker!=null && handles.TryGetValue(marker,out var direct))return direct;
            if (marker is JObject obj && obj[Key] is JValue token && token.Type==JTokenType.Integer)
            {
                long id=(long)token;
                if (columns.TryGetValue(id,out var buffer)) return buffer;
                // Generic consumers expect a writable dense array. Preserve
                // that contract for every subsequent reader of this column.
                if (tradeColumns.TryGetValue(id,out var trade))
                {
                    var values=trade.Materialize();
                    identities.Add(values,id);
                    return columns[id]=values;
                }
            }
            throw new InvalidDataException("Unknown native column at " + marker?.Path);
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
            var marker=new JObject { ["$ta"] = kind, [Key] = id };
            handles.Add(marker,values);
            return marker;
        }

        public NativeWorld Fork() => Fork(null);
        internal NativeWorld Fork(Dictionary<long,Array> buffers) => new NativeWorld(envelope.Snapshot(), Data, this,buffers);

        public SaveEnvelope Capture()
        {
            var copy = envelope.Snapshot();
            if(LiveAccounts && State["buildings"] is JArray buildings)
                for(int i=0;i<buildings.Count;i++)
                {
                    BuildingMetrics.Restore(buildings[i],(JObject)copy["state"]["buildings"][i]);
                    var marker=buildings[i]["acct"];
                    if(marker?.Annotation<WeeklyAccount>()!=null)
                        copy["state"]["buildings"][i]["acct"]=WeeklyAccount.View(marker);
                }
            foreach (var marker in Markers(copy))
                marker.Replace(SaveArrays.Encode((string)marker["$ta"], SparseTrade(marker)?.Expand() ?? Column(marker)));
            if (State["trade"]?["routes"]?.Annotation<ITradeRows>() is ITradeRows routes)
                copy["state"]["trade"]["routes"] = routes.Export(true);
            if(LiveAccounts && State["politics"]?["ideology"] is JArray positions)
                for(int i=0;i<positions.Count;i++)
                    if(positions[i].Annotation<GovernmentRefresh.Positions>() is GovernmentRefresh.Positions rows)
                        copy["state"]["politics"]["ideology"][i]=rows.Export(this);
            if(Origins!=null)copy["state"]["politics"]["origins"]=Origins.Export();
            return new SaveEnvelope(copy);
        }
    }

    // Bypass general-purpose conversion when a live numeric field already
    // holds the requested CLR type. Retain conversion, null and overflow
    // behavior for older saves and inputs using a different representation.
    internal static class Scalar
    {
        internal static double Real(JToken token) =>
            token is JValue v && v.Value is double d ? d : (double)token;
        internal static double? OptionalReal(JToken token) =>
            token == null ? null : token is JValue v && v.Value is double d ? d : (double?)token;

        internal static int Integer(JToken token) =>
            token is JValue v && v.Value is int i ? i :
            token is JValue row && row.Value is long n ? checked((int)n) : (int)token;
        internal static int? OptionalInteger(JToken token) =>
            token == null ? null : token is JValue v && v.Value is int i ? i :
            token is JValue row && row.Value is long n ? checked((int)n) : (int?)token;

        internal static bool Flag(JToken token) =>
            token is JValue v && v.Value is bool b ? b : (bool)token;
        internal static bool? OptionalFlag(JToken token) =>
            token == null ? null : token is JValue v && v.Value is bool b ? b : (bool?)token;
        internal static string Text(JToken token) =>
            token is JValue v && v.Value is string s ? s : (string)token;
        internal static long Long(JToken token) =>
            token is JValue v && v.Value is long n ? n : (long)token;
    }
}
