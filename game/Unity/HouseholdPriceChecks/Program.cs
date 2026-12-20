using System;
using System.IO;
using System.Linq;
using Ledger.Simulation;
using Newtonsoft.Json.Linq;

string id = args[1];
var catalog = JArray.Parse(File.ReadAllText(Path.Combine(args[0], "catalog.json")));
var tables = new GameTables(File.ReadAllText(Path.Combine(args[0], id + ".json")),
    (string)catalog.First(x => (string)x["id"] == id)["hash"]);
var recipes = new Recipes(tables);
var hp = new HouseholdPrices(tables, recipes);
string line;
while ((line = Console.ReadLine()) != null)
{
    var packet = GameTables.ReadJson(line);
    T[] Read<T>(string key) => packet[key] is JObject t ? (T[])SaveArrays.Decode(t) : null;
    var active = packet["active"].Select(b => recipes.ForBuilding((JObject)b));
    var can = hp.Makeable(Read<byte>("tech"), (JArray)packet["principles"], active);
    var mix = Read<double>("mix");
    var goods = Read<double>("goods");
    var services = Read<double>("services");
    var gb = Read<double>("gb");
    var sb = Read<double>("sb");
    var wage = Read<double>("wage");
    int states = tables["states"].Count;
    var result = new double[states * (hp.NSlots + hp.NN * 2 + 1)];
    int pos = 0;
    for (int s = 0; s < states; s++)
    {
        var prices = hp.StatePrices(s, can, mix, goods, services, gb, sb, wage);
        foreach (var values in new[] { prices.Share, prices.Pn, prices.Pb })
        {
            values.CopyTo(result, pos);
            pos += values.Length;
        }
        result[pos++] = prices.Psv;
    }
    var report = JObject.FromObject(new {
        hp.NP, hp.Co, hp.Sv, hp.NN, hp.Staple, hp.Household, hp.Fine, hp.Lodging, hp.NSlots,
        hp.KDom, hp.NK, hp.StapleGood, hp.RuGood, hp.RuLodging, hp.Hps, hp.Test,
        hp.List, hp.Bq, hp.Packages,
        Uses = hp.Uses.Select(entries => entries.Select(e => new { e.Need, e.Slot })),
        can = SaveArrays.Encode("Uint8Array", can), result = SaveArrays.Encode("Float64Array", result)
    });
    Console.WriteLine(report.ToString(Newtonsoft.Json.Formatting.None));
}
