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
            t.Rows("goods").Where((row,i) => MarketOrder.ServiceSlot(t,i))).Select(x => (string)x["id"]).ToArray();

        static bool Running(string id) => id == "haulage" || id == "railfreight" || id == "shipping" || id == "construction";

        static double Read(NativeWorld w, JToken marker, int index, double fallback = 0)
        {
            if (marker == null || marker.Type == JTokenType.Null || index < 0) return fallback;
            if (marker is JArray a) return index < a.Count ? (double?)a[index] ?? fallback : fallback;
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
            int count = (int)w.State["dims"]["nStates"];
            if (sv["floor"] == null)
                sv["floor"] = w.AddColumn(Enumerable.Repeat(names,count).SelectMany(row => row.Select(id => Running(id) ? .7 : .25)).ToArray());
            var floor = w.Column<double>(sv["floor"]);
            var wages = w.Column<double>(w.State["labour"]["wage"]);
            int goods = price.Length / count, professions = wages.Length / count;
            var buildings = w.State["buildings"].Cast<JObject>().Where(b => (double)b["capacity"] > 0)
                .ToLookup(b => (int)b["state"]);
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
                        double c = 0, capacity = (double)b["capacity"];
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
            var bases=w.Column<double>(sv["base"]);
            var currentPrices=w.Column<double>(sv["price"]);
            var curve=new PriceCurve(PriceCurve.ServiceCover,4,true);
            for (int k = 0; k < names.Length; k++)
            {
                if (names[k] == "construction")
                {
                    var recipes = new Recipes(t);
                    var states = Enumerable.Range(0,nation.Length);
                    foreach (int s in states.Where(s => nation[s] < 0))
                        Construction(w,reasons,scratch,book,recipes,new[]{s},k,-1);
                    foreach (var group in states.Where(s => nation[s] >= 0).GroupBy(s => nation[s]))
                        Construction(w,reasons,scratch,book,recipes,group.ToArray(),k,group.Key);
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
                    double cap = names[k] == "lodging" && ((bool?)w.State["pop"]?["on"] ?? false)
                        ? Read(w,w.State["pop"]["rentCap"],s) : 0;
                    double basis = bases[cell];
                    double floor = Read(w,sv["floor"],cell,Running(names[k]) ? .7 : .25)*basis;
                    book.ClearUniform(basis,curve,
                        NativeClearing.Policy(w,reasons,scratch,book),current:currentPrices[cell],cap:cap>0 ? cap : double.PositiveInfinity,floor:floor);
                    NativeOrderTally.Observe(w,scratch,book);
                    NativeClearing.SettleBook(w,reasons,scratch,book,book.Price);
                    Record(w,reasons,book,cell,names[k],book.Price);
                }
            }
        }

        static void Record(NativeWorld w, JArray reasons, OrderBook book, int i, string id, double price)
        {
            var sv = w.State["services"];
            double[] Field(string key) => w.Column<double>(sv[key]);
            if (sv["sellOrd"] == null) sv["sellOrd"] = w.AddColumn(new double[Field("supply").Length]);
            double sold = 0;
            foreach (var order in book.Buyers) sold += order.Got;
            double sell = Field("supply")[i] = book.OfferAtPrice ?? book.SellTotal;
            Field("sellOrd")[i] = book.NormalTotal;
            double buy = Field("demand")[i] = book.BuyTotal;
            Field("sold")[i] = sold;
            Field("fill")[i] = buy > 0 ? sold/buy : 1;
            Field("lastPrice")[i] = Field("price")[i];
            Field("price")[i] = price;
            var bands = w.Column<sbyte>(sv["band"]);
            var expected = Field("pe");
            if (id == "construction")
            {
                Field("base")[i] = expected[i] = price;
                bands[i] = 0;
                return;
            }
            expected[i] += .5*(price-expected[i]);
            int band = book.Rationed > 1e-12 && price >= Field("base")[i]*1.75*(1-1e-9) ? 1 :
                book.SellTotal > 0 && book.SoldTotal <= 0 ? -1 : 0;
            if (bands[i] == band) return;
            bands[i] = (sbyte)band;
            object demand = new {factor="buy",value=buy}, supply = new {factor="sell",value=sell};
            reasons.Add(JObject.FromObject(new {
                kind="price", actor=new { type="state",id=(string)w.Data["states"]["rows"][book.State]["id"] },
                act=band>0 ? "ceiling" : band<0 ? "floor" : "normal", target=new {type="service",id},
                amount=price,because=buy>=sell ? new[]{demand,supply} : new[]{supply,demand}
            }));
        }
    }
}
