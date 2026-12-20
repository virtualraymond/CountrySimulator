# NativeTradersOrders.cs (act)

- C# file: `Unity/Assets/Simulation/Native/NativeTradersOrders.cs`
- JavaScript reference: `core/trade/traders.js`
- Model: claude-opus-5-5 (high effort); 72450 tokens in, 27058 out, about $0.83
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## Changes

1. **PostBuys: destination price lookups hoisted** (hot-path restructuring). The original `Destination` did 2–4 `JObject` lookups, a `Values()` conversion and a `Width(w)` call for every route. A per-call `DestinationReader` struct now fetches each column at most once per book, and only the first time it is needed, in the original order. It uses the cached `orders.Goods` as the width. Nothing is allocated. Estimated 2–5× on `PostBuys` for books with several routes (unmeasured).
2. **PostFreightBuys pooled path** (allocations and data layout).
   - The `Dictionary<(int,int?,int?,int?),Group>` with nullable-tuple hashing is replaced by an `IEquatable` `GroupKey` struct with the same equality.
   - The dictionary and a group buffer of structs are reused from `FreightOrders`.
   - A tag list is only created when a second tag joins a group; the per-group `Group` and `List` allocations are gone. The pool list keeps the same contents.
   - `r.Path` is read once per order.
   - The non-pooled path is split out with an index loop.
   - Estimated 1.5–3× on pooled cells, with near-zero garbage (unmeasured).
3. **PostSells: repeated column reads removed** (hot-path restructuring). Each `TradeColumn` cell is read once, and locals carry values across the writes. All writes, and their order, are exactly as before. This roughly halves indexer calls, which may be dictionary probes on sparse columns. Index loop instead of the enumerator. Estimated 1.3–2× (unmeasured).
4. **Orders constructor** (allocations and data layout). Classification of the cells holding trader stock or trade history (the `Active()` helper in the original) now uses a direct `for` loop in the dense case, instead of an `IEnumerable<int>` over `Enumerable.Range` with interface dispatch per element. The sparse case uses one `List` plus sort plus dedupe instead of `HashSet`, `UnionWith`, `CopyTo` and `Array.Sort`; it gives the same ascending set of unique keys. LINQ is dropped. Estimated 1.2–2× on construction, which runs once per transaction (unmeasured).
5. **PostFreightBuys public wrapper and pool test** (short-circuit). It returns before the price and dims JSON lookups when there is no `FreightOrders` annotation. The `trade.network` lookup is skipped when a cell has only one order, because pooling needs more than one either way. Small gain, mostly on empty or single-order cells (unmeasured).
6. **NoteSold, TakeHeld, NoteBuy: left unchanged.** Their per-call JSON lookups can only be removed by having callers pass the cached `Orders` or columns, which means changing other files (see Risks).

## Risks

- **Change 3** assumes `TradeColumn` stores and returns `double` values unchanged. If a setter clamped or rounded, re-reading after a write could differ from the local copy. With the expected `double` storage the results are identical.
- **Change 1** assumes `Values()` and `Column()` return the same data when called twice within one `PostBuys` call. Nothing in the loop writes them, so this holds. They are deliberately not cached across books, because I can't tell whether they alias live arrays.
- **Change 5** only alters which exception is thrown in a malformed state (for example a missing `services.price`, `dims.nStates` or `trade` object when there are no freight orders or only one). Valid worlds produce the same results.
- **Needs other files:**
  - Passing `Orders` into `NoteSold`/`TakeHeld` from the settlement code would remove two to three JSON lookups per fill.
  - Caching `markets.pe` and the service prices in `Orders`/`FreightOrders` for the whole clearing stage is safe only if `Values()` returns live aliased arrays.
  - A dense `Plan` array is worthwhile only if nations × area is bounded.

## Optimised file

