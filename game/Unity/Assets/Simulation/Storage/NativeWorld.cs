using System;
using System.Collections.Generic;
using System.IO;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    // Plain state is mutable JSON. A column marker points to one typed buffer,
    // including when Newtonsoft clones a marker assigned to another parent.
    public sealed partial class NativeWorld
    {
        const string Key = "$nativeColumn";

        // Most building shelves hold one or two goods. Keep their insertion
        // order in compact rows. Unrecognized extension data stays unmodified.
        internal sealed class Shelf
        {
            static readonly string[] Fields={"held","inStock","outAvg","soldAvg"};
            internal (string Good,double Quantity)[] Items=Array.Empty<(string,double)>();
            internal int Count;
            static void Pack(JObject marker)
            {
                if(marker.Annotation<Shelf>()!=null)return;
                foreach(var p in marker.Properties())
                    if(p.Value.Type!=JTokenType.Float && p.Value.Type!=JTokenType.Integer)return;
                var row=new Shelf();
                if(marker.Count>0)
                {
                    row.Items=new (string,double)[marker.Count];
                    foreach(var p in marker.Properties())row.Items[row.Count++]=(p.Name,(double)p.Value);
                    marker.RemoveAll();
                }
                marker.AddAnnotation(row);
            }
            internal static void Enable(JToken b)
            {
                foreach(string name in Fields)if(b[name] is JObject marker)Pack(marker);
            }
            internal static void Fork(JToken source,JToken target)
            {
                foreach(string name in Fields)
                {
                    if(!(target[name] is JObject marker))continue;
                    var original=source[name]?.Annotation<Shelf>();
                    var retired=marker.Annotation<Shelf>();
                    if(original==null)
                    {
                        marker.RemoveAnnotations<Shelf>();
                        Pack(marker);
                        continue;
                    }
                    if(retired==null || ReferenceEquals(retired,original))
                    {
                        marker.RemoveAnnotations<Shelf>();
                        marker.AddAnnotation(retired=new Shelf());
                    }
                    if(retired.Items.Length<original.Count)retired.Items=new (string,double)[original.Count];
                    else if(retired.Count>original.Count)Array.Clear(retired.Items,original.Count,retired.Count-original.Count);
                    retired.Count=original.Count;
                    // Empty shelves need no copy. Most remaining shelves
                    // have one or two entries in insertion order.
                    if(original.Count<=2)
                    {
                        if(original.Count>0)retired.Items[0]=original.Items[0];
                        if(original.Count==2)retired.Items[1]=original.Items[1];
                    }
                    else Array.Copy(original.Items,retired.Items,original.Count);
                }
            }
            internal static void Restore(JToken source,JToken target)
            {
                foreach(string name in Fields)
                {
                    var row=source[name]?.Annotation<Shelf>();
                    if(row==null)continue;
                    var marker=(JObject)target[name];
                    marker.RemoveAnnotations<Shelf>();
                    for(int i=0;i<row.Count;i++)marker[row.Items[i].Good]=row.Items[i].Quantity;
                }
            }
            internal static double? Read(JToken marker,string good)
            {
                if(marker==null || marker.Type==JTokenType.Null)return null;
                var row=marker.Annotation<Shelf>();
                if(row==null)return (double?)marker[good];
                for(int i=0;i<row.Count;i++)if(row.Items[i].Good==good)return row.Items[i].Quantity;
                return null;
            }
            internal void RemoveAt(int i)
            {
                Count--;
                if(i<Count)Array.Copy(Items,i+1,Items,i,Count-i);
                Items[Count]=default;
            }
            internal static void Write(JToken marker,string good,double amount,bool remove=false)
            {
                var row=marker.Annotation<Shelf>();
                if(row==null)
                {
                    if(remove)((JObject)marker).Remove(good);
                    else Put(marker,good,amount);
                    return;
                }
                for(int i=0;i<row.Count;i++)if(row.Items[i].Good==good)
                {
                    if(remove)row.RemoveAt(i);
                    else row.Items[i].Quantity=amount;
                    return;
                }
                if(remove)return;
                if(row.Count==row.Items.Length)Array.Resize(ref row.Items,Math.Max(2,row.Count*2));
                row.Items[row.Count++]=(good,amount);
            }
        }

        // Only set while a goods or service pass owns the unpublished world.
        // Domestic and cross-border transfers must update the same balances.
        internal double[] ClearingCash;

        sealed class ByReference : IEqualityComparer<JToken>
        {
            public bool Equals(JToken a,JToken b)=>ReferenceEquals(a,b);
            public int GetHashCode(JToken token)=>System.Runtime.CompilerServices.RuntimeHelpers.GetHashCode(token);
        }
        // Newtonsoft may carry an annotation into a cloned marker. A hint
        // therefore contains only a position, never a buffer or world. Check
        // the actual marker in this world's table before borrowing its array.
        sealed class ColumnHint
        {
            internal readonly int Index;
            internal ColumnHint(int index) => Index=index;
        }
        (JToken Marker,Array Values)[] handles;
        int boundCount;

        void BindHandle(JObject marker,Array values)
        {
            int i=boundCount;
            if(i==handles.Length)Array.Resize(ref handles,checked(i*2));
            var hint=marker.Annotation<ColumnHint>();
            if(hint==null || hint.Index!=i)
            {
                if(hint!=null)marker.RemoveAnnotations<ColumnHint>();
                marker.AddAnnotation(new ColumnHint(i));
            }
            handles[i]=(marker,values);
            boundCount=i+1;
        }

        void ClearHandles()
        {
            Array.Clear(handles,0,boundCount);
            boundCount=0;
        }

        readonly Dictionary<long, Array> columns;
        readonly Dictionary<Array, long> identities;
        static long sequence;
        readonly Dictionary<long,TradeColumn> tradeColumns;

        // Nation x state x good grids have millions of empty positions. Keep
        // the logical index, but only retain entries different from the default.
        internal sealed class TradeColumn
        {
            double[] dense;
            Dictionary<int,double> entries;
            // Published slot arrays are immutable. Only the outer index is forked.
            int[][] monthKeys;
            bool shared;

            void OwnEntries()
            {
                if(!shared) return;
                entries=new Dictionary<int,double>(entries);
                shared=false;
            }
            readonly double empty;
            internal readonly int Length;
            internal bool Sparse => entries!=null;
            internal IEnumerable<int> Keys => entries.Keys;

            internal TradeColumn(int length,double initial=0)
            {
                Length=length;
                empty=initial;
                entries=new Dictionary<int,double>();
            }

            internal void Clear()
            {
                if(dense!=null)Array.Clear(dense,0,Length);
                else if(empty==0)
                {
                    if(shared) entries=new Dictionary<int,double>();
                    else entries.Clear();
                    shared=false;
                    monthKeys=null;
                }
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
                entries=source.entries;
                shared=source.shared=true;
                monthKeys=(int[][])source.monthKeys?.Clone();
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
                    OwnEntries();
                    monthKeys=null;
                    if (value==empty && (value!=0 || BitConverter.DoubleToInt64Bits(value)==0)) entries.Remove(i);
                    else entries[i]=value;
                }
            }

            // Movement updates filter local groups before ordering departed positions.
            internal IEnumerable<int> MovementCandidates()
            {
                if(Sparse&&empty==0)return entries.Keys;
                return System.Linq.Enumerable.Range(0,Length);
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
                    OwnEntries();
                    if(monthKeys==null)
                    {
                        var keys=(int[])Positions();
                        monthKeys=new int[12][];
                        int cursor=0;
                        for(int m=0;m<12;m++)
                        {
                            int first=cursor;
                            while(cursor<keys.Length && keys[cursor]<(m+1)*month.Length) cursor++;
                            var slice=monthKeys[m]=new int[cursor-first];
                            Array.Copy(keys,first,slice,0,slice.Length);
                        }
                    }
                    foreach(int i in monthKeys[slot]) entries.Remove(i);
                    var incoming=monthKeys[slot]=(int[])month.Positions();
                    for(int i=0;i<incoming.Length;i++)
                    {
                        int cell=incoming[i];
                        incoming[i]=start+cell;
                        entries[start+cell]=month.entries[cell];
                    }
                    month.Clear();
                    foreach(var keys in monthKeys)
                        foreach(int i in keys) year[i%month.Length]+=entries[i];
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

        IEnumerable<JObject> TradeMatrices()
        {
            if (!(State["trade"] is JObject trade)) yield break;
            var book=trade["book"] as JObject;
            foreach (var token in new[]{trade["held"],trade["inAvg"],trade["landed"],trade["soldAvg"],
                                         book?["month"],book?["ring"]})
                if (token is JObject matrix) yield return matrix;
        }

        internal void CompactTrade()
        {
            // A legacy import may contain several handles for one sparse grid.
            ClearHandles();
            foreach (var marker in TradeMatrices())
            {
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

        internal JObject SparseDoubles(int length,double initial=0)
        {
            long id=System.Threading.Interlocked.Increment(ref sequence);
            tradeColumns.Add(id,new TradeColumn(length,initial));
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

        internal bool LiveAccounts {get;private set;}
        // Minimal storage tools do not link the live settlement kernels.
        partial void ForkCampaign(NativeWorld source);
        partial void ExportCampaign(JObject copy);
        readonly SaveEnvelope envelope;
        readonly JObject root;
        internal interface ITradeRows
        {
            ITradeRows Fork(ITradeRows spare);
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

        // Only the migration reader may transfer its detached root. General
        // callers retain their envelope and must still receive an isolated copy.
        internal static NativeWorld TakeMigration(JObject owned,JObject data) =>
            new NativeWorld(owned,data,null);

        public NativeWorld(SaveEnvelope save, JObject data = null)
            : this(save.Snapshot(), data ?? new JObject(), null) { }

        // Follow sibling links without allocating a descendant iterator for
        // each property. Capture replaces markers, so collect before writing.
        // Forked sections register their markers while refreshing fields.
        // A full save or import still discovers every marker independently.
        internal sealed class RowColumns : List<JObject> { }

        internal static void FindColumns(JToken value,List<JObject> found)
        {
            if(value is JObject row && row["$ta"]!=null)found.Add(row);
            if(!(value is JContainer child))return;
            for(var node=child.First;node!=null;node=node.Next)
            {
                var item=node is JProperty property ? property.Value : node;
                if(item is JContainer)FindColumns(item,found);
            }
        }

        static List<JObject> Markers(JObject tree, JObject indexedState=null)
        {
            var indexed=indexedState?.Annotation<RowColumns>();
            var result=new List<JObject>(Math.Max(768,indexed?.Count??0));
            if(indexed!=null)indexedState.RemoveAnnotations<RowColumns>();
            void Visit(JToken value)
            {
                if(ReferenceEquals(value,indexedState) && indexed!=null)
                {
                    result.AddRange(indexed);
                    return;
                }
                if(value is JObject row && row["$ta"]!=null)result.Add(row);
                if(!(value is JContainer child))return;
                for(var node=child.First;node!=null;node=node.Next)
                {
                    var item=node is JProperty property ? property.Value : node;
                    if(item is JContainer)Visit(item);
                }
            }
            foreach(var field in tree.Properties())Visit(field.Value);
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
            readonly int[] integers;
            readonly JArray literal;
            internal NumericColumn(NativeWorld world,JToken token)
            {
                literal=token as JArray;
                values=token is JObject ? world.Column(token) : null;
                doubles=values as double[];
                integers=values?.GetType()==typeof(int[])?(int[])values:null;
            }
            internal double At(int index,double fallback=0)
            {
                if(doubles!=null)return index<doubles.Length?doubles[index]:fallback;
                if(integers!=null)return index<integers.Length?integers[index]:fallback;
                if(values!=null)return index<values.Length?NumberAt(values,index):fallback;
                return literal!=null && index<literal.Count ? (double?)literal[index]??fallback : fallback;
            }
        }

        // Compare actual element types because CLR array casts can alias signed
        // and unsigned arrays. Convert preserves the prior checked rounding.
        internal static void SetNumber(Array column, int index, double value)
        {
            var type = column.GetType();
            if (type == typeof(double[])) { ((double[])column)[index] = value; return; }
            if (type == typeof(int[])) { ((int[])column)[index] = Convert.ToInt32(value); return; }
            if (type == typeof(byte[])) { ((byte[])column)[index] = Convert.ToByte(value); return; }
            if (type == typeof(sbyte[])) { ((sbyte[])column)[index] = Convert.ToSByte(value); return; }
            if (type == typeof(float[])) { ((float[])column)[index] = (float)value; return; }
            if (type == typeof(short[])) { ((short[])column)[index] = Convert.ToInt16(value); return; }
            if (type == typeof(ushort[])) { ((ushort[])column)[index] = Convert.ToUInt16(value); return; }
            if (type == typeof(uint[])) { ((uint[])column)[index] = Convert.ToUInt32(value); return; }
            column.SetValue(Convert.ChangeType(value, type.GetElementType()), index);
        }

        internal static void CopyNumbers(double[] source, Array column)
        {
            var type = column.GetType();
            if (type == typeof(double[])) { source.CopyTo(column, 0); return; }
            if (type == typeof(int[]))
            {
                var target = (int[])column;
                for (int i = 0; i < source.Length; i++) target[i] = Convert.ToInt32(source[i]);
                return;
            }
            if (type == typeof(byte[]))
            {
                var target = (byte[])column;
                for (int i = 0; i < source.Length; i++) target[i] = Convert.ToByte(source[i]);
                return;
            }
            if (type == typeof(sbyte[]))
            {
                var target = (sbyte[])column;
                for (int i = 0; i < source.Length; i++) target[i] = Convert.ToSByte(source[i]);
                return;
            }
            if (type == typeof(float[]))
            {
                var target = (float[])column;
                for (int i = 0; i < source.Length; i++) target[i] = (float)source[i];
                return;
            }
            if (type == typeof(short[]))
            {
                var target = (short[])column;
                for (int i = 0; i < source.Length; i++) target[i] = Convert.ToInt16(source[i]);
                return;
            }
            if (type == typeof(ushort[]))
            {
                var target = (ushort[])column;
                for (int i = 0; i < source.Length; i++) target[i] = Convert.ToUInt16(source[i]);
                return;
            }
            if (type == typeof(uint[]))
            {
                var target = (uint[])column;
                for (int i = 0; i < source.Length; i++) target[i] = Convert.ToUInt32(source[i]);
                return;
            }
            for (int i = 0; i < source.Length; i++) SetNumber(column, i, source[i]);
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
            var type=values.GetType();
            if(type==typeof(int[]))
            {
                var source=(int[])values;
                for(int i=0;i<source.Length;i++)result[i]=source[i];
                return result;
            }
            if(type==typeof(byte[]))
            {
                var source=(byte[])values;
                for(int i=0;i<source.Length;i++)result[i]=source[i];
                return result;
            }
            if(type==typeof(sbyte[]))
            {
                var source=(sbyte[])values;
                for(int i=0;i<source.Length;i++)result[i]=source[i];
                return result;
            }
            if(type==typeof(float[]))
            {
                var source=(float[])values;
                for(int i=0;i<source.Length;i++)result[i]=source[i];
                return result;
            }
            if(type==typeof(short[]))
            {
                var source=(short[])values;
                for(int i=0;i<source.Length;i++)result[i]=source[i];
                return result;
            }
            if(type==typeof(ushort[]))
            {
                var source=(ushort[])values;
                for(int i=0;i<source.Length;i++)result[i]=source[i];
                return result;
            }
            if(type==typeof(uint[]))
            {
                var source=(uint[])values;
                for(int i=0;i<source.Length;i++)result[i]=source[i];
                return result;
            }
            for(int i=0;i<result.Length;i++)result[i]=NumberAt(values,i);
            return result;
        }

        internal static int[] Integers(Array values)
        {
            if(values.GetType()==typeof(int[]))return (int[])values;
            var result=new int[values.Length];
            var type=values.GetType();
            if(type==typeof(byte[]))
            {
                var source=(byte[])values;
                for(int i=0;i<source.Length;i++)result[i]=source[i];
                return result;
            }
            if(type==typeof(sbyte[]))
            {
                var source=(sbyte[])values;
                for(int i=0;i<source.Length;i++)result[i]=source[i];
                return result;
            }
            if(type==typeof(short[]))
            {
                var source=(short[])values;
                for(int i=0;i<source.Length;i++)result[i]=source[i];
                return result;
            }
            if(type==typeof(ushort[]))
            {
                var source=(ushort[])values;
                for(int i=0;i<source.Length;i++)result[i]=source[i];
                return result;
            }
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
                if(pair.Value.Length>0 && next.columns.ContainsKey(pair.Key) &&
                    !next.identities.ContainsKey(pair.Value))buffers.Add(pair.Key,pair.Value);
            return buffers;
        }

        NativeWorld(JObject snapshot, JObject data, NativeWorld source,Dictionary<long,Array> buffers=null,ITradeRows spareRoutes=null,bool copied=false,ITradeRows tradeCopy=null)
        {
            // The retired table contains only ids carried into this source.
            // Use its size as a lower-cost capacity hint. Every fork still
            // owns new dictionaries and binds only the markers it encounters.
            int capacity=buffers?.Count??0;
            handles=new (JToken,Array)[Math.Max(768,capacity)];
            columns=new Dictionary<long,Array>(capacity);
            identities=new Dictionary<Array,long>(capacity);
            tradeColumns=new Dictionary<long,TradeColumn>(source?.tradeColumns.Count??0);
            Data = data;
            root = snapshot;
            envelope = new SaveEnvelope(root);
            State = envelope.State;
            // Drop obsolete markers before binding columns so forks never retain their buffers.
            if (source == null)
            {
                if (State["pop"] is JObject pop)
                {
                    foreach (var field in new[] { "pressure", "trafficAcc", "portAcc", "cholera", "immune",
                        "cholSrc", "cholDead", "pressHigh", "regionChol" })
                        pop.Remove(field);
                    (pop["switch"] as JObject)?.Remove("epidemics");
                    if (pop["pin"] is JObject pins)
                    {
                        pins.Remove("traffic");
                        pins.Remove("pressure");
                    }
                }
                (State["nations"] as JObject)?.Remove("quarantine");
            }
            ForkCampaign(source);
            if (source?.State["trade"]?["routes"]?.Annotation<ITradeRows>() is ITradeRows routes)
            {
                var marker = State["trade"]["routes"];
                marker.RemoveAnnotations<ITradeRows>();
                marker.AddAnnotation(tradeCopy??routes.Fork(spareRoutes));
            }
            // Empty page lists represent positive zero throughout. Keep these
            // grids sparse until a consumer actually needs a writable array.
            var grids = source == null ? new HashSet<JToken>(TradeMatrices(), new ByReference()) : null;
            foreach (var marker in Markers(root,source==null ? null : State))
            {
                if (source == null)
                {
                    if (marker["blocks"] is JArray pages && pages.Count == 0 &&
                        (string)marker["$ta"] == "Float64Array" && grids.Contains(marker))
                    {
                        marker.Replace(SparseDoubles(SaveArrays.MatrixBytes(marker, sizeof(double)) / sizeof(double)));
                        continue;
                    }
                    if (grids.Contains(marker) && ReferenceEquals(marker,State["trade"]["soldAvg"]) &&
                        (string)marker["$ta"]=="Float64Array" && !(marker["blocks"] is JArray) &&
                        marker["b64"]?.Type==JTokenType.String &&
                        SaveArrays.EmptySalesHistory((string)marker["b64"],out int length))
                    {
                        marker.Replace(SparseDoubles(length,-1));
                        continue;
                    }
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
                        if(!copied)Array.Copy(original,spare,original.Length);
                        clone=spare;
                    }
                    else clone=(Array)original.Clone();
                    BindHandle(marker,clone);
                    columns.Add(id, clone);
                    identities.Add(clone, id);
                }
            }
            if (source == null)
            {
                RetireLegacyFeatures();
                RetireFamine();
            }
        }

        // Upgrade imports once, before an old campaign can expose emergency actions.
        void RetireFamine()
        {
            (State["households"] as JObject)?.Remove("fE");
            (State["health"] as JObject)?.Remove("food");
            var pop = State["pop"] as JObject;
            bool legacy = pop?.Remove("famState") == true;
            var progress = State["progress"] as JObject;
            (progress?["feed"] as JObject)?.Remove("famineShare");
            (progress?["pin"] as JObject)?.Remove("famineShare");
            (progress?["yearAcc"] as JObject)?.Remove("famineMax");
            if (State["alerts"] is JArray alerts)
                for (int i = alerts.Count - 1; i >= 0; --i)
                    if ((string)(alerts[i] as JObject)?["kind"] == "famine") alerts.RemoveAt(i);
            // Keep the historical cause stride. Zero only the retired third contribution.
            if (legacy && State["politics"]?["gainR"] is JObject gain && gain[Key] != null)
            {
                var gains = Column(gain);
                for (int i = 2; i < gains.Length; i += 11) Array.Clear(gains, i, 1);
            }
            if (legacy && State["politics"]?["window"] is JObject windows && windows[Key] != null)
            {
                var values = Column<int>(windows);
                // Legacy saves use 21 law groups per nation. Famine opened
                // relief and land reform together. Bread riots also opened
                // relief and tariffs together, potentially on the same week.
                const int width = 21, tariff = 1, relief = 6, land = 7;
                for (int i = 0; i + width <= values.Length; i += width)
                {
                    if (values[i + relief] == values[i + land])
                        values[i + relief] = Math.Min(values[i + relief], values[i + tariff]);
                    values[i + land] = 0;
                }
            }
            if (progress?["markLog"] is JArray log && progress["marks"] is JObject marks && marks[Key] != null)
            {
                var totals = Column<double>(marks);
                for (int i = log.Count - 1; i >= 0; --i)
                {
                    if (!(log[i] is JObject entry) || (string)entry["kind"] != "famine") continue;
                    int n = (int?)entry["nation"] ?? -1;
                    if ((uint)n < totals.Length) totals[n] = Math.Max(0, totals[n] - ((double?)entry["pts"] ?? 6));
                    log.RemoveAt(i);
                }
            }
        }

        // Retire obsolete state on import, before the first view or tick.
        void RetireLegacyFeatures()
        {
            // Reserve the old epidemic death slot without shifting migration or housing data.
            void ClearDeaths(JToken token, int stride)
            {
                if (token is JObject marker && marker[Key] != null && Column(marker) is double[] values)
                    for (int i = 2; i < values.Length; i += stride) values[i] = 0;
            }
            if (State["pop"] is JObject pop)
            {
                ClearDeaths(pop["month"], 9);
                ClearDeaths(pop["year"], 8);
                ClearDeaths(pop["lastYear"], 8);
            }
            ClearDeaths((State["flows"] as JObject)?["pop"], 8);
            if (State["research"] is JObject research)
            {
                (research["orders"] as JArray)?.Clear();
                (research["licences"] as JArray)?.Clear();
                if (research["royaltyMonth"] is JObject marker && marker[Key] != null)
                {
                    var amounts = Column(marker);
                    Array.Clear(amounts, 0, amounts.Length);
                }
            }
            static string Text(JToken token) => (token as JValue)?.Value as string;
            if (Inbox is JArray inbox)
            {
                // Midweek saves hold next week's commands after the opening batch.
                for (int i = inbox.Count - 1; i >= 0; --i)
                {
                    if (!(inbox[i] is JObject cmd) || Text(cmd["kind"]) is not ("buyLicence" or "quarantine")) continue;
                    if (OpeningCount is int count && i < count) OpeningCount = count - 1;
                    inbox.RemoveAt(i);
                }
            }
            if (State["alerts"] is JArray alerts)
                for (int i = alerts.Count - 1; i >= 0; --i)
                    if (alerts[i] is JObject alert && (Text(alert["command"]) is "buyLicence" or "quarantine" ||
                        Text(alert["kind"]) is "cholera" or "disease-pressure" ||
                        (Text(alert["kind"]) == "tech" && Text(alert["how"]) == "licence")))
                        alerts.RemoveAt(i);
        }

        [System.Runtime.CompilerServices.MethodImpl(System.Runtime.CompilerServices.MethodImplOptions.AggressiveInlining)]
        public Array Column(JToken marker)
        {
            if(boundCount!=0 && marker?.Annotation<ColumnHint>() is ColumnHint hint &&
                (uint)hint.Index<(uint)boundCount)
            {
                ref readonly var handle=ref handles[hint.Index];
                if(ReferenceEquals(marker,handle.Marker))return handle.Values;
            }
            return ColumnById(marker);
        }

        // Sparse grids, detached handles and JSON aliases still need the id
        // lookup. A miss never populates a cache on a parallel reader.
        Array ColumnById(JToken marker)
        {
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

        [System.Runtime.CompilerServices.MethodImpl(System.Runtime.CompilerServices.MethodImplOptions.AggressiveInlining)]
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
            BindHandle(marker,values);
            return marker;
        }

        public NativeWorld Fork() => Fork(null);
        internal NativeWorld Fork(Dictionary<long,Array> buffers,Func<JObject,JObject> copyState=null,ITradeRows spareRoutes=null)
        {
            if(copyState==null || buffers==null || buffers.Count==0 || Environment.ProcessorCount<6)
                return new NativeWorld(envelope.Snapshot(copyState),Data,this,buffers,spareRoutes);

            // RetireFor excludes every array still owned by this publication.
            // Copy dense columns while the row workers refresh detached containers.
            // Join before binding handles, even if envelope construction fails.
            JObject snapshot=null;
            void CopyColumns()
            {
                foreach(var pair in buffers)
                {
                    var spare=pair.Value;
                    if(columns.TryGetValue(pair.Key,out var original) &&
                        spare.Length==original.Length && spare.GetType()==original.GetType())
                        Array.Copy(original,spare,original.Length);
                }
            }
            // The route table is attached to an empty marker. Its retired
            // rows and fill buffers are disjoint from the numeric columns and
            // building rows. Join all three before exposing the working world.
            var routes=State["trade"]?["routes"]?.Annotation<ITradeRows>();
            ITradeRows tradeCopy=null;
            System.Threading.Tasks.Parallel.Invoke(()=>snapshot=envelope.Snapshot(copyState),
                CopyColumns,()=>tradeCopy=routes?.Fork(spareRoutes));
            return new NativeWorld(snapshot,Data,this,buffers,spareRoutes,copied:true,tradeCopy:tradeCopy);
        }

        public SaveEnvelope Capture()
        {
            var copy = envelope.Snapshot();
            foreach (var marker in Markers(copy))
            {
                var trade=SparseTrade(marker);
                var pages=trade!=null && trade.ZeroDefault && trade.Length>=524288
                    ? SaveArrays.SparsePages(trade.Length,(int[])trade.Positions(),i=>trade[i]) : null;
                marker.Replace(pages ?? SaveArrays.Encode((string)marker["$ta"],trade?.Expand() ?? Column(marker)));
            }
            if (State["trade"]?["routes"]?.Annotation<ITradeRows>() is ITradeRows routes)
                copy["state"]["trade"]["routes"] = routes.Export(true);
            ExportCampaign(copy);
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
