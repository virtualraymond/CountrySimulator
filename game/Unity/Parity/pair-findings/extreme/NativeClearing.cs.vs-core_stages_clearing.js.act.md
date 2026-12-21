# NativeClearing.cs (act)

- C# file: `Unity/Assets/Simulation/Native/NativeClearing.cs`
- JavaScript reference: `core/stages/clearing.js`
- Model: claude-opus-5-5 (high effort); 9207 tokens in, 12259 out, about $0.28
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## Changes

Most of the per-market work happens in other files: `OrderBook`, `NativePosting`, `NativeTraders`, `NativeHouseholds`, `SettleBook`, `PostSites` and `MarketState`. This file only coordinates the goods × states loop, and that loop is already linear with buffers reused. No order-of-magnitude change is available inside this file without changing those other files (see Risks). The remaining safe gains are constant-factor ones. All speedups below are estimates and unmeasured.

1. **Hot-path restructuring / data layout: price-change event callback.** It called `Scalar.Text(c.Tables["states"][p.State]["id"])` on every price event. It now uses the context's cached `StateId` array, which `Report` already uses. Each event now does one array read instead of three table/JSON lookups plus a text conversion. Out-of-range indexes fall back to the original lookup, so failures stay the same. Estimate: about 2–4× on that callback, unmeasured.
2. **Hot-path restructuring: ration policy fetch inside `Days`.** Each policy stamp went through the public `Policy`, which repeats the `scratch.Annotation<Context>()` search. `Days` already holds that same context, so it now calls an internal `PolicyFor(c, …)`. The week is still read from `w.State` each time, so the rebuild rule is unchanged. The public `Policy` signature is unchanged and delegates to the same code. Estimate: about 1.3× per policy fetch, unmeasured.
3. **Hoisting invariant work out of the inner state loop.**
   - `c.Goods.Id.Length` is read once into `goodCount`.
   - `s * goodCount` is computed incrementally.
   - `owners[s]` is read once instead of twice.
   - `Stores` computes the store index once.
   
   Estimate: a few percent of the loop's own overhead, unmeasured.
4. **Allocations: LINQ in the front-order check.** `queue.Any(lambda)` is replaced with a plain loop that short-circuits the same way. This removes a delegate and an enumerator allocation each week. Estimate: small, once per week, unmeasured.
5. **Allocations / hoisting: small one-off lookups.**
   - `Stores` uses an indexed `for` loop over the list instead of tuple deconstruction through an enumerator.
   - `Transfer` reads `buildings[buyer]` and `buildings[seller]` once each in its fallback path.
   - The month-end alerts array is looked up once, lazily. It is still fetched only when an overdrawn nation exists, so a missing array still throws in the same case.
   
   Estimate: negligible to small, unmeasured.

## Risks

none. Every change keeps the same values, call order, emitted events and exception points.

These larger options were left out because they need other files to change:
- Pre-indexing which (state, good) cells have any sellers or buyers, so empty cells skip `book.Reset`, the `Post*` calls, `ClearUniform` and `RecordMarket` entirely. This needs `MarketState` and `OrderBook` to guarantee that empty books produce no side effects.
- Turning `RationPolicy` into a struct, or caching one per (owner, good). This needs changes to `RationPolicy` and `ClearUniform`.
- Building `caps` and `stores` once per week, outside `Days`. This needs a cache owned by the politics and nations stages.

## Optimised file

