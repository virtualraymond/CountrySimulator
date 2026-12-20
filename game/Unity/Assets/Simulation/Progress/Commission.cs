using System;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static class Commission
    {
        const double Share = .5;

        public static JObject Run(JObject packet)
        {
            var issuers = new JArray();
            bool monthEnd = (bool)packet["monthEnd"];
            foreach (var row in packet["active"])
            {
                double tariff = (double)row["tariff"];
                double due = Math.Min(Share * tariff, Math.Min(Math.Max(0, (double)row["cash"]),
                    Math.Max(0, (double)row["debt"])));
                var payments = new JArray();
                double redeemed = 0;
                if (due > 0)
                {
                    // Use the sum of outstanding face values as the denominator.
                    // Keep both sums in the bond list's original order.
                    double face = 0;
                    foreach (var bond in row["bonds"])
                        if ((double)bond[1] > 0) face += (double)bond[1];
                    if (face > 0)
                        foreach (var bond in row["bonds"])
                        {
                            double balance = (double)bond[1];
                            if (!(balance > 0)) continue;
                            double amount = Math.Min(Math.Max(0, due * balance / face), balance);
                            payments.Add(new JArray(bond[0], amount));
                            redeemed += amount;
                        }
                }

                double month = (double)row["month"] + redeemed;
                issuers.Add(new JObject {
                    ["n"] = row["n"], ["payments"] = payments,
                    ["tariff"] = (double)row["totalTariff"] + tariff,
                    ["paid"] = (double)row["paid"] + redeemed,
                    ["month"] = month, ["report"] = monthEnd && month > 0
                });
            }
            return new JObject { ["issuers"] = issuers, ["share"] = Share };
        }
    }
}
