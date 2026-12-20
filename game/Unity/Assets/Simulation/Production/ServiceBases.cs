using System;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    // Opening production stage (core/services.js initBases). The caller owns the week-zero gate.
    public static class ServiceBases
    {
        static Array Read(Func<JToken, Array> native, JObject marker) =>
            native == null ? SaveArrays.Decode(marker) : native(marker);

        public static void Initialize(JObject state, GameTables tables, Func<JToken, Array> native = null)
        {
            var rows = tables.Has("services") ? tables.Rows("services").ToArray()
                : tables.Rows("goods").Where((_, g) => MarketOrder.ServiceSlot(tables, g)).ToArray();
            bool NeedsBase(JObject row) => row["basePrice"] == null || row["basePrice"].Type == JTokenType.Null;
            if (!rows.Any(NeedsBase)) return;

            var sv = (JObject)state["services"];
            int states = (int)state["dims"]["nStates"];
            var basis = (double[])Read(native, (JObject)sv["base"]);
            var price = (double[])Read(native, (JObject)sv["price"]);
            var last = (double[])Read(native, (JObject)sv["lastPrice"]);
            var band = (sbyte[])Read(native, (JObject)sv["band"]);
            var expected = sv["pe"] is JObject pe ? (double[])Read(native, pe) : null;
            bool frozen = (bool?)sv["frozen"] ?? false;
            double[] wages = null;
            int professions = tables.Has("professions") ? Math.Max(1, tables["professions"].Count) : 1;
            int worker = tables.Has("professions") ? tables["professions"].IndexOf("servants") : -1;
            if (worker < 0) worker = tables.Has("professions") ? Math.Max(0, tables["professions"].IndexOf("hands")) : 0;

            for (int k = 0; k < rows.Length; k++)
            {
                if (!NeedsBase(rows[k])) continue;
                bool construction = (string)rows[k]["id"] == "construction";
                double[] costs = null;
                if (construction) costs = ConstructionBases(state, tables, states, k, native);
                else wages ??= (double[])Read(native, (JObject)state["labour"]["wage"]);
                for (int s = 0; s < states; s++)
                {
                    int i = s * rows.Length + k;
                    // One servant produces one unit per week. Only an unpriced construction
                    // point replaces its expected price, even on a frozen start.
                    basis[i] = construction ? costs[s] : wages[s * professions + worker];
                    if (construction ? price[i] != 1 || last[i] != 1 : frozen) continue;
                    price[i] = last[i] = basis[i];
                    band[i] = 0;
                    if (construction && expected != null) expected[i] = basis[i];
                }
            }
            if (native != null) return;
            sv["base"] = SaveArrays.Encode("Float64Array", basis);
            sv["price"] = SaveArrays.Encode("Float64Array", price);
            sv["lastPrice"] = SaveArrays.Encode("Float64Array", last);
            sv["band"] = SaveArrays.Encode("Int8Array", band);
            if (expected != null) sv["pe"] = SaveArrays.Encode("Float64Array", expected);
        }

        // Preserve the insertion order of the browser's Map when summing weighted inputs.
        sealed class Bill
        {
            public double Weight;
            public readonly List<int> Order = new List<int>();
            public readonly Dictionary<int, double> Quantity = new Dictionary<int, double>();

            public void Add(int good, double amount)
            {
                if (!Quantity.TryGetValue(good, out double prior)) Order.Add(good);
                Quantity[good] = prior + amount;
            }
        }

        static double[] ConstructionBases(JObject state, GameTables tables, int states, int service, Func<JToken, Array> native)
        {
            var recipes = Recipes.Shared(tables);
            var bills = new Bill[states];
            foreach (JObject b in state["buildings"])
            {
                if ((string)b["type"] != "construction" || !((double?)b["built"] > 0)) continue;
                var recipe = recipes.ForBuilding(b);
                var output = Array.Find(recipe.Outputs, f => f.IsService && f.Index == service);
                if (output == null || !(output.PerCapacity > 0)) continue;
                var bill = bills[(int)b["state"]] ??= new Bill();
                double weight = output.PerCapacity * (double)b["built"];
                bill.Weight += weight;
                foreach (var input in recipe.Inputs)
                    if (!input.IsService && input.PerCapacity > 0)
                        bill.Add(input.Index, weight * input.PerCapacity / output.PerCapacity);
            }

            var goods = tables["goods"];
            var fallback = new List<(int good, double quantity)>();
            var method = tables.Find("methods", "construction.timber_and_brick");
            var point = (method?["outputs"] as JArray)?.FirstOrDefault(o => (string)o["good"] == "construction");
            if ((double?)point?["qty"] > 0 && method["inputs"] is JArray inputs)
                foreach (var input in inputs)
                {
                    int good = goods.IndexOf((string)input["good"]);
                    if (good >= 0) fallback.Add((good, (double)input["qty"] / (double)point["qty"]));
                }

            var prices = state["markets"]["base"] is JObject data ? (double[])Read(native, data) : null;
            var costs = new double[states];
            for (int s = 0; s < states; s++)
            {
                double Base(int g) => prices != null ? prices[s * goods.Count + g] : (double?)goods[g]["basePrice"] ?? 1;
                var bill = bills[s];
                if (bill != null && bill.Weight > 0)
                {
                    foreach (int g in bill.Order) costs[s] += bill.Quantity[g] / bill.Weight * Base(g);
                }
                else foreach (var pair in fallback) costs[s] += pair.quantity * Base(pair.good);
            }
            return costs;
        }
    }
}
