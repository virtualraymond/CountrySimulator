using System;
using System.IO;
using System.Linq;
using Ledger.Simulation;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

var catalog = JArray.Parse(File.ReadAllText(Path.Combine(args[0], "catalog.json")));
var tables = new GameTables(File.ReadAllText(Path.Combine(args[0], "aurelith.json")),
    (string)catalog.First(x => (string)x["id"] == "aurelith")["hash"]);

JToken Check(JObject item)
{
    if (item["week"] != null) return Tariffs.Expire(item, tables);
    int a = (int)item["src"], b = (int)item["dst"], g = (int)item["good"];
    var orders = (JArray)item["orders"];
    var exceptions = (JArray)item["exceptions"];
    string block = Tariffs.BlockedBy(tables, orders, exceptions, item["closed"].ToObject<byte[]>(),
        a, b, (int)item["state"], g, item["legs"].ToObject<int[]>());
    int guarantee = Tariffs.GuaranteeOf(tables, orders, (int)item["to"], g);
    int law = (int)item["law"], level = (int)item["imp"], sale = (int)item["exp"];
    double fx = Tariffs.FxRate(item["par"].ToObject<double[]>(), a, b);
    double tariff = Tariffs.TariffRate(b, a, law, level,
        Tariffs.ExceptionKind(tables, exceptions, b, g) == "embargo",
        (int)item["effective"], (double)item["factor"], (double)item["war"]);
    double subsidy = Tariffs.SubsidyRate(a, sale);
    double exportDuty = Tariffs.ExportTariffRate(a, (int)item["exportLaw"], sale);
    double importAid = Tariffs.ImportSubventionRate(b, law, level);
    var parts = Tariffs.LandedInto((double)item["price"], .27, .43, fx, Math.Max(0, tariff), subsidy, .03, exportDuty, importAid);
    return new JArray(block, guarantee, fx, tariff, subsidy, exportDuty, importAid,
        parts.border, parts.duty, parts.sub, parts.margin, parts.landed);
}

string line;
while ((line = Console.ReadLine()) != null)
    Console.WriteLine(Check(GameTables.ReadJson(line)).ToString(Formatting.None));
