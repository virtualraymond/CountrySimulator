using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    // core/commands/index.js. These orders change policy only. Store purchases
    // and releases are settled by the markets, never by command validation.
    internal static class StandingOrders
    {
        static string Id(JToken value) => value?.Type == JTokenType.String ? (string)value : null;
        static bool Number(JToken value) => value?.Type == JTokenType.Integer || value?.Type == JTokenType.Float;
        static bool Enabled(JToken value) => value == null || (value.Type != JTokenType.Null &&
            (value.Type != JTokenType.Boolean || (bool)value) && (!Number(value) || (double)value != 0) && Id(value) != "");

        // Output modifiers use relational comparisons in JS, unlike the strict
        // finite-number test for store orders. Null, booleans and numeric text
        // are converted before the value is stored in the Float64Array.
        static double Multiplier(JToken value)
        {
            if (value?.Type == JTokenType.Null) return 0;
            if (value?.Type == JTokenType.Boolean) return (bool)value ? 1 : 0;
            if (Number(value)) return (double)value;
            if (value is JArray items)
                return items.Count == 0 ? 0 : items.Count == 1 && items[0].Type != JTokenType.Boolean ? Multiplier(items[0]) : double.NaN;
            string text = Id(value)?.Trim();
            if (text == "") return 0;
            if (text?.Length > 2 && text[0] == '0')
            {
                int radix = char.ToLowerInvariant(text[1]) switch { 'x' => 16, 'b' => 2, 'o' => 8, _ => 0 };
                if (radix > 0)
                {
                    int total = 0;
                    foreach (char c in text.Substring(2))
                    {
                        int d = "0123456789abcdef".IndexOf(char.ToLowerInvariant(c));
                        if (d < 0 || d >= radix) return double.NaN;
                        total = total * radix + d;
                        if (total > 10) return double.NaN;
                    }
                    return total;
                }
            }
            return double.TryParse(text, NumberStyles.Float, CultureInfo.InvariantCulture, out double result) ? result : double.NaN;
        }

        public static void Apply(SaveEnvelope save, GameTables tables, JObject cmd)
        {
            Apply(save.State,tables,cmd);
        }

        internal static void Apply(JObject world, GameTables tables, JObject cmd,ColumnAccess columns=default)
        {
            var nations = world["nations"];
            var args = cmd["args"] as JObject;
            string kind = (string)cmd["kind"];
            void Reject(string code) => ((JArray)world["alerts"]).Add(new JObject
            {
                ["week"] = world["week"], ["kind"] = "command-rejected", ["command"] = kind, ["code"] = code
            });
            int Index(string table, string key) => key == null || !tables.Has(table) ? -1 : tables[table].IndexOf(key);
            string nation = Id(cmd["nation"]), good = Id(args?["good"]), state = Id(args?["state"]);
            int n = Index("nations",nation);
            if (kind != "set_output_mod" && n < 0) { Reject("unknown_nation"); return; }

            if (kind == "quarantine")
            {
                var flags = (byte[])columns.Read(nations["quarantine"]);
                flags[n] = (byte)(args?["on"] != null && Enabled(args["on"]) ? 1 : 0);
                columns.Write(nations,"quarantine","Uint8Array",flags);
                return;
            }
            if (kind == "set_economic_system")
            {
                int step = Id(args?["law"]) switch
                {
                    "traditional" or "economic_system.traditional_order" => 0,
                    "market" or "economic_system.market_economy" => 1,
                    "mixed" or "economic_system.mixed_economy" => 2,
                    "planned" or "economic_system.planned_economy" => 3,
                    _ => -1
                };
                if (step < 0) { Reject("unknown_law"); return; }
                var econ = (sbyte[])columns.Read(nations["econ"]);
                econ[n] = (sbyte)step;
                columns.Write(nations,"econ","Int8Array",econ);
                return;
            }
            if (kind == "set_plan_order")
            {
                var order = args?["order"];
                var remaining = new HashSet<string> { "hh_staple", "state", "industry", "other" };
                if (order != null && order.Type != JTokenType.Null &&
                    (!(order is JArray list) || list.Count == 0 || list.Any(t => !remaining.Remove(Id(t)))))
                { Reject("bad_order"); return; }
                nations["planOrder"][n] = order?.DeepClone() ?? JValue.CreateNull();
                return;
            }

            int s = Index("states",state), g = Index("goods",good);
            if (kind != "set_decree" && s < 0) { Reject("unknown_state"); return; }
            if (kind == "set_store_order" && ((int[])columns.Read(world["states"]["nation"]))[s] != n)
            { Reject("not_own_state"); return; }
            if (g < 0) { Reject("unknown_good"); return; }

            void Replace(string field, bool insert, JObject entry)
            {
                var orders = (JArray)nations[field];
                for (int i = orders.Count - 1; i >= 0; i--)
                    if ((string)orders[i]["nation"] == nation && (string)orders[i]["good"] == good &&
                        (field == "decrees" || (string)orders[i]["state"] == state)) orders.RemoveAt(i);
                if (insert) orders.Add(entry);
            }
            if (kind == "set_decree")
            {
                bool on = Enabled(args?["on"]);
                string buildingType = Id(args?["buildingType"]);
                if (on && Index("buildings",buildingType) < 0) { Reject("unknown_building"); return; }
                Replace("decrees",on,new JObject { ["nation"]=nation, ["good"]=good, ["buildingType"]=buildingType });
            }
            else if (kind == "set_store_order")
            {
                var qtyWeek = args?["qtyWeek"];
                if (!Number(qtyWeek) || double.IsNaN((double)qtyWeek) || double.IsInfinity((double)qtyWeek))
                { Reject("bad_qty"); return; }
                Replace("storeOrders",(double)qtyWeek != 0,new JObject { ["nation"]=nation, ["state"]=state, ["good"]=good,
                    ["qtyWeek"]=qtyWeek });
            }
            else if (kind == "set_output_mod")
            {
                double mult = Multiplier(args?["mult"]);
                if (!(mult >= 0 && mult <= 10)) { Reject("bad_mult"); return; }
                var output = (double[])columns.Read(world["mods"]["output"]);
                output[s * (int)world["dims"]["nGoods"] + g] = mult;
                columns.Write(world["mods"],"output","Float64Array",output);
            }
        }
    }
}
