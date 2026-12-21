using System;
using System.Collections.Generic;
using System.Linq;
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
            public readonly List<int>[] Sellers;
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
                Sellers = new List<int>[area];
                // Clearing only consumes this cell's stock. Keep zero-stock entries
                // with averages to decay or scheduled arrivals to initialise.
                IEnumerable<int> Active()
                {
                    if (!Held.ZeroDefault || Sold!=null && !Sold.Sparse || Inflow!=null && (!Inflow.ZeroDefault || !Landed.ZeroDefault))
                        return Enumerable.Range(0,Held.Length);
                    var indices=new HashSet<int>(Held.Keys);
                    if(Sold!=null)indices.UnionWith(Sold.Keys);
                    if (Inflow!=null) { indices.UnionWith(Inflow.Keys); indices.UnionWith(Landed.Keys); }
                    var sorted=new int[indices.Count];
                    indices.CopyTo(sorted);
                    Array.Sort(sorted);
                    return sorted;
                }
                foreach(int k in Active())
                {
                    if (!(Held[k]>0) && !(Sold?[k]>0) && (Inflow==null || (Inflow[k]==0 && !(Landed[k]>0)))) continue;
                    (Sellers[k % area] ??= new List<int>()).Add(k);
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
                    if(route.Src<0)continue;
                    int cell=route.Src*width+route.Good;
                    NextRoute[i]=FirstRoute[cell];
                    FirstRoute[cell]=i+1;
                }
                if (Inflow != null && Sold != null)
                    foreach (int k in Plan.Keys)
                    {
                        if (Sold[k] >= 0) continue;
                        var sellers = Sellers[k % area] ??= new List<int>();
                        int at = sellers.BinarySearch(k);
                        if (at < 0) sellers.Insert(~at, k);
                    }
            }
        }

        internal static Orders OrdersFor(NativeWorld w,JObject scratch)
        {
            var orders=scratch.Annotation<Orders>();
            if (orders==null) scratch.AddAnnotation(orders=new Orders(w));
            return orders;
        }

        public static void PostSells(NativeWorld w, JArray reasons, JObject scratch, OrderBook book)
            => PostSells(OrdersFor(w,scratch),book);

        internal static void PostSells(Orders orders,OrderBook book,bool commit=true)
            => SellersFor(orders,book,commit,true);

        internal static void CommitHistory(Orders orders,OrderBook book)
            => SellersFor(orders,book,true,false);

        static void SellersFor(Orders orders,OrderBook book,bool commit,bool post)
        {
            var sellers = orders.Sellers[book.State * orders.Goods + book.Item];
            if (sellers == null) return;
            var plan = orders.Plan;
            var held = orders.Held;
            var inflow = orders.Inflow;
            var landed = orders.Landed;
            var sold = orders.Sold;
            int area = orders.Stride;
            foreach (int k in sellers)
            {
                double normal = -1;
                if (inflow != null)
                {
                    plan.TryGetValue(k, out double scheduled);
                    double amount = Math.Max(inflow[k], scheduled);
                    if (amount > 0) normal = amount;
                    if (commit && (landed[k] > 0 || inflow[k] > 0))
                    {
                        inflow[k] += (landed[k] - inflow[k]) / 13;
                        landed[k] = 0;
                    }
                    if (commit && inflow[k] < 1e-12) inflow[k] = 0;
                }
                // Inflow describes throughput only. Even a large first receipt
                // cannot stand in for evidence of this owner's sales.
                double sales = SalesHistory(sold,k);
                // No shelf means RecordSales cannot see this owner. Decay
                // once on commit, including weeks after inflow reaches zero.
                if(commit && !(held[k]>0) && sales>0)UpdateSales(sold,k,0);
                if (post && held[k] > 0) book.AddSell(Holder.Trader, k / area, held[k], -3, sales, 0, 0, normal);
            }
        }

        internal static double SalesHistory(NativeWorld.TradeColumn sold,int k) =>
            sold!=null && sold[k]>=0 ? sold[k] : 0;

        public static void NoteSold(NativeWorld w, int id, int state, int good, double got)
        {
            var sold = w.TradeValues(w.State["trade"]["soldAvg"]);
            if (sold == null) return;
            int k = id * Area(w) + state * Width(w) + good;
            UpdateSales(sold,k,got);
        }

        internal static void UpdateSales(NativeWorld.TradeColumn sold,int k,double got)
        {
            sold[k] = sold[k] >= 0 ? sold[k] + (got - sold[k]) / 13 : got;
        }

        // Total acquisition cost in destination currency. A legacy shelf
        // without a recorded cost stays unknown (-1) until fully sold.
        internal static void AddStock(NativeWorld w,int index,double quantity,double unitCost)
        {
            var trade=w.State["trade"];
            var held=w.TradeValues(trade["held"]);
            if(trade["heldBasis"] is not JObject)
                trade["heldBasis"]=w.SparseDoubles(held.Length);
            var basis=w.TradeValues(trade["heldBasis"]);
            double prior=basis[index];
            basis[index]=unitCost<0 || prior<0 || (held[index]>0 && prior==0)
                ? -1 : prior+quantity*unitCost;
            held[index]+=quantity;
        }

        public static void TakeHeld(NativeWorld w, int id, int state, int good, double qty)
        {
            if (!(qty > 0)) return;
            int i = state * Width(w) + good, j = id * Area(w) + i;
            var held = w.TradeValues(w.State["trade"]["held"]);
            double left = held[j] - qty;
            if (left < -1e-9 * Math.Max(1, qty)) throw new InvalidOperationException("Trader stock underflow");
            var basis=w.TradeValues(w.State["trade"]["heldBasis"]);
            if(basis!=null)
            {
                if(left<=0)basis[j]=0;
                else if(basis[j]>0)basis[j]*=left/held[j];
            }
            held[j] = Math.Max(0, left);
            Values(w, w.State["stocks"]["qty"])[i] -= qty;
        }

        static double Destination(NativeWorld w, int dst, int g)
        {
            if (dst >= 0) return Values(w, w.State["markets"]["pe"])[dst * Width(w) + g];
            int region = -1 - dst, i = region * Width(w) + g;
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

        internal static void PostBuys(NativeWorld w,Orders orders,OrderBook book,bool full=false)
        {
            int first=orders.FirstRoute[book.State*orders.Goods+book.Item];
            if(first==0)return;
            var routes=TradeRows.Get(w);
            for(int i=first-1;i>=0;i=orders.NextRoute[i]-1)
            {
                var r=routes[i];
                if (!(r.Order > 0)) continue;
                double bid = RouteCosts.MaximumBid(Destination(w,r.Dst,book.Item),r.Landed,r.SrcPrice,r.Conv);
                if(r.OriginBid.HasValue) bid=Math.Min(bid,r.OriginBid.Value);
                double limit=!full && r.Booked.HasValue ? Math.Max(0,r.Booked.Value-Math.Max(0,r.Waiting-r.Unpaid)) : r.Order;
                if (bid > 0 && limit>0) book.AddBuy(Holder.Trader, r.Nation, Math.Min(r.Order,limit), bid, BuyerClass.Trader, tag: i);
            }
        }

        // One list per state/service. Posting and settlement share the same
        // integer tags in insertion order, including negative pooled tags.
        internal sealed class FreightOrders
        {
            internal List<(int Route,int Tag,double Share,double Units)>[] Cells;
            internal int Width, Blocks;
            internal NativeClearing.Bookings Reservations;
            internal bool BookedThisWeek;
            internal void Reset(int count,int routes,int blocks=1)
            {
                Width=count;
                Blocks=blocks;
                BookedThisWeek=false;
                count*=blocks;
                if(Cells==null || Cells.Length!=count)Cells=new List<(int,int,double,double)>[count];
                else foreach(var list in Cells)list?.Clear();
                Pools.Clear();
                if(Seeds==null || Seeds.Length<routes)Seeds=new double[Math.Max(routes,(Seeds?.Length??0)*2)];
                else if(Seeds.Length>routes)Array.Clear(Seeds,routes,Seeds.Length-routes);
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
        static double FreightBasis(TradeRow r) => r.Confirmed ?? Math.Min(r.Booked??double.PositiveInfinity,
            r.Src<0 ? r.Order : Math.Max(0,r.Waiting-r.Unpaid));

        internal static void PostFreightBuys(NativeWorld w,OrderBook book,FreightOrders freight,double[] prices,int key)
        {
            if(freight==null || (uint)key>=(uint)freight.Width)return;
            if(freight.BookedThisWeek && !(freight.Reservations.Grant[key]>0))return;
            var list=freight.Cells[key];
            double bid = prices[key] * 1.75;
            // Each block owns a consecutive range of route IDs. Read blocks in
            // order so that bids, rounding, rationing and receipts stay identical.
            if(freight.Blocks==1 && (list==null || list.Count==0))return;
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
                        if(qty>0)book.AddBuy(Holder.Trader,r.Nation,qty,bid,BuyerClass.Trader,tag:order.Tag);
                    }
                }
                return;
            }
            var groups = new List<Group>();
            var activeRows=TradeRows.Get(w);
            var index = new Dictionary<(int, int?, int?, int?), Group>();
            foreach(var order in list)
            {
                var r = activeRows[order.Route];
                int tag = order.Tag, n = r.Nation;
                double qty = FreightBasis(r) * order.Share * order.Units;
                if (!(qty > 0)) continue;
                int slot = tag % 64, i = slot % 16;
                int? mode = slot >= 16 && slot < 32 ? 0 : At(r.Path.LegMode ?? r.Path.Modes, i);
                var groupKey = (n, mode, At(r.Path.Legs, mode == 5 ? i + 1 : i), At(r.Path.Dir, i));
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
                book.AddBuy(Holder.Trader, group.Nation, group.Quantity, bid, BuyerClass.Trader, tag: tag);
            }
        }

        internal sealed class Purchases
        {
            internal readonly TradeRows Routes;
            internal readonly int[] Nation;
            internal readonly double[] Par,Spent;
            internal double[] Stocks;
            internal int Width;
            internal Purchases(NativeWorld w,JObject scratch)
            {
                Routes=TradeRows.Get(w);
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
            var routes=data.Routes;
            if (service)
            {
                double fill = qty > 0 ? Math.Min(1, units / qty) : 1;
                void Apply(int t)
                {
                    int slot = t % 64;
                    var row = routes[t / 64];
                    row.SetFill(slot,fill);
                }
                if (tag < -1)
                {
                    var tags = scratch.Annotation<FreightOrders>().Pools[-tag - 2];
                    for (int j = 1; j < tags.Count; j++) Apply(tags[j]);
                    tag = tags[0];
                }
                Apply(tag);
            }
            else
            {
                var r = routes[tag];
                state = r.Src;
                r.Bought = r.Bought + units;
                r.Waiting = r.Waiting + units;
                if(data.Stocks==null)
                {
                    data.Stocks=Values(w,w.State["stocks"]["qty"]);
                    data.Width=Width(w);
                }
                data.Stocks[state*data.Width+r.Good]+=units;
            }
            int from=data.Nation[state];
            data.Spent[id]+=cost*(from==id || data.Par==null ? 1 : data.Par[from]/data.Par[id]);
        }
    }
}