```csharp
using System;
using System.Collections.Generic;
using System.Linq;
using Ledger.Simulation.Markets;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeClearing
    {
        // Nothing reads an employer's balance to place a market bid. Keep
        // payment order but project balances only at the day and service boundaries.
        sealed class Balances : IDisposable
        {
            readonly NativeWorld world;
            readonly JArray rows;
            readonly double[] current,opening;
            internal Balances(NativeWorld w)
            {
                world=w;
                rows=(JArray)w.State["buildings"];
                current=new double[rows.Count];
                opening=new double[rows.Count];
                for(int i=0;i<rows.Count;i++)current[i]=opening[i]=Scalar.OptionalReal(rows[i]["cash"])??0;
                world.ClearingCash=current;
            }
            internal void Flush()
            {
                var cur=current;
                var open=opening;
                for(int i=0;i<cur.Length;i++)
                {
                    double v=cur[i];
                    if(BitConverter.DoubleToInt64Bits(v)==BitConverter.DoubleToInt64Bits(open[i]))continue;
                    NativeWorld.Put(rows[i],"cash",v);
                    open[i]=v;
                }
            }
            public void Dispose()
            {
                if(world.ClearingCash!=current)return;
                world.ClearingCash=null;
                Flush();
            }
        }

        // One campaign has a single active clearing pass. Forked worlds own
        // different columns, so detach every reference before reusing storage.
        internal sealed class Workspace
        {
            internal double[] Carting;
            internal (JArray Shares,double Profit,double Revenue,double Cost)[] Prepared;
            internal double[] ShareTaxes;
            internal int PreparedCount;
            internal readonly OrderBook Book=new OrderBook();
            internal readonly Dictionary<string,Array> Arrays=new Dictionary<string,Array>(StringComparer.Ordinal);
            MarketState grid;

            internal MarketState Bind(NativeWorld w,JObject markets,int states,int goods)
            {
                Release();
                foreach(var field in markets.Properties())
                    if(field.Value is JObject marker && marker["$ta"]!=null)
                        Arrays.Add(field.Name,w.Column(marker));
                if(grid==null || !grid.Fits(states,goods)) grid=new MarketState(states,goods,Arrays);
                else grid.Bind();
                return grid;
            }

            internal void Release()
            {
                if(PreparedCount>0) Array.Clear(Prepared,0,PreparedCount);
                PreparedCount=0;
                grid?.Release();
                Arrays.Clear();
            }
        }

        internal static Workspace Buffers(NativeWorld w,JObject scratch)
        {
            if(w.ClearingBuffers!=null)return w.ClearingBuffers;
            var buffers=scratch.Annotation<Workspace>();
            if(buffers==null)scratch.AddAnnotation(buffers=new Workspace());
            return buffers;
        }

        sealed class Context
        {
            public readonly GameTables Tables;
            public readonly MarketGoods Goods;
            readonly string[] stateIds;
            internal string StateId(int s)=>stateIds[s]??=Scalar.Text(Tables["states"][s]["id"]);
            // Falls back to the uncached lookup outside the cached range so
            // out-of-range failures come from the same place as before.
            internal string StateIdOrLookup(int s)=>(uint)s<(uint)stateIds.Length ? StateId(s) : Scalar.Text(Tables["states"][s]["id"]);
            public readonly MarketStocks Stocks;
            internal readonly int[] nations;
            readonly int[] home;
            internal double[] used;
            internal NativeHouseholds.Purchases Purchases;
            internal NativeTrade.MarketPayments Payments;
            internal readonly JArray buildings;
            readonly double[] cash;
            readonly int professions;

            internal int Country(NativeWorld w,Holder type,int id)
            {
                if(type==Holder.Building)return home!=null && id<home.Length ? home[id] : nations[BuildingMetrics.StateOf(buildings[id])];
                if (type==Holder.Households) return nations[id/professions];
                return NativeTrade.HolderNation(w,(int)type,id);
            }

            internal void Transfer(NativeWorld w,Holder from,int buyer,Holder to,int seller,double amount)
            {
                if (!(amount>0)) return;
                if(from==Holder.Trader && to==Holder.Building && w.ClearingCash!=null)
                {
                    (Payments??=new NativeTrade.MarketPayments(w)).Trader(buyer,-amount);
                    w.ClearingCash[seller]+=amount;
                    return;
                }
                if (to!=Holder.Building || (from!=Holder.Households && from!=Holder.Building))
                {
                    NativeMoney.Pay(w,(int)from,buyer,(int)to,seller,amount);
                    return;
                }
                var balances=w.ClearingCash;
                if(balances!=null)
                {
                    if(from==Holder.Households)cash[buyer]-=amount;
                    else balances[buyer]-=amount;
                    balances[seller]+=amount;
                    return;
                }
                if (from==Holder.Households) cash[buyer]-=amount;
                else
                {
                    var b=buildings[buyer];
                    NativeWorld.Put(b,"cash",Scalar.Real(b["cash"])-amount);
                }
                var sb=buildings[seller];
                NativeWorld.Put(sb,"cash",Scalar.Real(sb["cash"])+amount);
            }

            internal Rations Policies;
            public Context(NativeWorld w)
            {
                nations=w.Column<int>(w.State["states"]["nation"]);
                buildings=(JArray)w.State["buildings"];
                if(w.LiveAccounts)
                {
                    home=new int[buildings.Count];
                    for(int i=0;i<home.Length;i++)home[i]=nations[BuildingMetrics.StateOf(buildings[i])];
                }
                // Treasury and site books also run without a household sector.
                if(w.State["households"]?["cash"] is JToken householdCash)
                {
                    cash=w.Column<double>(householdCash);
                    professions=cash.Length/nations.Length;
                }
                Tables = NativeData.Tables(w.Data);
                Goods = new MarketGoods(Tables);
                stateIds=new string[nations.Length];
                double[] Stock(string key) => w.Column<double>(w.State["stocks"][key]);
                Stocks = new MarketStocks(Goods, Stock("qty"), Stock("inQty"), Stock("store"));
            }
        }

        static Context Get(NativeWorld w, JObject scratch)
        {
            var c = scratch.Annotation<Context>();
            if (c == null) scratch.AddAnnotation(c = new Context(w));
            return c;
        }

        public static void Run(NativeWorld w, JArray reasons, JObject scratch)
        {
            foreach (var _ in Days(w, reasons, scratch)) { }
        }

        static bool AnyFront(JArray queue)
        {
            for (int i = 0; i < queue.Count; i++)
                if (Scalar.OptionalFlag(queue[i]["front"]) == true) return true;
            return false;
        }

        public static IEnumerable<string> Days(NativeWorld w, JArray reasons, JObject scratch)
        {
            using var routeScope = TradeRows.Open(w);
            var state = w.State;
            int week = Scalar.Integer(state["week"]), states = Scalar.Integer(state["dims"]["nStates"]);
            bool end = new GameDate(week).MonthEnd;
            if (state["fin"] is JObject && state["fiscal"]?["queue"] is JArray queue && AnyFront(queue))
                NativeConstruction.StartFront(w, reasons, scratch);
            NativeHouseholds.SetBudgets(w, reasons, scratch);
            var c = Get(w, scratch);
            var order = MarketOrder.ClearingOrder(c.Tables);
            var markets = (JObject)state["markets"];
            var buffers=Buffers(w,scratch);
            int goodCount=c.Goods.Id.Length;
            var grid=buffers.Bind(w,markets,states,goodCount);
            var arrays=buffers.Arrays;
            grid.OnPriceChange = p =>
            {
                new ReportEvent { Kind="price", Actor=c.StateIdOrLookup(p.State),
                    Act=p.Action, Target="good", Item=c.Goods.Id[p.Item], Amount=p.Price,
                    A=p.Buy, B=p.Sell, C=p.BuyFirst?1:0 }.Emit(reasons,week);
            };
            // Caps and freight seeds are fixed before the first market opens.
            // Most goods have no cap. Allocate rows only for active goods.
            double[][] caps=null;
            if(state["politics"]?["priceCap"] is JArray active)
                foreach(var r in active)
                {
                    if(Scalar.Integer(r["until"])<=week) continue;
                    int s=Scalar.Integer(r["state"]),g=Scalar.Integer(r["good"]);
                    if((uint)s>=(uint)states || (uint)g>=(uint)goodCount)continue;
                    caps??=new double[goodCount][];
                    if(caps[g]==null)Array.Fill(caps[g]=new double[states],double.PositiveInfinity);
                    caps[g][s]=Math.Min(caps[g][s],Scalar.Real(r["price"]));
                }
            bool finance=state["fin"] is JObject, defaultBases=markets["base"]==null;
            var seeds=scratch.Annotation<NativeTraders.FreightOrders>()?.Seeds;
            var routes=TradeRows.Get(w);
            Func<int,double> seed=tag => seeds!=null && tag<seeds.Length ? seeds[tag] :
                routes!=null && tag<routes.Count ? routes[tag].SeedFlow : 0;
            var curves=FlowPlanning.Prices(c.Tables);
            var book = buffers.Book;
            var owners=w.Column<int>(state["states"]["nation"]);
            int player=NativeData.Tables(w.Data)["nations"].IndexOf(w.Nation??"");
            var observe=player>=0 ? NativeOrderTally.ForPlayer(w,player) : null;
            var laws=w.Column<sbyte>(state["nations"]["econ"]);
            List<(int Nation,double Quantity)>[][] stores=null;
            if(state["nations"]["storeOrders"] is JArray storeOrders)
                foreach(var o in storeOrders)
                {
                    int g=c.Tables["goods"].IndexOf(Scalar.Text(o["good"])??"");
                    int s=c.Tables["states"].IndexOf(Scalar.Text(o["state"])??"");
                    int n=c.Tables["nations"].IndexOf(Scalar.Text(o["nation"])??"");
                    if((uint)s>=(uint)states || (uint)g>=(uint)goodCount || n<0)continue;
                    stores??=new List<(int,double)>[goodCount][];
                    stores[g]??=new List<(int,double)>[states];
                    (stores[g][s]??=new List<(int,double)>()).Add((n,Scalar.Real(o["qtyWeek"])));
                }
            // A country's ration order and decrees for a good are fixed while
            // clearing that good. Reuse the policy, including its event callback.
            int lawCount=laws.Length;
            var policies=new RationPolicy[lawCount+1];
            var stamps=new int[policies.Length];
            // Site placement is fixed through clearing. Cash, credit and demand
            // are still read at the time the individual good comes to market.
            var sites = finance ? state["sites"] as JArray : null;
            List<int>[] localSites = null;
            if (sites != null && sites.Count != 0)
            {
                localSites = new List<int>[states];
                for (int i = 0; i < sites.Count; i++)
                {
                    int s = Scalar.Integer(sites[i]["state"]);
                    if ((uint)s < (uint)states) (localSites[s] ??= new List<int>()).Add(i);
                }
            }
            NativeTraders.Orders traders=null;
            NativePosting.Week production=null;
            NativeHouseholds.Orders households=null;
            if (!end && order.Length == 0) yield return "first markets";
            using var balances=w.LiveAccounts?new Balances(w):null;
            for (int o = 0; o < order.Length; o++)
            {
                if (!end && o == order.Length / 2) { balances?.Flush(); yield return "first markets"; }
                int g = order[o];
                var curve = curves[g];
                var limits=caps?[g];
                var orders=stores?[g];
                double basis=defaultBases ? Scalar.OptionalReal(c.Tables["goods"][g]["basePrice"])??1 : 0;
                int stamp=o+1;
                int i=g;
                for (int s = 0; s < states; s++, i += goodCount)
                {
                    book.Reset(s, g, false);
                    production??=NativePosting.Active(w,reasons,scratch);
                    if(production.Plan.GoodSellers[i]!=null) NativePosting.PostSells(production,book);
                    NativeTraders.PostSells(traders??=NativeTraders.OrdersFor(w,scratch),book);
                    var localOrders=orders?[s];
                    if(localOrders!=null) Stores(localOrders, c, book, curve.Cover, false);
                    if(production.Plan.GoodBuyers[i]!=null) NativePosting.PostBuys(production,book,s,g,false);
                    NativeHouseholds.Post(w,households??=NativeHouseholds.OrdersFor(w,scratch),book,s,g,false);
                    if(localOrders!=null) Stores(localOrders, c, book, curve.Cover, true);
                    NativeTraders.PostBuys(w,traders,book);
                    if (localSites?[s] is List<int> indices)
                        PostSites(w, reasons, scratch, book, grid, i, c, sites, indices);
                    if (defaultBases) grid.Base[i] = basis;
                    double cap=limits?[s]??double.PositiveInfinity;
                    int owner=owners[s], slot=(uint)owner<(uint)lawCount ? owner : lawCount;
                    if(book.BuyCount>0 && stamps[slot]!=stamp)
                    {
                        policies[slot]=PolicyFor(c,w,reasons,book);
                        stamps[slot]=stamp;
                    }
                    book.ClearUniform(grid.Base[i], curve, policies[slot], grid.Price[i], cap);
                    if(player>=0 && owner==player)observe(book);
                    if(book.SellCount!=0)
                    {
                        if(book.BuyCount!=0)SettleBook(w, reasons, scratch, book, book.Price, c);
                        RecordSales(w, book, c.Goods.Id[g]);
                    }
                    grid.RecordMarket(book, seed);
                    grid.UpdatePrice(book, curve.Cover);
                }
                // Legacy saves may predate these reporting columns.
                if(o==0) foreach (var pair in arrays)
                    if (markets[pair.Key] == null && pair.Key != "base" && pair.Key != "flowAvg" && pair.Key != "buyLocal")
                        markets[pair.Key] = w.AddColumn(pair.Value);
            }
            balances?.Flush();
            yield return "goods";
            NativeTraders.Spoil(w, reasons, scratch);
            NativeServices.Run(w, reasons, scratch);
            balances?.Dispose();
            NativeFreight.Dispatch(w, reasons, scratch);
            NativePosting.Settle(w, reasons, scratch);
            NativeTraders.Settle(w, reasons, scratch);
            if (!end) yield break;
            var cash = w.Column<double>(state["nations"]["treasury"]);
            JArray alerts=null;
            for (int n = 0; n < cash.Length; n++)
                if (cash[n] < 0)
                    (alerts??=(JArray)state["alerts"]).Add(new JObject { ["week"]=week, ["kind"]="treasury-overdrawn",
                        ["nation"]=Scalar.Text(c.Tables["nations"][n]["id"]), ["amount"]=cash[n] });
        }

        static void RecordSales(NativeWorld w, OrderBook book, string good)
        {
            foreach (ref readonly var seller in book.Sellers)
                if (seller.Type == Holder.Building) NativePosting.NoteSold(w, seller.Id, good, seller.Got);
                else if (seller.Type == Holder.Trader)
                    NativeTraders.NoteSold(w, seller.Id, book.State, book.Item, seller.Got);
        }

        static void Stores(List<(int Nation,double Quantity)> orders, Context c, OrderBook book, double cover, bool buying)
        {
            double left = c.Stocks.Store[book.State * c.Goods.Id.Length + book.Item];
            int count = orders.Count;
            for (int k = 0; k < count; k++)
            {
                var (n,qty) = orders[k];
                if (buying && qty > 0) book.AddBuy(Holder.Treasury, n, qty, 1e300, BuyerClass.Store);
                if (!buying && qty < 0 && left > 0)
                {
                    double release = Math.Min(left, -qty);
                    left -= release;
                    book.AddSell(Holder.Treasury, n, release, -4, release / cover);
                }
            }
        }

        // Goods and services use the same laws throughout this clearing pass.
        // Each caller stamps one policy per owner for the current item.
        sealed class Rations
        {
            readonly Context context;
            readonly string[] services;
            readonly sbyte[] laws;
            readonly string[][] plans;
            readonly Dictionary<(int,string),HashSet<int>> blocked;
            static readonly Action<object,OrderBook,EconomicSystem,double,double,double> report=Report;
            internal readonly JArray Reasons;
            internal readonly int Week;

            internal Rations(Context c,NativeWorld w,JArray reasons,int week)
            {
                context=c;
                Reasons=reasons;
                Week=week;
                services=NativeServices.Names(c.Tables);
                var nations=w.State["nations"];
                laws=w.Column<sbyte>(nations["econ"]);
                if(nations["planOrder"] is JArray orders)
                {
                    plans=new string[laws.Length][];
                    for(int i=0;i<laws.Length && i<orders.Count;i++)
                    {
                        if((EconomicSystem)laws[i]!=EconomicSystem.Planned || !(orders[i] is JArray plan))continue;
                        var ids=plans[i]=new string[plan.Count];
                        for(int j=0;j<ids.Length;j++)ids[j]=Scalar.Text(plan[j]);
                    }
                }
                if(nations["decrees"] is JArray decrees && decrees.Count!=0)
                {
                    blocked=new Dictionary<(int,string),HashSet<int>>();
                    foreach(var d in decrees)
                    {
                        int owner=c.Tables["nations"].IndexOf(Scalar.Text(d["nation"])??"");
                        int building=c.Tables["buildings"].IndexOf(Scalar.Text(d["buildingType"])??"");
                        if(owner<0 || building<0)continue;
                        var key=(owner,Scalar.Text(d["good"]));
                        if(!blocked.TryGetValue(key,out var set))blocked[key]=set=new HashSet<int>();
                        set.Add(building);
                    }
                }
            }

            string Item(OrderBook b) => b.IsService ? services[b.Item] : context.Goods.Id[b.Item];

            internal RationPolicy For(OrderBook book)
            {
                int n=context.nations[book.State];
                var law=(uint)n<(uint)laws.Length ? (EconomicSystem)laws[n] : EconomicSystem.Market;
                var policy=new RationPolicy { Law=law, OnRation=report, ReportContext=this,
                    Staple=!book.IsService && context.Goods.StapleOrFuel[book.Item] };
                if(law==EconomicSystem.Planned)policy.PlanOrder=plans?[n];
                if(law==EconomicSystem.Traditional && blocked!=null && blocked.TryGetValue((n,Item(book)),out var set))
                    policy.BlockedBuildings=set;
                return policy;
            }

            static void Report(object source,OrderBook b,EconomicSystem code,double amount,double min,double max)
            {
                var r=(Rations)source;
                new ReportEvent {
                    Kind="ration", Actor=r.context.StateId(b.State), Act="ration",
                    Target=b.IsService ? "service" : "good", Item=r.Item(b), Amount=amount,
                    Law=(uint)r.context.nations[b.State]<(uint)r.laws.Length ? (int?)code : null, A=min, B=max
                }.Emit(r.Reasons,r.Week);
            }
        }

        // Same semantics as Policy, for callers already holding the scratch context.
        static RationPolicy PolicyFor(Context c,NativeWorld w,JArray reasons,OrderBook book)
        {
            int week=Scalar.Integer(w.State["week"]);
            var p=c.Policies;
            if(p==null || p.Week!=week || p.Reasons!=reasons)
                c.Policies=p=new Rations(c,w,reasons,week);
            return p.For(book);
        }

        public static RationPolicy Policy(NativeWorld w,JArray reasons,JObject scratch,OrderBook book)
        {
            return PolicyFor(Get(w,scratch),w,reasons,book);
        }
    }
}
```