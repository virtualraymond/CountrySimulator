using System;
using System.Collections.Generic;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed class ProductionPlan
    {
        public readonly struct Order
        {
            public readonly int Building, Slot;
            public readonly double Quantity;
            public Order(int building, int slot, double quantity)
            {
                Building = building;
                Slot = slot;
                Quantity = quantity;
            }
        }

        static readonly string[] Accounts = { "made", "sold", "mainSold", "revenue", "wages", "inputs",
            "profit", "madeVal", "eaten", "dividend", "retained", "svc" };
        static readonly string[] PlotAccounts = { "revDues", "revFood", "revFab", "soldFab", "madeF", "subsist", "spoiled" };
        readonly int goods, services;
        readonly GameTables tables;
        public readonly List<int>[] GoodSellers, ServiceSellers;
        public readonly List<Order>[] GoodBuyers, ServiceBuyers;
        public readonly int[] Plots;
        public readonly bool[] Rail;
        public readonly Recipe[] Methods;
        public readonly double[] Carting;

        static List<T>[] Lists<T>(int count)
        {
            var slots = new List<T>[count];
            for (int i = 0; i < count; i++) slots[i] = new List<T>();
            return slots;
        }

        public ProductionPlan(GameTables t, JObject state, Recipes recipes)
        {
            tables = t;
            int states = t["states"].Count;
            goods = t["goods"].Count;
            services = recipes.ServiceCount;
            // Most state-good cells have no building orders. Preserve the
            // building traversal order and allocate only on the first post.
            GoodSellers = new List<int>[states * goods];
            ServiceSellers = Lists<int>(states * services);
            GoodBuyers = new List<Order>[states * goods];
            ServiceBuyers = Lists<Order>(states * services);
            Rail = new bool[states];
            Plots = new int[states];
            Array.Fill(Plots, -1);
            var buildings = (JArray)state["buildings"];
            Methods = new Recipe[buildings.Count];
            Carting = new double[buildings.Count];
            int cart = recipes.ServiceIndex("haulage"), rail = recipes.ServiceIndex("railfreight");
            string staple = (string)t.Find("needs", "staple_food")?["goods"]?.First?["good"] ?? "grain";
            int grain = t["goods"].IndexOf(staple);
            if (grain < 0) grain = t["goods"].IndexOf("grain");
            int fabric = t.Has("methods") ? t["goods"].IndexOf("fabric") : -1;
            for (int b = 0; b < buildings.Count; b++)
            {
                var building = (JObject)buildings[b];
                int s = (int)building["state"];
                var r = Methods[b] = recipes.ForBuilding(building);
                if ((bool?)building["plot"] == true)
                {
                    if (Plots[s] < 0) Plots[s] = b;
                    if (grain >= 0) (GoodSellers[s * goods + grain] ??= new List<int>()).Add(b);
                    if (fabric >= 0) (GoodSellers[s * goods + fabric] ??= new List<int>()).Add(b);
                    continue;
                }
                foreach (var o in r.Outputs)
                {
                    ((o.IsService ? ServiceSellers : GoodSellers)[Cell(s, o)] ??= new List<int>()).Add(b);
                    if (o.IsService && o.Index == rail && (double)building["capacity"] > 0) Rail[s] = true;
                }
                void Buy(Recipe.Flow input, int slot) =>
                    ((input.IsService ? ServiceBuyers : GoodBuyers)[Cell(s, input)] ??= new List<Order>())
                    .Add(new Order(b, slot, input.PerCapacity));
                for (int i = 0; i < r.Inputs.Length; i++) Buy(r.Inputs[i], i);
                for (int i = 0; i < r.Running.Length; i++) Buy(r.Running[i], -3 - i);
                if (cart >= 0) ServiceBuyers[s * services + cart].Add(new Order(b, -2, 0));
            }
        }

        int Cell(int state, Recipe.Flow flow) => state * (flow.IsService ? services : goods) + flow.Index;

        // Stage 1, after commands, flow reset and ledger opening. Return the
        // plan for labour, freight and clearing to share until the close.
        public static ProductionPlan Run(SaveEnvelope save, GameTables tables, Recipes recipes, JArray reasons)
        {
            var state = save.State;
            if ((int)state["week"] == 0) ServiceBases.Initialize(state, tables);
            Harvest.Run(save, tables, reasons);
            ResetAccounts(state);
            var result = new ProductionPlan(tables, state, recipes);
            result.Plan(state, reasons);
            return result;
        }

        // Reuse numeric slots across weeks. The same immutable boxed zero can
        // seed every account until the first posting replaces its value.
        static readonly object AccountZero=0d;
        static void ResetField(JToken account,string field)
        {
            if(account[field] is JValue value && (value.Type==JTokenType.Integer || value.Type==JTokenType.Float))
                value.Value=AccountZero;
            else account[field]=0d;
        }

        public static void ResetAccounts(JObject state)
        {
            int week = (int)state["week"];
            foreach (JObject building in (JArray)state["buildings"])
            {
                if ((int?)building["retool"] > 0) building["retool"] = (int)building["retool"] - 1;
                if (building["ramp"] is JObject ramp && week >= (double)ramp["w0"] + (double)ramp["len"])
                    building.Remove("ramp");
                if (building["runFill"] is JArray fill) fill.Clear();
                var account = building["acct"];
                foreach (string field in Accounts) ResetField(account,field);
                if ((bool?)building["plot"] == true)
                    foreach (string field in PlotAccounts) ResetField(account,field);
            }
        }

        public static double PlannedRun(JObject building, bool fiscal)
        {
            return PlannedRun((bool?)building["mothballed"] == true || (bool?)building["closed"] == true,
                (bool?)building["plot"] == true, (double)building["capacity"],
                fiscal ? (double?)building["runCap"] ?? 1 : 1, (double?)building["moth"] ?? 0);
        }

        public static double PlannedRun(bool closed, bool plot, double capacity, double cap, double moth)
        {
            if (closed) return 0;
            if (plot) return capacity > 0 ? 1 : 0;
            double run = Math.Min(1, Math.Max(0, cap));
            double idle = Math.Min(capacity, moth);
            return idle > 0 ? Math.Min(run, (capacity - idle) / capacity) : run;
        }

        public void Plan(JObject state, JArray reasons)
        {
            var buildings = (JArray)state["buildings"];
            for (int b = 0; b < Methods.Length; b++)
            {
                var building = (JObject)buildings[b];
                double run = PlannedRun(building, state["fiscal"] is JObject);
                NativeWorld.Put(building, "run", run);
                if ((bool?)building["plot"] == true || (bool?)building["mothballed"] == true || (bool?)building["closed"] == true)
                    continue;
                double noted = (double?)building["runNoted"] ?? 1;
                if (Math.Abs(run - noted) < .05) continue;
                var main = Methods[b].MainGood;
                string good = main == null ? null : (string)tables["goods"][main.Index]["id"];
                double held = good == null ? 0 : (double?)building["held"][good] ?? 0;
                double sold = (double?)building["sales"] ?? 0;
                double weeks = held > 0 ? (sold > 0 ? held / sold : 1e9) : 0;
                var reason = new JObject {
                    ["week"] = (int)state["week"], ["kind"] = "produce",
                    ["actor"] = new JObject { ["type"] = "building", ["id"] = building["id"] },
                    ["act"] = run < noted ? "cut" : "raise", ["amount"] = run,
                    ["because"] = new JArray(new JObject { ["factor"] = "held_weeks", ["value"] = weeks })
                };
                if (good != null) reason["target"] = new JObject { ["type"] = "good", ["id"] = good };
                reasons.Add(reason);
                NativeWorld.Put(building, "runNoted", run);
            }
        }
    }
}
