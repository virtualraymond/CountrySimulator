using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Runtime.CompilerServices;
using System.IO;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    // Live building metadata binds one compiled recipe. Standalone packets
    // and table previews have no slot and use the ordinary lookup.
    internal abstract class RecipeSlot
    {
        internal Recipe CurrentRecipe;

        internal static void Change(JObject building,string method)
        {
            building["method"]=method;
            var slot=building.Annotation<RecipeSlot>();
            if(slot!=null)slot.CurrentRecipe=null;
        }
    }

    public sealed class Recipe
    {
        internal RecipeCatalog Catalog;
        public sealed class Flow
        {
            public int Index;
            public bool IsService;
            // Haulage, rail freight and shipping: nothing buys them.
            public bool Unsold;
            public double PerCapacity, CostShare;
            public bool Minor;
        }
        public readonly struct Job
        {
            public readonly int Profession;
            public readonly double PerCapacity;
            public Job(int profession, double quantity) { Profession = profession; PerCapacity = quantity; }
        }
        public string Id, Type;
        public int TypeIndex;
        public Flow[] Inputs = Array.Empty<Flow>(), Outputs = Array.Empty<Flow>(), Running = Array.Empty<Flow>();
        public Job[] Staff = Array.Empty<Job>();
        public bool YieldApplies;
        public Flow MainGood => Array.Find(Outputs, output => !output.IsService);
    }

    public sealed class Recipes
    {
        // A campaign's tables are immutable. Keep their compiled definitions only
        // for the lifetime of that table set, including concurrent report readers.
        static readonly ConditionalWeakTable<GameTables, Lazy<RecipeCatalog>> catalogs =
            new ConditionalWeakTable<GameTables, Lazy<RecipeCatalog>>();
        readonly RecipeCatalog catalog;

        static readonly ConditionalWeakTable<GameTables, Lazy<Recipes>> instances =
            new ConditionalWeakTable<GameTables, Lazy<Recipes>>();
        internal static Recipes Shared(GameTables tables) =>
            instances.GetValue(tables, t => new Lazy<Recipes>(() => new Recipes(t))).Value;

        public Recipes(GameTables tables)
        {
            catalog = catalogs.GetValue(tables, t => new Lazy<RecipeCatalog>(() => new RecipeCatalog(t))).Value;
        }

        public int ServiceCount => catalog.ServiceCount;
        public int ServiceIndex(string id) => catalog.ServiceIndex(id);
        public IReadOnlyList<Recipe> All => catalog.All;
        public Recipe Find(string id) => catalog.Find(id);
        public Recipe ForBuilding(JObject building) => catalog.ForBuilding(building);
        public Recipe ForType(string type) => catalog.ForType(type);
    }

    internal sealed class RecipeCatalog
    {
        readonly GameTables tables;
        readonly ProductionMethods methods;
        readonly ConcurrentDictionary<string, Recipe> lookup = new ConcurrentDictionary<string, Recipe>();
        readonly Dictionary<string, Recipe> fallback = new Dictionary<string, Recipe>();
        readonly Dictionary<string, int> services = new Dictionary<string, int>();
        readonly JObject[] serviceRows;
        readonly double staffScale;
        public int ServiceCount => serviceRows.Length;
        public int ServiceIndex(string id) => services.TryGetValue(id, out int index) ? index : -1;
        public IReadOnlyList<Recipe> All { get; }

        public RecipeCatalog(GameTables t)
        {
            tables = t;
            methods = ProductionMethods.Shared(t);
            serviceRows = t.Has("services") ? t.Rows("services").ToArray() :
                t.Rows("goods").Where((_, i) => MarketOrder.ServiceSlot(t, i)).ToArray();
            for (int i = 0; i < serviceRows.Length; i++) services.Add((string)serviceRows[i]["id"], i);
            double scale = (double?)t.Rows("startMeta").FirstOrDefault()?["staffMult"] ?? 1;
            staffScale = scale > 0 ? scale : 1;
            var byType = t.Rows("methods").ToLookup(row => (string)row["building"]);
            var all = new List<Recipe>();
            foreach (var b in t.Rows("buildings"))
            {
                string type = (string)b["id"];
                if (byType.Contains(type))
                {
                    foreach (var m in byType[type])
                    {
                        var mixed = t.Has("methodsteps") ? methods.ReadComposition((string)m["id"]) : null;
                        all.Add(Compile(b, (string)mixed?["id"] == (string)m["id"] ? mixed : m));
                    }
                }
                else all.Add(Compile(b, null));
            }
            foreach (var recipe in all)
            {
                if (!lookup.TryAdd(recipe.Id, recipe)) throw new InvalidDataException("Duplicate recipe " + recipe.Id);
                if (!fallback.ContainsKey(recipe.Type)) fallback.Add(recipe.Type, recipe);
            }
            All = all.AsReadOnly();
        }

        Recipe.Flow Flow(string id, double qty)
        {
            bool service = services.TryGetValue(id, out int index);
            if (!service) index = tables["goods"].IndexOf(id);
            if (index < 0) throw new InvalidDataException("Unknown input or output " + id);
            return new Recipe.Flow { Index = index, IsService = service, PerCapacity = qty,
                Unsold = id is "haulage" or "railfreight" or "shipping" };
        }

        Recipe.Flow[] Goods(JToken values, double scale) => (values as JArray ?? new JArray())
            .Select(v => Flow((string)v["good"], (double)v["qty"] * (12.0 / 52) * scale)).ToArray();

        double Value(Recipe.Flow f)
        {
            var row = f.IsService ? serviceRows[f.Index] : tables["goods"][f.Index];
            return ((double?)row["basePrice"] ?? 1) * f.PerCapacity;
        }

        Recipe Compile(JObject building, JObject method)
        {
            string type = (string)building["id"];
            var recipe = new Recipe { Catalog=this, Type = type, TypeIndex = tables["buildings"].IndexOf(type),
                Id = (string)method?["id"] ?? type + "#default" };
            bool test = building["output"]?.Type == JTokenType.String || (!tables.Has("methods") && (bool?)building["public"] == true);
            if (test)
            {
                double rate = (double?)building["outPerJobWeek"] ?? 0;
                if (building["inputsPerUnit"] is JObject list)
                    recipe.Inputs = list.Properties().OrderBy(p => p.Name, StringComparer.Ordinal)
                        .Select(p => Flow(p.Name, rate * (double)p.Value)).ToArray();
                if (building["output"]?.Type == JTokenType.String)
                    recipe.Outputs = new[] { Flow((string)building["output"], rate) };
                int p = tables.Has("professions") && building["staffProf"]?.Type == JTokenType.String
                    ? tables["professions"].IndexOf((string)building["staffProf"]) : -1;
                recipe.Staff = new[] { new Recipe.Job(p, 1) };
                recipe.YieldApplies = (bool?)building["yieldApplies"] == true;
            }
            else
            {
                string limit = ((string)building["limit"] ?? "").ToLowerInvariant();
                recipe.YieldApplies = limit.Contains("arable") || limit.Contains("pasture");
                double scale = method != null ? staffScale : 1;
                recipe.Staff = ((method ?? building)["staff"] as JArray ?? new JArray()).Select(row =>
                {
                    int p = tables["professions"].IndexOf((string)row["profession"]);
                    if (p < 0) throw new InvalidDataException("Unknown profession " + row["profession"]);
                    return new Recipe.Job(p, (double)row["qty"] * scale);
                }).ToArray();
                if (method != null)
                {
                    recipe.Inputs = Goods(method["inputs"], scale);
                    recipe.Outputs = Goods(method["outputs"], scale);
                }
                else if (type != "government_offices") recipe.Running = Goods(building["materials"], 1);
            }
            double cost = 0, output = 0;
            foreach (var input in recipe.Inputs) cost += Value(input);
            foreach (var product in recipe.Outputs) output += Value(product);
            foreach (var input in recipe.Inputs)
            {
                input.CostShare = cost > 0 ? Value(input) / cost : 1.0 / recipe.Inputs.Length;
                input.Minor = !test && Value(input) <= .15 * output;
            }
            return recipe;
        }

        public Recipe Find(string id)
        {
            if (id == null) return null;
            if (lookup.TryGetValue(id, out var recipe)) return recipe;
            if (!tables.Has("methodsteps")) return null;
            // Compose a newly requested method once, preserving identity across aliases.
            lock (methods)
            {
                if (lookup.TryGetValue(id, out recipe)) return recipe;
                var row = methods.ReadComposition(id);
                if (row == null) return null;
                string resolved = (string)row["id"];
                if (!lookup.TryGetValue(resolved, out recipe))
                    lookup[resolved] = recipe = Compile(tables["buildings"][(string)row["building"]], row);
                return lookup[id] = recipe;
            }
        }

        public Recipe ForBuilding(JObject building)
        {
            var slot=building.Annotation<RecipeSlot>();
            var current=slot?.CurrentRecipe;
            if(current?.Catalog==this)return current;
            var method=building["method"];
            var recipe = Find(method is JValue token && token.Value is string id ? id : (string)method);
            recipe??=ForType((string)building["type"]);
            if(slot!=null)slot.CurrentRecipe=recipe;
            return recipe;
        }

        public Recipe ForType(string type)
        {
            return fallback.TryGetValue(type, out var recipe) ? recipe :
                new Recipe { Type = type, TypeIndex = -1, Id = type + "#none" };
        }
    }
}
