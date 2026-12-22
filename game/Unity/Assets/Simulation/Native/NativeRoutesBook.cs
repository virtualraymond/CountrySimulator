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
        internal int Nation, Good, Src, Dst, Age, Guaranteed;
        // An imported boolean stays boolean until route search assigns a numeric flag.
        int kept;
        bool booleanKept;
        internal int Kept { get=>kept; set { kept=value; booleanKept=false; } }
        internal double Landed, Margin, Flow, Target, Order, Bought, Waiting, Unpaid, Arrived, FirstOrder, Anchor;
        internal double? Avg, Avg52, Shipped, Noted, Seed;
        internal RouteUnits.Route Path;
        internal double[] Fill, FillRoad, FillRail2;
        internal JToken Carry;
        JObject extensions;

        // Save files distinguish an absent field from a recorded zero.
        // A new row has all-zero values and no bits. Each setter records
        // presence even for zero. No field is cleared individually, so the
        // numeric fast path can read its value without checking the mask.
        [Flags]
        enum Field : ushort
        {
            SeedFlow=1<<0,
            SeedAnchor=1<<1,
            CostUnit=1<<2,
            CostN=1<<3,
            Border=1<<4,
            SrcPrice=1<<5,
            Tariff=1<<6,
            Subsidy=1<<7,
            ExpTariff=1<<8,
            ImpSub=1<<9,
            SeaUnits=1<<10,
            FreightUnit=1<<11,
            Conv=1<<12,
            FreightWait=1<<13,
        }
        struct Amounts
        {
            internal Field Present;
            internal double SeedFlow,SeedAnchor,CostUnit,CostN,Border,SrcPrice,Tariff,Subsidy;
            internal double ExpTariff,ImpSub,SeaUnits,FreightUnit,Conv,FreightWait;
        }
        Amounts amounts;
        bool Has(Field field)=>(amounts.Present & field)!=0;

        internal double SeedFlow { get => amounts.SeedFlow; set { amounts.SeedFlow=value; amounts.Present|=Field.SeedFlow; } }
        internal double SeedAnchor { get => amounts.SeedAnchor; set { amounts.SeedAnchor=value; amounts.Present|=Field.SeedAnchor; } }
        internal double CostUnit { get => amounts.CostUnit; set { amounts.CostUnit=value; amounts.Present|=Field.CostUnit; } }
        internal double CostN { get => amounts.CostN; set { amounts.CostN=value; amounts.Present|=Field.CostN; } }
        internal double Border { get => amounts.Border; set { amounts.Border=value; amounts.Present|=Field.Border; } }
        internal double SrcPrice { get => amounts.SrcPrice; set { amounts.SrcPrice=value; amounts.Present|=Field.SrcPrice; } }
        internal double Tariff { get => amounts.Tariff; set { amounts.Tariff=value; amounts.Present|=Field.Tariff; } }
        internal double Subsidy { get => amounts.Subsidy; set { amounts.Subsidy=value; amounts.Present|=Field.Subsidy; } }
        internal double ExpTariff { get => amounts.ExpTariff; set { amounts.ExpTariff=value; amounts.Present|=Field.ExpTariff; } }
        internal double ImpSub { get => amounts.ImpSub; set { amounts.ImpSub=value; amounts.Present|=Field.ImpSub; } }
        internal double SeaUnits { get => amounts.SeaUnits; set { amounts.SeaUnits=value; amounts.Present|=Field.SeaUnits; } }
        internal double? FreightQuote => Has(Field.FreightUnit) ? FreightUnit : (double?)null;
        internal double FreightUnit { get => amounts.FreightUnit; set { amounts.FreightUnit=value; amounts.Present|=Field.FreightUnit; } }
        internal double Conv { get => amounts.Conv; set { amounts.Conv=value; amounts.Present|=Field.Conv; } }
        internal double FreightWait { get => amounts.FreightWait; set { amounts.FreightWait=value; amounts.Present|=Field.FreightWait; } }
        int? storedSeedWeeks;
        internal int SeedWeeks { get => storedSeedWeeks ?? 0; set => storedSeedWeeks = value; }

        // A complete quote always writes these ten optional fields together.
        // Presence of seed, conversion and waiting data belongs to other stages.
        internal void SetQuote(in RouteCosts.Breakdown c)
        {
            amounts.CostUnit=c.CostUnit; amounts.CostN=c.CostN;
            amounts.Border=c.Border; amounts.SrcPrice=c.SrcPrice;
            amounts.Tariff=c.Tariff; amounts.Subsidy=c.Subsidy;
            amounts.ExpTariff=c.ExpTariff; amounts.ImpSub=c.ImpSub;
            amounts.SeaUnits=c.SeaUnits; amounts.FreightUnit=c.Before*c.Fx+c.After;
            amounts.Present|=Field.CostUnit|Field.CostN|Field.Border|Field.SrcPrice|
                Field.Tariff|Field.Subsidy|Field.ExpTariff|Field.ImpSub|Field.SeaUnits|Field.FreightUnit;
        }

        internal TradeRow Fork(TradeRow spare,TradeRows.FillBuffers buffers)
        {
            // Storage is positional. A recycled slot can describe an entirely
            // different route, including which optional prices were present.
            var c=spare==null || ReferenceEquals(this,spare)?new TradeRow():spare;
            c.Key=Key; c.Blocked=Blocked;
            c.Nation=Nation; c.Good=Good; c.Src=Src; c.Dst=Dst;
            c.Age=Age; c.Guaranteed=Guaranteed; c.Kept=Kept; c.booleanKept=booleanKept;
            c.Landed=Landed; c.Margin=Margin; c.Flow=Flow; c.Target=Target; c.Order=Order;
            c.Bought=Bought; c.Waiting=Waiting; c.Unpaid=Unpaid; c.Arrived=Arrived;
            c.FirstOrder=FirstOrder; c.Anchor=Anchor; c.Avg=Avg; c.Avg52=Avg52;
            c.Shipped=Shipped; c.Noted=Noted; c.Seed=Seed;
            c.Carry=Carry; c.extensions=extensions;
            c.amounts=amounts;
            c.storedSeedWeeks=storedSeedWeeks;
            if(c.Path==null || ReferenceEquals(c.Path,Path))c.Path=new RouteUnits.Route();
            c.Path.Good=Good; c.Path.Legs=Path.Legs; c.Path.Modes=Path.Modes; c.Path.Dir=Path.Dir;
            c.Path.Sea=Path.Sea; c.Path.LegMode=Path.LegMode;
            c.Path.LegShare=Path.LegShare; c.Path.Cached=Path.Cached;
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
            };
            if(Scalar.OptionalReal(r["seedFlow"]) is double seedFlow)row.SeedFlow=seedFlow;
            if(Scalar.OptionalReal(r["seedAnchor"]) is double seedAnchor)row.SeedAnchor=seedAnchor;
            if(Scalar.OptionalReal(r["costUnit"]) is double costUnit)row.CostUnit=costUnit;
            if(Scalar.OptionalReal(r["costN"]) is double costN)row.CostN=costN;
            if(Scalar.OptionalReal(r["border"]) is double border)row.Border=border;
            if(Scalar.OptionalReal(r["srcPrice"]) is double srcPrice)row.SrcPrice=srcPrice;
            if(Scalar.OptionalReal(r["tariff"]) is double tariff)row.Tariff=tariff;
            if(Scalar.OptionalReal(r["subsidy"]) is double subsidy)row.Subsidy=subsidy;
            if(Scalar.OptionalReal(r["expTariff"]) is double expTariff)row.ExpTariff=expTariff;
            if(Scalar.OptionalReal(r["impSub"]) is double impSub)row.ImpSub=impSub;
            if(Scalar.OptionalReal(r["seaUnits"]) is double seaUnits)row.SeaUnits=seaUnits;
            if(Scalar.OptionalReal(r["freightUnit"]) is double freightUnit)row.FreightUnit=freightUnit;
            if(Scalar.OptionalReal(r["conv"]) is double conv)row.Conv=conv;
            if(Scalar.OptionalReal(r["freightWait"]) is double freightWait)row.FreightWait=freightWait;
            row.Noted=Scalar.OptionalReal(r["noted"]);
            row.storedSeedWeeks=Scalar.OptionalInteger(r["seedWeeks"]);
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
            if (Has(Field.SeedFlow)) r["seedFlow"]=SeedFlow;
            if (Has(Field.SeedAnchor)) r["seedAnchor"]=SeedAnchor;
            if (Has(Field.CostUnit)) r["costUnit"]=CostUnit;
            if (Has(Field.CostN)) r["costN"]=CostN;
            if (Has(Field.Border)) r["border"]=Border;
            if (Has(Field.SrcPrice)) r["srcPrice"]=SrcPrice;
            if (Has(Field.Tariff)) r["tariff"]=Tariff;
            if (Has(Field.Subsidy)) r["subsidy"]=Subsidy;
            if (ExpTariff != 0 && Has(Field.ExpTariff)) r["expTariff"]=ExpTariff;
            if (ImpSub != 0 && Has(Field.ImpSub)) r["impSub"]=ImpSub;
            if (Has(Field.SeaUnits)) r["seaUnits"]=SeaUnits;
            if (Has(Field.FreightUnit)) r["freightUnit"]=FreightUnit;
            if (Has(Field.Conv)) r["conv"]=Conv;
            if (Has(Field.FreightWait)) r["freightWait"]=FreightWait;
            if (Noted.HasValue) r["noted"]=Noted.Value;
            if (storedSeedWeeks.HasValue) r["seedWeeks"]=storedSeedWeeks.Value;
            if (Fill!=null) r["fill"]=new JArray(Fill);
            if (FillRoad!=null) r["fillRoad"]=new JArray(FillRoad);
            if (FillRail2!=null) r["fillRail2"]=new JArray(FillRail2);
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
                if(ReferenceEquals(source,retired))retired=null;
                if(source==null){if(retired!=null)Return(retired);return null;}
                int n=source.Length;
                if(retired==null || retired.Length!=n)
                {
                    if(retired!=null)Return(retired);
                    var bucket=n<byLength.Length ? byLength[n] : null;
                    if(bucket==null || bucket.Count==0)return (double[])source.Clone();
                    retired=bucket.Pop();
                }
                // Most legs are short. Keep every fill bit, including signed
                // zero, without invoking the runtime array copier three times
                // per row. Long coastal paths retain the bulk copy.
                if(n<=8)
                {
                    for(int i=0;i<n;i++)retired[i]=source[i];
                }
                else Array.Copy(source,retired,n);
                return retired;
            }
        }
        readonly FillBuffers buffers=new FillBuffers();
        // Each stripe borrows only its own detached fill vectors. Imported
        // rows can refer to legacy columns, so retain the serial path for them.
        readonly bool imported;
        FillBuffers[] stripes;
        readonly NativeWorld legacy;
        readonly JArray original;
        internal bool OwnsFills => !imported && original==null;
        TradeRows(int count,bool imported=false) : base(count) { this.imported=imported; }
        TradeRows(NativeWorld w,JArray rows,bool permanent) : base(rows.Count)
        {
            imported=rows.Count!=0;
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
            // A plain marker can also be read outside Open. Its fill columns
            // may alias just like rows imported by the permanent constructor.
            table=new TradeRows(rows.Count,imported:true);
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
            int blocks=copy.imported ? 1 : Math.Min(8,Math.Min(reused/4096,Environment.ProcessorCount/4));
            if(blocks>1)
            {
                // Compaction keeps one distinct row per slot. Never write a
                // List element (including its version) while readers run.
                // Fork itself checks for an aliased slot. Defer only those
                // replacements until the join, avoiding a serial table walk.
                var replacements=new List<(int Index,TradeRow Row)>[blocks];
                var pools=copy.stripes??=new FillBuffers[8];
                pools[0]=copy.buffers;
                System.Threading.Tasks.Parallel.For(0,blocks,block=>
                {
                    var pool=pools[block]??=new FillBuffers();
                    int end=reused*(block+1)/blocks;
                    for(int i=reused*block/blocks;i<end;i++)
                    {
                        var retired=copy[i];
                        var updated=this[i].Fork(retired,pool);
                        if(!ReferenceEquals(updated,retired))
                            (replacements[block]??=new List<(int,TradeRow)>()).Add((i,updated));
                    }
                });
                foreach(var batch in replacements)
                    if(batch!=null)foreach(var item in batch)copy[item.Index]=item.Row;
            }
            else for(int i=0;i<reused;i++)copy[i]=this[i].Fork(copy[i],copy.buffers);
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
            r.Landed=c.Landed;
            r.SetQuote(c);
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

        internal static double Open(JToken b) => Scalar.OptionalFlag(b["closed"]) == true || Scalar.OptionalFlag(b["mothballed"]) == true ?
            0 : Math.Max(0, Scalar.Real(b["capacity"]) - Math.Max(0, Scalar.OptionalReal(b["moth"]) ?? 0));

        // A campaign appends new buildings and closes retired ones in place.
        // Index identities only. Re-read operating levels and methods each pass.
        internal sealed class TransportBuildings
        {
            internal readonly JArray Source;
            internal readonly int Count;
            internal readonly List<(int State,JObject Building)> Ports=new(),Railways=new();
            internal readonly List<int> PortRows=new(),RailRows=new();   // building index of each
            internal readonly List<JObject> Shipping=new();
            static readonly System.Runtime.CompilerServices.ConditionalWeakTable<GameTables,HashSet<string>> shippingTypes=new();

            static HashSet<string> ShippingTypes(GameTables t)
            {
                var types=new HashSet<string>();
                var recipes=Recipes.Shared(t);
                int shipping=recipes.ServiceIndex("shipping");
                if(shipping<0)return types;
                // A building can switch methods without invalidating the index.
                foreach(var recipe in recipes.All)
                    foreach(var output in recipe.Outputs)
                        if(output.IsService && output.Index==shipping)
                        {
                            types.Add(recipe.Type);
                            break;
                        }
                return types;
            }

            internal TransportBuildings(JArray rows,GameTables t)
            {
                Source=rows;
                Count=rows.Count;
                var types=shippingTypes.GetValue(t,tables=>ShippingTypes(tables));
                int row=-1;
                foreach(JObject b in rows)
                {
                    row++;
                    string type=BuildingMetrics.KindOf(b);
                    if(type=="port"){Ports.Add((BuildingMetrics.StateOf(b),b));PortRows.Add(row);}
                    else if(type=="railway"){Railways.Add((BuildingMetrics.StateOf(b),b));RailRows.Add(row);}
                    if(types.Contains(type))Shipping.Add(b);
                }
            }
        }

        internal static TransportBuildings Transport(NativeWorld w)
        {
            var rows=(JArray)w.State["buildings"];
            var index=w.TransportIndex;
            if(index!=null && index.Source==rows && index.Count==rows.Count)return index;
            index=new TransportBuildings(rows,NativeData.Tables(w.Data));
            if(w.LiveAccounts)w.TransportIndex=index;
            return index;
        }

        public static double[] Ports(NativeWorld w)
        {
            var levels = new double[Scalar.Integer(w.State["dims"]["nStates"])];
            foreach (var port in Transport(w).Ports) levels[port.State] += Open(port.Building);
            return levels;
        }

        // Power bloc principles add a tenth each to what railways carry.
        internal static double[] RailBonus(NativeWorld w,int nations)
        {
            var bonus=new double[nations];
            var diplo=w.State["diplo"] as JObject;
            if(!(diplo?["blocs"] is JArray blocs) || diplo["union"]==null)return bonus;
            var union=Values<sbyte>(w,diplo["union"]);
            if(union==null)return bonus;
            for(int n=0;n<nations;n++)
            {
                if(union[n]<0)continue;
                JToken active=null;
                foreach(var b in blocs)if(Scalar.Integer(b["leader"])==union[n]){active=b;break;}
                if(!(active?["principles"] is JObject principles))continue;
                foreach(var group in new[]{"internal_trade","market_unification","transport"})
                    if(Scalar.OptionalInteger(principles[group])>0)bonus[n]+=.1;
            }
            return bonus;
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

            var infra = RailBonus(w,book.TradeAdvantage.Length);
            if (diplo?["blocs"] is JArray blocs && book.Union != null)
                for (int n = 0; n < infra.Length; n++)
                {
                    if (book.Union[n] < 0) continue;
                    var active = blocs.FirstOrDefault(b => Scalar.Integer(b["leader"]) == book.Union[n]);
                    if (!(active?["principles"] is JObject principles)) continue;
                    if (Scalar.OptionalInteger(principles["external_trade"]) > 0) book.TradeAdvantage[n] = .25;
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
