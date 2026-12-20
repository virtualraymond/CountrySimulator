using System;
using System.Collections.Generic;
using System.Linq;
using Ledger.Simulation.Markets;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    // Full-capacity comparison, matching worker/detail.methodCards and bpage.predictCard.
    // Negative flow keys keep services separate from goods with the same dense index.
    public sealed class MethodForecast
    {
        public sealed class Item
        {
            public int Index;
            public bool Service;
            public double Made, NextMade, Used, NextUsed;
            public double? Price, NextPrice;
        }

        public double Current, Predicted;
        public readonly List<Item> Items = new List<Item>();
        public readonly List<(int profession, double before, double after)> Jobs =
            new List<(int, double, double)>();

        public static JObject[] Resolve(JObject[][] groups, JObject[] selected, int picked,
            Func<JObject, string> locked, out string problem)
        {
            problem = null;
            var mix = selected.ToArray();
            foreach (var option in mix) problem ??= locked(option);
            // As in methodCards, include dependent upgrades in both the quote and the order.
            // Never silently undo an explicit downgrade of the prerequisite itself.
            for (int pass = 0; pass < 6; pass++)
            {
                bool changed = false;
                foreach (var option in mix.ToArray())
                foreach (var gate in option["gates"] ?? new JArray())
                {
                    int slot = Array.FindIndex(mix, x => (string)x["group"] == (string)gate["group"]);
                    int min = (int)gate["min"];
                    if (slot < 0) { problem ??= $"Requires {gate["group"]} step {min}."; continue; }
                    if (((int?)mix[slot]["step"] ?? 0) >= min) continue;
                    if (slot == picked) problem ??= $"{option["name"]} requires {gate["group"]} step {min}. Change {option["name"]} first.";
                    var available = groups[slot].Where(x => (int)x["step"] >= min);
                    var up = problem == null ? available.FirstOrDefault(x => locked(x) == null) : null;
                    up ??= available.FirstOrDefault();
                    if (up == null) { problem ??= $"Requires {gate["group"]} step {min}."; continue; }
                    problem ??= locked(up);
                    mix[slot] = up;
                    changed = true;
                }
                if (!changed) break;
            }
            return mix;
        }

        public static MethodForecast Compare(GameTables tables, JObject local, double capacity,
            Recipe current, Recipe target)
        {
            int Key(Recipe.Flow f) => f.IsService ? ~f.Index : f.Index;
            double? At(string name, int i) =>
                local[name] is JArray a && i < a.Count ? (double?)a[i] : null;
            double Price(Recipe.Flow f) => At(f.IsService ? "services" : "price", f.Index) ?? 0;
            double Yield(Recipe r) => r.YieldApplies ? (double)local["yield"] : 1;
            double Wages(Recipe r, Dictionary<int, double> jobs)
            {
                double wages = 0;
                foreach (var job in r.Staff)
                {
                    int p = job.Profession;
                    double qty = job.PerCapacity * capacity;
                    jobs.TryGetValue(p, out double previous);
                    jobs[p] = previous + qty;
                    wages += qty * (p < 0 ? (double)local["workers"] : (double)local["wages"][p]);
                }
                return wages;
            }
            var result = new MethodForecast();
            var before = new Dictionary<int, double>();
            var after = new Dictionary<int, double>();
            double revenue = 0, costs = 0;
            foreach (var f in current.Outputs) revenue += f.PerCapacity * capacity * Yield(current) * Price(f);
            foreach (var f in current.Inputs) costs += f.PerCapacity * capacity * Price(f);
            result.Current = revenue - costs - Wages(current, before);
            result.Predicted = -Wages(target, after);
            foreach (int p in after.Keys.Union(before.Keys))
            {
                before.TryGetValue(p, out double a);
                after.TryGetValue(p, out double b);
                if (a > .0005 || b > .0005) result.Jobs.Add((p, a, b));
            }

            double Quantity(Recipe.Flow[] flows, int k) =>
                (Array.Find(flows, f => Key(f) == k)?.PerCapacity ?? 0) * capacity;
            var seen = new HashSet<int>();
            foreach (var f in target.Outputs.Concat(target.Inputs).Concat(current.Outputs).Concat(current.Inputs))
            {
                int k = Key(f);
                if (!seen.Add(k)) continue;
                var x = new Item {
                    Index = f.Index, Service = f.IsService,
                    Made = Quantity(current.Outputs, k) * Yield(current),
                    NextMade = Quantity(target.Outputs, k) * Yield(target),
                    Used = Quantity(current.Inputs, k), NextUsed = Quantity(target.Inputs, k)
                };
                // Services enter today's accounts, but have no goods order book in predictCard.
                if (!x.Service)
                {
                    var good = tables["goods"][k];
                    var curve = PriceCurve.ForGood((string)good["id"], (string)good["spoil"],
                        (double?)good["spoilWeek"] ?? 0, (double?)good["cover"] ?? 0, (double?)good["eta"] ?? 0);
                    double basis = At("basis", k) ?? (double?)good["basePrice"] ?? 1;
                    x.Price = x.NextPrice = At("price", k);
                    if (x.Price is double price && At("sales", k) is double sales && At("demand", k) is double demand)
                    {
                        double? baseline = curve.PriceAfter(basis, price, sales, demand);
                        if (baseline > 0)
                        {
                            double? moved = curve.PriceAfter(basis, price, sales, demand,
                                x.NextMade - x.Made, x.NextUsed - x.Used);
                            if (moved.HasValue) x.NextPrice = price * moved.Value / baseline.Value;
                        }
                    }
                }
                double next = x.NextPrice ?? 0;
                result.Predicted += x.NextMade * next - x.NextUsed * next;
                result.Items.Add(x);
            }
            if (current.Id == target.Id) result.Predicted = result.Current;
            return result;
        }
    }
}
