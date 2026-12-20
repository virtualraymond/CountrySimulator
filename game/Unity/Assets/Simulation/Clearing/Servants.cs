using System;
using System.Collections.Generic;
using System.IO;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    // Stage 5 ends after population changes, so these heads can differ from
    // the ones used to place orders. Unmet orders still use this week's book.
    public static class Servants
    {
        public static double[] PlanServants(HouseholdPrices needs, double[] heads, double[] ds)
        {
            var want = new double[heads.Length];
            for (int g = 0; g < heads.Length; g++)
                if (heads[g] > 0) want[g] = ds[g] * heads[g] / needs.Hps;
            return want;
        }

        // Each distinct staple has one column of orders, in first-item order.
        public static double[] UnmetStaple(GameTables tables, HouseholdPrices needs,
            double[] ordered, double[] bought, double[][] ordersByGood, double[] flatOrders=null)
        {
            if (needs.Staple < 0) return null;
            var items = needs.List[needs.Staple].Items;
            var indices = new List<int>();
            foreach (var item in items)
                if (!item.IsService && !indices.Contains(item.Index)) indices.Add(item.Index);
            if (flatOrders==null && indices.Count != ordersByGood.Length) throw new InvalidDataException("Staple order columns");
            int np = needs.NP, ns = ordered.Length / np, ng = tables["goods"].Count;
            double[] unmet = null;
            for (int s = 0; s < ns; s++)
            {
                double u = 0;
                int start = s * np;
                for (int g = start; g < start + np; g++)
                    u += Math.Max(0, ordered[g] - bought[g]);
                if (!(u > 0)) continue;
                for (int j = 0; j < indices.Count; j++)
                {
                    double amount = 0;
                    int k = indices[j];
                    if(flatOrders!=null)
                    {
                        for(int g=start;g<start+np;g++) amount+=flatOrders[g*ng+k];
                    }
                    else for (int g = start; g < start + np; g++) amount += ordersByGood[j][g];
                    if (amount > 0) continue;
                    unmet ??= new double[ns * ng];
                    unmet[s * ng + k] = needs.Packages == null ? u :
                        u / ((double)tables["goods"][k]["basePrice"] / (double)tables["goods"][items[0].Index]["basePrice"]);
                }
            }
            return unmet;
        }

        static string Encode(double[] column)
        {
            if (column == null) return null;
            var bytes = new byte[column.Length * 8];
            Buffer.BlockCopy(column, 0, bytes, 0, bytes.Length);
            return Convert.ToBase64String(bytes);
        }

        public static JObject Run(JObject packet, GameTables tables)
        {
            if ((string)packet["data"] == null) return new JObject();
            var needs = HouseholdBudget.PricesFor(tables);
            var bytes = Convert.FromBase64String((string)packet["data"]);
            int groups = tables["states"].Count * needs.NP;
            int size = groups * 8, pos = 0;
            if (size <= 0 || bytes.Length < 4 * size || bytes.Length % size != 0)
                throw new InvalidDataException("Household order dimensions");
            double[] Read()
            {
                var column = new double[groups];
                Buffer.BlockCopy(bytes, pos, column, 0, size);
                pos += size;
                return column;
            }
            var want = PlanServants(needs, Read(), Read());
            var ordered = Read();
            var bought = Read();
            var byGood = new double[bytes.Length / size - 4][];
            for (int i = 0; i < byGood.Length; i++) byGood[i] = Read();
            return new JObject {
                ["svcWant"] = Encode(want),
                ["unmetStaple"] = Encode(UnmetStaple(tables, needs, ordered, bought, byGood))
            };
        }
    }
}
