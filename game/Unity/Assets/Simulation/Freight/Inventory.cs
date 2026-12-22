using System.Linq;
using System.Runtime.CompilerServices;
using Ledger.Simulation.Markets;

namespace Ledger.Simulation
{
    // Fixed per-map data for the weekly state-by-good stock count.
    public static class Inventory
    {
        internal static readonly ConditionalWeakTable<GameTables, Catalog> Catalogs = new ConditionalWeakTable<GameTables, Catalog>();

        internal sealed class Catalog
        {
            internal readonly Recipes Recipes;
            internal readonly double[] Cover, Fertility;

            internal Catalog(GameTables t)
            {
                Recipes = global::Ledger.Simulation.Recipes.Shared(t);
                Cover = t.Rows("goods").Select(g => PriceCurve.ForGood((string)g["id"], (string)g["spoil"],
                    (double?)g["spoilWeek"] ?? 0, (double?)g["cover"] ?? 0).Cover).ToArray();
                Fertility = t.Rows("states").Select(s => (double?)s["farmYield"] ?? (double?)s["fertility"] ?? 1).ToArray();
            }
        }
    }
}
