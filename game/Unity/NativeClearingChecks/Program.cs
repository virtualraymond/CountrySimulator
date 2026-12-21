using System;
using Ledger.Simulation;
using Ledger.Simulation.Markets;
using Newtonsoft.Json.Linq;
// A sales spike cannot displace protected bookings. Do not sell the unused
// capacity of a short goods purchase to another trader after clearing.
foreach(double committed in new double[]{0,8,10})
{
    var service=new OrderBook();
    service.Reset(0,0,true);
    service.AddSell(Holder.Building,0,10,-1,10);
    service.AddBuy(Holder.Building,1,3,2,BuyerClass.Building,tag:-2);
    service.AddBuy(Holder.Trader,0,committed,1.75,BuyerClass.Trader,tag:0);
    service.ClearUniform(1,new PriceCurve(PriceCurve.ServiceCover,4,true),
        new RationPolicy { Law=EconomicSystem.Market },bookedPrice:1.75);
    double delivered=Math.Min(3,10-committed);
    if (service.Buyers[0].Got!=delivered || (committed>0 && service.Buyers[1].Got!=committed) ||
        service.Sellers[0].Got!=delivered+committed || service.BuyerFill!=service.SellerFill)
        throw new Exception("Freight receipt or capacity mismatch");
}
GoodsChecks.Run();
var cases = JArray.Parse(Console.In.ReadToEnd());
var output = new JArray();
var workspace = new NativeClearing.Workspace();
MarketState lastGrid = null;
double[] priorPrice = null;
foreach (var x in cases)
{
    var data = (JObject)x["data"];
    var text = data.ToString();
    data.AddAnnotation(new GameTables(text, GameTables.HashText(text)));
    var w = new NativeWorld(new SaveEnvelope((JObject)x["save"]), data);
    var grid = workspace.Bind(w,(JObject)w.State["markets"],1,1);
    if (lastGrid != null && (!ReferenceEquals(lastGrid,grid) || grid.OnPriceChange != null ||
        ReferenceEquals(priorPrice,grid.Price) || grid.Demand[0] != 0))
        throw new Exception("Clearing retained a prior world");
    if (grid.Price != w.Column<double>(w.State["markets"]["price"])) throw new Exception("Detached price");
    grid.Demand[0] = 1;
    grid.OnPriceChange = _ => throw new Exception("Stale callback");
    priorPrice = grid.Price;
    lastGrid = grid;
    workspace.Release();
    var amounts = new[] { 1.0 };
    var inputs = new[] { 1.0 };
    var stocks = new MarketStocks(new MarketGoods(NativeData.Tables(data)), amounts, inputs, new double[1]);
    var building = JObject.Parse(@"{""state"":0,""held"":{""grain"":1.0},""inStock"":{""grain"":1.0}}");
    const double ulp = 2.220446049250313e-16;
    stocks.AddHeld(building,0,ulp);
    stocks.AddIn(building,0,ulp);
    if (stocks.HeldOf(building,0)!=amounts[0] || stocks.InOf(building,0)!=inputs[0]) throw new Exception("Tiny addition lost");
    stocks.TakeHeld(building,0,ulp);
    stocks.TakeIn(building,0,ulp);
    if (stocks.HeldOf(building,0)!=amounts[0] || stocks.InOf(building,0)!=inputs[0]) throw new Exception("Tiny subtraction lost");
    var reasons = new JArray();
    var scratch = new JObject();
    var b = new OrderBook();
    b.Reset(0,0,false);
    b.AddSell(Holder.Treasury,0,10,-4,10d / 13);
    b.AddBuy(Holder.Site,0,(double)x["qty"],10,BuyerClass.Site);
    b.ClearUniform(2,new PriceCurve(13),NativeClearing.Policy(w,reasons,scratch,b),2);
    NativeClearing.SettleBook(w,reasons,scratch,b,b.Price);
    output.Add(new JObject { ["state"] = w.Capture().State, ["reasons"] = reasons, ["price"] = b.Price });
}
Console.Write(output);
