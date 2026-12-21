using System;
using System.Linq;
using System.Collections.Generic;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    // The settlement owns its mutable rows. Paths and capacity vectors are
    // replaced as a unit on change. Fills are written in place during clearing.
    internal sealed class TradeRow
    {
        internal string Key, Blocked;
        // Ephemeral clearing state. Never serialized or copied into the next week's fork.
        internal double? Booked, OriginBid, Confirmed;
        internal double SharedNeed;
        internal double ReceiptCost=-1;
        internal int Bottleneck;
        internal int Nation, Good, Src, Dst, Age, Guaranteed;
        // An imported boolean stays boolean until route search assigns a numeric flag.
        int kept;
        bool booleanKept;
        internal int Kept { get=>kept; set { kept=value; booleanKept=false; } }
        internal double Landed, Margin, Flow, Target, Order, Bought, Waiting, Unpaid, Arrived, FirstOrder, Anchor;
        internal double? Avg, Avg52, Shipped, Noted, Seed;
        internal RouteUnits.Route Path;
        internal double[] Fill, FillRoad, FillRail2;
        // Unused secondary carriers have fill 1 on every step. Store the length
        // only. A negative length preserves absent fields in older saves.
        internal int SecondaryLength=-1;
        internal static double[] FullVector(int count,double[] spare=null)
        {
            var values=spare?.Length==count ? spare : new double[count];
            Array.Fill(values,1d);
            return values;
        }
        internal void SetFill(int slot,double value)
        {
            int i=slot%16;
            if(slot<16) { Fill[i]=value; return; }
            ref var vector=ref (slot<32 ? ref FillRoad : ref FillRail2);
            if(vector==null && SecondaryLength>=0)
            {
                if(value==1 && i<SecondaryLength) return;
                vector=FullVector(SecondaryLength);
            }
            vector[i]=value;
        }
        internal JToken Carry;
        JObject extensions;

        double? storedSeedFlow;
        internal double SeedFlow { get => storedSeedFlow ?? 0; set => storedSeedFlow = value; }
        double? storedSeedAnchor;
        internal double SeedAnchor { get => storedSeedAnchor ?? 0; set => storedSeedAnchor = value; }
        double? storedCostUnit;
        internal double CostUnit { get => storedCostUnit ?? 0; set => storedCostUnit = value; }
        double? storedCostN;
        internal double CostN { get => storedCostN ?? 0; set => storedCostN = value; }
        double? storedBorder;
        internal double Border { get => storedBorder ?? 0; set => storedBorder = value; }
        double? storedSrcPrice;
        internal double SrcPrice { get => storedSrcPrice ?? 0; set => storedSrcPrice = value; }
        double? storedTariff;
        internal double Tariff { get => storedTariff ?? 0; set => storedTariff = value; }
        double? storedSubsidy;
        internal double Subsidy { get => storedSubsidy ?? 0; set => storedSubsidy = value; }
        double? storedExpTariff;
        internal double ExpTariff { get => storedExpTariff ?? 0; set => storedExpTariff = value; }
        double? storedImpSub;
        internal double ImpSub { get => storedImpSub ?? 0; set => storedImpSub = value; }
        double? storedSeaUnits;
        internal double SeaUnits { get => storedSeaUnits ?? 0; set => storedSeaUnits = value; }
        double? storedFreightUnit;
        internal double FreightUnit { get => storedFreightUnit ?? 0; set => storedFreightUnit = value; }
        double? storedConv;
        internal double Conv { get => storedConv ?? 0; set => storedConv = value; }
        double? storedFreightWait;
        internal double FreightWait { get => storedFreightWait ?? 0; set => storedFreightWait = value; }
        int? storedSeedWeeks;
        internal int SeedWeeks { get => storedSeedWeeks ?? 0; set => storedSeedWeeks = value; }

        internal TradeRow Fork(TradeRow spare,TradeRows.FillBuffers buffers)
        {
            // Storage is positional. A recycled slot can describe an entirely
            // different route, including which optional prices were present.
            var c=spare==null || ReferenceEquals(this,spare)?new TradeRow():spare;
            c.Key=Key; c.Blocked=Blocked; c.Booked=c.OriginBid=c.Confirmed=null; c.SharedNeed=0; c.Bottleneck=-1;
            c.Nation=Nation; c.Good=Good; c.Src=Src; c.Dst=Dst;
            c.Age=Age; c.Guaranteed=Guaranteed; c.Kept=Kept; c.booleanKept=booleanKept;
            c.Landed=Landed; c.Margin=Margin; c.Flow=Flow; c.Target=Target; c.Order=Order;
            c.Bought=Bought; c.Waiting=Waiting; c.Unpaid=Unpaid; c.Arrived=Arrived;
            c.FirstOrder=FirstOrder; c.Anchor=Anchor; c.Avg=Avg; c.Avg52=Avg52;
            c.Shipped=Shipped; c.Noted=Noted; c.Seed=Seed;
            c.Carry=Carry; c.extensions=extensions;
            c.storedSeedFlow=storedSeedFlow; c.storedSeedAnchor=storedSeedAnchor;
            c.storedCostUnit=storedCostUnit; c.storedCostN=storedCostN;
            c.storedBorder=storedBorder; c.storedSrcPrice=storedSrcPrice;
            c.storedTariff=storedTariff; c.storedSubsidy=storedSubsidy;
            c.storedExpTariff=storedExpTariff; c.storedImpSub=storedImpSub;
            c.storedSeaUnits=storedSeaUnits; c.storedFreightUnit=storedFreightUnit;
            c.storedConv=storedConv; c.storedFreightWait=storedFreightWait;
            c.storedSeedWeeks=storedSeedWeeks;
            if(c.Path==null || ReferenceEquals(c.Path,Path))c.Path=new RouteUnits.Route();
            c.Path.Good=Good; c.Path.Legs=Path.Legs; c.Path.Modes=Path.Modes; c.Path.Dir=Path.Dir;
            c.Path.Sea=Path.Sea; c.Path.LegMode=Path.LegMode;
            c.Path.LegShare=Path.LegShare; c.Path.Cached=Path.Cached;
            c.SecondaryLength=SecondaryLength;
            c.Fill=buffers.Copy(Fill,c.Fill);
            c.FillRoad=buffers.Copy(FillRoad,c.FillRoad);
            c.FillRail2=buffers.Copy(FillRail2,c.FillRail2);
            return c;
        }

        internal static TradeRow Read(NativeWorld w, JObject r)
        {
            double[] Fills(JToken a) => a is JObject ? w.Column<double>(a) :
                (a as JArray)?.Select(x => Scalar.OptionalReal(x) ?? 0).ToArray();
            var row = new TradeRow {
                Key=Scalar.Text(r["key"]), Blocked=Scalar.Text(r["blocked"]), Carry=r["carry"]?.DeepClone(),
                Path=NativeRoutes.Path(w,r), Fill=Fills(r["fill"]), FillRoad=Fills(r["fillRoad"]), FillRail2=Fills(r["fillRail2"]),
                Nation=Scalar.OptionalInteger(r["nation"]) ?? 0,
                Good=Scalar.OptionalInteger(r["good"]) ?? 0,
                Src=Scalar.OptionalInteger(r["src"]) ?? 0,
                Dst=Scalar.OptionalInteger(r["dst"]) ?? 0,
                Age=Scalar.OptionalInteger(r["age"]) ?? 0,
                Guaranteed=Scalar.OptionalInteger(r["guaranteed"]) ?? -1,
                Kept=Scalar.OptionalInteger(r["kept"]) ?? 0,
                booleanKept=r["kept"]?.Type==JTokenType.Boolean,
                Landed=Scalar.OptionalReal(r["landed"]) ?? 0,
                Margin=Scalar.OptionalReal(r["margin"]) ?? 0,
                Flow=Scalar.OptionalReal(r["flow"]) ?? 0,
                Target=Scalar.OptionalReal(r["target"]) ?? 0,
                Order=Scalar.OptionalReal(r["order"]) ?? 0,
                Bought=Scalar.OptionalReal(r["bought"]) ?? 0,
                Waiting=Scalar.OptionalReal(r["waiting"]) ?? 0,
                Unpaid=Scalar.OptionalReal(r["unpaid"]) ?? 0,
                Arrived=Scalar.OptionalReal(r["arrived"]) ?? 0,
                FirstOrder=Scalar.OptionalReal(r["firstOrder"]) ?? 0,
                Anchor=Scalar.OptionalReal(r["anchor"]) ?? 0,
                Avg=Scalar.OptionalReal(r["avg"]),
                Avg52=Scalar.OptionalReal(r["avg52"]),
                Shipped=Scalar.OptionalReal(r["shipped"]),
                Seed=Scalar.OptionalReal(r["seed"]),
                storedSeedFlow=Scalar.OptionalReal(r["seedFlow"]),
                storedSeedAnchor=Scalar.OptionalReal(r["seedAnchor"]),
                storedCostUnit=Scalar.OptionalReal(r["costUnit"]),
                storedCostN=Scalar.OptionalReal(r["costN"]),
                storedBorder=Scalar.OptionalReal(r["border"]),
                storedSrcPrice=Scalar.OptionalReal(r["srcPrice"]),
                storedTariff=Scalar.OptionalReal(r["tariff"]),
                storedSubsidy=Scalar.OptionalReal(r["subsidy"]),
                storedExpTariff=Scalar.OptionalReal(r["expTariff"]),
                storedImpSub=Scalar.OptionalReal(r["impSub"]),
                storedSeaUnits=Scalar.OptionalReal(r["seaUnits"]),
                storedFreightUnit=Scalar.OptionalReal(r["freightUnit"]),
                storedConv=Scalar.OptionalReal(r["conv"]),
                storedFreightWait=Scalar.OptionalReal(r["freightWait"]),
                Noted=Scalar.OptionalReal(r["noted"]),
                storedSeedWeeks=Scalar.OptionalInteger(r["seedWeeks"]),
            };
            foreach (var prop in r.Properties())
                if (!Known.Contains(prop.Name)) (row.extensions ??= new JObject())[prop.Name]=prop.Value;
            return row;
        }

        static readonly HashSet<string> Known = new HashSet<string> {
            "nation", "good", "src", "dst", "age", "guaranteed", "kept", "landed",
            "margin", "flow", "target", "order", "bought", "waiting", "unpaid", "arrived",
            "firstOrder", "anchor", "avg", "avg52", "shipped", "seed", "seedFlow", "seedAnchor",
            "costUnit", "costN", "border", "srcPrice", "tariff", "subsidy", "expTariff", "impSub",
            "seaUnits", "freightUnit", "conv", "freightWait", "noted", "seedWeeks", "key", "blocked",
            "carry", "legs", "dir", "modes", "sea", "legMode", "legShare", "fill",
            "fillRoad", "fillRail2",
        };

        internal JObject Export(bool save, NativeWorld legacy)
        {
            var p=Path;
            var sea=p.Sea;
            var r=new JObject {
                ["key"]=Key, ["blocked"]=Blocked, ["carry"]=Carry?.DeepClone(),
                ["legs"]=new JArray(p.Legs ?? Array.Empty<int>()), ["dir"]=new JArray(p.Dir ?? Array.Empty<int>()),
                ["modes"]=new JArray(p.Modes ?? Array.Empty<int>()),
                ["sea"]=sea==null ? null : new JObject { ["port"]=sea.Port, ["region"]=sea.Region,
                    ["sailWeeks"]=sea.SailWeeks, ["steam"]=sea.Steam },
                ["nation"]=Nation,
                ["good"]=Good,
                ["src"]=Src,
                ["dst"]=Dst,
                ["age"]=Age,
                ["guaranteed"]=Guaranteed,
                ["kept"]=booleanKept ? (JToken)(Kept!=0) : Kept,
                ["landed"]=Landed,
                ["margin"]=Margin,
                ["flow"]=Flow,
                ["target"]=Target,
                ["order"]=Order,
                ["bought"]=Bought,
                ["waiting"]=Waiting,
                ["unpaid"]=Unpaid,
                ["arrived"]=Arrived,
                ["firstOrder"]=FirstOrder,
                ["anchor"]=Anchor,
            };
            if (Avg.HasValue) r["avg"]=Avg.Value;
            if (Avg52.HasValue) r["avg52"]=Avg52.Value;
            if (Shipped.HasValue) r["shipped"]=Shipped.Value;
            if (Seed.HasValue) r["seed"]=Seed.Value;
            if (storedSeedFlow.HasValue) r["seedFlow"]=storedSeedFlow.Value;
            if (storedSeedAnchor.HasValue) r["seedAnchor"]=storedSeedAnchor.Value;
            if (storedCostUnit.HasValue) r["costUnit"]=storedCostUnit.Value;
            if (storedCostN.HasValue) r["costN"]=storedCostN.Value;
            if (storedBorder.HasValue) r["border"]=storedBorder.Value;
            if (storedSrcPrice.HasValue) r["srcPrice"]=storedSrcPrice.Value;
            if (storedTariff.HasValue) r["tariff"]=storedTariff.Value;
            if (storedSubsidy.HasValue) r["subsidy"]=storedSubsidy.Value;
            if (storedExpTariff != 0 && storedExpTariff.HasValue) r["expTariff"]=storedExpTariff.Value;
            if (storedImpSub != 0 && storedImpSub.HasValue) r["impSub"]=storedImpSub.Value;
            if (storedSeaUnits.HasValue) r["seaUnits"]=storedSeaUnits.Value;
            if (storedFreightUnit.HasValue) r["freightUnit"]=storedFreightUnit.Value;
            if (storedConv.HasValue) r["conv"]=storedConv.Value;
            if (storedFreightWait.HasValue) r["freightWait"]=storedFreightWait.Value;
            if (Noted.HasValue) r["noted"]=Noted.Value;
            if (storedSeedWeeks.HasValue) r["seedWeeks"]=storedSeedWeeks.Value;
            if (Fill!=null) r["fill"]=new JArray(Fill);
            if (FillRoad!=null) r["fillRoad"]=new JArray(FillRoad);
            else if(SecondaryLength>=0) r["fillRoad"]=new JArray(Enumerable.Repeat(1d,SecondaryLength));
            if (FillRail2!=null) r["fillRail2"]=new JArray(FillRail2);
            else if(SecondaryLength>=0) r["fillRail2"]=new JArray(Enumerable.Repeat(1d,SecondaryLength));
            JToken Column(Array a) => save ? SaveArrays.Encode(SaveArrays.NameOf(a,null),a) : legacy.AddColumn(a);
            if (p.LegMode!=null) r["legMode"]=save || legacy!=null
                ? Column(Array.ConvertAll(p.LegMode,x=>(sbyte)x)) : new JArray(p.LegMode);
            if (p.LegShare!=null) r["legShare"]=save || legacy!=null ? Column(p.LegShare) : new JArray(p.LegShare);
            if (extensions!=null) foreach (var prop in extensions.Properties()) r[prop.Name]=prop.Value;
            return r;
        }
    }

    internal sealed class TradeRows : List<TradeRow>, NativeWorld.ITradeRows, IDisposable
    {
        // Compaction changes the route in each retired slot. Reuse fill
        // vectors by length instead of assuming the same path at that slot.
        // Only arrays from a detached, retired publication are eligible.
        internal sealed class FillBuffers
        {
            readonly Stack<double[]>[] byLength=new Stack<double[]>[32];
            internal void Return(double[] values)
            {
                if(values==null || values.Length>=byLength.Length)return;
                (byLength[values.Length]??=new Stack<double[]>()).Push(values);
            }
            internal double[] Copy(double[] source,double[] retired)
            {
                if(retired!=null && !ReferenceEquals(source,retired))
                {
                    if(source!=null && retired.Length==source.Length)
                    {
                        Array.Copy(source,retired,source.Length);
                        return retired;
                    }
                    Return(retired);
                }
                if(source==null)return null;
                var bucket=source.Length<byLength.Length ? byLength[source.Length] : null;
                if(bucket==null || bucket.Count==0)return (double[])source.Clone();
                var target=bucket.Pop();
                Array.Copy(source,target,source.Length);
                return target;
            }
        }
        readonly FillBuffers buffers=new FillBuffers();
        readonly NativeWorld legacy;
        readonly JArray original;
        TradeRows(int count) : base(count) { }
        TradeRows(NativeWorld w,JArray rows,bool permanent) : base(rows.Count)
        {
            foreach (JObject row in rows) Add(TradeRow.Read(w,row));
            if (!permanent) { legacy=w; original=rows; }
            else rows.Clear();
            rows.AddAnnotation(this);
        }

        internal static void Enable(NativeWorld w)
        {
            if (w.State["trade"]?["routes"] is JArray rows && rows.Annotation<TradeRows>()==null)
                _ = new TradeRows(w,rows,true);
        }

        // Standalone stage callers supply plain rows and expect them back at the boundary.
        internal static TradeRows Open(NativeWorld w)
        {
            if (w.State["trade"]?["routes"] is JArray rows && rows.Annotation<TradeRows>()==null)
                return new TradeRows(w,rows,false);
            return null;
        }

        internal static TradeRows Get(NativeWorld w)
        {
            var rows=w.State["trade"]?["routes"] as JArray;
            if (rows==null) return Empty;
            var table=rows.Annotation<TradeRows>();
            if (table!=null) return table;
            table=new TradeRows(rows.Count);
            foreach (JObject row in rows) table.Add(TradeRow.Read(w,row));
            return table;
        }

        static readonly TradeRows Empty=new TradeRows(0);

        public NativeWorld.ITradeRows Fork(NativeWorld.ITradeRows spare)
        {
            var copy=spare as TradeRows;
            if(copy==null || ReferenceEquals(this,copy) || copy.original!=null)copy=new TradeRows(Count);
            // Only surplus rows surrender all their arrays. Rows that carry
            // over can copy directly into matching retired slots.
            for(int i=Count;i<copy.Count;i++)
            {
                var row=copy[i];
                copy.buffers.Return(row.Fill);
                copy.buffers.Return(row.FillRoad);
                copy.buffers.Return(row.FillRail2);
                row.Fill=row.FillRoad=row.FillRail2=null;
            }
            if(copy.Count>Count)copy.RemoveRange(Count,copy.Count-Count);
            if(copy.Capacity<Count)copy.Capacity=Count;
            int reused=copy.Count;
            for(int i=0;i<reused;i++)copy[i]=this[i].Fork(copy[i],copy.buffers);
            for(int i=reused;i<Count;i++)copy.Add(this[i].Fork(null,copy.buffers));
            return copy;
        }

        public JArray Export(bool save, int? good=null, int? state=null, string key=null, bool overseas=false)
        {
            var output=new JArray();
            foreach (var row in this)
            {
                if (good.HasValue && row.Good!=good.Value || key!=null && row.Key!=key) continue;
                if (state.HasValue && row.Src!=state.Value && row.Dst!=state.Value) continue;
                if (overseas && row.Src>=0 && row.Dst>=0) continue;
                output.Add(row.Export(save,null));
            }
            return output;
        }

        public void Dispose()
        {
            original.RemoveAnnotations<TradeRows>();
            original.Clear();
            foreach (var row in this) original.Add(row.Export(false,legacy));
        }
    }

    public sealed partial class NativeWorld
    {
        internal volatile NativeRoutes.TransportBuildings TransportIndex;
    }

    public static partial class NativeRoutes
    {
        public static void EnableTable(NativeWorld w)
        {
            TradeRows.Enable(w);
            w.CompactTrade();
        }

        internal static void StoreCosts(TradeRow r, RouteCosts.Breakdown c, double destinationPrice)
        {
            r.Landed=c.Landed; r.CostUnit=c.CostUnit; r.CostN=c.CostN;
            r.Border=c.Border; r.SrcPrice=c.SrcPrice; r.Tariff=c.Tariff; r.Subsidy=c.Subsidy;
            r.ExpTariff=c.ExpTariff; r.ImpSub=c.ImpSub;
            r.SeaUnits=c.SeaUnits; r.FreightUnit=c.Before*c.Fx+c.After;
            r.Margin=destinationPrice-c.Landed;
        }

        static T[] Values<T>(NativeWorld w, JToken field) =>
            field is JObject ? w.Column<T>(field) : (field as JArray)?.ToObject<T[]>();

        public static RouteUnits.Route Path(NativeWorld w, JObject route)
        {
            int[] Ints(string key)
            {
                var field = route[key];
                if (field is JArray items)
                {
                    var result = new int[items.Count];
                    for (int i = 0; i < result.Length; i++) result[i] = Scalar.Integer(items[i]);
                    return result;
                }
                if (!(field is JObject column)) return null;
                var values = w.Column(column);
                if (values.GetType() == typeof(int[]) && values is int[] ids) return (int[])ids.Clone();
                var copy = new int[values.Length];
                // Widen packed direction and mode columns without boxing each leg.
                if (values.GetType() == typeof(sbyte[]) && values is sbyte[] signs)
                    for (int i = 0; i < signs.Length; i++) copy[i] = signs[i];
                else if (values is byte[] modes)
                    for (int i = 0; i < modes.Length; i++) copy[i] = modes[i];
                else if (values.GetType() == typeof(short[]) && values is short[] legs)
                    for (int i = 0; i < legs.Length; i++) copy[i] = legs[i];
                else
                    for (int i = 0; i < values.Length; i++) copy[i] = NativeWorld.IntegerAt(values, i);
                return copy;
            }
            var sea = route["sea"] as JObject;
            return new RouteUnits.Route {
                Good = Scalar.Integer(route["good"]), Legs = Ints("legs"), Dir = Ints("dir"), Modes = Ints("modes"),
                LegMode = Ints("legMode"), LegShare = Values<double>(w, route["legShare"]),
                Sea = sea == null ? null : new RouteUnits.Voyage { Port = Scalar.Integer(sea["port"]), Region = Scalar.OptionalInteger(sea["region"]),
                    SailWeeks = Scalar.Real(sea["sailWeeks"]), Steam = Scalar.OptionalFlag(sea["steam"]) == true }
            };
        }

        public static string End(GameTables t, int x) => x >= 0 ? Scalar.Text(t["states"][x]["id"]) :
            t.Has("overseas_regions") && ~x < t["overseas_regions"].Count ? Scalar.Text(t["overseas_regions"][~x]["id"]) : "region" + ~x;

        public static string Key(GameTables t, int n, int src, int dst, int g) =>
            Scalar.Text(t["nations"][n]["id"]) + ":" + End(t, src) + ">" + End(t, dst) + ":" + Scalar.Text(t["goods"][g]["id"]);

        public static void StoreCosts(JObject r, RouteCosts.Breakdown c, double destinationPrice)
        {
            NativeWorld.Put(r,"landed",c.Landed); NativeWorld.Put(r,"costUnit",c.CostUnit); NativeWorld.Put(r,"costN",c.CostN);
            NativeWorld.Put(r,"border",c.Border); NativeWorld.Put(r,"srcPrice",c.SrcPrice); NativeWorld.Put(r,"tariff",c.Tariff); NativeWorld.Put(r,"subsidy",c.Subsidy);
            if (c.ExpTariff != 0) NativeWorld.Put(r,"expTariff",c.ExpTariff); else r.Remove("expTariff");
            if (c.ImpSub != 0) NativeWorld.Put(r,"impSub",c.ImpSub); else r.Remove("impSub");
            NativeWorld.Put(r,"seaUnits",c.SeaUnits); NativeWorld.Put(r,"freightUnit",c.Before * c.Fx + c.After);
            NativeWorld.Put(r,"margin",destinationPrice - c.Landed);
        }

        public static double Bid(NativeWorld w, int region, int good) => RegionPrice(w, region, good, false);
        public static double PlanBid(NativeWorld w, int region, int good) => RegionPrice(w, region, good, true);
        static double RegionPrice(NativeWorld w, int region, int good, bool plan)
        {
            var o = (w.State["continent"] as JObject)?["overseas"] as JObject;
            int i = region * Scalar.Integer(w.State["dims"]["nGoods"]) + good;
            if (o == null || w.Column<sbyte>(o["side"])[i] != 1) return 0;
            var bullion = w.State["continent"]["bullion"] as JObject;
            double start = Scalar.OptionalReal(bullion?["goldStock0"]) ?? 0, gold = Scalar.OptionalReal(bullion?["goldStock"]) ?? 0;
            double[] Field(string name) => w.Column<double>(o[name]);
            double yard = Field("normalPurse")[region] * (start > 0 && gold > 0 ? gold / start : 1);
            double factor = Overseas.PurseFactor(Field("purse")[region], yard);
            if (factor == 0) return 0;
            if (!plan) return Field("price")[i];
            var shipped = Field("shipped");
            double sum = 0;
            for (int j = 0; j < 52; j++) sum += shipped[i * 52 + j];
            return Field("ref")[i] * Field("cycle")[i] * Overseas.DepthFactor(sum + Math.Max(0, Field("inbound")[i]), Field("normal")[i]) * factor;
        }

        static double Open(JToken b) => Scalar.OptionalFlag(b["closed"]) == true || Scalar.OptionalFlag(b["mothballed"]) == true ?
            0 : Math.Max(0, Scalar.Real(b["capacity"]) - Math.Max(0, Scalar.OptionalReal(b["moth"]) ?? 0));

        // A campaign appends new buildings and closes retired ones in place.
        // Index identities only. Re-read operating levels and methods each pass.
        internal sealed class TransportBuildings
        {
            internal readonly JArray Source;
            internal readonly int Count;
            internal readonly List<(int State,JObject Building)> Ports=new(),Railways=new();
            internal TransportBuildings(JArray rows)
            {
                Source=rows;
                Count=rows.Count;
                foreach(JObject b in rows)
                {
                    string type=BuildingMetrics.KindOf(b);
                    if(type=="port")Ports.Add((BuildingMetrics.StateOf(b),b));
                    else if(type=="railway")Railways.Add((BuildingMetrics.StateOf(b),b));
                }
            }
        }

        static TransportBuildings Transport(NativeWorld w)
        {
            var rows=(JArray)w.State["buildings"];
            var index=w.TransportIndex;
            if(index!=null && index.Source==rows && index.Count==rows.Count)return index;
            index=new TransportBuildings(rows);
            if(w.LiveAccounts)w.TransportIndex=index;
            return index;
        }

        public static double[] Ports(NativeWorld w)
        {
            var levels = new double[Scalar.Integer(w.State["dims"]["nStates"])];
            foreach (var port in Transport(w).Ports) levels[port.State] += Open(port.Building);
            return levels;
        }

        public static RouteCosts.Book Book(NativeWorld w)
        {
            var t = NativeData.Tables(w.Data);
            var state = w.State;
            var nations = state["nations"];
            var diplo = state["diplo"] as JObject;
            var ocean = (state["continent"] as JObject)?["overseas"] as JObject;
            var book = new RouteCosts.Book {
                Nation = Values<int>(w, state["states"]["nation"]), Expected = Values<double>(w, state["markets"]["pe"]),
                ServicePrice = Values<double>(w, state["services"]["price"]), Par = Values<double>(w, nations["par"]),
                Steam = new byte[t["states"].Count], Free = Scalar.OptionalFlag(state["trade"]["freeFreight"]) == true,
                OverseasSide = Values<sbyte>(w, ocean?["side"]), OverseasPrice = Values<double>(w, ocean?["price"]),
                Law = Values<sbyte>(w, nations["tariffLevel"]), ImportLevel = Values<sbyte>(w, nations["tariffImp"]),
                ExportLevel = Values<sbyte>(w, nations["tariffExp"]), Union = Values<sbyte>(w, diplo?["union"]),
                Agreements = Values<byte>(w, diplo?["agree"]), TradeAdvantage = new double[t["nations"].Count]
            };
            if (state["trade"]["exceptions"] is JArray exceptions)
                foreach (var e in exceptions)
                    if (Scalar.Text(e["kind"]) == "embargo")
                        book.Embargoes.Add((t["nations"].IndexOf(Scalar.Text(e["nation"])), t["goods"].IndexOf(Scalar.Text(e["good"]))));
            if (diplo?["warPts"] is JArray points)
                foreach (var e in points) book.WarPoints.Add((Scalar.Integer(e["importer"]), Scalar.Integer(e["exporter"]), Scalar.Integer(e["good"])));

            var infra = new double[book.TradeAdvantage.Length];
            if (diplo?["blocs"] is JArray blocs && book.Union != null)
                for (int n = 0; n < infra.Length; n++)
                {
                    if (book.Union[n] < 0) continue;
                    var active = blocs.FirstOrDefault(b => Scalar.Integer(b["leader"]) == book.Union[n]);
                    if (!(active?["principles"] is JObject principles)) continue;
                    if (Scalar.OptionalInteger(principles["external_trade"]) > 0) book.TradeAdvantage[n] = .25;
                    foreach (var group in new[] { "internal_trade", "market_unification", "transport" })
                        if (Scalar.OptionalInteger(principles[group]) > 0) infra[n] += .1;
                }
            var output = new double[book.Nation.Length];
            var transport=Transport(w);
            foreach(var (s,b) in transport.Ports)
                if(Open(b)>0 && b["method"]?.Type==JTokenType.String &&
                    Scalar.Text(b["method"]).IndexOf("sail",StringComparison.OrdinalIgnoreCase)<0)book.Steam[s]=1;
            Recipes recipes=null;
            foreach(var (s,b) in transport.Railways)
            {
                double capacity=Open(b);
                if(capacity<=0)continue;
                recipes??=Recipes.Shared(t);
                int rail=recipes.ServiceIndex("railfreight");
                foreach(var flow in recipes.ForBuilding(b).Outputs)
                    if(flow.IsService && flow.Index==rail)
                    {
                        output[s]+=capacity*flow.PerCapacity*(1+infra[book.Nation[s]]);
                        break;
                    }
            }
            if (!(state["legs"] is JObject legs) || !t.Has("legs")) return book;
            var graph = RouteUnits.For(t);
            int count = t["legs"].Count;
            var own = Values<double>(w, legs["railOwn"]) ?? new double[count * 2];
            var pass = Values<byte>(w, legs["passBuilt"]);
            var levels = Values<double>(w, legs["railLevels"]);
            var total = new double[output.Length];
            book.RailWeight = new double[2 * count]; book.RailCapacity = new double[count]; book.LegacyRail = new byte[count];
            for (int l = 0; l < count; l++)
            {
                var edge = graph.GetLeg(l);
                double terrain = pass?[l] > 0 && Scalar.OptionalFlag(t["legs"][l]["needsPass"]) == true ? 3.5 : edge.Rail;
                double size = terrain > 0 ? edge.Length * terrain : 0;
                total[edge.From] += own[2*l] * size; total[edge.To] += own[2*l+1] * size;
            }
            for (int l = 0; l < count; l++)
            {
                var edge = graph.GetLeg(l);
                double a = own[2*l], b = own[2*l+1];
                if (a+b <= 0)
                {
                    if (levels?[l] > 0) { book.LegacyRail[l] = 1; book.RailCapacity[l] = 1000 * levels[l]; }
                    continue;
                }
                double Cap(int s, double share) => share > 0 && total[s] > 0 ? output[s] * share / (total[s] * .0125) : 0;
                double left = Cap(edge.From, a), right = Cap(edge.To, b);
                double capacity = book.RailCapacity[l] = left + right;
                if (capacity > 0) { book.RailWeight[2*l] = left / capacity; book.RailWeight[2*l+1] = right / capacity; }
            }
            return book;
        }
    }
}
