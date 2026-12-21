using System;
using System.Collections.Generic;
using System.Runtime.CompilerServices;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static class ConstructionNeed
    {
        sealed class Sector
        {
            public readonly Recipes Recipes;
            public readonly int Service;
            public readonly double PerLevel, Staff, Person;
            public readonly List<int> Goods = new List<int>();
            public readonly Dictionary<int, double> Materials = new Dictionary<int, double>();

            public Sector(GameTables tables)
            {
                Recipes = global::Ledger.Simulation.Recipes.Shared(tables);
                Service = Recipes.ServiceIndex("construction");
                foreach (var row in tables.Rows("methods"))
                {
                    if ((string)row["building"] != "construction") continue;
                    PerLevel = ((double?)row["outputs"]?.First?["qty"] ?? 0) * 12 / 52;
                    if (row["staff"] is JArray staff)
                        foreach (var job in staff) Staff += (double?)job["qty"] ?? 0;
                    break;
                }
                Person = Staff > 0 ? 500 * PerLevel / Staff : 0;
                var builds = new List<JObject>();
                foreach (var row in tables.Rows("buildings"))
                    if (row["build"] is JObject build && !string.IsNullOrEmpty((string)build["v3"]) &&
                        (double?)build["crewWeeks"] > 0) builds.Add(build);
                // Keep first-seen good order, including tiers with no materials
                // in the denominator of the cost per construction point.
                foreach (var build in builds)
                {
                    if (!(build["materials"] is JArray materials)) continue;
                    foreach (var item in materials)
                    {
                        int g = tables["goods"].IndexOf((string)item["good"]);
                        if (g < 0) continue;
                        if (!Materials.TryGetValue(g, out double q)) Goods.Add(g);
                        Materials[g] = q + (double)item["qty"] / (double)build["crewWeeks"] / builds.Count;
                    }
                }
            }
        }

        static readonly ConditionalWeakTable<GameTables, Sector> Sectors = new ConditionalWeakTable<GameTables, Sector>();

        public static JObject Run(JObject packet, GameTables tables) => Run(packet,tables,0);

        internal static JObject Run(JObject packet, GameTables tables,int government)
        {
            var sector = Sectors.GetValue(tables, t => new Sector(t));
            int n = (int)packet["n"];
            if(packet["queue"]!=null) foreach (var owner in packet["queue"]) if ((int?)owner == n) government++;
            if(packet["sites"]!=null) foreach (var owner in packet["sites"]) if ((int?)owner == n) government++;
            double cp = 0, cap = 0;
            if (sector.Service >= 0)
                foreach (JObject building in packet["buildings"])
                {
                    var recipe = sector.Recipes.ForBuilding(new JObject { ["type"] = "construction", ["method"] = building["method"] });
                    foreach (var flow in recipe.Outputs)
                    {
                        if (!flow.IsService || flow.Index != sector.Service) continue;
                        double open = flow.PerCapacity * (double)building["open"];
                        cap += open;
                        cp += open * (double)building["run"] * (double)building["input"];
                        break;
                    }
                }
            var result = new JObject { ["room"] = government < 1 + .05 * cp, ["need"] = null,
                ["staff"] = sector.Staff, ["person"] = sector.Person };
            double bill = (double?)packet["base"] ?? 0;
            if (!(bill > 0 && sector.PerLevel > 0)) return result;
            var prices = packet["prices"] as JArray;
            foreach (int g in sector.Goods)
                bill += sector.Materials[g] * (prices != null ? (double)prices[g] : (double?)tables["goods"][g]["basePrice"] ?? 1);
            double f = bill / 1000, output = (double)packet["output"];
            double gdp = Math.Min(10, 2 + 8 * Math.Max(0, output) / f / 2e6);
            double poolIn = (double?)packet["pool"] ?? ((double)packet["payout"] - (double)packet["dividends"] - (double)packet["ownTax"]);
            double pool = Math.Max(0, poolIn / f - 7500) / 750;
            var states = (JArray)packet["pop"];
            double incomeWeek = (double)packet["tax"] + TaxCollection.MintingWeek(states.Count, output);
            double income = Math.Min(200, Math.Max(0, incomeWeek) / f / 5000);
            double people = 0;
            foreach (var population in states) people += (double)population;
            people *= sector.Person;
            double pop = Math.Min(100, people / 2e6) + (people >= 2e6 ? 10 : 0);
            result["need"] = new JObject { ["want"] = gdp + pool + income + pop, ["made"] = cp, ["cp"] = cap,
                ["f"] = f, ["poolIn"] = poolIn, ["terms"] = new JObject { ["gdp"] = gdp, ["pool"] = pool, ["income"] = income, ["pop"] = pop } };
            return result;
        }
    }
}