```csharp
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
            public readonly List<int>[] Sellers;
            public readonly List<int> Stocked=new List<int>();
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
                bool dense = !Held.ZeroDefault || Inflow!=null && (!Inflow.ZeroDefault || !Landed.ZeroDefault);
                if (dense)
                {
                    int length = Held.Length;
                    for (int k = 0; k < length; k++) Classify(k, area);
                }
                else
                {
                    // Same set as the union of the keys, visited in ascending order once each.
                    var keys = new List<int>(Held.Keys);
                    if (Inflow != null) { keys.AddRange(Inflow.Keys); keys.AddRange(Landed.Keys); }
                    keys.Sort();
                    int count = keys.Count;
                    for (int j = 0; j < count; j++)
                    {
                        int k = keys[j];
                        if (j > 0 && k == keys[j - 1]) continue;
                        Classify(k, area);
                    }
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

            void Classify(int k, int area)
            {
                if (Held[k] > 0) Stocked.Add(k);
                else if (Inflow == null || (Inflow[k] == 0 && !(Landed[k] > 0))) return;
                (Sellers[k % area] ??= new List<int>()).Add(k);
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

        internal static void PostSells(Orders orders,OrderBook book)
        {
            var sellers = orders.Sellers[book.State * orders.Goods + book.Item];
            if (sellers == null) return;
            var plan = orders.Plan;
            var held = orders.Held;
            var inflow = orders.Inflow;
            var landed = orders.Landed;
            var sold = orders.Sold;
            int area = orders.Stride;
            for (int j = 0; j < sellers.Count; j++)
            {
                int k = sellers[j];
                double normal = -1;
                if (inflow != null)
                {
                    plan.TryGetValue(k, out double scheduled);
                    double inK = inflow[k];
                    double amount = Math.Max(inK, scheduled);
                    if (amount > 0) normal = amount;
                    double landK = landed[k];
                    if (landK > 0 || inK > 0)
                    {
                        inK += (landK - inK) / 13;
                        inflow[k] = inK;
                        landed[k] = 0;
                    }
                    if (inK < 1e-12) inflow[k] = 0;
                }
                double sales = normal;
                if (sold != null)
                {
                    double s = sold[k];
                    if (!(s >= 0) && normal >= 0) { sold[k] = normal; s = normal; }
                    if (s >= 0) sales = s;
                }
                double h = held[k];
                if (h > 0) book.AddSell(Holder.Trader, k / area, h, -3, sales, 0, 0, normal);
            }
        }

        public static void NoteSold(NativeWorld w, int id, int state, int good, double got)
        {
            var sold = w.TradeValues(w.State["trade"]["soldAvg"]);
            if (sold == null) return;
            int k = id * Area(w) + state * Width(w) + good;
            sold[k] = sold[k] >= 0 ? sold[k] + (got - sold[k]) / 13 : got;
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

        // Same reads as Destination, each column fetched at most once per PostBuys call,
        // lazily and in the original order.
        struct DestinationReader
        {
            readonly NativeWorld w;
            readonly int width;
            double[] pe;
            bool overseasRead;
            JToken continent;
            JObject overseas;
            sbyte[] side;
            bool ratioRead;
            double ratio;
            double[] normalPurse, purse, price;

            public DestinationReader(NativeWorld w, int width)
            {
                this = default;
                this.w = w;
                this.width = width;
            }

            public double At(int dst, int g)
            {
                if (dst >= 0) return (pe ??= Values(w, w.State["markets"]["pe"]))[dst * width + g];
                int region = -1 - dst, i = region * width + g;
                if (!overseasRead)
                {
                    continent = w.State["continent"];
                    overseas = continent["overseas"] as JObject;
                    overseasRead = true;
                }
                var o = overseas;
                if (o == null) return 0;
                if ((side ??= w.Column<sbyte>(o["side"]))[i] != 1) return 0;
                if (!ratioRead)
                {
                    var bullion = continent["bullion"] as JObject;
                    double initial = Scalar.OptionalReal(bullion?["goldStock0"]) ?? 0, current = Scalar.OptionalReal(bullion?["goldStock"]) ?? 0;
                    ratio = initial > 0 && current > 0 ? current / initial : 1;
                    ratioRead = true;
                }
                double normal = (normalPurse ??= Values(w, o["normalPurse"]))[region] * ratio;
                if (normal > 0 && (purse ??= Values(w, o["purse"]))[region] / normal < .2) return 0;
                return (price ??= Values(w, o["price"]))[i];
            }
        }

        public static void PostBuys(NativeWorld w, JArray reasons, JObject scratch, OrderBook book)
            => PostBuys(w,OrdersFor(w,scratch),book);

        internal static void PostBuys(NativeWorld w,Orders orders,OrderBook book)
        {
            int first=orders.FirstRoute[book.State*orders.Goods+book.Item];
            if(first==0)return;
            var routes=TradeRows.Get(w);
            int item=book.Item;
            var dest=new DestinationReader(w,orders.Goods);
            for(int i=first-1;i>=0;i=orders.NextRoute[i]-1)
            {
                var r=routes[i];
                if (!(r.Order > 0)) continue;
                double conv = r.Conv > 0 ? r.Conv : 1.03;
                double bid = (dest.At(r.Dst, item) - (r.Landed - conv * r.SrcPrice)) / conv;
                if (bid > 0) book.AddBuy(Holder.Trader, r.Nation, r.Order, bid, BuyerClass.Trader, tag: i);
            }
        }

        // Pool key: the same equality as (int, int?, int?, int?) with nulls distinct from any value.
        internal readonly struct GroupKey : IEquatable<GroupKey>
        {
            readonly int nation, mode, leg, dir, flags;
            public GroupKey(int nation, bool hasMode, int mode, bool hasLeg, int leg, bool hasDir, int dir)
            {
                this.nation = nation;
                this.mode = hasMode ? mode : 0;
                this.leg = hasLeg ? leg : 0;
                this.dir = hasDir ? dir : 0;
                flags = (hasMode ? 1 : 0) | (hasLeg ? 2 : 0) | (hasDir ? 4 : 0);
            }
            public bool Equals(GroupKey o) =>
                nation == o.nation && mode == o.mode && leg == o.leg && dir == o.dir && flags == o.flags;
            public override bool Equals(object obj) => obj is GroupKey k && Equals(k);
            public override int GetHashCode()
            {
                unchecked
                {
                    int h = nation;
                    h = h * 397 ^ mode;
                    h = h * 397 ^ leg;
                    h = h * 397 ^ dir;
                    return h * 8 + flags;
                }
            }
        }

        internal struct GroupSlot
        {
            public int Nation;
            public double Quantity;
            public int First;
            public int Count;
            public List<int> Tags;   // created only when a second tag joins: then holds every tag in order
        }

        // One list per state/service. Posting and settlement share the same
        // integer tags in insertion order, including negative pooled tags.
        internal sealed class FreightOrders
        {
            internal List<(int Route,int Tag,double Share,double Units)>[] Cells;
            internal void Reset(int count,int routes)
            {
                if(Cells==null || Cells.Length!=count)Cells=new List<(int,int,double,double)>[count];
                else foreach(var list in Cells)list?.Clear();
                Pools.Clear();
                if(Seeds==null || Seeds.Length<routes)Seeds=new double[Math.Max(routes,(Seeds?.Length??0)*2)];
                else if(Seeds.Length>routes)Array.Clear(Seeds,routes,Seeds.Length-routes);
            }
            public readonly List<List<int>> Pools=new();
            public double[] Seeds;
            // Reused grouping buffers for PostFreightBuys (calls are sequential: pooled tags depend on order).
            internal readonly Dictionary<GroupKey,int> GroupIndex=new Dictionary<GroupKey,int>();
            internal GroupSlot[] GroupSlots=new GroupSlot[16];
            public void Add(int key,int route,int tag,double share,double units)
            {
                var list=Cells[key]??=new List<(int,int,double,double)>();
                list.Add((route,tag,share,units));
            }
        }

        sealed class Group
        {
            public int Nation;
            public readonly List<int> Tags = new List<int>();
            public double Quantity;
        }

        static int? At(int[] a,int i) => a!=null && (uint)i<(uint)a.Length ? a[i] : (int?)null;

        static bool TryAt(int[] a,int i,out int v)
        {
            if (a != null && (uint)i < (uint)a.Length) { v = a[i]; return true; }
            v = 0;
            return false;
        }

        public static void PostFreightBuys(NativeWorld w, JArray reasons, JObject scratch, OrderBook book, int s, int k)
        {
            var freight = scratch.Annotation<FreightOrders>();
            if (freight == null) return;
            var prices = Values(w, w.State["services"]["price"]);
            int key = s * (prices.Length / Scalar.Integer(w.State["dims"]["nStates"])) + k;
            PostFreightBuys(w,book,freight,prices,key);
        }

        internal static void PostFreightBuys(NativeWorld w,OrderBook book,FreightOrders freight,double[] prices,int key)
        {
            if(freight==null || (uint)key>=(uint)freight.Cells.Length)return;
            var list=freight.Cells[key];
            if(list==null || list.Count==0)return;
            double bid = prices[key] * 1.75;
            bool pool = list.Count > 1 && Scalar.OptionalFlag(w.State["trade"]["network"]) == true;
            var activeRows=TradeRows.Get(w);
            int count = list.Count;
            if (!pool)
            {
                for (int x = 0; x < count; x++)
                {
                    var order = list[x];
                    var r = activeRows[order.Route];
                    int tag = order.Tag, n = r.Nation;
                    double basis = r.Src < 0 ? r.Order : Math.Max(0, r.Waiting - (r.Unpaid));
                    double qty = basis * order.Share * order.Units;
                    if (!(qty > 0)) continue;
                    book.AddBuy(Holder.Trader, n, qty, bid, BuyerClass.Trader, tag: tag);
                }
                return;
            }
            var index = freight.GroupIndex;
            index.Clear();
            var slots = freight.GroupSlots;
            int groups = 0;
            for (int x = 0; x < count; x++)
            {
                var order = list[x];
                var r = activeRows[order.Route];
                int tag = order.Tag, n = r.Nation;
                double basis = r.Src < 0 ? r.Order : Math.Max(0, r.Waiting - (r.Unpaid));
                double qty = basis * order.Share * order.Units;
                if (!(qty > 0)) continue;
                int slot = tag % 64, i = slot % 16;
                var path = r.Path;
                int mode;
                bool hasMode;
                if (slot >= 16 && slot < 32) { mode = 0; hasMode = true; }
                else hasMode = TryAt(path.LegMode ?? path.Modes, i, out mode);
                bool hasLeg = TryAt(path.Legs, hasMode && mode == 5 ? i + 1 : i, out int leg);
                bool hasDir = TryAt(path.Dir, i, out int dir);
                var groupKey = new GroupKey(n, hasMode, mode, hasLeg, leg, hasDir, dir);
                if (!index.TryGetValue(groupKey, out int g))
                {
                    g = groups++;
                    index.Add(groupKey, g);
                    if (g == slots.Length)
                    {
                        Array.Resize(ref slots, g * 2);
                        freight.GroupSlots = slots;
                    }
                    slots[g] = new GroupSlot { Nation = n, Quantity = 0, First = tag, Count = 0, Tags = null };
                }
                ref var gs = ref slots[g];
                gs.Quantity += qty;
                if (gs.Count == 0) gs.First = tag;
                else if (gs.Count == 1) gs.Tags = new List<int> { gs.First, tag };
                else gs.Tags.Add(tag);
                gs.Count++;
            }
            var pools = freight.Pools;
            for (int g = 0; g < groups; g++)
            {
                ref var gs = ref slots[g];
                int tag = gs.First;
                if (gs.Tags != null)
                {
                    pools.Add(gs.Tags);
                    tag = -1 - pools.Count;
                }
                book.AddBuy(Holder.Trader, gs.Nation, gs.Quantity, bid, BuyerClass.Trader, tag: tag);
                gs.Tags = null;
            }
        }

        sealed class Purchases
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

        public static void NoteBuy(NativeWorld w, JArray reasons, JObject scratch, int id, int tag, double qty,
            double units, double cost, bool service, int state)
        {
            using var routeScope = w.LiveAccounts ? null : TradeRows.Open(w);
            var data=w.LiveAccounts?scratch.Annotation<Purchases>():null;
            if(data==null)
            {
                data=new Purchases(w,scratch);
                if(w.LiveAccounts)scratch.AddAnnotation(data);
            }
            var routes=data.Routes;
            if (service)
            {
                double fill = qty > 0 ? Math.Min(1, units / qty) : 1;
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
```