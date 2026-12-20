using System;
using System.IO;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static class DeskRecords
    {
        const int PriceRing = 16, GoldRing = 4;

        // Accumulate each nation's cells in state and good order. Service
        // rows on test maps must not enter the price index.
        static double[] PriceIndices(GameTables tables, double[] data, int owners, int prices, int count)
        {
            int goods = tables["goods"].Count;
            var bases = new double[goods];
            var services = new bool[goods];
            for (int g = 0; g < goods; g++)
            {
                bases[g] = (double?)tables["goods"][g]["basePrice"] ?? 1;
                services[g] = MarketOrder.ServiceSlot(tables, g);
            }
            var sums = new double[count];
            var cells = new int[count];
            for (int s = 0; s < tables["states"].Count; s++)
            {
                int n = (int)data[owners + s];
                if (n < 0 || n >= count) continue;
                for (int g = 0; g < goods; g++)
                {
                    if (services[g]) continue;
                    sums[n] += data[prices + s * goods + g] / bases[g];
                    cells[n]++;
                }
            }
            for (int n = 0; n < count; n++) sums[n] = cells[n] > 0 ? sums[n] / cells[n] : 1;
            return sums;
        }

        public static JObject Run(JObject packet, GameTables tables)
        {
            if ((string)packet["data"] == null) return new JObject();
            int count = tables["nations"].Count, states = tables["states"].Count;
            int week = (int)packet["week"];
            int? weeks = (int?)packet["spendWeeks"], month = (int?)packet["month"];
            bool only = (bool)packet["spendOnly"], labour = (bool)packet["labour"];
            bool quarter = month % 3 == 2;
            int stride = 1 + (only ? 0 : 4) + (month.HasValue ? 2 : 0) + (quarter ? 24 : 0);
            int owners = stride * count, prices = owners + states * (labour ? 3 : 1);
            int length = month.HasValue ? prices + states * tables["goods"].Count : owners;
            var bytes = Convert.FromBase64String((string)packet["data"]);
            if (bytes.Length != length * 8) throw new InvalidDataException("AI desk observation dimensions");
            var data = new double[length];
            Buffer.BlockCopy(bytes, 0, data, 0, bytes.Length);
            var price = month.HasValue ? PriceIndices(tables, data, owners, prices, count) : null;
            var jobless = new double[count];
            var workforce = new double[count];
            if (labour)
                for (int s = 0; s < states; s++)
                {
                    int n = (int)data[owners + s];
                    if (n < 0 || n >= count) continue;
                    jobless[n] += data[owners + states + s];
                    workforce[n] += data[owners + 2 * states + s];
                }

            using var stream = new MemoryStream();
            using var output = new BinaryWriter(stream);
            for (int n = 0; n < count; n++)
            {
                int i = n * stride;
                output.Write(data[i++]);
                if (only) continue;
                bool on = data[i++] != 0;
                double rate = data[i++], stuckWeeks = data[i++], stuck = data[i++];
                if (on && (rate <= .02 + 1e-12 || rate >= .10 - 1e-12))
                {
                    if (stuckWeeks < 32000) stuckWeeks++;
                }
                else { stuckWeeks = 0; stuck = 0; }
                output.Write(stuckWeeks);
                output.Write(stuck);
                if (!month.HasValue) continue;
                double gold = data[i++] + data[i++];
                output.Write(price[n]);
                output.Write(gold);
                if (!quarter) continue;

                double previousPrice = data[i + ((month.Value - 12) % PriceRing + PriceRing) % PriceRing];
                i += PriceRing;
                double previousGold = data[i + ((month.Value - 3) % GoldRing + GoldRing) % GoldRing];
                i += GoldRing;
                double growth = CentralBank.LendGrowth(data[i++], data[i++]);
                double unemployment = data[i] != 0 ? data[i + 1] :
                    !labour ? .06 : workforce[n] > 0 ? jobless[n] / workforce[n] : 0;
                output.Write(previousPrice > 0 ? price[n] / previousPrice - 1 : 0);
                output.Write(growth);
                output.Write(unemployment);
                output.Write(previousGold > 0 ? Math.Max(0, 1 - gold / previousGold) : 0);
            }
            return new JObject {
                ["data"] = Convert.ToBase64String(stream.ToArray()), ["spendOnly"] = only,
                ["spendWeeks"] = weeks.HasValue ? Math.Min(13, weeks.Value + 1) : 13,
                ["shortSlot"] = week % 13, ["longSlot"] = week % 52,
                ["priceSlot"] = month % PriceRing, ["goldSlot"] = month % GoldRing, ["quarter"] = quarter
            };
        }
    }
}
