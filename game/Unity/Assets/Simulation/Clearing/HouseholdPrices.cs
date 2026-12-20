using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    // Immutable table lookups shared by every state and household budget.
    public sealed class HouseholdPrices
    {
        public sealed class Item
        {
            public readonly string Id;
            public readonly int Index, Slot;
            public readonly bool IsService;
            public readonly double Weight, Min, Max;

            internal Item(JToken row, int index, int slot, bool service)
            {
                Id = (string)row["good"];
                Index = index;
                Slot = slot;
                IsService = service;
                Weight = Number(row["weight"], 1);
                Min = Number(row["min"], 0);
                Max = Number(row["max"], 1);
            }
        }

        public sealed class Need
        {
            public readonly string Id;
            public readonly Item[] Items;
            public bool Lodging => Id == "lodging";
            internal Need(string id, Item[] items) { Id = id; Items = items; }
        }

        public sealed class Prices
        {
            public readonly double[] Share, Pn, Pb;
            public double Psv;
            internal Prices(int slots, int needs)
            {
                Share = new double[slots];
                Pn = new double[needs];
                Pb = new double[needs];
            }
        }

        public readonly int NP, Co, Sv, NN, Staple, Fine, Lodging, Household, LuxuryFood, NSlots, KDom, NK, StapleGood;
        public readonly bool Test;
        public readonly double RuGood, RuLodging = 1, Hps = 1;
        public readonly double[] Bq, Packages;
        public readonly Need[] List;
        public readonly (int Need, int Slot)[][] Uses;

        readonly int goods, nations, techCount;
        readonly double[] goodBase;
        readonly double?[] serviceBase;
        readonly Gate[] gates;

        static double Number(JToken v, double fallback) =>
            v?.Type == JTokenType.Integer || v?.Type == JTokenType.Float ? (double)v : fallback;

        public HouseholdPrices(GameTables tables, Recipes recipes = null)
        {
            recipes ??= Recipes.Shared(tables);
            goods = tables["goods"].Count;
            nations = tables["nations"].Count;
            techCount = tables.Has("techs") ? tables["techs"].Count : 0;
            Test = !tables.Has("methods");
            RuGood = Test ? 1 : .24;
            NP = tables.Has("professions") ? Math.Max(1, tables["professions"].Count) : 1;
            Co = tables.Has("professions") ? tables["professions"].IndexOf("cottagers") : -1;
            Sv = tables.Has("professions") ? tables["professions"].IndexOf("servants") : -1;
            NK = recipes.ServiceCount;
            KDom = recipes.ServiceIndex("service");
            goodBase = tables.Rows("goods").Select(x => (double?)x["basePrice"] ?? 1).ToArray();
            serviceBase = (tables.Has("services") ? tables.Rows("services") :
                tables.Rows("goods").Where((_, i) => MarketOrder.ServiceSlot(tables, i)))
                .Select(x => (double?)x["basePrice"]).ToArray();

            var needs = new List<Need>();
            var uses = Enumerable.Range(0, goods).Select(_ => new List<(int, int)>()).ToArray();
            int slots = 0;
            bool packages = false;
            foreach (var row in tables.Rows("needs"))
            {
                string id = (string)row["id"];
                if (id == "services" && !(row["values"] is JArray)) continue;
                var items = new List<Item>();
                foreach (var it in row["goods"] as JArray ?? new JArray())
                {
                    string key = (string)it["good"];
                    int k = tables.Has("services") ? recipes.ServiceIndex(key) : -1;
                    int index = k >= 0 ? k : tables["goods"].IndexOf(key);
                    if (index < 0 || (k >= 0 && key == "service")) continue;
                    if (k < 0) uses[index].Add((needs.Count, slots));
                    items.Add(new Item(it, index, slots++, k >= 0));
                }
                if (items.Count == 0) continue;
                needs.Add(new Need(id, items.ToArray()));
                packages |= row["values"] is JArray;
            }
            Uses = uses.Select(entries => entries.ToArray()).ToArray();
            List = needs.ToArray();
            NN = List.Length;
            NSlots = slots;
            int Find(string id) => Array.FindIndex(List, n => n.Id == id);
            Staple = Find("staple_food");
            Lodging = packages ? -1 : Find("lodging");
            Household = Find("household_goods");
            Fine = Find("fine_goods");
            LuxuryFood = Find("luxury_food");
            StapleGood = Staple >= 0 && !List[Staple].Items[0].IsService ?
                List[Staple].Items[0].Index : tables["goods"].IndexOf("grain");

            Bq = new double[NN * 4];
            Packages = packages ? new double[100 * NN] : null;
            int[] levels = { 5, 10, 15, 25 };
            string[] keys = { "subsistence", "basic", "comfortable", "prosperous" };
            for (int i = 0; i < NN; i++)
            {
                var row = tables["needs"][List[i].Id];
                if (packages)
                {
                    if (!(row["values"] is JArray values) || values.Count != 99)
                        throw new InvalidDataException("Missing wealth schedule for " + List[i].Id);
                    double price = goodBase[List[i].Items[0].Index];
                    for (int l = 1; l <= 99; l++) Packages[l * NN + i] = (double)values[l - 1] * .035 / (10 * price);
                }
                for (int k = 0; k < 4; k++) Bq[i * 4 + k] = packages ? Packages[levels[k] * NN + i] :
                    Number(row["basket"]?[keys[k]], 0);
            }
            gates = CompileGates(tables, recipes).ToArray();
        }

        sealed class Gate
        {
            internal int[] Outputs, Tech;
            internal string Group;
            internal int Level;
            internal Gate[] Techniques;

            internal bool Open(int n, int count, byte[] tech, JArray principles)
            {
                if (Group != null)
                {
                    var groups = principles != null && n < principles.Count ? principles[n] as JObject : null;
                    if (((int?)groups?[Group] ?? 0) < Level) return false;
                }
                foreach (int t in Tech)
                {
                    int i = n * count + t;
                    if (t < 0 || t >= count || tech == null || i >= tech.Length || tech[i] != 1) return false;
                }
                if (Techniques == null) return true;
                // A method step and a technique must be open in the same nation.
                foreach (var gate in Techniques) if (gate.Open(n, count, tech, principles)) return true;
                return false;
            }
        }

        static IEnumerable<Gate> CompileGates(GameTables tables, Recipes recipes)
        {
            bool research = tables.Has("techs");
            Gate Compile(JObject row)
            {
                if (research && (bool?)row?["openTech"] == true) return null;
                var p = row?["principle"] as JObject;
                return new Gate {
                    Group = (string)p?["group"], Level = (int?)p?["level"] ?? 0,
                    Tech = research && (bool?)row?["start"] != true && row?["needs"] is JArray ids ?
                        ids.Select(t => t.Type == JTokenType.Integer ? (int)t : tables["techs"].IndexOf((string)t)).ToArray() :
                        Array.Empty<int>()
                };
            }
            foreach (var recipe in recipes.All)
            {
                var row = tables.Find("methods", recipe.Id);
                if (row == null && tables.Has("methods")) continue;
                var gate = Compile(row);
                if (gate == null) continue;
                gate.Outputs = recipe.Outputs.Where(o => !o.IsService).Select(o => o.Index).ToArray();
                if (gate.Outputs.Length > 0) yield return gate;
            }
            var techniques = tables.Rows("methods").ToLookup(row => (string)row["building"], Compile);
            foreach (var step in tables.Rows("methodsteps"))
            {
                var gate = Compile(step);
                if (gate == null || !(step["delta"]?["outputs"] is JArray outputs)) continue;
                gate.Outputs = outputs.Where(o => (double?)o["qty"] > 0).Select(o => tables["goods"].IndexOf((string)o["good"]))
                    .Where(i => i >= 0).ToArray();
                if (gate.Outputs.Length == 0) continue;
                gate.Techniques = techniques[(string)step["building"]].Where(x => x != null).ToArray();
                yield return gate;
            }
        }

        // Compute once per weekly snapshot. Include all positive-capacity
        // buildings, even when closed or using a technology no nation knows.
        public byte[] Makeable(byte[] tech, JArray principles, IEnumerable<Recipe> active, int? nationCount = null)
        {
            var result = new byte[goods];
            int count = nationCount ?? nations;
            foreach (var gate in gates)
            {
                for (int n = 0; n < count; n++)
                {
                    if (!gate.Open(n, techCount, tech, principles)) continue;
                    foreach (int g in gate.Outputs) result[g] = 1;
                    break;
                }
            }
            if (active != null) foreach (var recipe in active)
                foreach (var o in recipe.Outputs) if (!o.IsService) result[o.Index] = 1;
            return result;
        }

        public Prices StatePrices(int state, byte[] can, double[] mix, double[] goods, double[] services,
            double[] goodsBase, double[] servicesBase, double[] wage, Prices reuse=null)
        {
            int g = state * this.goods, k = state * NK, offset = state * NSlots;
            var prices = reuse ?? new Prices(NSlots, NN);
            if(reuse!=null)
            {
                Array.Clear(prices.Share,0,NSlots);
                Array.Clear(prices.Pn,0,NN);
                Array.Clear(prices.Pb,0,NN);
            }
            double Base(Item it) => it.IsService ?
                (goodsBase == null ? serviceBase[it.Index] : null) ?? servicesBase[k + it.Index] :
                goodsBase == null ? goodBase[it.Index] : goodsBase[g + it.Index];
            for (int i = 0; i < NN; i++)
            {
                var items = List[i].Items;
                double total = 0;
                foreach (var it in items) if (it.IsService || can[it.Index] == 1) total += mix[offset + it.Slot];
                for (int j = 0; j < items.Length; j++)
                {
                    var it = items[j];
                    bool ok = it.IsService || can[it.Index] == 1;
                    double share = !ok ? 0 : total > 0 ? mix[offset + it.Slot] / total : j == 0 ? 1 : 0;
                    double basis = Base(it);
                    if (Packages != null) share *= Base(items[0]) / basis;
                    prices.Share[it.Slot] = share;
                    prices.Pn[i] += share * (it.IsService ? services[k + it.Index] : goods[g + it.Index]);
                    prices.Pb[i] += share * basis;
                }
            }
            prices.Psv = (Sv >= 0 ? wage[state * NP + Sv] : 0) + Hps * (12.0 / 52) *
                (1.1 * RuGood * (Staple >= 0 ? prices.Pn[Staple] : 0) +
                  .5 * RuLodging * (Lodging >= 0 ? prices.Pn[Lodging] : 0));
            return prices;
        }
    }
}
