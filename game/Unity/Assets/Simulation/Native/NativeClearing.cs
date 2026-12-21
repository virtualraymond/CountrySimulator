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
            internal (JArray Shares,double Profit,double Revenue,double Cost)[] Prepared;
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
            using var routeScope = TradeRows.Open(w);
            var state = w.State;
            int week = Scalar.Integer(state["week"]), states = Scalar.Integer(state["dims"]["nStates"]);
            bool end = new GameDate(week).MonthEnd;
            if (state["fin"] is JObject && state["fiscal"]?["queue"] is JArray queue &&
                queue.Any(q => Scalar.OptionalFlag(q["front"]) == true))
                NativeConstruction.StartFront(w, reasons, scratch);
            NativeHouseholds.SetBudgets(w, reasons, scratch);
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
            // Caps and freight seeds are fixed before the first market opens.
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
            var seeds=scratch.Annotation<NativeTraders.FreightOrders>()?.Seeds;
            var routes=TradeRows.Get(w);
            var bookings=ReserveFreight(w,reasons,scratch,routes);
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
            NativePosting.Week production=null;
            NativeHouseholds.Orders households=null;
            var freight=scratch.Annotation<NativeTraders.FreightOrders>();
            bool[] connected=new bool[states];
            bool capture=false;
            if(bookings!=null)
                for(int k=0;k<routes.Count;k++)
                {
                    var r=routes[k];
                    r.Confirmed=null;
                    if(!(bookings.Desired[k]>0))continue;
                    if(r.Src>=0)connected[r.Src]=true;
                    if(r.Dst>=0)connected[r.Dst]=true;
                    capture=true;
                }
            var cells=capture?new GoodsInput[states*c.Goods.Id.Length]:null;
            var commitments=capture && sites!=null?new double[sites.Count]:null;
            double[] residual=null;
            if (!end && order.Length == 0) yield return "first markets";
            using var balances=w.LiveAccounts?new Balances(w):null;
            // Production is posted exactly once on the private transaction.
            // Only connected states need retained books. Within such a state
            // every good shares its households' remaining purchase budgets.
            for(int pass=capture?0:1;pass<=1;pass++)
            {
            if(pass==1 && capture)
            {
                residual=FinalizeQuantities(w,reasons,scratch,routes,c.Goods.Id.Length,cells,traders,freight,order,states,households);
                capture=false;
                Array.Clear(stamps,0,stamps.Length);
            }
            for (int o = 0; o < order.Length; o++)
            {
                if (!capture && !end && o == order.Length / 2) { balances?.Flush(); yield return "first markets"; }
                int g = order[o];
                var curve = curves[g];
                var limits=caps?[g];
                var orders=stores?[g];
                var siteOrders=localSites?[g];
                double basis=defaultBases ? Scalar.OptionalReal(c.Tables["goods"][g]["basePrice"])??1 : 0;
                for (int s = 0; s < states; s++)
                {
                    int i = s * c.Goods.Id.Length + g;
                    if(capture && !connected[s])continue;
                    var cell=cells?[i];
                    if(cell!=null)
                    {
                        book=cell.Result;
                        if(defaultBases)grid.Base[i]=basis;
                        NativeTraders.CommitHistory(traders,book);
                        CommitSiteDraws(w,reasons,scratch,book);
                        cell.Report();
                    }
                    else
                    {
                        book=buffers.Book;
                        book.Reset(s, g, false);
                        production??=NativePosting.Active(w,reasons,scratch);
                        if(production.Plan.GoodSellers[i]?.Count>0) NativePosting.PostSells(production,book);
                        NativeTraders.PostSells(traders??=NativeTraders.OrdersFor(w,scratch),book,!capture);
                        var localOrders=orders?[s];
                        if(localOrders!=null) Stores(localOrders, c, book, curve.Cover, false);
                        if(production.Plan.GoodBuyers[i]?.Count>0) NativePosting.PostBuys(production,book,s,g,false);
                        NativeHouseholds.Post(w,households??=NativeHouseholds.OrdersFor(w,scratch),book,s,g,false);
                        if(localOrders!=null) Stores(localOrders, c, book, curve.Cover, true);
                        NativeTraders.PostBuys(w,traders,book,capture);
                        if (siteOrders?[s] is List<int> indices && indices.Count>0)
                            PostSites(w, reasons, scratch, book, grid, i, c, sites, indices,capture?commitments:null);
                        if (defaultBases && !capture) grid.Base[i] = basis;
                        double cap=limits?[s]??double.PositiveInfinity;
                        int owner=owners[s], slot=(uint)owner<(uint)laws.Length ? owner : laws.Length;
                        if(book.BuyCount>0 && stamps[slot]!=o+1)
                        {
                            policies[slot]=Policy(w,reasons,scratch,book);
                            stamps[slot]=o+1;
                        }
                        if(capture)
                        {
                            cells[i]=new GoodsInput(book,policies[slot],curve,defaultBases?basis:grid.Base[i],grid.Price[i],cap);
                            continue;
                        }
                        book.ClearUniform(grid.Base[i], curve, policies[slot], grid.Price[i], cap);
                    }
                    if(player>=0 && owners[s]==player)observe(book);
                    if(book.SellCount!=0)
                    {
                        if(book.BuyCount!=0)SettleBook(w, reasons, scratch, book, book.Price, c);
                        RecordSales(w, book, c.Goods.Id[g]);
                    }
                    grid.RecordMarket(book, seed);
                    grid.UpdatePrice(book, curve.Cover);
                }
                // Legacy saves may predate these reporting columns.
                if(!capture && o==0) foreach (var pair in arrays)
                    if (markets[pair.Key] == null && pair.Key != "base" && pair.Key != "flowAvg" && pair.Key != "buyLocal")
                        markets[pair.Key] = w.AddColumn(pair.Value);
            }
            }
            balances?.Flush();
            w.FreightAudit?.Capture(w,"goods");
            yield return "goods";
            if(bookings!=null && bookings.Alternatives.Count!=0)
                ReconcileAlternativeDemand(routes,freight,state["legs"]?["heldWk"] is JObject blockedMarker ?
                    w.Column<double>(blockedMarker) : null);
            NativeServices.Run(w, reasons, scratch, bookings?.Price, bookings?.Demand, bookings?.Sellers);
            balances?.Dispose();
            if(residual!=null)DiagnoseFreight(w,routes,freight,residual);
            w.FreightAudit?.Capture(w,"services");
            NativeFreight.Dispatch(w, reasons, scratch);
            if(bookings!=null)FoldAlternatives(routes,bookings,w.FreightAudit);
            w.FreightAudit?.Capture(w,"dispatch",bookings);
            if(bookings!=null)
            {
                scratch.Annotation<NativeTraders.FreightOrders>().BookedThisWeek=false;
                foreach(var row in routes) row.Booked=row.Confirmed=null;
            }
            NativePosting.Settle(w, reasons, scratch);
            NativeTraders.Settle(w, reasons, scratch);
            if (!end) yield break;
            var cash = w.Column<double>(state["nations"]["treasury"]);
            for (int n = 0; n < cash.Length; n++)
                if (cash[n] < 0)
                    ((JArray)state["alerts"]).Add(new JObject { ["week"]=week, ["kind"]="treasury-overdrawn",
                        ["nation"]=Scalar.Text(c.Tables["nations"][n]["id"]), ["amount"]=cash[n] });
        }

        static void RecordSales(NativeWorld w, OrderBook book, string good)
        {
            Dictionary<int,double> traderSales=null;
            foreach (ref readonly var seller in book.Sellers)
                if (seller.Type == Holder.Building) NativePosting.NoteSold(w, seller.Id, good, seller.Got);
                else if (seller.Type == Holder.Trader)
                {
                    traderSales??=new Dictionary<int,double>();
                    traderSales.TryGetValue(seller.Id,out double sold);
                    traderSales[seller.Id]=sold+seller.Got;
                }
            if(traderSales!=null)foreach(var pair in traderSales)
                NativeTraders.NoteSold(w,pair.Key,book.State,book.Item,pair.Value);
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
            var c=Get(w,scratch);
            int week=Scalar.Integer(w.State["week"]);
            if(c.Policies==null || c.Policies.Week!=week || c.Policies.Reasons!=reasons)
                c.Policies=new Rations(c,w,reasons,week);
            return c.Policies.For(book);
        }
    }
}
