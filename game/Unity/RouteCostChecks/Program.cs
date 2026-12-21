using System;
using System.IO;
using System.Linq;
using Ledger.Simulation;
using Newtonsoft.Json.Linq;

var sample = new RouteCosts.Breakdown {
    SrcPrice=26, Landed=31, Before=5, Conversion=1, Fx=1, ToTrader=1
};
if(sample.MaxBid(30)!=25 || sample.MaxBid(30)>=sample.SrcPrice ||
   sample.GrossN(75)!=80 || sample.GrossN(75,true)!=5 ||
   2*sample.GrossN(75)<=100 ||
   RouteCosts.MaximumBid(30,31,26,0)!=0 || RouteCosts.MaximumBid(double.NaN,31,26,1)!=0)
    throw new Exception("Origin bid or gross reservation");
var taxed = Tariffs.LandedInto(20,3,2,2,.1,.04,RouteCosts.MinimumMargin,.02,.01);
double conversion = 2*(1/(1-Tariffs.ExchangeFee)+RouteCosts.MinimumMargin);
if(Math.Abs(RouteCosts.MaximumBid(taxed.landed+conversion, taxed.landed,20,conversion)-21)>1e-10)
    throw new Exception("Taxed foreign bid");

string id = args[1];
var catalog = JArray.Parse(File.ReadAllText(Path.Combine(args[0], "catalog.json")));
var tables = new GameTables(File.ReadAllText(Path.Combine(args[0], id + ".json")),
    (string)catalog.First(x => (string)x["id"] == id)["hash"]);
var graph = new RouteUnits(tables);
var buffer = new RouteUnits.Steps();
RouteCosts costs = null;
RouteCosts.Book book = null;
int cases = 0, values = 0;
string line;
while ((line = Console.ReadLine()) != null)
{
    var input = GameTables.ReadJson(line);
    if (input["book"] is JObject packet)
    {
        book = RouteCosts.Book.FromPacket(tables, packet);
        costs = new RouteCosts(tables, graph, book);
        continue;
    }
    var r = (JObject)input["route"];
    var path = RouteUnits.Route.FromJson(r);
    foreach (bool candidate in new[] { false, true })
    {
        var steps = candidate ? graph.StepUnitsNow(path, book.Steam, book.Free, buffer) : null;
        var q = costs.Quote((int)r["nation"], (int)r["src"], (int)r["dst"], path, steps);
        void Check(string key, double actual)
        {
            var raw = input["quote"][key];
            double js = raw.Type == JTokenType.String ? (string)raw switch {
                "Infinity" => double.PositiveInfinity, "-Infinity" => double.NegativeInfinity, _ => double.NaN
            } : (double)raw;
            if (!actual.Equals(js)) throw new Exception($"{id} case {cases}, candidate={candidate}, {key}: C# {actual:R} vs JS {js:R}. {r}");
            values++;
        }
        Check("srcPrice", q.SrcPrice);
        Check("before", q.Before);
        Check("after", q.After);
        Check("seaUnits", q.SeaUnits);
        Check("fx", q.Fx);
        Check("tariff", q.Tariff);
        Check("subsidy", q.Subsidy);
        Check("expTariff", q.ExpTariff);
        Check("impSub", q.ImpSub);
        Check("border", q.Border);
        Check("landed", q.Landed);
        Check("costUnit", q.CostUnit);
        Check("costN", q.CostN);
    }
    cases++;
}
Console.WriteLine($"{id}: {cases} routes, {values} quote values matched");
