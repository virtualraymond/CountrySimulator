using System;
using System.Collections.Generic;
using System.Runtime.CompilerServices;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static class CarrierNeeds
    {
        const double Desired = 1.2;
        static readonly ConditionalWeakTable<GameTables, Recipes> Cache = new ConditionalWeakTable<GameTables, Recipes>();

        static double Levels(double made, double demand, double perLevel) =>
            perLevel > 0 ? Math.Ceiling((Desired * demand - made) / perLevel) : 1;

        public static JObject Run(JObject packet, GameTables tables)
        {
            var recipes = Cache.GetValue(tables, t => new Recipes(t));
            int haulage = recipes.ServiceIndex("haulage"), shipping = recipes.ServiceIndex("shipping");
            int rail = recipes.ServiceIndex("railfreight");
            double PerLevel(string type, int k)
            {
                var recipe = recipes.ForBuilding(new JObject { ["type"] = type });
                return Array.Find(recipe.Outputs, x => x.IsService && x.Index == k)?.PerCapacity ?? 0;
            }

            // Preserve the order of each state's producers when summing output.
            var made = new Dictionary<int, double[]>();
            foreach (JObject firm in packet["firms"])
            {
                int s = (int)firm["s"];
                if (!made.TryGetValue(s, out var local)) made.Add(s, local = new double[recipes.ServiceCount]);
                double open = Math.Max(0, (double)firm["capacity"] - (double)firm["moth"]);
                foreach (var output in recipes.ForBuilding(firm).Outputs)
                    if (output.IsService)
                        local[output.Index] += output.PerCapacity * open * (double)firm["bloc"] * (double)firm["scale"];
            }

            var needs = new JArray();
            foreach (var state in packet["states"])
            {
                int s = (int)state[0];
                made.TryGetValue(s, out var local);
                double Have(int k) => k < 0 || local == null ? 0 : local[k];
                void Add(string type, double ratio, double size) => needs.Add(new JObject {
                    ["s"] = s, ["type"] = type, ["ratio"] = ratio, ["size"] = size });
                double wagons = (double)state[1], ships = (double)state[2], trains = (double)state[3];
                double land = Have(haulage), sea = Have(shipping), track = Have(rail);
                if (wagons > 0 && land < Desired * wagons)
                    Add("wagonyard", land / wagons, Levels(land, wagons, PerLevel("wagonyard", haulage)));

                // Any open port permits goods traffic. Its shipping capacity is
                // a separate constraint and determines how many levels to add.
                bool blocked = (double)state[5] + (double)state[6] > 0 && !((double)state[4] > 0);
                double ratio = ships > 0 ? sea / ships : double.PositiveInfinity;
                if (blocked || ratio < Desired)
                    Add("port", blocked ? Math.Min(0, ratio) : ratio,
                        ratio < Desired ? Levels(sea, ships, PerLevel("port", shipping)) : 1);
                if (trains > 0 && track < Desired * trains) Add("railway", track / trains, 1);
            }
            return new JObject { ["needs"] = needs };
        }
    }
}
