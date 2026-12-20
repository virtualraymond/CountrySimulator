using System;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    // Method group order is part of a saved building's method ID.
    public sealed class ProductionMethods
    {
        readonly GameTables tables;
        readonly Dictionary<string, JObject[][]> groups = new Dictionary<string, JObject[][]>();
        static readonly string[] Legacy = { "power", "labour", "secondary" };

        public ProductionMethods(GameTables tables)
        {
            this.tables = tables;
            var active = tables.Rows("methodsteps").Where(s => (string)s["group"] != "alias" && (string)s["group"] != "retired");
            foreach (var set in active.GroupBy(s => (string)s["building"]))
            {
                groups[set.Key] = set.GroupBy(s => (string)s["group"]).OrderBy(group =>
                {
                    int rank = Array.IndexOf(Legacy, group.Key);
                    return group.Select(r => (int?)r["groupOrder"]).FirstOrDefault(n => n.HasValue)
                        ?? (rank >= 0 ? rank - 100 : 1000000);
                }).Select(group => group.OrderBy(s => (int)s["step"]).ToArray()).ToArray();
            }
        }

        internal JObject[] Steps(string id) => Steps(id,out _);

        JObject[] Steps(string id,out JObject method)
        {
            method = null;
            if (id == null) return null;
            var alias = tables.Find("methodsteps", id);
            string[] parts = (string)alias?["group"] == "alias" ? alias["parts"].ToObject<string[]>() : id.Split('+');
            method = tables.Find("methods", parts[0]);
            if (method == null) return null;
            string type = (string)method["building"];
            var selected = groups.TryGetValue(type, out var options)
                ? options.Select(group => group[0]).ToArray() : Array.Empty<JObject>();
            foreach (string part in parts.Skip(1))
            {
                var step = tables.Find("methodsteps", part);
                if ((string)step?["group"] == "retired") continue;
                if ((string)step?["building"] != type) return null;
                int slot = Array.FindIndex(selected, s => (string)s["group"] == (string)step["group"]);
                if (slot < 0) return null;
                selected[slot] = step;
            }
            return selected;
        }

        public JObject Compose(string id)
        {
            var selected = Steps(id,out var method);
            if (selected == null) return null;
            var row = (JObject)method.DeepClone();
            double mult = 1;
            foreach (var step in selected)
            {
                if ((int)step["step"] > 0) row["id"] = (string)row["id"] + "+" + (string)step["id"];
                if ((double?)step["outMult"] > 0) mult *= (double)step["outMult"];
            }
            var inputs = (JArray)row["inputs"];
            var outputs = (JArray)row["outputs"];
            var staff = (JArray)row["staff"];
            if (mult != 1)
                foreach (var item in inputs.Concat(outputs)) item["qty"] = (double)item["qty"] * mult;
            foreach (var step in selected)
            {
                if (!(step["delta"] is JObject delta)) continue;
                Add(inputs, delta["inputs"]);
                Add(outputs, delta["outputs"]);
                Add(staff, delta["staff"]);
            }
            if (outputs.Count > 0)
                foreach (var step in selected)
                    if (step["delta"] is JObject delta)
                        Add(inputs, delta["perOutput"], (double)outputs[0]["qty"]);
            foreach (var list in new[] { inputs, outputs, staff })
                for (int i = list.Count - 1; i >= 0; i--)
                {
                    double qty = (double)list[i]["qty"];
                    if (qty <= 1e-9) list.RemoveAt(i);
                    else
                    {
                        // JContainer skips near-equal replacements. Rounding must change even the last bit.
                        ((JValue)list[i]["qty"]).Value = Math.Floor(qty * 1e6 + .5) / 1e6;
                    }
                }
            return row;
        }

        static void Add(JArray items, JToken changes, double scale = 1)
        {
            if (!(changes is JArray array)) return;
            foreach (JObject change in array)
            {
                string key = change["good"] != null ? "good" : "profession";
                var existing = items.FirstOrDefault(x => (string)x[key] == (string)change[key]);
                double qty = (double)change["qty"] * scale;
                if (existing != null) existing["qty"] = (double)existing["qty"] + qty;
                else
                {
                    var copy = (JObject)change.DeepClone();
                    copy["qty"] = qty;
                    items.Add(copy);
                }
            }
        }
    }
}
