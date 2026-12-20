using System;
using System.Collections.Generic;
using System.Linq;
using Ledger.Simulation.Markets;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeServices
    {
        static string[] Names(GameTables t) => (t.Has("services") ? t.Rows("services") :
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
            var recipes = new Recipes(t);
            var price = w.Column<double>(w.State["markets"]["price"]);
            var local = w.Column<double>(sv["price"]);
            var basis = w.Column<double>(sv["base"]);
            int count = Scalar.Integer(w.State["dims"]["nStates"]);
            if (sv["floor"] == null)
                sv["floor"] = w.AddColumn(Enumerable.Repeat(names,count).SelectMany(row => row.Select(id => Running(id) ? .7 : .25)).ToArray());
            var floor = w.Column<double>(sv["floor"]);
            var wages = w.Column<double>(w.State["labour"]["wage"]);
            int goods = price.Length / count, professions = wages.Length / count;
            var buildings = w.State["buildings"].Cast<JObject>().Where(b => Scalar.Real(b["capacity"]) > 0)
                .ToLookup(b => Scalar.Integer(b["state"]));
            for (int k = 0; k < names.Length; k++)
            {
                if (!Running(names[k])) continue;
                for (int s = 0; s < count; s++)
                {
                    int cell = s * names.Length + k;
                    double cost = 0, output = 0;
                    double Price(Recipe.Flow x) => x.IsService ? local[s*names.Length+x.Index] : price[s*goods+x.Index];
                    foreach (var b in buildings[s])
                    {
                        var r = recipes.ForBuilding(b);
                        var o = Array.Find(r.Outputs,x => x.IsService && x.Index == k);
                        if (o == null || !(o.PerCapacity > 0)) continue;
                        double c = 0, capacity = Scalar.Real(b["capacity"]);
                        foreach (var job in r.Staff) c += wages[s*professions+job.Profession]*job.PerCapacity;
                        foreach (var x in r.Inputs) c += Price(x)*x.PerCapacity;
                        foreach (var x in r.Running) c += Price(x)*x.PerCapacity;
                        cost += c*capacity;
                        output += o.PerCapacity*capacity;
                    }
                    floor[cell] = output > 0 && basis[cell] > 0
                        ? Math.Min(1.75*.999, Math.Max(.25,cost/output/basis[cell])) : .7;
                }
            }
        }

        public static void Run(NativeWorld w, JArray reasons, JObject scratch)
        {
            var t = NativeData.Tables(w.Data);
            var names = Names(t);
            var sv = w.State["services"];
            var nation = w.Column<int>(w.State["states"]["nation"]);
            var book = new OrderBook();
            var columns=new ServiceColumns(w,sv);
            var floors=new NativeWorld.NumericColumn(w,sv["floor"]);
            bool rent=Scalar.OptionalFlag(w.State["pop"]?["on"])??false;
            var rents=new NativeWorld.NumericColumn(w,rent?w.State["pop"]["rentCap"]:null);
            int player=NativeData.Tables(w.Data)["nations"].IndexOf(w.Nation??"");
            var laws=w.Column<sbyte>(w.State["nations"]["econ"]);
            var policies=new RationPolicy[laws.Length+1];
            var seen=new int[policies.Length];
            var bases=columns.Base;
            var currentPrices=w.Column<double>(sv["price"]);
            var curve=new PriceCurve(PriceCurve.ServiceCover,4,true);
            for (int k = 0; k < names.Length; k++)
            {
                if (names[k] == "construction")
                {
                    var recipes = new Recipes(t);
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
                    NativePosting.PostServiceSells(w,reasons,scratch,book,s,k);
                    NativePosting.PostBuys(w,reasons,scratch,book,s,k,true);
                    NativeHouseholds.PostServiceBuys(w,reasons,scratch,book,s,k);
                    NativeTraders.PostFreightBuys(w,reasons,scratch,book,s,k);
                    int cell = s*names.Length+k;
                    double cap = names[k]=="lodging" ? rents.At(s) : 0;
                    double basis = bases[cell];
                    double floor = floors.At(cell,Running(names[k]) ? .7 : .25)*basis;
                    int slot=(uint)nation[s]<(uint)laws.Length ? nation[s] : laws.Length;
                    if(seen[slot]!=k+1)
                    {
                        policies[slot]=NativeClearing.Policy(w,reasons,scratch,book);
                        seen[slot]=k+1;
                    }
                    book.ClearUniform(basis,curve,policies[slot],current:currentPrices[cell],
                        cap:cap>0 ? cap : double.PositiveInfinity,floor:floor);
                    if(player>=0 && nation[s]==player)NativeOrderTally.Observe(w,scratch,book);
                    NativeClearing.SettleBook(w,reasons,scratch,book,book.Price);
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
