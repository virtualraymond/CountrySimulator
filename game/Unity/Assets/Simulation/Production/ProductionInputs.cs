using System;
using System.Collections.Generic;
using System.Linq;
using Ledger.Simulation.Markets;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation.Production
{
    // One instance per clearing week. All output markets of a building share its
    // first posting, so they use its stock exactly once and see the same fill.
    public sealed class ProductionInputs
    {
        public const double MinThroughput = .5, ShortFill = .95;
        readonly JObject world;
        readonly GameTables tables;
        readonly Action<JObject> reason;
        readonly JObject[] buildings;
        readonly ProductionPlan plan;
        readonly string[] services;
        readonly int[] nations;
        readonly byte[] tech;
        readonly sbyte[] union;
        readonly double[] output, demand;
        readonly double?[] factors, construction;
        readonly int width, sector;
        readonly Dictionary<int, int> caps = new Dictionary<int, int>();
        public MarketStocks Stocks { get; }
        public double[] Used { get; }


        public ProductionInputs(JObject world, GameTables tables, Recipes recipes, Action<JObject> reason = null,
            MarketStocks stocks = null, double[] used = null, ProductionPlan plan = null, NativeWorld native = null)
        {
            T[] Read<T>(JToken a) => a is JObject data ? native == null ? (T[])SaveArrays.Decode(data) : native.Column<T>(data) : null;
            this.world = world;
            this.tables = tables;
            this.reason = reason;
            width = tables["goods"].Count;
            services = (tables.Has("services") ? tables.Rows("services") :
                tables.Rows("goods").Where((_, i) => MarketOrder.ServiceSlot(tables, i)))
                .Select(x => (string)x["id"]).ToArray();
            sector = recipes.ServiceIndex("construction");
            nations = Read<int>(world["states"]["nation"]);
            tech = Read<byte>((world["nations"] as JObject)?["tech"]);
            union = Read<sbyte>((world["diplo"] as JObject)?["union"]);
            output = Read<double>((world["politics"] as JObject)?["outMult"]);
            demand = Read<double>((world["services"] as JObject)?["demand"]);
            Stocks = stocks ?? new MarketStocks(new MarketGoods(tables),
                Read<double>(world["stocks"]["qty"]), Read<double>(world["stocks"]["inQty"]),
                Read<double>(world["stocks"]["store"]));
            Used = used ?? Read<double>(world["flows"]["used"]);
            buildings = world["buildings"].Children<JObject>().ToArray();
            this.plan = plan ?? new ProductionPlan(tables, world, recipes);
            factors = new double?[buildings.Length];
            construction = new double?[nations.Length];
        }

        // The rest of clearing can borrow these same arrays and flush them once.
        public void Flush()
        {
            world["stocks"]["inQty"] = SaveArrays.Encode("Float64Array", Stocks.InQty);
            world["flows"]["used"] = SaveArrays.Encode("Float64Array", Used);
        }

        int Cap(int n)
        {
            if (n < 0) return 20;
            if (caps.TryGetValue(n, out int value)) return value;
            bool Knows(string id)
            {
                if (tech == null || !tables.Has("techs")) return false;
                int i = tables["techs"].IndexOf(id);
                return i >= 0 && tech[n * tables["techs"].Count + i] == 1;
            }
            value = 20 + (Knows("P-45") ? 10 : 0) + (Knows("P-51") ? 20 : 0);
            if (union != null && union[n] >= 0)
            {
                var bloc = world["diplo"]["blocs"].FirstOrDefault(x => (int)x["leader"] == union[n]);
                if ((int?)(bloc?["principles"] as JObject)?["transport"] >= 3) value += 10;
            }
            return caps[n] = value;
        }

        public double EconomyOfScale(JObject building)
        {
            double levels = Scalar.OptionalReal(building["levels"]) ?? 0;
            string type = BuildingMetrics.KindOf(building);
            if (levels <= 1 || BuildingMetrics.Plot(building) || type == "construction") return 1;
            string group = (string)tables.Find("buildings", type)?["group"] ?? "";
            if (type != "tenements" && type != "university" && type != "government_offices" &&
                !group.StartsWith("Land", StringComparison.Ordinal) && !group.StartsWith("Mines", StringComparison.Ordinal) &&
                !group.StartsWith("Works", StringComparison.Ordinal)) return 1;
            return 1 + .01 * (Math.Min(levels, Cap(nations[BuildingMetrics.StateOf(building)])) - 1);
        }

        public bool Stopped(int buildingIndex)
        {
            if (output == null) return false;
            var bd = buildings[buildingIndex];
            int cls = Scalar.OptionalInteger(world["politics"]["typeCls"][BuildingMetrics.KindOf(bd)]) ?? 3;
            return output[BuildingMetrics.StateOf(bd) * 4 + cls] == 0;
        }

        public double ConstructionUse(int state)
        {
            if (construction[state] is double cached) return cached;
            if (sector < 0 || demand == null || (int)world["week"] < 1) return 1;
            int n = nations[state];
            bool Own(int s) => n < 0 ? s == state : nations[s] == n;
            double capacity = 0, sites = 0;
            for (int s = 0; s < nations.Length; s++)
            {
                if (!Own(s)) continue;
                foreach (int b in plan.ServiceSellers[s * services.Length + sector])
                {
                    var o = Array.Find(plan.Methods[b].Outputs, f => f.IsService && f.Index == sector);
                    if (o != null) capacity += o.PerCapacity * (double)buildings[b]["capacity"] * (double)buildings[b]["run"];
                }
            }
            foreach (var site in world["sites"] as JArray ?? new JArray())
            {
                if (!Own((int)site["state"]) || (bool?)site["done"] == true || (bool?)site["abandoned"] == true ||
                    site["retool"] is JObject || (bool?)site["retool"] == true || !((double?)site["crewWeeks"] > 0)) continue;
                sites += Math.Min((double?)site["rate"] ?? 20, Math.Max(0, (double)site["crewWeeks"] - (double)site["workDone"]));
            }
            double wanted = Math.Max(demand[state * services.Length + sector], sites);
            double use = capacity > 0 ? Math.Min(1, wanted / capacity) : 0;
            for (int s = 0; s < nations.Length; s++) if (Own(s)) construction[s] = use;
            return use;
        }

        static double Delivered(JArray fills, int i) => fills != null && i < fills.Count ? (double?)fills[i] ?? 1 : 1;
        double Running(JObject b, double scale) =>
            (double)b["capacity"] * (double)b["run"] * scale * EconomyOfScale(b);

        public (double factor, int[] shortages) InputFactor(JObject building, Recipe recipe, double scale = 1)
        {
            double running = Running(building, scale), lowest = 1;
            var fills = building["inFill"] as JArray;
            List<int> shortages = null;
            for (int i = 0; i < recipe.Inputs.Length; i++)
            {
                var input = recipe.Inputs[i];
                if (!(input.PerCapacity > 0)) continue;
                double d;
                if (input.IsService) d = Delivered(fills, i);
                else
                {
                    double need = input.PerCapacity * running;
                    d = need > 0 ? Math.Min(1, Stocks.InOf(building, input.Index) / need) : 1;
                    if (fills != null)
                    {
                        while (fills.Count <= i) fills.Add(JValue.CreateNull());
                        ((JValue)fills[i]).Value = d;
                    }
                }
                if (d < lowest) lowest = d;
                if (d < ShortFill) (shortages ??= new List<int>()).Add(i);
            }
            double factor = MinThroughput + (1 - MinThroughput) * lowest;
            if (building["inFactor"] is JValue old) old.Value = factor; else building["inFactor"] = factor;
            return (factor, shortages?.ToArray() ?? Array.Empty<int>());
        }

        public void UseInputs(JObject building, Recipe recipe, double scale, double factor)
        {
            if (!(factor > 0)) return;
            double running = Running(building, scale);
            foreach (var input in recipe.Inputs)
            {
                if (input.IsService || !(input.PerCapacity > 0)) continue;
                double take = Math.Min(input.PerCapacity * running * factor, Stocks.InOf(building, input.Index));
                if (!(take > 0)) continue;
                Stocks.TakeIn(building, input.Index, take);
                Used[(int)building["state"] * width + input.Index] += take;
            }
        }

        public double PostingFactor(int buildingIndex)
        {
            if (factors[buildingIndex] is double hit) return hit;
            var b = buildings[buildingIndex];
            var r = plan.Methods[buildingIndex];
            double scale = r.Inputs.Length > 0 && sector >= 0 && (string)b["type"] == "construction"
                ? ConstructionUse((int)b["state"]) : 1;
            var (factor, shortages) = InputFactor(b, r, scale);
            if (r.Inputs.Length > 0)
            {
                factors[buildingIndex] = factor;
                if (!Stopped(buildingIndex)) UseInputs(b, r, scale, factor);
            }
            bool shortage = factor < ShortFill;
            b["acct"]["shortInputs"] = new JArray(shortages);
            if ((bool?)b["short"] == shortage) return factor;
            b["short"] = shortage;
            if (reason == null) return factor;
            var because = new JArray();
            foreach (int i in shortages)
            {
                var item = r.Inputs[i];
                string id = item.IsService ? services[item.Index] : (string)tables["goods"][item.Index]["id"];
                because.Add(new JObject { ["factor"] = "input_fill", ["value"] = Delivered(b["inFill"] as JArray, i), ["id"] = id });
            }
            var record = new JObject {
                ["kind"] = "produce", ["actor"] = new JObject { ["type"] = "building", ["id"] = b["id"] },
                ["act"] = shortage ? "short" : "supplied", ["amount"] = factor, ["because"] = because
            };
            if (shortage && shortages.Length > 0)
                record["target"] = new JObject { ["type"] = r.Inputs[shortages[0]].IsService ? "service" : "good", ["id"] = because[0]["id"] };
            reason(record);
            return factor;
        }
    }
}
