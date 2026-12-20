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
                for(int i=0;i<current.Length;i++)
                {
                    if(BitConverter.DoubleToInt64Bits(current[i])==BitConverter.DoubleToInt64Bits(opening[i]))continue;
                    NativeWorld.Put(rows[i],"cash",current[i]);
                    opening[i]=current[i];
                }
            }
            public void Dispose()
            {
                if(world.ClearingCash!=current)return;
                world.ClearingCash=null;
                Flush();
            }
        }

        sealed class Context
        {
            public readonly GameTables Tables;
            public readonly MarketGoods Goods;
            readonly string[] stateIds;
            internal string StateId(int s)=>stateIds[s]??=Scalar.Text(Tables["states"][s]["id"]);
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
                else NativeWorld.Put(buildings[buyer],"cash",Scalar.Real(buildings[buyer]["cash"])-amount);
                NativeWorld.Put(buildings[seller],"cash",Scalar.Real(buildings[seller]["cash"])+amount);
            }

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

        public static IEnumerable<string> Days(NativeWorld w, JArray reasons, JObject scratch)
        {
            using var routeScope = TradeRows.Open(w);
            var state = w.State;
            int week = Scalar.Integer(state["week"]), states = Scalar.Integer(state["dims"]["nStates"]);
            bool end = new GameDate(week).MonthEnd;
            if (state["fin"] is JObject && state["fiscal"]?["queue"] is JArray queue &&
                queue.Any(q => Scalar.OptionalFlag(q["front"]) == true))
                NativeConstruction.StartFront(w, reasons, scratch);
            NativeHouseholds.SetBudgets(w, reasons, scratch);
            var c = Get(w, scratch);
            var order = MarketOrder.ClearingOrder(c.Tables);
            var markets = (JObject)state["markets"];
            var arrays = markets.Properties().Where(p => p.Value is JObject m && m["$ta"] != null)
                .ToDictionary(p => p.Name, p => w.Column(p.Value));
            var grid = new MarketState(states, c.Goods.Id.Length, arrays);
            grid.OnPriceChange = p =>
            {
                new ReportEvent { Kind="price", Actor=Scalar.Text(c.Tables["states"][p.State]["id"]),
                    Act=p.Action, Target="good", Item=c.Goods.Id[p.Item], Amount=p.Price,
                    A=p.Buy, B=p.Sell, C=p.BuyFirst?1:0 }.Emit(reasons,week);
            };
            // Caps and freight seeds are fixed before the first market opens.
            var caps=new Dictionary<(int State,int Good),double>();
            if(state["politics"]?["priceCap"] is JArray active)
                foreach(var r in active)
                {
                    if(Scalar.Integer(r["until"])<=week) continue;
                    var key=(Scalar.Integer(r["state"]),Scalar.Integer(r["good"]));
                    double value=Scalar.Real(r["price"]);
                    caps[key]=caps.TryGetValue(key,out double prior)?Math.Min(prior,value):value;
                }
            bool finance=state["fin"] is JObject, defaultBases=markets["base"]==null;
            var seeds=scratch.Annotation<NativeTraders.FreightOrders>()?.Seeds;
            var routes=TradeRows.Get(w);
            Func<int,double> seed=tag => seeds!=null && tag<seeds.Length ? seeds[tag] :
                routes!=null && tag<routes.Count ? routes[tag].SeedFlow : 0;
            var curves=FlowPlanning.Prices(c.Tables);
            var book = new OrderBook();
            var owners=w.Column<int>(state["states"]["nation"]);
            int player=NativeData.Tables(w.Data)["nations"].IndexOf(w.Nation??"");
            var laws=w.Column<sbyte>(state["nations"]["econ"]);
            bool stores=state["nations"]["storeOrders"] is JArray storeOrders && storeOrders.Count>0;
            // A country's ration order and decrees for a good are fixed while
            // clearing that good. Reuse the policy, including its event callback.
            var policies=new RationPolicy[laws.Length+1];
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
                double basis=defaultBases ? Scalar.OptionalReal(c.Tables["goods"][g]["basePrice"])??1 : 0;
                for (int s = 0; s < states; s++)
                {
                    int i = s * c.Goods.Id.Length + g;
                    book.Reset(s, g, false);
                    production??=NativePosting.Active(w,reasons,scratch);
                    if(production.Plan.GoodSellers[i]!=null) NativePosting.PostSells(production,book);
                    NativeTraders.PostSells(traders??=NativeTraders.OrdersFor(w,scratch),book);
                    if(stores) Stores(w, c, book, curve.Cover, false);
                    if(production.Plan.GoodBuyers[i]!=null) NativePosting.PostBuys(production,book,s,g,false);
                    NativeHouseholds.Post(w,households??=NativeHouseholds.OrdersFor(w,scratch),book,s,g,false);
                    if(stores) Stores(w, c, book, curve.Cover, true);
                    NativeTraders.PostBuys(w,traders,book);
                    if (localSites?[s] is List<int> indices)
                        PostSites(w, reasons, scratch, book, grid, i, c, sites, indices);
                    if (defaultBases) grid.Base[i] = basis;
                    if (caps.Count==0 || !caps.TryGetValue((s,g),out double cap)) cap=double.PositiveInfinity;
                    int owner=owners[s], slot=(uint)owner<(uint)laws.Length ? owner : laws.Length;
                    if(book.BuyCount>0 && stamps[slot]!=o+1)
                    {
                        policies[slot]=Policy(w,reasons,scratch,book);
                        stamps[slot]=o+1;
                    }
                    book.ClearUniform(grid.Base[i], curve, policies[slot], grid.Price[i], cap);
                    if(player>=0 && owners[s]==player)NativeOrderTally.Observe(w, scratch, book);
                    if(book.SellCount!=0)
                    {
                        if(book.BuyCount!=0)SettleBook(w, reasons, scratch, book, book.Price, c);
                        RecordSales(w, book, c.Goods.Id[g]);
                    }
                    grid.RecordMarket(book, seed);
                    grid.UpdatePrice(book, curve.Cover);
                }
                // Legacy saves may predate these reporting columns.
                foreach (var pair in arrays)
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
            for (int n = 0; n < cash.Length; n++)
                if (cash[n] < 0)
                    ((JArray)state["alerts"]).Add(JObject.FromObject(new { week, kind = "treasury-overdrawn",
                        nation = Scalar.Text(c.Tables["nations"][n]["id"]), amount = cash[n] }));
        }

        static void RecordSales(NativeWorld w, OrderBook book, string good)
        {
            foreach (ref readonly var seller in book.Sellers)
                if (seller.Type == Holder.Building) NativePosting.NoteSold(w, seller.Id, good, seller.Got);
                else if (seller.Type == Holder.Trader)
                    NativeTraders.NoteSold(w, seller.Id, book.State, book.Item, seller.Got);
        }

        static void Stores(NativeWorld w, Context c, OrderBook book, double cover, bool buying)
        {
            if (!(w.State["nations"]["storeOrders"] is JArray orders) || orders.Count == 0) return;
            string sid = c.StateId(book.State), gid = c.Goods.Id[book.Item];
            double left = c.Stocks.Store[book.State * c.Goods.Id.Length + book.Item];
            foreach (var o in orders)
            {
                if (Scalar.Text(o["state"]) != sid || Scalar.Text(o["good"]) != gid) continue;
                int n = c.Tables["nations"].IndexOf(Scalar.Text(o["nation"]));
                if (n < 0) continue;
                double qty = Scalar.Real(o["qtyWeek"]);
                if (buying && qty > 0) book.AddBuy(Holder.Treasury, n, qty, 1e300, BuyerClass.Store);
                if (!buying && qty < 0 && left > 0)
                {
                    double release = Math.Min(left, -qty);
                    left -= release;
                    book.AddSell(Holder.Treasury, n, release, -4, release / cover);
                }
            }
        }

        public static RationPolicy Policy(NativeWorld w, JArray reasons, JObject scratch, OrderBook book)
        {
            var c = Get(w, scratch);
            var nations = w.State["nations"];
            int n = c.nations[book.State];
            var laws = w.Column<sbyte>(nations["econ"]);
            bool owned = n >= 0 && n < laws.Length;
            var law = owned ? (EconomicSystem)laws[n] : EconomicSystem.Market;
            string item = !book.IsService ? c.Goods.Id[book.Item] :
                Scalar.Text((c.Tables.Has("services") ? c.Tables["services"][book.Item] :
                    c.Tables.Rows("goods").Where(r => Scalar.Text(r["kind"]) == "service" || Scalar.Text(r["kind"]) == "freight")
                        .ElementAt(book.Item))["id"]);
            var p = new RationPolicy { Law = law, Staple = !book.IsService && c.Goods.StapleOrFuel[book.Item] };
            if (law == EconomicSystem.Planned && nations["planOrder"]?[n] is JArray plan)
                p.PlanOrder = plan.Values<string>().ToArray();
            if (law == EconomicSystem.Traditional && nations["decrees"] is JArray decrees && decrees.Count!=0)
            {
                p.BlockedBuildings = new HashSet<int>();
                foreach (var d in decrees)
                    if (Scalar.Text(d["nation"]) == Scalar.Text(c.Tables["nations"][n]["id"]) && Scalar.Text(d["good"]) == item)
                    {
                        int b = c.Tables["buildings"].IndexOf(Scalar.Text(d["buildingType"]));
                        if (b >= 0) p.BlockedBuildings.Add(b);
                    }
            }
            int reportWeek=Scalar.Integer(w.State["week"]);
            p.OnRation = (b, code, amount, min, max) =>
            {
                new ReportEvent {
                    Kind="ration", Actor=c.StateId(b.State), Act="ration",
                    Target=b.IsService ? "service" : "good", Item=item, Amount=amount,
                    Law=owned ? (int?)code : null, A=min, B=max
                }.Emit(reasons,reportWeek);
            };
            return p;
        }
    }
}
