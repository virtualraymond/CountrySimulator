using System;
using System.Collections.Generic;
using System.Linq;
using Ledger.Simulation.Markets;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeServices
    {
        static readonly System.Runtime.CompilerServices.ConditionalWeakTable<GameTables,string[]> ServiceNames =
            new System.Runtime.CompilerServices.ConditionalWeakTable<GameTables,string[]>();
        internal static string[] Names(GameTables tables) => ServiceNames.GetValue(tables,BuildNames);
        static string[] BuildNames(GameTables t) => (t.Has("services") ? t.Rows("services") :
            t.Rows("goods").Where((row,i) => MarketOrder.ServiceSlot(t,i))).Select(x => Scalar.Text(x["id"])).ToArray();

        static bool Running(string id) => id == "haulage" || id == "railfreight" || id == "shipping" || id == "construction";

        static double Read(NativeWorld w, JToken marker, int index, double fallback = 0)
        {
            if (marker == null || marker.Type == JTokenType.Null || index < 0) return fallback;
            if (marker is JArray a) return index < a.Count ? Scalar.OptionalReal(a[index]) ?? fallback : fallback;
            var values = w.Column(marker);
            return index < values.Length ? NativeWorld.NumberAt(values, index) : fallback;
        }

        public static void MonthEnd(NativeWorld w, JArray reasons, JObject scratch)
        {
            var t = NativeData.Tables(w.Data);
            var names = Names(t);
            var sv = w.State["services"];
            var recipes = Recipes.Shared(t);
            var price = w.Column<double>(w.State["markets"]["price"]);
            var local = w.Column<double>(sv["price"]);
            var basis = w.Column<double>(sv["base"]);
            int count = Scalar.Integer(w.State["dims"]["nStates"]);
            if (sv["floor"] == null)
                sv["floor"] = w.AddColumn(Enumerable.Repeat(names,count).SelectMany(row => row.Select(id => Running(id) ? .7 : .25)).ToArray());
            var floor = w.Column<double>(sv["floor"]);
            var wages = w.Column<double>(w.State["labour"]["wage"]);
            int goods = price.Length / count, professions = wages.Length / count;
            // Resolve the recipe once per building, then accumulate in original
            // building order for each service. Only the first matching output counts.
            var active = Enumerable.Range(0,names.Length).Where(k=>Running(names[k])).ToArray();
            if (active.Length==0) return;
            var costs = new double[basis.Length];
            var outputs = new double[basis.Length];
            foreach (JObject building in w.State["buildings"])
            {
                double capacity = Scalar.Real(building["capacity"]);
                if (!(capacity > 0)) continue;
                int s = BuildingMetrics.StateOf(building);
                if ((uint)s >= (uint)count) continue;
                var recipe = recipes.ForBuilding(building);
                double cost = 0;
                bool priced = false;
                double Price(Recipe.Flow f) => f.IsService ? local[s*names.Length+f.Index] : price[s*goods+f.Index];
                foreach (int k in active)
                {
                    Recipe.Flow output = null;
                    foreach (var f in recipe.Outputs)
                        if (f.IsService && f.Index == k) { output = f; break; }
                    if (output == null || !(output.PerCapacity > 0)) continue;
                    if (!priced)
                    {
                        foreach (var job in recipe.Staff) cost += wages[s*professions+job.Profession]*job.PerCapacity;
                        foreach (var f in recipe.Inputs) cost += Price(f)*f.PerCapacity;
                        foreach (var f in recipe.Running) cost += Price(f)*f.PerCapacity;
                        priced = true;
                    }
                    int cell = s*names.Length+k;
                    costs[cell] += cost*capacity;
                    outputs[cell] += output.PerCapacity*capacity;
                }
            }
            foreach (int k in active)
                for (int s = 0; s < count; s++)
                {
                    int cell = s*names.Length+k;
                    floor[cell] = outputs[cell] > 0 && basis[cell] > 0
                        ? Math.Min(1.75*.999, Math.Max(.25,costs[cell]/outputs[cell]/basis[cell])) : .7;
                }
        }

        public static void Run(NativeWorld w, JArray reasons, JObject scratch)
        {
            var t = NativeData.Tables(w.Data);
            var names = Names(t);
            var sv = w.State["services"];
            var nation = w.Column<int>(w.State["states"]["nation"]);
            var book = NativeClearing.Buffers(w,scratch).Book;
            var columns=new ServiceColumns(w,sv);
            var floors=new NativeWorld.NumericColumn(w,sv["floor"]);
            bool rent=Scalar.OptionalFlag(w.State["pop"]?["on"])??false;
            var rents=new NativeWorld.NumericColumn(w,rent?w.State["pop"]["rentCap"]:null);
            int player=NativeData.Tables(w.Data)["nations"].IndexOf(w.Nation??"");
            var observe=player>=0 ? NativeOrderTally.ForPlayer(w,player) : null;
            var laws=w.Column<sbyte>(w.State["nations"]["econ"]);
            var policies=new RationPolicy[laws.Length+1];
            var seen=new int[policies.Length];
            var bases=columns.Base;
            var currentPrices=w.Column<double>(sv["price"]);
            NativePosting.Week production=null;
            NativeHouseholds.Orders households=null;
            var freight=scratch.Annotation<NativeTraders.FreightOrders>();
            var prepared=freight?.PrepareServices(w);
            using var receipts=prepared==null ? null : freight.BeginReceipts(w);
            var curve=new PriceCurve(PriceCurve.ServiceCover,4,true);
            var room=sv["room"] is JObject marker ? w.Column<double>(marker) : null;
            for (int k = 0; k < names.Length; k++)
            {
                if (names[k] == "construction")
                {
                    var recipes = Recipes.Shared(t);
                    var states = Enumerable.Range(0,nation.Length);
                    // A national construction market covers exactly its member
                    // states. Unowned states clear individually, in state order.
                    int Market(int state) => (uint)state>=(uint)nation.Length ? int.MinValue :
                        nation[state]>=0 ? nation[state] : ~state;
                    var sites=(w.State["sites"] as JArray)?.Cast<JObject>()
                        .Select((site,i)=>(site,i)).Where(x=>Live(x.site))
                        .ToLookup(x=>Market(Scalar.Integer(x.site["state"])));
                    foreach (int s in states.Where(s => nation[s] < 0))
                        Construction(w,reasons,scratch,book,recipes,columns,new[]{s},k,-1,sites?[~s]);
                    foreach (var group in states.Where(s => nation[s] >= 0).GroupBy(s => nation[s]))
                        Construction(w,reasons,scratch,book,recipes,columns,group.ToArray(),k,group.Key,sites?[group.Key]);
                    continue;
                }
                for (int s = 0; s < nation.Length; s++)
                {
                    book.Reset(s,k,true);
                    int cell = s*names.Length+k;
                    production??=NativePosting.Active(w,reasons,scratch);
                    if(production.Plan.ServiceSellers[cell]?.Count>0)
                        NativePosting.PostServiceSells(production,book,s,k);
                    if(production.Plan.ServiceBuyers[cell]?.Count>0)
                        NativePosting.PostBuys(production,book,s,k,true);
                    NativeHouseholds.Post(w,households??=NativeHouseholds.OrdersFor(w,scratch),book,s,k,true);
                    double cap = names[k]=="lodging" ? rents.At(s) : 0;
                    double basis = bases[cell];
                    double floor = floors.At(cell,Running(names[k]) ? .7 : .25)*basis;
                    double limit=cap>0 ? cap : double.PositiveInfinity;
                    bool watched=player>=0 && nation[s]==player;
                    bool compact=prepared!=null && !watched && basis>0 && basis<double.PositiveInfinity &&
                        floor>=0 && floor<double.PositiveInfinity && freight.TryCompact(w,book,cell,currentPrices[cell]*1.75);
                    if(!compact)
                    {
                        if(prepared!=null)freight.PostPrepared(book,prepared,currentPrices,cell);
                        else if(freight!=null)NativeTraders.PostFreightBuys(w,book,freight,currentPrices,cell);
                    }
                    int slot=(uint)nation[s]<(uint)laws.Length ? nation[s] : laws.Length;
                    if(book.BuyCount>0 && seen[slot]!=k+1)
                    {
                        policies[slot]=NativeClearing.Policy(w,reasons,scratch,book);
                        seen[slot]=k+1;
                    }
                    var policy=policies[slot];
                    if(compact)policy.TiedService=freight;
                    book.ClearUniform(basis,curve,policy,current:currentPrices[cell],cap:limit,floor:floor);
                    if(room!=null)
                    {
                        // What merchants can have at their next bid, beside every
                        // other buyer. Carriers hold back at lower prices.
                        double others=0;
                        foreach(ref readonly var buyer in book.Buyers)if(buyer.Type!=Holder.Trader)others+=buyer.Got;
                        room[cell]=Math.Max(0,book.OfferedAt(book.Price*1.75,curve)-others);
                    }
                    if(watched)observe(book);
                    if(compact)NativeClearing.SettleFreight(w,reasons,scratch,book,freight);
                    else NativeClearing.SettleBook(w,reasons,scratch,book,book.Price);
                    Record(w,reasons,book,columns,cell,names[k],book.Price);
                }
            }
        }

        sealed class ServiceColumns
        {
            internal readonly double[] Base,Price,Expected,Last,Supply,Orders,Demand,Sold,Fill;
            internal readonly sbyte[] Bands;
            internal ServiceColumns(NativeWorld w,JToken sv)
            {
                double[] Field(string key)=>w.Column<double>(sv[key]);
                Supply=Field("supply");
                if(sv["sellOrd"]==null)sv["sellOrd"]=w.AddColumn(new double[Supply.Length]);
                Base=Field("base");Price=Field("price");Expected=Field("pe");Last=Field("lastPrice");
                Orders=Field("sellOrd");Demand=Field("demand");Sold=Field("sold");Fill=Field("fill");
                Bands=w.Column<sbyte>(sv["band"]);
            }
        }

        static void Record(NativeWorld w,JArray reasons,OrderBook book,ServiceColumns columns,int i,string id,double price)
        {
            double sold = 0;
            if(book.UniformFills) sold=book.BuyerFill;
            else foreach (ref readonly var order in book.Buyers) sold += order.Got;
            double sell = columns.Supply[i] = book.OfferAtPrice ?? book.SellTotal;
            columns.Orders[i] = book.NormalTotal;
            double buy = columns.Demand[i] = book.BuyTotal;
            columns.Sold[i] = sold;
            columns.Fill[i] = buy > 0 ? sold/buy : 1;
            columns.Last[i] = columns.Price[i];
            columns.Price[i] = price;
            var bands = columns.Bands;
            var expected = columns.Expected;
            if (id == "construction")
            {
                columns.Base[i] = expected[i] = price;
                bands[i] = 0;
                return;
            }
            expected[i] += .5*(price-expected[i]);
            int band = book.Rationed > 1e-12 && price >= columns.Base[i]*1.75*(1-1e-9) ? 1 :
                book.SellTotal > 0 && book.SoldTotal <= 0 ? -1 : 0;
            if (bands[i] == band) return;
            bands[i] = (sbyte)band;
            new ReportEvent { Kind="price",Actor=Scalar.Text(w.Data["states"]["rows"][book.State]["id"]),
                Act=band>0 ? "ceiling" : band<0 ? "floor" : "normal",Target="service",Item=id,
                Amount=price,A=buy,B=sell,C=buy>=sell?1:0 }.Emit(reasons);
        }
    }
}
