using System;
using System.Globalization;
using System.IO;
using Ledger.Simulation;
using Newtonsoft.Json.Linq;

string line;
while ((line = Console.ReadLine()) != null)
{
    var packet = GameTables.ReadJson(line);
    string raw = (string)packet["tables"];
    var tables = new GameTables(raw, GameTables.HashText(raw));
    var prices = new HouseholdPrices(tables);
    var groups = new HouseholdGroups(tables, prices);
    var results = new JArray();
    foreach (var row in packet["rows"])
    {
        var quantities = new JArray();
        double co = 0;
        for (int p = 0; p < prices.NP; p++)
        {
            var g = row["groups"][p];
            double heads = (double)g["heads"];
            double workers = groups.Workers(p, heads, (double?)g["adults"], (double)g["startAdult"], (double)g["startTotal"]);
            if (p == prices.Co) co = workers;
            var q = groups.GroupQ(p, (int)row["tier"], heads, workers, (double)row["eSv"], (double?)g["city"]);
            double wl = groups.ExpectedWl(p, (double)g["lit"], (double)g["sub"]);
            quantities.Add(new JArray(workers, wl, new JArray(q.Q), new JArray(q.Ds), q.Dc, q.Market));
        }
        double[] onPlot = row["onPlot"] is JArray a ? a.ToObject<double[]>() : null;
        double[] shares = groups.PlotShares(co, (double)row["own"], (double)row["crew"], onPlot, prices.NP);
        double made = groups.PlotMade(1, (double)row["capacity"], (double)row["run"], (double)row["yield"],
            (double)row["land"], co, (double?)row["fertility"], (double)row["mod"]);
        results.Add(new JArray(quantities, new JArray(shares), made));
    }
    var result = new JObject
    {
        ["rows"] = results, ["ids"] = new JArray(groups.Ids), ["strata"] = new JArray(groups.Strata),
        ["wp"] = new JArray(groups.WP), ["owner"] = new JArray(groups.Owner), ["rate"] = new JArray(groups.Rate),
        ["bline"] = new JArray(groups.Bline), ["pw"] = new JArray(groups.PW), ["part"] = new JArray(groups.Part)
    };
    using var text = new StringWriter(CultureInfo.InvariantCulture);
    using var writer = new SaveWriter(text);
    result.WriteTo(writer);
    Console.WriteLine(text.ToString());
}
