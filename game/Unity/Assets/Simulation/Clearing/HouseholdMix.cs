using System;
using System.IO;
using System.Linq;
using System.Runtime.CompilerServices;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed class HouseholdMix
    {
        static readonly ConditionalWeakTable<GameTables, HouseholdMix> Cache =
            new ConditionalWeakTable<GameTables, HouseholdMix>();
        readonly HouseholdPrices needs;
        readonly bool[] local;
        readonly int goods, nations;

        public HouseholdMix(GameTables tables, HouseholdPrices prices = null)
        {
            needs = prices ?? new HouseholdPrices(tables);
            goods = tables["goods"].Count;
            nations = tables["nations"].Count;
            local = tables.Rows("goods").Select(r => (bool?)r["local"] == true).ToArray();
        }

        public double[] MarketSupply(int[] owners, double[] supply)
        {
            var orders = new double[nations * goods];
            for (int s = 0; s < owners.Length; s++)
            {
                int offset = owners[s] * goods;
                for (int g = 0; g < goods; g++)
                    orders[offset + g] += Math.Max(0, supply[s * goods + g]);
            }
            return orders;
        }

        public void MixStep(int state, int nation, byte[] can, double[] mix,
            double[] supply, double[] services, double[] orders, bool snap, double[] targets)
        {
            int offset = state * needs.NSlots;
            foreach (var need in needs.List)
            {
                double sum = 0, total = 0;
                var items = need.Items;
                for (int j = 0; j < items.Length; j++)
                {
                    var item = items[j];
                    int i = item.Index;
                    if (!item.IsService && can[i] != 1) { targets[j] = 0; continue; }
                    // Package markets use national sell orders for non-local
                    // items. The browser indexes locality on the goods axis.
                    double amount = orders != null && !local[i] ? orders[nation * goods + i] :
                        item.IsService ? services[state * needs.NK + i] : supply[state * goods + i];
                    targets[j] = amount > 0 ? amount : 0;
                    sum += targets[j];
                }
                for (int j = 0; j < items.Length; j++)
                {
                    var item = items[j];
                    if (!item.IsService && can[item.Index] != 1) continue;
                    double share = sum > 0 ? targets[j] / sum : 0;
                    targets[j] = item.Weight * Math.Min(item.Max, Math.Max(item.Min, share));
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

        static double[] Orders(JToken field, int count)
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
            if (offset != data.Length) throw new InvalidDataException("Unexpected sell order count");
            return values;
        }

        public static JObject Run(JObject packet, GameTables tables) =>
            Cache.GetValue(tables, t => new HouseholdMix(t)).Compute(packet);

        JObject Compute(JObject packet)
        {
            var raw = Convert.FromBase64String((string)packet["owners"]);
            int states = raw.Length / 2;
            var owners = new int[states];
            for (int s = 0; s < states; s++) owners[s] = BitConverter.ToInt16(raw, 2 * s);
            var supply = Orders(packet["goods"], states * goods);
            var services = Orders(packet["services"], states * needs.NK);
            var orders = Orders(packet["orders"], nations * goods);
            if (needs.Packages != null) orders ??= MarketSupply(owners, supply);
            var can = Convert.FromBase64String((string)packet["can"]);
            byte[] data = Convert.FromBase64String((string)packet["mix"]);
            var mix = new double[states * needs.NSlots];
            if (data.Length != mix.Length * 8) throw new InvalidDataException("Unexpected household mix count");
            Buffer.BlockCopy(data, 0, mix, 0, data.Length);
            var targets = new double[needs.NSlots];
            for (int s = 0; s < states; s++)
                MixStep(s, owners[s], can, mix, supply, services, orders, (bool)packet["snap"], targets);
            Buffer.BlockCopy(mix, 0, data, 0, data.Length);
            return new JObject { ["data"] = Convert.ToBase64String(data) };
        }
    }
}
