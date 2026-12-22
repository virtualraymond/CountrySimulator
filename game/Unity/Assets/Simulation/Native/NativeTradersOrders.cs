using System;
using System.Collections.Generic;
using Ledger.Simulation.Markets;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeTraders
    {
        // Stable through goods clearing. The next transaction gets a fresh scratch object.
        internal sealed class Orders
        {
            public readonly Dictionary<int, double> Plan = new Dictionary<int, double>();
            public readonly int[] FirstRoute,NextRoute;
            public readonly NativeWorld.TradeColumn Held, Inflow, Landed, Sold;
            internal readonly int[] FirstSeller;
            internal (int Key,int Next)[] Sellers;
            internal double[] Prices,Worth;
            public readonly int Stride, Goods;
            public Orders(NativeWorld w)
            {
                int width = Width(w), area = Area(w);
                var trade = w.State["trade"];
                Goods = width;
                Stride = area;
                Held = w.TradeValues(trade["held"]);
                Inflow = w.TradeValues(trade["inAvg"]);
                Landed = w.TradeValues(trade["landed"]);
                Sold = w.TradeValues(trade["soldAvg"]);
                // Only the order within a market matters. Merge sparse sources
                // into short sorted chains, without sorting the whole world.
                FirstSeller = new int[area];
                Sellers = new (int,int)[256];
                int count=0;
                void Include(int key)
                {
                    int cell=key%area, previous=0, next=FirstSeller[cell];
                    while(next!=0 && Sellers[next].Key<key)
                    {
                        previous=next;
                        next=Sellers[next].Next;
                    }
                    if(next!=0 && Sellers[next].Key==key)return;
                    if(++count==Sellers.Length)Array.Resize(ref Sellers,count*2);
                    Sellers[count]=(key,next);
                    if(previous==0)FirstSeller[cell]=count;
                    else Sellers[previous].Next=count;
                }
                if(Held.ZeroDefault && (Inflow==null || Inflow.ZeroDefault && Landed.ZeroDefault))
                {
                    foreach(int k in Held.Keys)if(Held[k]>0)Include(k);
                    if(Inflow!=null)
                    {
                        foreach(int k in Inflow.Keys)if(Inflow[k]!=0)Include(k);
                        foreach(int k in Landed.Keys)if(Landed[k]>0)Include(k);
                    }
                }
                else
                {
                    for(int k=Held.Length-1;k>=0;k--)
                        if(Held[k]>0 || Inflow!=null && (Inflow[k]!=0 || Landed[k]>0))Include(k);
                }
                var routes=TradeRows.Get(w);
                FirstRoute=new int[area];
                NextRoute=new int[routes.Count];
                foreach (var route in routes)
                {
                    int dst = route.Dst, good = route.Good;
                    if (dst >= 0 && route.Avg > 0)
                    {
                        int key = route.Nation * area + dst * width + good;
                        Plan.TryGetValue(key, out double amount);
                        Plan[key] = amount + route.Avg.Value;
                    }
                }
                // Prepend in reverse so equal bids settle in route order.
                // Zero marks an empty cell. Other entries are row index + 1.
                for(int i=routes.Count-1;i>=0;i--)
                {
                    var route=routes[i];
                    // Orders are final here. Most routes buy nothing this week.
                    if(route.Src<0 || !(route.Order>0))continue;
                    int cell=route.Src*width+route.Good;
                    NextRoute[i]=FirstRoute[cell];
                    FirstRoute[cell]=i+1;
                }
                if (Inflow != null && Sold != null)
                    foreach (int k in Plan.Keys)
                    {
                        if (Sold[k] >= 0) continue;
                        Include(k);
                    }
            }
        }

        internal static Orders OrdersFor(NativeWorld w,JObject scratch)
        {
            var orders=scratch.Annotation<Orders>();
            if (orders==null) scratch.AddAnnotation(orders=new Orders(w) { Worth=scratch.Annotation<TradeModel.Values>()?.Worth });
            return orders;
        }

        public static void PostSells(NativeWorld w, JArray reasons, JObject scratch, OrderBook book)
            => PostSells(OrdersFor(w,scratch),book);

        internal static void PostSells(Orders orders,OrderBook book)
        {
            int first = orders.FirstSeller[book.State * orders.Goods + book.Item];
            if (first == 0) return;
            var sellers=orders.Sellers;
            var plan = orders.Plan;
            var held = orders.Held;
            var inflow = orders.Inflow;
            var landed = orders.Landed;
            var sold = orders.Sold;
            int area = orders.Stride;
            for(int i=first;i!=0;i=sellers[i].Next)
            {
                int k=sellers[i].Key;
                double normal = -1;
                if (inflow != null)
                {
                    plan.TryGetValue(k, out double scheduled);
                    double flow=inflow[k], arrived=landed[k];
                    double amount = Math.Max(flow, scheduled);
                    if (amount > 0) normal = amount;
                    if (arrived > 0 || flow > 0)
                    {
                        flow += (arrived - flow) / 13;
                        inflow[k]=flow;
                        landed[k] = 0;
                    }
                    if (flow < 1e-12) inflow[k] = 0;
                }
                double sales = normal;
                if (sold != null)
                {
                    double average=sold[k];
                    if (!(average >= 0) && normal >= 0) sold[k] = average = normal;
                    if (average >= 0) sales = average;
                }
                double stock=held[k];
                if (stock > 0) book.AddSell(Holder.Trader, k / area, stock, -3, sales, 0, 0, normal);
            }
        }

        internal static void NoteSold(Orders orders, int id, int state, int good, double got)
        {
            var sold = orders.Sold;
            if (sold == null) return;
            int k = id * orders.Stride + state * orders.Goods + good;
            sold[k] = sold[k] >= 0 ? sold[k] + (got - sold[k]) / 13 : got;
        }

        public static void NoteSold(NativeWorld w, int id, int state, int good, double got)
        {
            var sold = w.TradeValues(w.State["trade"]["soldAvg"]);
            if (sold == null) return;
            int k = id * Area(w) + state * Width(w) + good;
            sold[k] = sold[k] >= 0 ? sold[k] + (got - sold[k]) / 13 : got;
        }

        internal static void TakeHeld(Orders orders, double[] stock, int id, int state, int good, double qty)
        {
            if (!(qty > 0)) return;
            int i = state * orders.Goods + good, j = id * orders.Stride + i;
            var held = orders.Held;
            double left = held[j] - qty;
            if (left < -1e-9 * Math.Max(1, qty)) throw new InvalidOperationException("Trader stock underflow");
            held[j] = Math.Max(0, left);
            stock[i] -= qty;
        }

        public static void TakeHeld(NativeWorld w, int id, int state, int good, double qty)
        {
            if (!(qty > 0)) return;
            int i = state * Width(w) + good, j = id * Area(w) + i;
            var held = w.TradeValues(w.State["trade"]["held"]);
            double left = held[j] - qty;
            if (left < -1e-9 * Math.Max(1, qty)) throw new InvalidOperationException("Trader stock underflow");
            held[j] = Math.Max(0, left);
            Values(w, w.State["stocks"]["qty"])[i] -= qty;
        }

        static double Destination(NativeWorld w, Orders orders, int dst, int g)
        {
            if (dst >= 0)
            {
                if(orders.Worth!=null)return orders.Worth[dst*orders.Goods+g];
                // Read the live price at posting time, even for repeated destinations.
                var prices=orders.Prices;
                if(prices==null)
                {
                    prices=Values(w,w.State["markets"]["pe"]);
                    if(w.LiveAccounts)orders.Prices=prices;
                }
                return prices[dst*orders.Goods+g];
            }
            int region = -1 - dst, i = region * orders.Goods + g;
            var continent = w.State["continent"];
            if (!(continent["overseas"] is JObject o) || w.Column<sbyte>(o["side"])[i] != 1) return 0;
            var bullion = continent["bullion"] as JObject;
            double initial = Scalar.OptionalReal(bullion?["goldStock0"]) ?? 0, current = Scalar.OptionalReal(bullion?["goldStock"]) ?? 0;
            double normal = Values(w, o["normalPurse"])[region] * (initial > 0 && current > 0 ? current / initial : 1);
            if (normal > 0 && Values(w, o["purse"])[region] / normal < .2) return 0;
            return Values(w, o["price"])[i];
        }

        public static void PostBuys(NativeWorld w, JArray reasons, JObject scratch, OrderBook book)
            => PostBuys(w,OrdersFor(w,scratch),book);

        internal static void PostBuys(NativeWorld w,Orders orders,OrderBook book)
        {
            int first=orders.FirstRoute[book.State*orders.Goods+book.Item];
            if(first==0)return;
            var routes=TradeRows.Get(w);
            for(int i=first-1;i>=0;i=orders.NextRoute[i]-1)
            {
                var r=routes[i];
                if (!(r.Order > 0)) continue;
                double conv = r.Conv > 0 ? r.Conv : 1.03;
                double bid = (Destination(w, orders, r.Dst, book.Item) - (r.Landed - conv * r.SrcPrice)) / conv;
                if (bid > 0) book.AddBuy(Holder.Trader, r.Nation, r.Order, bid, BuyerClass.Trader, tag: i);
            }
        }

        // One list per state/service. Posting and settlement share the same
        // integer tags in insertion order, including negative pooled tags.
        internal sealed class FreightOrders : ITiedServiceOrders
        {
            internal List<(int Route,int Tag,double Share,double Units)>[] Cells;
            internal int Width, Blocks;
            internal double[] Ranks;
            // Cargo by freight market that found no room this week.
            internal double[] Unserved;
            double Unbooked(int key) => Unserved!=null && key<Unserved.Length ? Unserved[key] : 0;
            internal void Reset(int count,int routes,int blocks=1)
            {
                Width=count;
                Blocks=blocks;
                count*=blocks;
                if(Cells==null || Cells.Length!=count)Cells=new List<(int,int,double,double)>[count];
                else foreach(var list in Cells)list?.Clear();
                Pools.Clear();
                if(Seeds==null || Seeds.Length<routes)Seeds=new double[Math.Max(routes,(Seeds?.Length??0)*2)];
                else if(Seeds.Length>routes)Array.Clear(Seeds,routes,Seeds.Length-routes);
            }
            // A parallel booking block owns a contiguous route range. After
            // goods settlement its paid quantities and nations are fixed, but
            // the service price must still be read at the original posting site.
            internal struct Ready
            {
                internal (int Nation,int Tag,double Quantity)[] Rows;
                internal int Count;
            }
            internal Ready[] Prepared;
            (int Count,double Total)[] totals;
            internal Ready[] PrepareServices(NativeWorld w)
            {
                // Network pooling groups across routes and keeps its own path.
                if(!w.LiveAccounts || Blocks<=1 && Scalar.OptionalFlag(w.State["trade"]["network"])==true)return null;
                var routes=TradeRows.Get(w);
                if(Prepared==null || Prepared.Length!=Cells.Length)Prepared=new Ready[Cells.Length];
                if(totals==null || totals.Length!=Width)totals=new (int,double)[Width];
                // Each worker owns whole service markets. Visit the original
                // contiguous route blocks in order, never sum block subtotals.
                if(Blocks<=1)Prepare(0);
                else System.Threading.Tasks.Parallel.For(0,Blocks,Prepare);
                return Prepared;
                void Prepare(int worker)
                {
                    int end=(worker+1)*Width/Blocks;
                    for(int key=worker*Width/Blocks;key<end;key++)
                    {
                        int count=0;
                        double total=0;
                        for(int i=key;i<Cells.Length;i+=Width)
                        {
                            ref var dst=ref Prepared[i];
                            dst.Count=0;
                            var items=Cells[i];
                            if(items==null || items.Count==0)continue;
                            if(dst.Rows==null || dst.Rows.Length<items.Count)
                                dst.Rows=new (int,int,double)[items.Capacity];
                            foreach(var order in items)
                            {
                                var r=routes[order.Route];
                                double qty=FreightBasis(r)*order.Share*order.Units;
                                if(!(qty>0))continue;
                                dst.Rows[dst.Count++]=(r.Nation,order.Tag,qty);
                                total+=qty;
                            }
                            count+=dst.Count;
                        }
                        totals[key]=(count,total);
                    }
                }
            }

            // Cleared and settled serially before advancing to another cell.
            // A trader has the same priority as every other trader at this
            // bid under every law. No blocked-building rule applies.
            internal int CompactCell,CompactCount;
            // Fills by posting order when the best cargo goes first.
            internal double[] Fills;
            internal bool Filled;
            double[] keys; int[] queue,tied;
            internal bool TryCompact(NativeWorld w,OrderBook book,int key,double bid)
            {
                if((uint)key>=(uint)Width || book.SellCount>1 || !(bid>0 && bid<double.PositiveInfinity))return false;
                var orders=totals[key];
                if(orders.Count<8 || !(orders.Total<double.PositiveInfinity))return false;
                if(book.BuyCount!=0)
                {
                    if(book.SellCount!=0)return false;
                    CompactCell=key;
                    double total=AddTo(book.BuyTotal);
                    if(!(total<double.PositiveInfinity))return false;
                    double missing=Unbooked(key);
                    book.AppendUnservedFreight(total,orders.Total+missing,bid);
                    return true;
                }
                if(book.SellCount!=0)
                {
                    ref readonly var seller=ref book.Sellers[0];
                    if(w.ClearingCash==null || seller.Type!=Holder.Building ||
                        !(seller.Quantity<double.PositiveInfinity) ||
                        BuildingMetrics.StateOf(w.State["buildings"][seller.Id])!=book.State)return false;
                }
                CompactCell=key;
                CompactCount=orders.Count;
                Filled=false;
                book.AddBuy(Holder.Trader,-1,orders.Total,bid,BuyerClass.Trader);
                book.AddUnbooked(Unbooked(key),bid);
                return true;
            }

            public double AddTo(double prefix)
            {
                double missing=Unbooked(CompactCell);
                if(prefix==0)return totals[CompactCell].Total+missing;
                for(int i=CompactCell;i<Prepared.Length;i+=Width)
                {
                    ref readonly var cell=ref Prepared[i];
                    for(int j=0;j<cell.Count;j++)prefix+=cell.Rows[j].Quantity;
                }
                return prefix+missing;
            }

            (double Got,double Min,double Max) ITiedServiceOrders.Allocate(double supply,double demand)
            {
                return BestFirst(supply);
            }

            // Highest earnings per unit of freight cost first. Equal earnings
            // share what is left. Scarce freight moves few cargoes, so take
            // them from a heap instead of sorting the whole queue.
            (double Got,double Min,double Max) BestFirst(double supply)
            {
                int n=CompactCount,index=0;
                if(Fills==null || Fills.Length<n){Fills=new double[n*2];keys=new double[n*2];queue=new int[n*2];tied=new int[n*2];}
                for(int i=CompactCell;i<Prepared.Length;i+=Width)
                {
                    ref readonly var cell=ref Prepared[i];
                    for(int j=0;j<cell.Count;j++)
                    {
                        keys[index]=Ranks[cell.Rows[j].Tag/64];
                        Fills[index]=cell.Rows[j].Quantity;
                        queue[index]=index++;
                    }
                }
                for(int i=n/2-1;i>=0;i--)Sink(i,n);
                double left=supply,min=1,max=0;
                int size=n;
                while(size>0 && left>0)
                {
                    double rank=keys[queue[0]],total=0;
                    int count=0;
                    while(size>0 && keys[queue[0]]==rank)
                    {
                        int top=queue[0];
                        tied[count++]=top;
                        queue[0]=queue[--size]; Sink(0,size);
                    }
                    // Posting order, exactly like the ordinary queue.
                    if(count>1)Array.Sort(tied,0,count);
                    for(int k=0;k<count;k++)total+=Fills[tied[k]];
                    bool full=total<=left;
                    double share=full ? 1 : left/total,given=0;
                    for(int k=0;k<count;k++)
                    {
                        // The last of an equal group takes the rounding residue.
                        ref double fill=ref Fills[tied[k]];
                        fill=full ? fill : k==count-1 ? Math.Min(fill,Math.Max(0,left-given)) : fill*share;
                        given+=fill;
                    }
                    min=Math.Min(min,share); max=Math.Max(max,share);
                    left=total<=left ? left-total : 0;
                }
                if(size>0)min=0;
                for(int k=0;k<size;k++)Fills[queue[k]]=0;
                double sum=0;
                for(int k=0;k<n;k++)sum+=Fills[k];
                Filled=true;
                return (sum,min,max);
            }

            void Sink(int at,int size)
            {
                int item=queue[at]; double key=keys[item];
                while(true)
                {
                    int child=2*at+1;
                    if(child>=size)break;
                    if(child+1<size && keys[queue[child+1]]>keys[queue[child]])child++;
                    if(!(keys[queue[child]]>key))break;
                    queue[at]=queue[child]; at=child;
                }
                queue[at]=item;
            }

            internal void PostUnbooked(OrderBook book,int key,double bid) => book.AddUnbooked(Unbooked(key),bid);

            internal void PostPrepared(OrderBook book,Ready[] data,double[] prices,int key)
            {
                if((uint)key>=(uint)Width)return;
                double bid=prices[key]*1.75;
                for(int i=key;i<data.Length;i+=Width)
                {
                    ref readonly var cell=ref data[i];
                    for(int j=0;j<cell.Count;j++)
                    {
                        ref readonly var row=ref cell.Rows[j];
                        int at=book.AddBuy(Holder.Trader,row.Nation,row.Quantity,bid,BuyerClass.Trader,tag:row.Tag);
                        book.Rank(at,Ranks[row.Tag/64]);
                    }
                }
                book.AddUnbooked(Unbooked(key),bid);
            }

            // During service clearing no consumer reads the leg fills.
            // Keep all payments and spending serial. Only the independent
            // route writes can wait for the barrier before dispatch.
            internal Receipts Batch;
            internal IDisposable BeginReceipts(NativeWorld w)
            {
                var routes=TradeRows.Get(w);
                if(!routes.OwnsFills || routes.Count<4096)return null;
                Batch??=new Receipts();
                Batch.Begin(routes);
                return Batch;
            }

            internal sealed class Receipts : IDisposable
            {
                // Each stripe owns whole groups of 256 routes. A duplicate
                // tag always lands on the same stripe, in posting order.
                struct Stripe
                {
                    internal (int Tag,double Fill)[] Rows;
                    internal int Count;
                }
                readonly Stripe[] stripes=new Stripe[16];
                internal TradeRows Routes { get; private set; }
                internal void Begin(TradeRows routes)
                {
                    if(Routes!=null)throw new InvalidOperationException("Nested service settlement");
                    Routes=routes;
                }
                internal void Add(int tag,double fill)
                {
                    ref var stripe=ref stripes[(tag>>14)&15];
                    if(stripe.Rows==null)stripe.Rows=new (int,double)[256];
                    else if(stripe.Count==stripe.Rows.Length)Array.Resize(ref stripe.Rows,stripe.Count*2);
                    stripe.Rows[stripe.Count++]=(tag,fill);
                }
                void Publish(int lane)
                {
                    var stripe=stripes[lane];
                    var routes=Routes;
                    for(int i=0;i<stripe.Count;i++)
                    {
                        ref readonly var item=ref stripe.Rows[i];
                        int slot=item.Tag&63;
                        var row=routes[item.Tag>>6];
                        var values=slot>=32 ? row.FillRail2 : slot>=16 ? row.FillRoad : row.Fill;
                        values[slot&15]=item.Fill;
                    }
                }
                public void Dispose()
                {
                    try { System.Threading.Tasks.Parallel.For(0,stripes.Length,Publish); }
                    finally
                    {
                        Routes=null;
                        // The reusable rows contain only numbers.
                        for(int i=0;i<stripes.Length;i++)stripes[i].Count=0;
                    }
                }
            }

            public readonly List<List<int>> Pools=new();
            public double[] Seeds;
            public void Add(int key,int route,int tag,double share,double units)
            {
                var list=Cells[key]??=new List<(int,int,double,double)>();
                list.Add((route,tag,share,units));
            }
        }

        sealed class Group
        {
            public int Nation;
            public int First;
            public List<int> Tags;
            public double Quantity;
        }

        static int? At(int[] a,int i) => a!=null && (uint)i<(uint)a.Length ? a[i] : (int?)null;

        public static void PostFreightBuys(NativeWorld w, JArray reasons, JObject scratch, OrderBook book, int s, int k)
        {
            var prices = Values(w, w.State["services"]["price"]);
            int key = s * (prices.Length / Scalar.Integer(w.State["dims"]["nStates"])) + k;
            PostFreightBuys(w,book,scratch.Annotation<FreightOrders>(),prices,key);
        }

        // Goods purchases can change the paid quantity after booking.
        static double FreightBasis(TradeRow r) => r.Src<0 ? r.Order : Math.Max(0,r.Waiting-r.Unpaid);

        internal static void PostFreightBuys(NativeWorld w,OrderBook book,FreightOrders freight,double[] prices,int key)
        {
            if(freight==null || (uint)key>=(uint)freight.Width)return;
            var list=freight.Cells[key];
            double bid = prices[key] * 1.75;
            // Each block owns a consecutive range of route IDs. Read blocks in
            // order so that bids, rounding, rationing and receipts stay identical.
            if(freight.Blocks==1 && (list==null || list.Count==0)){freight.PostUnbooked(book,key,bid);return;}
            if(freight.Blocks>1 || list.Count==1 || Scalar.OptionalFlag(w.State["trade"]["network"])!=true)
            {
                TradeRows routes=null;
                for(int i=key;i<freight.Cells.Length;i+=freight.Width)
                {
                    var batch=freight.Cells[i];
                    if(batch==null || batch.Count==0)continue;
                    routes??=TradeRows.Get(w);
                    foreach(var order in batch)
                    {
                        var r=routes[order.Route];
                        double qty=FreightBasis(r)*order.Share*order.Units;
                        if(!(qty>0))continue;
                        int at=book.AddBuy(Holder.Trader,r.Nation,qty,bid,BuyerClass.Trader,tag:order.Tag);
                        if(freight.Ranks!=null)book.Rank(at,freight.Ranks[order.Route]);
                    }
                }
                freight.PostUnbooked(book,key,bid);
                return;
            }
            var groups = new List<Group>();
            var activeRows=TradeRows.Get(w);
            var index = new Dictionary<(int, int?, int?, int?, double), Group>();
            foreach(var order in list)
            {
                var r = activeRows[order.Route];
                int tag = order.Tag, n = r.Nation;
                double qty = FreightBasis(r) * order.Share * order.Units;
                if (!(qty > 0)) continue;
                int slot = tag % 64, i = slot % 16;
                int? mode = slot >= 16 && slot < 32 ? 0 : At(r.Path.LegMode ?? r.Path.Modes, i);
                var groupKey = (n, mode, At(r.Path.Legs, mode == 5 ? i + 1 : i), At(r.Path.Dir, i), freight.Ranks?[order.Route] ?? 0);
                if (!index.TryGetValue(groupKey, out var group))
                {
                    index[groupKey] = group = new Group { Nation = n, First = tag };
                    groups.Add(group);
                }
                else (group.Tags??=new List<int> { group.First }).Add(tag);
                group.Quantity += qty;
            }
            foreach (var group in groups)
            {
                int tag = group.First;
                if (group.Tags!=null)
                {
                    var pools = freight.Pools;
                    pools.Add(group.Tags);
                    tag = -1 - pools.Count;
                }
                int at=book.AddBuy(Holder.Trader, group.Nation, group.Quantity, bid, BuyerClass.Trader, tag: tag);
                if(freight.Ranks!=null)book.Rank(at,freight.Ranks[group.First/64]);
            }
            freight.PostUnbooked(book,key,bid);
        }

        internal sealed class Purchases
        {
            internal readonly TradeRows Routes;
            internal readonly FreightOrders Freight;
            internal readonly int[] Nation;
            internal readonly double[] Par,Spent;
            internal double[] Stocks;
            internal int Width;
            internal Purchases(NativeWorld w,JObject scratch)
            {
                Routes=TradeRows.Get(w);
                Freight=scratch.Annotation<FreightOrders>();
                Nation=w.Column<int>(w.State["states"]["nation"]);
                Par=Values(w,w.State["nations"]["par"]);
                var spent=scratch["tradeSpent"]??=w.AddColumn(new double[Scalar.Integer(w.State["dims"]["nNations"])]);
                Spent=Values(w,spent);
            }
        }

        internal static Purchases PurchasesFor(NativeWorld w,JObject scratch)
        {
            var data=w.LiveAccounts?scratch.Annotation<Purchases>():null;
            if(data!=null)return data;
            data=new Purchases(w,scratch);
            if(w.LiveAccounts)scratch.AddAnnotation(data);
            return data;
        }

        public static void NoteBuy(NativeWorld w, JArray reasons, JObject scratch, int id, int tag, double qty,
            double units, double cost, bool service, int state)
        {
            using var routeScope = w.LiveAccounts ? null : TradeRows.Open(w);
            NoteBuy(w,scratch,PurchasesFor(w,scratch),id,tag,qty,units,cost,service,state);
        }

        internal static void NoteBuy(NativeWorld w,JObject scratch,Purchases data,int id,int tag,double qty,
            double units,double cost,bool service,int state)
        {
            if(service)
            {
                NoteService(scratch,data,id,tag,qty,units,cost,state);
                return;
            }
            var r = data.Routes[tag];
            state = r.Src;
            r.Bought = r.Bought + units;
            r.Waiting = r.Waiting + units;
            if(data.Stocks==null)
            {
                data.Stocks=Values(w,w.State["stocks"]["qty"]);
                data.Width=Width(w);
            }
            data.Stocks[state*data.Width+r.Good]+=units;
            NoteSpent(data,id,state,cost);
        }

        internal static void NoteService(JObject scratch,Purchases data,int id,int tag,double qty,
            double units,double cost,int state)
        {
            var routes=data.Routes;
            double fill = qty > 0 ? Math.Min(1, units / qty) : 1;
            if(tag>=0 && data.Freight?.Batch is FreightOrders.Receipts batch &&
                ReferenceEquals(batch.Routes,routes))
            {
                batch.Add(tag,fill);
                NoteSpent(data,id,state,cost);
                return;
            }
            void Apply(int t)
            {
                int slot = t % 64;
                var row = routes[t / 64];
                var values = slot>=32 ? row.FillRail2 : slot>=16 ? row.FillRoad : row.Fill;
                values[slot % 16]=fill;
            }
            if (tag < -1)
            {
                var tags = scratch.Annotation<FreightOrders>().Pools[-tag - 2];
                for (int j = 1; j < tags.Count; j++) Apply(tags[j]);
                tag = tags[0];
            }
            Apply(tag);
            NoteSpent(data,id,state,cost);
        }

        static void NoteSpent(Purchases data,int id,int state,double cost)
        {
            int from=data.Nation[state];
            data.Spent[id]+=cost*(from==id || data.Par==null ? 1 : data.Par[from]/data.Par[id]);
        }
    }
}
