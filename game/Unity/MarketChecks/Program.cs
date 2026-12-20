using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json;
using Ledger.Simulation.Markets;

var book = new OrderBook(1);
int count = 0, values = 0;
string line;
while ((line = Console.ReadLine()) != null)
{
    using var document = JsonDocument.Parse(line);
    var row = document.RootElement;
    var result = row.TryGetProperty("operations", out _) ? StockChecks.Run(row) : CheckMarket(row, book);
    double?[] expected = row.GetProperty("expected").Deserialize<double?[]>();
    if (expected.Length != result.Count) throw new Exception($"Case {count} field count mismatch");
    for (int i = 0; i < expected.Length; i++)
    {
        if (expected[i] != result[i]) throw new Exception($"Case {count} field {i}, JS {expected[i]:R}, C# {result[i]:R}");
        values++;
    }
    count++;
}
Console.WriteLine($"Matched {values} values across {count} market and stock cases.");

static List<double?> CheckMarket(JsonElement row, OrderBook book)
{
    var good = row.GetProperty("good");
    var curve = PriceCurve.ForGood(good[0].GetString(), good[1].GetString(), good[2].GetDouble(),
        good[3].GetDouble(), good[4].GetDouble());
    double basis = row.GetProperty("basis").GetDouble();
    double price = row.GetProperty("current").GetDouble();
    var result = new List<double?> { curve.Cover, curve.Eta, curve.ShelfPrice(basis, 12, 4),
        curve.ReserveRatio(1.4), curve.PriceAfter(basis, price, 10, 8, -2, 1), curve.PriceAfter(0, price, 1, 1),
        curve.PriceAfter(basis, price, 10, 0, -10), curve.PriceAfter(basis, price, 1, 2, 3, 2) };
    book.Reset(0, 0, row.GetProperty("service").GetBoolean());
    if (book.OfferAtPrice.HasValue) throw new Exception("Offer survived reset");
    foreach (var b in row.GetProperty("buy").EnumerateArray())
        book.AddBuy((Holder)b[0].GetInt32(), 0, b[1].GetDouble(), b[2].GetDouble(), (BuyerClass)b[3].GetInt32(),
            building: b[4].GetInt32(), tag:0, currentUse:b[1].GetDouble()*.4);
    int sellerIndex = 0;
    foreach (var s in row.GetProperty("sell").EnumerateArray())
        book.AddSell(sellerIndex%3 == 0 ? Holder.Trader : Holder.Building, sellerIndex++, s[0].GetDouble(), sales:s[1].GetDouble(), anchor:s[2].GetDouble(),
            trend:s[3].GetDouble(), output:s[4].GetDouble());
    var policy = new RationPolicy
    {
        Law = (EconomicSystem)row.GetProperty("law").GetInt32(), Staple = row.GetProperty("staple").GetBoolean(),
        PlanOrder = row.GetProperty("plan").Deserialize<string[]>(), BlockedBuildings = new HashSet<int> { 1 },
        OnRation = (context, _, law, shortage, min, max) => result.AddRange(new double?[] { (int)law, shortage, min, max })
    };
    book.ClearUniform(basis, curve, policy, price, row.GetProperty("cap").GetDouble(), row.GetProperty("floor").GetDouble());
    result.AddRange(new double?[] { book.BuyTotal, book.SellTotal, book.NormalTotal, book.Price, book.OfferAtPrice,
        book.SoldTotal, book.ShelfLeft, book.Rationed, book.Band(curve.Cover, basis) });
    foreach (var b in book.Buyers) result.Add(b.Got);
    foreach (var s in book.Sellers) result.Add(s.Got);
    foreach (var s in book.Sellers) result.Add(s.Offered);
    var columns = "exportAvg seedWaitAvg recurring useWait buildingUse localWanted localWait budgetGap bidGap supply sellOrd bldWait expWait demand buyLocal fill hhFill lastPrice price pe band flowAvg".Split(' ');
    var market = new MarketState(1,1);
    foreach (var key in columns) if (key != "band") market.Column(key)[0] = 1.25;
    market.Base[0] = basis;
    market.Price[0] = price;
    market.Band[0] = (sbyte)((int)policy.Law%3-1);
    var history = Enumerable.Range(0,sellerIndex).Select(i => new SellerHistory { SoldAverage = i%2 == 1 ? 2 : (double?)null }).ToArray();
    var traders = Enumerable.Range(0,sellerIndex).Select(i => i%2 == 1 ? 2.0 : -1).ToArray();
    market.NoteSales(book, (id, item) => history[id], traders);
    market.SellerUpdates(book, book.Price, (id, item) => throw new Exception("Idle seller update wrote a value"));
    foreach (var seller in book.Sellers)
        result.Add(seller.Type == Holder.Trader ? traders[seller.Id] : history[seller.Id].SoldAverage);
    market.OnPriceChange = change => result.AddRange(new double?[] {
        Array.IndexOf(new[]{"floor","normal","ceiling"}, change.Action) - 1, change.Price, change.BuyFirst ? 1 : 0,
        change.BuyFirst ? change.Buy : change.Sell, change.BuyFirst ? change.Sell : change.Buy });
    for (int pass = 0; pass < 2; pass++)
    {
        market.RecordMarket(book, _ => 2.5);
        market.UpdatePrice(book, curve.Cover);
        foreach (var key in columns) result.Add(key=="band" ? market.Band[0] : market.Column(key)[0]);
    }
    book.ClearFixed();
    foreach (var b in book.Buyers) result.Add(b.Got);
    foreach (var s in book.Sellers) result.Add(s.Got);
    return result;
}
