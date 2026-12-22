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
            internal Balances(NativeWorld w,Workspace buffers)
            {
                world=w;
                rows=(JArray)w.State["buildings"];
                buffers.ReadBalances(rows);
                current=buffers.CurrentCash;
                opening=buffers.OpeningCash;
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

        // One campaign has a single active clearing pass. Forked worlds own
        // different columns, so detach every reference before reusing storage.
        internal sealed class Workspace
        {
            internal (Holder Type,int Id,int Nation,double Share)[] Sellers =
                Array.Empty<(Holder,int,int,double)>();
            internal List<int>[][] SiteOrders;
            internal readonly List<List<int>> ActiveSites=new List<List<int>>();
            internal double?[] Factors;
            internal NativePosting.Week.Producer[] Producers;
            internal ProductionPlan Plan;
            internal NativeAllocation.SeparationBuffers Separation;
            internal double[] Owned, Inside, Opening;
            internal double[] Carting;
            internal double[] CurrentCash,OpeningCash;
            internal double[] ConstructionOffers=Array.Empty<double>();
            internal (int g,double qty)[][] ConstructionInputs=Array.Empty<(int,double)[]>();

            internal void ReadBalances(JArray rows)
            {
                // ClearingCash is indexed directly by building. Keep its exact bounds.
                if(CurrentCash?.Length!=rows.Count)
                {
                    CurrentCash=new double[rows.Count];
                    OpeningCash=new double[rows.Count];
                }
                for(int i=0;i<rows.Count;i++)
                    CurrentCash[i]=OpeningCash[i]=Scalar.OptionalReal(rows[i]["cash"])??0;
            }

            internal void BeginConstruction(int count)
            {
                if(ConstructionOffers.Length<count)
                {
                    ConstructionOffers=new double[count];
                    ConstructionInputs=new (int,double)[count][];
                }
                else Array.Clear(ConstructionOffers,0,count);
            }

            internal NativePosting.SettlementRow[] Prepared;
            internal readonly List<(int Group,double Share)>[] DividendParts=new List<(int,double)>[6];
            internal double[] ShareTaxes;
            internal int PreparedCount;
            internal readonly OrderBook Book=new OrderBook();
            internal readonly Dictionary<string,Array> Arrays=new Dictionary<string,Array>(StringComparer.Ordinal);
            MarketState grid;

            internal MarketState Bind(NativeWorld w,JObject markets,int states,int goods)
            {
                ReleaseGrid();
                foreach(var field in markets.Properties())
                    if(field.Value is JObject marker && marker["$ta"]!=null)
                        Arrays.Add(field.Name,w.Column(marker));
                if(grid==null || !grid.Fits(states,goods)) grid=new MarketState(states,goods,Arrays);
                else grid.Bind();
                return grid;
            }

            internal void Release()
            {
                if(Producers!=null)Array.Clear(Producers,0,Producers.Length);
                ReleaseGrid();
            }

            void ReleaseGrid()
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

        sealed class Metadata
        {
            internal readonly bool[] Store;
            internal readonly double[] Bulk;
            internal readonly MarketGoods Goods;
            internal readonly Lazy<int[]> Order;
            internal Metadata(GameTables tables)
            {
                Goods=new MarketGoods(tables);
                Store=new bool[Goods.Id.Length];
                Bulk=new double[Goods.Id.Length];
                for(int i=0;i<Store.Length;i++)
                {
                    Store[i]=!Goods.NeverStored[i];
                    var bulk=tables["goods"][i]["bulk"];
                    if(bulk?.Type==JTokenType.Float || bulk?.Type==JTokenType.Integer)Bulk[i]=Scalar.Real(bulk);
                }
                Order=new Lazy<int[]>(()=>MarketOrder.ClearingOrder(tables));
            }
        }
        static readonly System.Runtime.CompilerServices.ConditionalWeakTable<GameTables,Metadata> Catalog =
            new System.Runtime.CompilerServices.ConditionalWeakTable<GameTables,Metadata>();

        sealed class Context
        {
            public readonly GameTables Tables;
            public readonly MarketGoods Goods;
            internal readonly Lazy<int[]> Order;
            readonly string[] stateIds;
            internal string StateId(int s)=>stateIds[s]??=Scalar.Text(Tables["states"][s]["id"]);
            public readonly MarketStocks Stocks;
            internal readonly int[] nations;
            readonly int[] home;
            internal double[] used;
            internal NativeHouseholds.Purchases Purchases;
            internal NativeTrade.MarketPayments Payments;
            internal NativeTraders.Orders TraderOrders;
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
                if(w.ClearingCash!=null && (int)from>=1 && (int)from<=5 && (int)to>=1 && (int)to<=5)
                {
                    var payments=Payments??=new NativeTrade.MarketPayments(w);
                    payments.Cash(w,(int)from,buyer,-amount);
                    payments.Cash(w,(int)to,seller,amount);
                    if(from==Holder.Treasury && buyer>=0 && payments.TreasuryOut is double[] treasuryOut)
                        treasuryOut[buyer]+=amount;
                    return;
                }
                if (to!=Holder.Building || (from!=Holder.Households && from!=Holder.Building))
                {
                    NativeMoney.Pay(w,(int)from,buyer,(int)to,seller,amount);
                    return;
                }
                if (from==Holder.Households) cash[buyer]-=amount;
                else NativeWorld.Put(buildings[buyer],"cash",Scalar.Real(buildings[buyer]["cash"])-amount);
                NativeWorld.Put(buildings[seller],"cash",Scalar.Real(buildings[seller]["cash"])+amount);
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
                var metadata=Catalog.GetValue(Tables,t=>new Metadata(t));
                Goods=metadata.Goods;
                Order=metadata.Order;
                stateIds=new string[nations.Length];
                double[] Stock(string key) => w.Column<double>(w.State["stocks"][key]);
                Stocks = new MarketStocks(Goods, Stock("qty"), Stock("inQty"), Stock("store"));
            }
        }

        internal static MarketGoods GoodsFor(GameTables t)=>Catalog.GetValue(t,table=>new Metadata(table)).Goods;

        internal static MarketStocks PostingStocks(NativeWorld w,JObject scratch,out bool[] store,out string[] ids,out double[] bulk)
        {
            var c=Get(w,scratch);
            var metadata=Catalog.GetValue(c.Tables,t=>new Metadata(t));
            store=metadata.Store;
            ids=metadata.Goods.Id;
            bulk=metadata.Bulk;
            return c.Stocks;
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
            var state = w.State;
            int week = Scalar.Integer(state["week"]), states = Scalar.Integer(state["dims"]["nStates"]);
            bool end = new GameDate(week).MonthEnd;
            if (state["fin"] is JObject && state["fiscal"]?["queue"] is JArray queue &&
                queue.Any(q => Scalar.OptionalFlag(q["front"]) == true))
                NativeConstruction.StartFront(w, reasons, scratch);
            global::LedgerProfiling.Stage.Begin(global::LedgerProfiling.Timer.NativeHouseholds_SetBudgets);
            NativeHouseholds.SetBudgets(w, reasons, scratch);
            global::LedgerProfiling.Stage.End(global::LedgerProfiling.Timer.NativeHouseholds_SetBudgets);
            global::LedgerProfiling.Stage.Mark("markets");
            var c = Get(w, scratch);
            var order = c.Order.Value;
            var markets = (JObject)state["markets"];
            var buffers=Buffers(w,scratch);
            var grid=buffers.Bind(w,markets,states,c.Goods.Id.Length);
            var arrays=buffers.Arrays;
            grid.OnPriceChange = p =>
            {
                new ReportEvent { Kind="price", Actor=Scalar.Text(c.Tables["states"][p.State]["id"]),
                    Act=p.Action, Target="good", Item=c.Goods.Id[p.Item], Amount=p.Price,
                    A=p.Buy, B=p.Sell, C=p.BuyFirst?1:0 }.Emit(reasons,week);
            };
            // Caps are fixed before the first market opens.
            // Most goods have no cap. Allocate rows only for active goods.
            double[][] caps=null;
            if(state["politics"]?["priceCap"] is JArray active)
                foreach(var r in active)
                {
                    if(Scalar.Integer(r["until"])<=week) continue;
                    int s=Scalar.Integer(r["state"]),g=Scalar.Integer(r["good"]);
                    if((uint)s>=(uint)states || (uint)g>=(uint)c.Goods.Id.Length)continue;
                    caps??=new double[c.Goods.Id.Length][];
                    if(caps[g]==null)Array.Fill(caps[g]=new double[states],double.PositiveInfinity);
                    caps[g][s]=Math.Min(caps[g][s],Scalar.Real(r["price"]));
                }
            bool finance=state["fin"] is JObject, defaultBases=markets["base"]==null;
            var curves=TradeModel.Prices(c.Tables);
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
                    if((uint)s>=(uint)states || (uint)g>=(uint)c.Goods.Id.Length || n<0)continue;
                    stores??=new List<(int,double)>[c.Goods.Id.Length][];
                    stores[g]??=new List<(int,double)>[states];
                    (stores[g][s]??=new List<(int,double)>()).Add((n,Scalar.Real(o["qtyWeek"])));
                }
            // A country's ration order and decrees for a good are fixed while
            // clearing that good. Reuse the policy, including its event callback.
            var policies=new RationPolicy[laws.Length+1];
            var stamps=new int[policies.Length];
            // Site placement is fixed through clearing. Cash, credit and demand
            // are still read at the time the individual good comes to market.
            var sites = finance ? state["sites"] as JArray : null;
            List<int>[][] localSites = null;
            if (sites != null && sites.Count != 0)
            {
                var goods=c.Tables["goods"];
                foreach(var row in buffers.ActiveSites)row.Clear();
                buffers.ActiveSites.Clear();
                if(buffers.SiteOrders?.Length!=goods.Count)buffers.SiteOrders=new List<int>[goods.Count][];
                localSites=buffers.SiteOrders;
                for (int i = 0; i < sites.Count; i++)
                {
                    int s = Scalar.Integer(sites[i]["state"]);
                    if ((uint)s >= (uint)states || !(sites[i]["want"] is JObject wants)) continue;
                    foreach(var entry in wants.Properties())
                    {
                        int item=goods.IndexOf(entry.Name);
                        if(item<0)continue;
                        if(localSites[item]?.Length!=states)localSites[item]=new List<int>[states];
                        var ids=localSites[item][s]??=new List<int>();
                        if(ids.Count==0)buffers.ActiveSites.Add(ids);
                        ids.Add(i);
                    }
                }
            }
            NativeTraders.Orders traders=null;
            double[] pooled=null,parity=scratch.Annotation<TradeModel.Values>()?.Parity;
            NativePosting.Week production=null;
            NativeHouseholds.Orders households=null;
            if (!end && order.Length == 0) yield return "first markets";
            using var balances=w.LiveAccounts?new Balances(w,buffers):null;
#if LEDGER_PROFILE
            long profileBuys=0, profileSells=0, profileSettlements=0;
#endif
            global::LedgerProfiling.Counter.Add(global::LedgerProfiling.Metric.GoodsBooks, (long)order.Length * states);
            for (int o = 0; o < order.Length; o++)
            {
                if (!end && o == order.Length / 2) { balances?.Flush(); yield return "first markets"; }
                ClearGood(o);
                // Legacy saves may predate these reporting columns.
                if(o==0) foreach (var pair in arrays)
                    if (markets[pair.Key] == null && pair.Key != "base" && pair.Key != "flowAvg" && pair.Key != "buyLocal")
                        markets[pair.Key] = w.AddColumn(pair.Value);
            }
            void ClearGood(int o)
            {
                int g = order[o];
                var curve = curves[g];
                var limits=caps?[g];
                var orders=stores?[g];
                var siteOrders=localSites?[g];
                double basis=defaultBases ? Scalar.OptionalReal(c.Tables["goods"][g]["basePrice"])??1 : 0;
                int width=c.Goods.Id.Length;
                var basePrices=grid.Base;
                var current=grid.Price;
                // The first post binds these views and switches the service marker.
                // Later goods can use the fixed order indices to skip book setup.
                bool householdGood=households?.Service!=false || households.Needs.Uses[g].Length!=0;
                for (int s = 0; s < states; s++)
                {
                    int i = s * width + g;
                    var localOrders=orders?[s];
                    double cap=limits?[s]??double.PositiveInfinity;
                    int owner=owners[s];
                    bool watched=player>=0 && owner==player;
                    if(!householdGood && !watched && localOrders==null && !(siteOrders?[s]?.Count>0)
                        && !(production.Plan.GoodSellers[i]?.Count>0) && !(production.Plan.GoodBuyers[i]?.Count>0)
                        && traders.FirstSeller[s*traders.Goods+g]==0 && traders.FirstRoute[s*traders.Goods+g]==0)
                    {
                        if(defaultBases)basePrices[i]=basis;
                        if(grid.TryRecordEmpty(i,cap))continue;
                    }
                    book.Reset(s, g, false);
                    production??=NativePosting.Active(w,reasons,scratch);
                    if(production.Plan.GoodSellers[i]?.Count>0) { global::LedgerProfiling.Stage.Begin(global::LedgerProfiling.Timer.NativePosting_PostSells); NativePosting.PostSells(production,book); global::LedgerProfiling.Stage.End(global::LedgerProfiling.Timer.NativePosting_PostSells); }
                    traders??=c.TraderOrders=NativeTraders.OrdersFor(w,scratch);
                    int tradeCell=s*traders.Goods+g;
                    if(traders.FirstSeller[tradeCell]!=0){ global::LedgerProfiling.Stage.Begin(global::LedgerProfiling.Timer.NativeTraders_PostSells); NativeTraders.PostSells(traders,book); global::LedgerProfiling.Stage.End(global::LedgerProfiling.Timer.NativeTraders_PostSells); }
                    if(localOrders!=null) { global::LedgerProfiling.Stage.Begin(global::LedgerProfiling.Timer.Stores_sell); Stores(localOrders, c, book, curve.Cover, false); global::LedgerProfiling.Stage.End(global::LedgerProfiling.Timer.Stores_sell); }
                    if(production.Plan.GoodBuyers[i]?.Count>0) { global::LedgerProfiling.Stage.Begin(global::LedgerProfiling.Timer.NativePosting_PostBuys); NativePosting.PostBuys(production,book,s,g,false); global::LedgerProfiling.Stage.End(global::LedgerProfiling.Timer.NativePosting_PostBuys); }
                    households??=NativeHouseholds.OrdersFor(w,scratch);
                    int beforeHouseholds=book.BuyCount;
                    if(householdGood)
                    {
                        global::LedgerProfiling.Stage.Begin(global::LedgerProfiling.Timer.NativeHouseholds_PostBuys);
                        NativeHouseholds.Post(w,households,book,s,g,false);
                        global::LedgerProfiling.Stage.End(global::LedgerProfiling.Timer.NativeHouseholds_PostBuys);
                        if(s==0)householdGood=households.Needs.Uses[g].Length!=0;
                    }
                    int householdCount=book.BuyCount-beforeHouseholds;
                    if(localOrders!=null) { global::LedgerProfiling.Stage.Begin(global::LedgerProfiling.Timer.Stores_buy); Stores(localOrders, c, book, curve.Cover, true); global::LedgerProfiling.Stage.End(global::LedgerProfiling.Timer.Stores_buy); }
                    if(traders.FirstRoute[tradeCell]!=0){ global::LedgerProfiling.Stage.Begin(global::LedgerProfiling.Timer.NativeTraders_PostBuys); NativeTraders.PostBuys(w,traders,book); global::LedgerProfiling.Stage.End(global::LedgerProfiling.Timer.NativeTraders_PostBuys); }
                    if (siteOrders?[s] is List<int> indices && indices.Count>0)
                        { global::LedgerProfiling.Stage.Begin(global::LedgerProfiling.Timer.PostSites); PostSites(w, reasons, scratch, book, grid, i, c, sites, indices); global::LedgerProfiling.Stage.End(global::LedgerProfiling.Timer.PostSites); }
                    if (defaultBases) basePrices[i] = basis;
                    if(book.BuyCount==0 && book.SellCount==0 && !watched &&
                        grid.TryRecordEmpty(i,cap))continue;
                    int slot=(uint)owner<(uint)laws.Length ? owner : laws.Length;
                    if(book.BuyCount>0 && stamps[slot]!=o+1)
                    {
                        policies[slot]=Policy(c,w,reasons,week,book);
                        stamps[slot]=o+1;
                    }
                    book.Pool((pooled??=w.Column<double>(markets["flowAvg"]))[i],parity==null ? double.PositiveInfinity : parity[i]);
#if LEDGER_PROFILE
                    profileBuys+=book.BuyCount; profileSells+=book.SellCount;
#endif
                    global::LedgerProfiling.Stage.Begin(global::LedgerProfiling.Timer.book_ClearUniform);
                    book.ClearUniform(basePrices[i], curve, policies[slot], current[i], cap);
                    global::LedgerProfiling.Stage.End(global::LedgerProfiling.Timer.book_ClearUniform);
                    if(watched){ global::LedgerProfiling.Stage.Begin(global::LedgerProfiling.Timer.observe); observe(book); global::LedgerProfiling.Stage.End(global::LedgerProfiling.Timer.observe); }
                    if(book.SellCount==0 && householdCount==book.BuyCount &&
                        book.AllUnserved && grid.TryRecordUnserved(i,book.BuyTotal))
                    {
                        global::LedgerProfiling.Stage.Begin(global::LedgerProfiling.Timer.grid_UpdatePrice);
                        grid.UpdatePrice(book,curve.Cover);
                        global::LedgerProfiling.Stage.End(global::LedgerProfiling.Timer.grid_UpdatePrice);
                        continue;
                    }
                    if(book.SellCount!=0)
                    {
#if LEDGER_PROFILE
                        if(book.SellerFill>0 && book.BuyerFill>0)profileSettlements++;
#endif
                        if(book.SellerFill>0 && book.BuyerFill>0){ global::LedgerProfiling.Stage.Begin(global::LedgerProfiling.Timer.SettleBook); SettleBook(w, reasons, scratch, book, book.Price, c); global::LedgerProfiling.Stage.End(global::LedgerProfiling.Timer.SettleBook); }
                        global::LedgerProfiling.Stage.Begin(global::LedgerProfiling.Timer.RecordSales);
                        RecordSales(w, book, c.Goods.Id[g], c.TraderOrders);
                        global::LedgerProfiling.Stage.End(global::LedgerProfiling.Timer.RecordSales);
                    }
                    global::LedgerProfiling.Stage.Begin(global::LedgerProfiling.Timer.grid_RecordMarket);
                    grid.RecordMarket(book);
                    global::LedgerProfiling.Stage.End(global::LedgerProfiling.Timer.grid_RecordMarket);
                    global::LedgerProfiling.Stage.Begin(global::LedgerProfiling.Timer.grid_UpdatePrice);
                    grid.UpdatePrice(book, curve.Cover);
                    global::LedgerProfiling.Stage.End(global::LedgerProfiling.Timer.grid_UpdatePrice);
                }
            }
#if LEDGER_PROFILE
            global::LedgerProfiling.Counter.Add(global::LedgerProfiling.Metric.GoodsBids, profileBuys);
#endif
#if LEDGER_PROFILE
            global::LedgerProfiling.Counter.Add(global::LedgerProfiling.Metric.GoodsOffers, profileSells);
#endif
#if LEDGER_PROFILE
            global::LedgerProfiling.Counter.Add(global::LedgerProfiling.Metric.GoodsSettlements, profileSettlements);
#endif
            balances?.Flush();
            yield return "goods";
            global::LedgerProfiling.Stage.Mark("settlement");
            global::LedgerProfiling.Stage.Begin(global::LedgerProfiling.Timer.NativeServices_Run);
            NativeServices.Run(w, reasons, scratch);
            global::LedgerProfiling.Stage.End(global::LedgerProfiling.Timer.NativeServices_Run);
            balances?.Dispose();
            global::LedgerProfiling.Stage.Begin(global::LedgerProfiling.Timer.NativeFreight_Dispatch);
            NativeFreight.Dispatch(w, reasons, scratch);
            global::LedgerProfiling.Stage.End(global::LedgerProfiling.Timer.NativeFreight_Dispatch);
            global::LedgerProfiling.Stage.Begin(global::LedgerProfiling.Timer.NativePosting_Settle);
            NativePosting.Settle(w, reasons, scratch);
            global::LedgerProfiling.Stage.End(global::LedgerProfiling.Timer.NativePosting_Settle);
            global::LedgerProfiling.Stage.Begin(global::LedgerProfiling.Timer.NativeTraders_Settle);
            NativeTraders.Settle(w, reasons, scratch);
            global::LedgerProfiling.Stage.End(global::LedgerProfiling.Timer.NativeTraders_Settle);
            if (!end) yield break;
            var cash = w.Column<double>(state["nations"]["treasury"]);
            for (int n = 0; n < cash.Length; n++)
                if (cash[n] < 0)
                    ((JArray)state["alerts"]).Add(new JObject { ["week"]=week, ["kind"]="treasury-overdrawn",
                        ["nation"]=Scalar.Text(c.Tables["nations"][n]["id"]), ["amount"]=cash[n] });
        }

        static void RecordSales(NativeWorld w, OrderBook book, string good, NativeTraders.Orders orders)
        {
            foreach (ref readonly var seller in book.Sellers)
                if (seller.Type == Holder.Building) NativePosting.NoteSold(w, seller.Id, good, seller.Got);
                else if (seller.Type == Holder.Trader)
                {
                    if(orders!=null) NativeTraders.NoteSold(orders, seller.Id, book.State, book.Item, seller.Got);
                    else NativeTraders.NoteSold(w, seller.Id, book.State, book.Item, seller.Got);
                }
        }

        static void Stores(List<(int Nation,double Quantity)> orders, Context c, OrderBook book, double cover, bool buying)
        {
            double left = c.Stocks.Store[book.State * c.Goods.Id.Length + book.Item];
            foreach (var (n,qty) in orders)
            {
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

        public static RationPolicy Policy(NativeWorld w,JArray reasons,JObject scratch,OrderBook book)
        {
            return Policy(Get(w,scratch),w,reasons,Scalar.Integer(w.State["week"]),book);
        }

        static RationPolicy Policy(Context c,NativeWorld w,JArray reasons,int week,OrderBook book)
        {
            if(c.Policies==null || c.Policies.Week!=week || c.Policies.Reasons!=reasons)
                c.Policies=new Rations(c,w,reasons,week);
            return c.Policies.For(book);
        }
    }
}
