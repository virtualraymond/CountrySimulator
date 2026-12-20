using System;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static class SwitchFunding
    {
        // Unlike a new building, an equipment order cannot shrink to fit the pool.
        public static JObject Run(JObject packet)
        {
            if (packet["banks"] != null) return Borrow(packet);

            int free = 0;
            foreach (var value in packet["costs"])
            {
                if ((double)value > 0) break;
                free++;
            }
            if (free > 0) return new JObject { ["free"] = free, ["outcome"] = "free_switch" };

            double cost = (double)packet["costs"][0], budget = (double)packet["budget"], k = (double)packet["k"];
            double equity = Math.Min(cost, Math.Max(0, budget) * k);
            double loan = cost - equity;
            var mats = new JObject();
            foreach (var line in packet["bill"])
                mats[(string)line[0]] = (double)line[1] * (double)packet["levels"];
            var result = new JObject {
                ["mats"] = mats, ["equity"] = equity, ["budget"] = budget - equity / k,
                ["loan"] = loan > 1e-9 ? loan : 0
            };
            if (loan > 1e-9) result["unfunded"] = cost / k;
            else result["outcome"] = "paid_switch";
            return result;
        }

        static JObject Borrow(JObject packet)
        {
            double loan = (double)packet["loan"];
            JObject lender = null;
            foreach (var row in packet["banks"])
            {
                double amount = loan * (double)row["fx"];
                if (!((double)row["room"] >= amount)) continue;
                if ((bool)row["foreign"])
                {
                    double abroad = (double)row["abroad"];
                    if (abroad + amount > (double)row["limit"] * ((double)row["home"] + abroad + amount)) continue;
                }
                // Equal interest rates keep the first eligible bank in nation order.
                if (lender == null || (double)row["rate"] < (double)lender["rate"])
                    lender = new JObject { ["bank"] = row["id"], ["rate"] = row["rate"], ["amt"] = amount };
            }
            return new JObject { ["outcome"] = lender == null ? "switch_unfunded" : "paid_switch", ["lender"] = lender };
        }
    }
}
