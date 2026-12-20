using System;
using System.Collections.Generic;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    // Service orders may leave holes in a building's input list. Track
    // the logical length separately from storage so null slots survive export.
    internal sealed class InputFills
    {
        static readonly string[] Fields={"inFill","runFill"};
        double?[] values;
        int count;

        internal static void Enable(JToken building)
        {
            foreach(string field in Fields)
            {
                if(!(building[field] is JArray list) || list.Annotation<InputFills>()!=null)continue;
                var row=new InputFills { values=new double?[list.Count], count=list.Count };
                bool numeric=true;
                for(int i=0;i<list.Count;i++)
                {
                    var value=list[i];
                    if(value.Type==JTokenType.Null)continue;
                    if(value.Type!=JTokenType.Float && value.Type!=JTokenType.Integer){numeric=false;break;}
                    row.values[i]=Scalar.Real(value);
                }
                if(!numeric)continue;
                list.Clear();
                list.AddAnnotation(row);
            }
        }

        internal static void Fork(JToken source,JToken target)
        {
            foreach(string field in Fields)
            {
                if(!(target[field] is JArray marker))continue;
                var row=source[field]?.Annotation<InputFills>();
                var spare=marker.Annotation<InputFills>();
                if(row==null){if(spare!=null)marker.RemoveAnnotations<InputFills>();continue;}
                if(spare==null || ReferenceEquals(spare,row))
                {
                    marker.RemoveAnnotations<InputFills>();
                    marker.AddAnnotation(spare=new InputFills());
                }
                if(spare.values==null || spare.values.Length<row.count)spare.values=new double?[row.count];
                Array.Copy(row.values,spare.values,row.count);
                spare.count=row.count;
            }
        }

        internal static void Restore(JToken source,JObject target)
        {
            foreach(string field in Fields)
                if(source[field]?.Annotation<InputFills>() is InputFills row)target[field]=row.View();
        }
        internal JArray View()
        {
            var list=new JArray();
            for(int i=0;i<count;i++)list.Add(values[i].HasValue?new JValue(values[i].Value):JValue.CreateNull());
            return list;
        }
        internal static void Reset(JArray list)
        {
            var row=list.Annotation<InputFills>();
            if(row==null)list.Clear();
            else row.count=0;
        }
        internal static void Write(JToken b,string name,int index,double value)
        {
            if(!(b[name] is JArray list))
            {
                b[name]=list=new JArray();
                if(b.Annotation<BuildingMetrics>()!=null)list.AddAnnotation(new InputFills {values=Array.Empty<double?>()});
            }
            Write(list,index,value);
        }
        internal static void Write(JArray list,int index,double value)
        {
            var row=list.Annotation<InputFills>();
            if(row==null)
            {
                while(list.Count<=index)list.Add(JValue.CreateNull());
                NativeWorld.Put(list,index,value);
                return;
            }
            if(row.values.Length<=index)Array.Resize(ref row.values,Math.Max(index+1,row.values.Length*2));
            if(index>row.count)Array.Clear(row.values,row.count,index-row.count);
            row.count=Math.Max(index+1,row.count);
            row.values[index]=value;
        }
        internal static double Read(JArray list,int index,double fallback=1)
        {
            if(list==null || index<0)return fallback;
            var row=list.Annotation<InputFills>();
            if(row!=null)return index<row.count ? row.values[index]??fallback : fallback;
            return index<list.Count ? Scalar.OptionalReal(list[index])??fallback : fallback;
        }
        internal double Minimum(double minimum)
        {
            for(int i=0;i<count;i++)if(values[i]<minimum)minimum=values[i].Value;
            return minimum;
        }
    }

    // Employment counts change throughout the week. Only the campaign uses
    // packed rows. Standalone calculations can still pass ordinary arrays.
    internal sealed class Employment
    {
        readonly double[] counts;
        Employment(double[] data) { counts=data; }
        internal static double[] Data(JToken marker)=>marker?.Annotation<Employment>()?.counts;
        internal static void Enable(JToken building)
        {
            if(!(building["emp"] is JArray a) || Data(a)!=null)return;
            var numbers=new double[a.Count];
            for(int i=0;i<numbers.Length;i++)
            {
                if(a[i].Type!=JTokenType.Integer && a[i].Type!=JTokenType.Float)return;
                numbers[i]=Scalar.Real(a[i]);
            }
            a.Clear();
            a.AddAnnotation(new Employment(numbers));
        }
        internal static void Fork(JToken source,JToken target)
        {
            var data=Data(source["emp"]);
            var marker=target["emp"];
            if(data==null){marker?.RemoveAnnotations<Employment>();Enable(target);return;}
            var retired=Data(marker);
            if(retired!=null && retired.Length==data.Length && !ReferenceEquals(retired,data))
            {
                Array.Copy(data,retired,data.Length);
                return;
            }
            marker.RemoveAnnotations<Employment>();
            marker.AddAnnotation(new Employment((double[])data.Clone()));
        }
        internal static JArray View(JToken marker)=>Data(marker) is double[] data ? new JArray(data) : marker as JArray;
        internal static int Count(JToken marker)=>Data(marker)?.Length ?? (marker as JArray)?.Count ?? 0;
        internal static double At(JToken marker,int i)=>Data(marker) is double[] data ? data[i] : Scalar.Real(marker[i]);
        internal static double OrZero(JToken marker,int i)=>i<Count(marker)?At(marker,i):0;
        internal static void Put(JToken marker,int i,double value)
        {
            if(Data(marker) is double[] data)data[i]=value;
            else NativeWorld.Put(marker,i,value);
        }
        internal static double Sum(JToken marker)
        {
            double total=0;
            if(Data(marker) is double[] data){foreach(double x in data)total+=x;}
            else if(marker!=null)foreach(var x in marker)total+=Scalar.Real(x);
            return total;
        }
        internal static bool AnyPositive(JToken marker)
        {
            if(Data(marker) is double[] data){foreach(double x in data)if(x>0)return true;}
            else foreach(var x in marker)if(Scalar.Real(x)>0)return true;
            return false;
        }
    }

    // The simulation owns these counters. Keep the original field positions
    // for save projection and leave missing or nonnumeric legacy fields alone.
    internal sealed class BuildingMetrics : RecipeSlot
    {
        internal enum Field { Fired,Excess,Poached,Quit,From,Staff,Noted,Cap,Profit,Cover,Loss,Reserve,LossWeeks,Revenue,Cost,Sales,RunPlan,HireRate,InputFactor,IdleSales,HiredWeek,Vacancies,Floor,Run,StaffFill }
        static readonly string[] Names={"firedMonth","excessMonth","poachedMonth","quitMonth","poachFrom",
            "capStaff","runNoted","runCap","profitMonth","coverMonth","lossMonth","resNote","lossWeeks","revE","costE","sales","runPlan","hireRate","inFactor","idleSales","hiredWk","vacWk","floorWk","run","staffFill"};
        readonly double[] values;
        readonly int[] positions;
        int mask, nulls;

        // Location and building kind are fixed at construction. Owner and
        // production method deliberately remain live, since both can change.
        readonly int? state;
        readonly string kind;
        readonly bool plot;
        internal static int StateOf(JToken building) =>
            building.Annotation<BuildingMetrics>()?.state ?? Scalar.Integer(building["state"]);
        internal static string KindOf(JToken building) =>
            building.Annotation<BuildingMetrics>()?.kind ?? Scalar.Text(building["type"]);
        internal static bool Plot(JToken building) =>
            building.Annotation<BuildingMetrics>()?.plot ?? (Scalar.OptionalFlag(building["plot"])==true);

        BuildingMetrics(JObject b)
        {
            state=Scalar.OptionalInteger(b["state"]);
            kind=Scalar.Text(b["type"]);
            plot=Scalar.OptionalFlag(b["plot"])==true;
            values=new double[Names.Length];
            positions=new int[Names.Length];
            int pos=0;
            foreach(var prop in b.Properties())
            {
                int slot=Array.IndexOf(Names,prop.Name);
                bool absent=(slot==(int)Field.Sales || slot==(int)Field.Floor) && prop.Value.Type==JTokenType.Null;
                if(slot>=0 && (absent || prop.Value.Type==JTokenType.Float || prop.Value.Type==JTokenType.Integer))
                {
                    positions[slot]=pos;
                    if(absent)nulls|=1<<slot;
                    else values[slot]=Scalar.Real(prop.Value);
                    mask|=1<<slot;
                }
                pos++;
            }
            for(int i=0;i<Names.Length;i++)if(Has(i))b.Remove(Names[i]);
        }

        // The discarded opening envelope predates numeric packing. Match the
        // shape of the live rows before using those containers as spare space.
        internal static void PrepareSpare(JToken source,JObject spare)
        {
            var row=source.Annotation<BuildingMetrics>();
            if(row!=null)
                for(int i=0;i<Names.Length;i++)if(row.Has(i))spare.Remove(Names[i]);
            if(Employment.Data(source["emp"])!=null && spare["emp"] is JArray counts)counts.Clear();
        }

        BuildingMetrics(BuildingMetrics source)
        {
            CurrentRecipe=source.CurrentRecipe;
            state=source.state;
            kind=source.kind;
            plot=source.plot;
            values=(double[])source.values.Clone();
            mask=source.mask;
            nulls=source.nulls;
            positions=(int[])source.positions.Clone();
        }

        bool Has(int slot)=>(mask&(1<<slot))!=0;
        internal static void Enable(JToken rows)
        {
            if(rows is JArray buildings)
                foreach(JObject b in buildings)
                {
                    Employment.Enable(b);
                    InputFills.Enable(b);
                    NativeWorld.Shelf.Enable(b);
                    if(b.Annotation<BuildingMetrics>()==null)b.AddAnnotation(new BuildingMetrics(b));
                }
        }
        internal static void Fork(JToken source,JToken target)
        {
            var row=source.Annotation<BuildingMetrics>();
            var retired=target.Annotation<BuildingMetrics>();
            if(row!=null && retired!=null && !ReferenceEquals(row,retired) &&
                row.state==retired.state && row.kind==retired.kind && row.plot==retired.plot)
            {
                Array.Copy(row.positions,retired.positions,row.positions.Length);
                retired.CurrentRecipe=row.CurrentRecipe;
                retired.mask=row.mask;
                retired.nulls=row.nulls;
                Array.Copy(row.values,retired.values,row.values.Length);
                return;
            }
            target.RemoveAnnotations<BuildingMetrics>();
            target.AddAnnotation(row==null?new BuildingMetrics((JObject)target):new BuildingMetrics(row));
        }
        internal static double? Read(JToken b,Field key)
        {
            var row=b.Annotation<BuildingMetrics>();
            int index=(int)key;
            if(row==null || !row.Has(index))return Scalar.OptionalReal(b[Names[index]]);
            return (row.nulls&(1<<index))!=0?(double?)null:row.values[index];
        }
        internal static void Project(JToken b,JObject view,Field key)
        {
            var name=Names[(int)key];
            if(Read(b,key) is double number)view[name]=number;
            else if(b[name]!=null)view[name]=b[name];
        }
        internal static void PutCount(JToken b,Field key,int value)
        {
            var row=b.Annotation<BuildingMetrics>();
            int i=(int)key;
            if(row==null || (!row.Has(i) && b[Names[i]]!=null))b[Names[i]]=value;
            else Put(b,key,value);
        }
        internal static void Put(JToken b,Field key,double value)
        {
            var row=b.Annotation<BuildingMetrics>();
            int index=(int)key;
            if(row==null){ NativeWorld.Put(b,Names[index],value); return; }
            if(!row.Has(index))
            {
                // Preserve explicit nulls and extension fields in their original slots.
                if(b[Names[index]]!=null){ NativeWorld.Put(b,Names[index],value); return; }
                // Each world owns its offsets so a week can add multiple fields
                // without cloning the position array for every insertion.
                int position=((JObject)b).Count;
                for(int bits=row.mask;bits!=0;bits&=bits-1)position++;
                row.positions[index]=position;
                row.mask|=1<<index;
            }
            row.nulls&=~(1<<index);
            row.values[index]=value;
        }
        internal static void ClearFloor(JToken b)
        {
            var row=b.Annotation<BuildingMetrics>();
            int i=(int)Field.Floor;
            if(row==null || (!row.Has(i) && b[Names[i]]!=null)){ b[Names[i]]=null; return; }
            if(!row.Has(i))Put(b,Field.Floor,0);
            row.nulls|=1<<i;
        }
        internal static void Add(JToken b,Field key,double delta)=>Put(b,key,(Read(b,key)??0)+delta);
        internal static void Restore(JToken source,JObject target)
        {
            var row=source.Annotation<BuildingMetrics>();
            if(row==null)return;
            InputFills.Restore(source,target);
            target.RemoveAnnotations<BuildingMetrics>();
            var next=target.First;
            int left=row.mask,index=0;
            while(left!=0)
            {
                int slot=-1;
                for(int i=0;i<Names.Length;i++)
                    if((left&(1<<i))!=0 && (slot<0 || row.positions[i]<row.positions[slot]))slot=i;
                var property=(row.nulls&(1<<slot))!=0 ? new JProperty(Names[slot],JValue.CreateNull())
                    : slot==(int)Field.HiredWeek || slot==(int)Field.Vacancies
                    ? new JProperty(Names[slot],checked((int)row.values[slot]))
                    : new JProperty(Names[slot],row.values[slot]);
                while(next!=null && index<row.positions[slot]){next=next.Next;index++;}
                if(next==null)target.Add(property);
                else next.AddBeforeSelf(property);
                index++;
                left&=~(1<<slot);
            }
        }
    }

    // Unknown fields remain on the marker. Shortage indices are projected
    // with the numeric fields for imported saves and tools.
    internal sealed class WeeklyAccount
    {
        static readonly string[] Names={"made","sold","mainSold","revenue","wages","inputs","profit","madeVal","eaten","dividend","retained","svc","revDues","revFood","revFab","soldFab","madeF","subsist","spoiled"};
        internal enum Field { Made, Sold, MainSold, Revenue, Wages, Inputs, Profit, MadeVal, Eaten, Dividend, Retained, Svc, RevDues, RevFood, RevFab, SoldFab, MadeF, Subsist, Spoiled }
        const int Standard=12;
        readonly double[] amounts;
        readonly string[] order;
        // The producer owns the array and never mutates it after posting.
        // Replacing this reference leaves the published week's slots intact.
        int[] shortages;
        internal static void ShortInputs(JToken marker,int[] slots)
        {
            var row=marker.Annotation<WeeklyAccount>();
            if(row==null){marker["shortInputs"]=new JArray(slots);return;}
            row.shortages=slots;
            ((JObject)marker).Remove("shortInputs");
        }
        internal static bool MissingInput(JToken marker,int index)
        {
            var slots=marker?.Annotation<WeeklyAccount>()?.shortages;
            if(slots!=null)return Array.IndexOf(slots,index)>=0;
            if(marker?["shortInputs"] is JArray list)
                foreach(var value in list)if(Scalar.Integer(value)==index)return true;
            return false;
        }
        WeeklyAccount(JObject marker,bool plot)
        {
            amounts=new double[plot?Names.Length:Standard];
            var keys=new List<string>(marker.Count+4);
            foreach(var pair in marker.Properties())keys.Add(pair.Name);
            for(int i=0;i<amounts.Length;i++)
                if(!marker.Remove(Names[i]))keys.Add(Names[i]);
            order=keys.ToArray();
        }
        WeeklyAccount(WeeklyAccount source)
        {
            amounts=(double[])source.amounts.Clone();
            shortages=source.shortages;
            order=source.order;
        }

        internal static void Reset(JObject marker,bool plot)
        {
            var row=marker.Annotation<WeeklyAccount>();
            if(row==null)marker.AddAnnotation(new WeeklyAccount(marker,plot));
            else if(row.amounts.Length==(plot?Names.Length:Standard))Array.Clear(row.amounts,0,row.amounts.Length);
            else
            {
                Restore(marker);
                marker.AddAnnotation(new WeeklyAccount(marker,plot));
            }
        }
        internal static void ForkRow(JToken source,JToken target)
        {
            BuildingMetrics.Fork(source,target);
            NativeFirms.SoleOwner.Fork(source,target);
            NativeWorld.Shelf.Fork(source,target);
            Employment.Fork(source,target);
            InputFills.Fork(source,target);
            var row=source["acct"]?.Annotation<WeeklyAccount>();
            var marker=target["acct"];
            if(row==null){marker?.RemoveAnnotations<WeeklyAccount>();return;}
            var retired=marker.Annotation<WeeklyAccount>();
            if(retired!=null && !ReferenceEquals(row,retired) && ReferenceEquals(row.order,retired.order))
            {
                Array.Copy(row.amounts,retired.amounts,row.amounts.Length);
                retired.shortages=row.shortages;
                return;
            }
            marker.RemoveAnnotations<WeeklyAccount>();
            marker.AddAnnotation(new WeeklyAccount(row));
        }

        // A retired buffer receives the typed values along with its JSON
        // fields. A normal snapshot still needs to copy them after cloning.
        internal sealed class PreparedRows { }

        internal static void Fork(JToken source,JToken target)
        {
            if(!(source is JArray before) || !(target is JArray after))return;
            if(after.Annotation<PreparedRows>()!=null)
            {
                after.RemoveAnnotations<PreparedRows>();
                return;
            }
            int blocks=before.Count>=1024?Math.Min(6,Math.Max(1,Environment.ProcessorCount/2)):1;
            void CopyRows(int block)
            {
                int end=before.Count*(block+1)/blocks;
                for(int i=before.Count*block/blocks;i<end;i++)
                {
                    ForkRow(before[i],after[i]);
                }
            }
            if(blocks==1)CopyRows(0);
            else System.Threading.Tasks.Parallel.For(0,blocks,CopyRows);
        }
        internal static double? Optional(JToken marker,Field field)
        {
            if(marker==null)return null;
            var row=marker.Annotation<WeeklyAccount>();
            int slot=(int)field;
            if(row!=null && slot<row.amounts.Length)return row.amounts[slot];
            return Scalar.OptionalReal(marker[Names[slot]]);
        }
        internal static double Read(JToken marker,Field field)=>Optional(marker,field)??0;
        internal static void Put(JToken marker,Field field,double amount)
        {
            var row=marker.Annotation<WeeklyAccount>();
            int slot=(int)field;
            if(row!=null && slot<row.amounts.Length)row.amounts[slot]=amount;
            else NativeWorld.Put(marker,Names[slot],amount);
        }
        internal static void Add(JToken marker,Field field,double amount)
        {
            var row=marker.Annotation<WeeklyAccount>();
            int slot=(int)field;
            if(row!=null && slot<row.amounts.Length)row.amounts[slot]+=amount;
            else NativeWorld.Put(marker,Names[slot],(Scalar.OptionalReal(marker[Names[slot]])??0)+amount);
        }
        internal static JObject View(JToken marker)
        {
            var row=marker?.Annotation<WeeklyAccount>();
            if(row==null)return marker as JObject;
            var result=new JObject();
            foreach(string field in row.order)
            {
                int i=Array.IndexOf(Names,field);
                if((uint)i<(uint)row.amounts.Length)result[field]=row.amounts[i];
                else if(field=="shortInputs" && row.shortages!=null)result[field]=new JArray(row.shortages);
                else if(marker[field]!=null)result[field]=marker[field];
            }
            foreach(var pair in ((JObject)marker).Properties())
                if(result[pair.Name]==null)result[pair.Name]=pair.Value;
            if(row.shortages!=null && result["shortInputs"]==null)result["shortInputs"]=new JArray(row.shortages);
            return result;
        }
        internal static void Restore(JToken marker)
        {
            if(marker?.Annotation<WeeklyAccount>()==null)return;
            var values=View(marker);
            marker.RemoveAnnotations<WeeklyAccount>();
            ((JObject)marker).RemoveAll();
            foreach(var field in values.Properties())marker[field.Name]=field.Value;
        }
    }

    public sealed class ProductionPlan
    {
        public readonly struct Order
        {
            public readonly int Building, Slot;
            public readonly double Quantity;
            public Order(int building, int slot, double quantity)
            {
                Building = building;
                Slot = slot;
                Quantity = quantity;
            }
        }

        static readonly string[] Accounts = { "made", "sold", "mainSold", "revenue", "wages", "inputs",
            "profit", "madeVal", "eaten", "dividend", "retained", "svc" };
        static readonly string[] PlotAccounts = { "revDues", "revFood", "revFab", "soldFab", "madeF", "subsist", "spoiled" };
        readonly int goods, services;
        readonly GameTables tables;
        public readonly List<int>[] GoodSellers, ServiceSellers;
        public readonly List<Order>[] GoodBuyers, ServiceBuyers;
        public readonly int[] Plots;
        public readonly bool[] Rail;
        public readonly Recipe[] Methods;
        public readonly double[] Carting;
        (bool Emit,double Run,double Noted)[] reports;

        static List<T>[] Lists<T>(int count)
        {
            var slots = new List<T>[count];
            for (int i = 0; i < count; i++) slots[i] = new List<T>();
            return slots;
        }

        // Only the campaign's transaction workspace lends a previous plan.
        // Sparse cells retain capacity, while their orders are rebuilt in building order.
        static List<T>[] Reset<T>(List<T>[] rows,int count)
        {
            if(rows?.Length!=count)return new List<T>[count];
            foreach(var row in rows)row?.Clear();
            return rows;
        }

        public ProductionPlan(GameTables t, JObject state, Recipes recipes, bool sparseServices=false, double[] carting=null)
            : this(t,state,recipes,sparseServices,carting,null) {}

        internal ProductionPlan(GameTables t,JObject state,Recipes recipes,bool sparseServices,double[] carting,ProductionPlan previous)
        {
            tables = t;
            int states = t["states"].Count;
            goods = t["goods"].Count;
            services = recipes.ServiceCount;
            // Most state-good cells have no building orders. Preserve the
            // building traversal order and allocate only on the first post.
            GoodSellers = Reset(previous?.GoodSellers,states * goods);
            ServiceSellers = sparseServices ? Reset(previous?.ServiceSellers,states * services) : Lists<int>(states * services);
            GoodBuyers = Reset(previous?.GoodBuyers,states * goods);
            ServiceBuyers = sparseServices ? Reset(previous?.ServiceBuyers,states * services) : Lists<Order>(states * services);
            Rail = previous?.Rail.Length==states ? previous.Rail : new bool[states];
            if(previous!=null)Array.Clear(Rail,0,states);
            Plots = previous?.Plots.Length==states ? previous.Plots : new int[states];
            Array.Fill(Plots, -1);
            var buildings = (JArray)state["buildings"];
            Methods = previous?.Methods.Length==buildings.Count ? previous.Methods : new Recipe[buildings.Count];
            reports=previous?.reports;
            Carting = carting ?? new double[buildings.Count];
            if (Carting.Length != buildings.Count) throw new ArgumentException(nameof(carting));
            if (carting != null) Array.Clear(carting, 0, carting.Length);
            int cart = recipes.ServiceIndex("haulage"), rail = recipes.ServiceIndex("railfreight");
            string staple = (string)t.Find("needs", "staple_food")?["goods"]?.First?["good"] ?? "grain";
            int grain = t["goods"].IndexOf(staple);
            if (grain < 0) grain = t["goods"].IndexOf("grain");
            int fabric = t.Has("methods") ? t["goods"].IndexOf("fabric") : -1;
            for (int b = 0; b < buildings.Count; b++)
            {
                var building = (JObject)buildings[b];
                int s = BuildingMetrics.StateOf(building);
                var r = Methods[b] = recipes.ForBuilding(building);
                if ((bool?)building["plot"] == true)
                {
                    if (Plots[s] < 0) Plots[s] = b;
                    if (grain >= 0) (GoodSellers[s * goods + grain] ??= new List<int>()).Add(b);
                    if (fabric >= 0) (GoodSellers[s * goods + fabric] ??= new List<int>()).Add(b);
                    continue;
                }
                foreach (var o in r.Outputs)
                {
                    ((o.IsService ? ServiceSellers : GoodSellers)[Cell(s, o)] ??= new List<int>()).Add(b);
                    if (o.IsService && o.Index == rail && (double)building["capacity"] > 0) Rail[s] = true;
                }
                void Buy(Recipe.Flow input, int slot) =>
                    ((input.IsService ? ServiceBuyers : GoodBuyers)[Cell(s, input)] ??= new List<Order>())
                    .Add(new Order(b, slot, input.PerCapacity));
                for (int i = 0; i < r.Inputs.Length; i++) Buy(r.Inputs[i], i);
                for (int i = 0; i < r.Running.Length; i++) Buy(r.Running[i], -3 - i);
                if (cart >= 0) (ServiceBuyers[s * services + cart] ??= new List<Order>()).Add(new Order(b, -2, 0));
            }
        }

        int Cell(int state, Recipe.Flow flow) => state * (flow.IsService ? services : goods) + flow.Index;

        // Stage 1, after commands, flow reset and ledger opening. Return the
        // plan for labour, freight and clearing to share until the close.
        public static ProductionPlan Run(SaveEnvelope save, GameTables tables, Recipes recipes, JArray reasons)
        {
            var state = save.State;
            if ((int)state["week"] == 0) ServiceBases.Initialize(state, tables);
            Harvest.Run(save, tables, reasons);
            ResetAccounts(state);
            var result = new ProductionPlan(tables, state, recipes);
            result.Plan(state, reasons);
            return result;
        }

        // Reuse numeric slots across weeks. The same immutable boxed zero can
        // seed every account until the first posting replaces its value.
        static readonly object AccountZero=0d;
        static void ResetField(JToken account,string field)
        {
            if(account[field] is JValue value && (value.Type==JTokenType.Integer || value.Type==JTokenType.Float))
                value.Value=AccountZero;
            else account[field]=0d;
        }

        public static void ResetAccounts(JObject state)=>ResetAccounts(state,false);

        internal static void ResetAccounts(JObject state,bool live)
        {
            int week = (int)state["week"];
            foreach (JObject building in (JArray)state["buildings"]) ResetRow(building,week,live);
        }

        static void ResetRow(JObject building,int week,bool live)
        {
            if ((int?)building["retool"] > 0) building["retool"] = (int)building["retool"] - 1;
            if (building["ramp"] is JObject ramp && week >= (double)ramp["w0"] + (double)ramp["len"])
                building.Remove("ramp");
            if (building["runFill"] is JArray fill) InputFills.Reset(fill);
            var account = building["acct"];
            if(live && account is JObject marker)
            {
                WeeklyAccount.Reset(marker,BuildingMetrics.Plot(building));
                return;
            }
            foreach (string field in Accounts) ResetField(account,field);
            if ((bool?)building["plot"] == true)
                foreach (string field in PlotAccounts) ResetField(account,field);
        }

        public static double PlannedRun(JObject building, bool fiscal)
        {
            return PlannedRun(Scalar.OptionalFlag(building["mothballed"]) == true || Scalar.OptionalFlag(building["closed"]) == true,
                Scalar.OptionalFlag(building["plot"]) == true, Scalar.Real(building["capacity"]),
                fiscal ? BuildingMetrics.Read(building,BuildingMetrics.Field.Cap) ?? 1 : 1, Scalar.OptionalReal(building["moth"]) ?? 0);
        }

        public static double PlannedRun(bool closed, bool plot, double capacity, double cap, double moth)
        {
            if (closed) return 0;
            if (plot) return capacity > 0 ? 1 : 0;
            double run = Math.Min(1, Math.Max(0, cap));
            double idle = Math.Min(capacity, moth);
            return idle > 0 ? Math.Min(run, (capacity - idle) / capacity) : run;
        }

        public void Plan(JObject state,JArray reasons)=>Plan(state,reasons,false);

        internal void Plan(JObject state,JArray reasons,bool resetLive)
        {
            var buildings=(JArray)state["buildings"];
            bool fiscal=state["fiscal"] is JObject;
            int week=Scalar.Integer(state["week"]);
            // Reset and plan one independent row at a time. Queue only
            // changes large enough to report, preserving building order.
            if(reports?.Length!=Methods.Length)reports=new (bool,double,double)[Methods.Length];
            else Array.Clear(reports,0,reports.Length);
            var changes=reports;
            int blocks=resetLive && Methods.Length>=512?Math.Min(6,Math.Max(1,Environment.ProcessorCount/2)):1;
            void Prepare(int block)
            {
                int end=Methods.Length*(block+1)/blocks;
                for(int b=Methods.Length*block/blocks;b<end;b++)
                {
                    var building=(JObject)buildings[b];
                    if(resetLive)ResetRow(building,week,true);
                    bool plot=BuildingMetrics.Plot(building);
                    bool closed=Scalar.OptionalFlag(building["mothballed"])==true || Scalar.OptionalFlag(building["closed"])==true;
                    double run=PlannedRun(closed,plot,Scalar.Real(building["capacity"]),
                        fiscal?BuildingMetrics.Read(building,BuildingMetrics.Field.Cap)??1:1,Scalar.OptionalReal(building["moth"])??0);
                    BuildingMetrics.Put(building,BuildingMetrics.Field.Run,run);
                    if(plot || closed)continue;
                    double noted=BuildingMetrics.Read(building,BuildingMetrics.Field.Noted)??1;
                    if(Math.Abs(run-noted)<.05)continue;
                    changes[b]=(true,run,noted);
                }
            }
            if(blocks==1)Prepare(0);
            else System.Threading.Tasks.Parallel.For(0,blocks,Prepare);
            for(int b=0;b<changes.Length;b++)
            {
                if(!changes[b].Emit)continue;
                var building=(JObject)buildings[b];
                double run=changes[b].Run,noted=changes[b].Noted;
                var main = Methods[b].MainGood;
                string good = main == null ? null : (string)tables["goods"][main.Index]["id"];
                double held = good == null ? 0 : NativeWorld.Shelf.Read(building["held"],good) ?? 0;
                double sold = BuildingMetrics.Read(building,BuildingMetrics.Field.Sales) ?? 0;
                double weeks = held > 0 ? (sold > 0 ? held / sold : 1e9) : 0;
                new ReportEvent {
                    Kind="produce",Actor=(building["id"] as JValue)?.Value,Act=run<noted?"cut":"raise",Amount=run,
                    Target=good==null?null:"good",Item=good,A=weeks
                }.Emit(reasons,week);
                BuildingMetrics.Put(building,BuildingMetrics.Field.Noted,run);
            }
        }
    }
}
