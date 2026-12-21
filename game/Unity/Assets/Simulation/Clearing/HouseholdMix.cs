using System;
using System.IO;
using System.Runtime.CompilerServices;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed class HouseholdMix
    {
        static readonly ConditionalWeakTable<GameTables, HouseholdMix> Cache =
            new ConditionalWeakTable<GameTables, HouseholdMix>();
        readonly HouseholdPrices needs;
        readonly int goods;

        public HouseholdMix(GameTables tables, HouseholdPrices prices = null)
        {
            needs = prices ?? new HouseholdPrices(tables);
            goods = tables["goods"].Count;
        }

        public void MixStep(int state, byte[] can, double[] mix,
            double[] goodsPrices, double[] goodsBase, double[] servicePrices, double[] serviceBase,
            bool snap, double[] targets)
        {
            int offset = state * needs.NSlots;
            foreach (var need in needs.List)
            {
                double total = 0;
                var items = need.Items;
                for (int j = 0; j < items.Length; j++)
                {
                    var item = items[j];
                    int i = item.Index;
                    if (!item.IsService && can[i] != 1) { targets[j] = 0; continue; }
                    int index = state * (item.IsService ? needs.NK : goods) + i;
                    double price = (item.IsService ? servicePrices : goodsPrices)?[index] ?? 0;
                    double basis = (item.IsService ? serviceBase : goodsBase)?[index] ?? 0;
                    targets[j] = item.Weight * (basis > 0 && price > 0 ? basis / price : 1);
                    total += targets[j];
                }
                // Only the first good is the default, even if later items
                // would be available as substitutes.
                if (!(total > 0) && (items[0].IsService || can[items[0].Index] == 1))
                    targets[0] = total = 1;
                for (int j = 0; j < items.Length; j++)
                {
                    int i = offset + items[j].Slot;
                    double target = total > 0 ? targets[j] / total : 0;
                    if (snap) { mix[i] = target; continue; }
                    double gap = target - mix[i];
                    double cap = .01 + .09 * Math.Min(1, Math.Abs(gap));
                    mix[i] += Math.Max(-cap, Math.Min(cap, gap));
                }
            }
        }

        static double[] Prices(JToken field, int count)
        {
            if ((string)field == null) return null;
            var data = Convert.FromBase64String((string)field);
            int offset = (count + 7) / 8;
            var values = new double[count];
            for (int i = 0; i < count; i++)
            {
                if ((data[i >> 3] & (1 << (i & 7))) == 0) continue;
                values[i] = BitConverter.ToDouble(data, offset);
                offset += 8;
            }
            if (offset != data.Length) throw new InvalidDataException("Unexpected price count");
            return values;
        }

        public static JObject Run(JObject packet, GameTables tables) =>
            Cache.GetValue(tables, t => new HouseholdMix(t)).Compute(packet);

        JObject Compute(JObject packet)
        {
            var can = Convert.FromBase64String((string)packet["can"]);
            byte[] data = Convert.FromBase64String((string)packet["mix"]);
            int states = needs.NSlots == 0 ? 0 : data.Length / (8 * needs.NSlots);
            var goodsPrices = Prices(packet["goodsPrices"], states * goods);
            var goodsBase = Prices(packet["goodsBase"], states * goods);
            var servicePrices = Prices(packet["servicePrices"], states * needs.NK);
            var serviceBase = Prices(packet["serviceBase"], states * needs.NK);
            var mix = new double[states * needs.NSlots];
            if (data.Length != mix.Length * 8) throw new InvalidDataException("Unexpected household mix count");
            Buffer.BlockCopy(data, 0, mix, 0, data.Length);
            var targets = new double[needs.NSlots];
            for (int s = 0; s < states; s++)
                MixStep(s, can, mix, goodsPrices, goodsBase, servicePrices, serviceBase, (bool)packet["snap"], targets);
            Buffer.BlockCopy(mix, 0, data, 0, data.Length);
            return new JObject { ["data"] = Convert.ToBase64String(data) };
        }
    }
}
