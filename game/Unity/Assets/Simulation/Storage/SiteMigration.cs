using System;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    // Existing projects retain their paid fraction and original discount.
    public static class SiteMigration
    {
        static readonly string[] ProgressTechs = { "S-AD8", "S-HE5", "P-14", "T-12" };

        static double OldCost(string type) => type switch
        {
            "port" => 34.8,
            "wagonyard" => 17,
            "railway" => 69.7,
            "university" => 34.8,
            _ => 0
        };

        public static JObject Run(JObject packet)
        {
            var rates = new JObject();
            foreach (var nation in ((JObject)packet["known"]).Properties())
            {
                int rate = 20;
                foreach (string tech in ProgressTechs)
                    if (nation.Value[tech] != null) rate += 5;
                rates[nation.Name] = rate;
            }

            var changes = new JArray();
            foreach (var site in packet["sites"])
            {
                int rate = (int?)rates[(string)site["nation"]] ?? 20;
                double points = (double)site["crewWeeks"];
                var update = new JObject();
                if (site["build"] != null)
                {
                    double old = OldCost((string)site["type"]);
                    double levels = (double)site["levels"];
                    double discount = old > 0 ? Math.Min(1, points / (levels * old)) : 1;
                    double revised = (double)site["build"] * levels * discount;
                    update["workDone"] = revised * (((double?)site["workDone"] ?? 0) / points);
                    update["crewWeeks"] = revised;
                    update["cpLast"] = 0;
                    points = revised;
                }
                update["rate"] = rate;
                update["weeks"] = Math.Max(1, Math.Ceiling(points / rate));
                changes.Add(new JArray(site["index"],update));
            }
            return new JObject { ["changes"] = changes };
        }
    }
}
