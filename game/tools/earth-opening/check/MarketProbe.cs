using System;
using System.Collections.Generic;
using Ledger.Simulation.Markets;
using Newtonsoft.Json.Linq;
using System.IO;

internal static class MarketProbe
{
    internal static readonly List<object> Rows = new List<object>();
    static readonly Dictionary<(int,string),double> Reference = new Dictionary<(int,string),double>();
    internal static void Load(string path)
    {
        foreach (var row in JArray.Parse(File.ReadAllText(path)))
            if (!(bool)row["service"])
                Reference.Add(((int)row["state"], (string)row["good"]), (double)row["price"]);
    }
    internal static void Capture(OrderBook book, int state, string good, bool service, PriceCurve curve)
    {
        double? referenceSupply = null;
        if (!service && Reference.TryGetValue((state,good),out var price))
            referenceSupply = book.Supply(price,curve);
        if (book.BuyCount == 0 && referenceSupply == null) return;
        double home=0, homeGot=0, inputs=0, inputGot=0, trade=0, tradeGot=0;
        double restock=0, refillGot=0, homePosted=0, inputPosted=0, other=0, otherGot=0;
        foreach (ref readonly var b in book.Buyers)
        {
            double q=book.UniformFills ? b.Wanted : b.Demand(book.Price);
            double use=Math.Min(q,b.CurrentUse), got=Math.Min(use,b.Got);
            if (b.Type==Holder.Households)
            {
                homePosted+=b.Quantity;
                home+=q;
                homeGot+=b.Got;
            }
            else if (b.Type==Holder.Building)
            {
                inputPosted+=Math.Min(b.Quantity,b.CurrentUse);
                inputs+=use;
                inputGot+=got;
                restock+=q-use;
                refillGot+=b.Got-got;
            }
            else if (b.Type==Holder.Trader) { trade+=q; tradeGot+=b.Got; }
            else { other+=q; otherGot+=b.Got; }
        }
        Rows.Add(new {state,good,service,referenceSupply,price=book.Price,offered=book.OfferAtPrice??book.SellTotal,
            home,homeGot,inputs,inputGot,trade,tradeGot,restock,refillGot,homePosted,inputPosted,other,otherGot});
    }
}
