using System;
using System.Linq;
using System.Runtime.CompilerServices;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static class FreightFloors
    {
        static readonly ConditionalWeakTable<GameTables,Recipes> Cache = new ConditionalWeakTable<GameTables,Recipes>();

        public static string Compute(JObject packet, GameTables tables)
        {
            double[] Read(string key)
            {
                var bytes = Convert.FromBase64String((string)packet[key]);
                var data = new double[bytes.Length / sizeof(double)];
                Buffer.BlockCopy(bytes,0,data,0,bytes.Length);
                return data;
            }
            var recipes = Cache.GetValue(tables,t => Recipes.Shared(t));
            var types = packet["types"].Cast<JObject>().Select(recipes.ForBuilding).ToArray();
            var rows = Read("rows");
            var wages = Read("wages");
            var prices = Read("prices");
            var local = Read("local");
            var bases = Read("bases");
            int states = (int)packet["states"], goods = prices.Length / states;
            int services = recipes.ServiceCount, professions = wages.Length / states;
            var costs = new double[bases.Length];
            var output = new double[bases.Length];
            var floors = Enumerable.Repeat(double.NaN,bases.Length).ToArray();
            foreach (int k in packet["services"].Values<int>())
            {
                // Capacity weights the cost even for temporarily closed producers.
                for (int i = 0; i < rows.Length; i += 3)
                {
                    var recipe = types[(int)rows[i]];
                    int s = (int)rows[i+1], cell = s*services+k;
                    double capacity = rows[i+2];
                    var product = Array.Find(recipe.Outputs,o => o.IsService && o.Index == k);
                    if (product == null || !(product.PerCapacity > 0)) continue;
                    double Price(Recipe.Flow x) => x.IsService ? local[s*services+x.Index] : prices[s*goods+x.Index];
                    double cost = 0;
                    foreach (var job in recipe.Staff) cost += wages[s*professions+job.Profession]*job.PerCapacity;
                    foreach (var x in recipe.Inputs) cost += Price(x)*x.PerCapacity;
                    foreach (var x in recipe.Running) cost += Price(x)*x.PerCapacity;
                    costs[cell] += cost*capacity;
                    output[cell] += product.PerCapacity*capacity;
                }
                for (int cell = k; cell < bases.Length; cell += services)
                    floors[cell] = output[cell] > 0 && bases[cell] > 0
                        ? Math.Min(1.75*.999,Math.Max(.25,costs[cell]/output[cell]/bases[cell])) : .7;
            }
            var data = new byte[floors.Length*sizeof(double)];
            Buffer.BlockCopy(floors,0,data,0,data.Length);
            return Convert.ToBase64String(data);
        }
    }
}
