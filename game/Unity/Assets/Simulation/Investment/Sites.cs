using System;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static class Sites
    {
        const double Eps = 1e-9;

        public static JObject Run(JObject packet, GameTables tables)
        {
            var results = new JArray();
            double crew = (double)packet["crew"];
            foreach (var row in packet["rows"]) results.Add(Progress(row, crew));
            return new JObject { ["rows"] = results };
        }

        static JObject Progress(JToken row, double crew)
        {
            double Read(string field, double fallback = 0) => (double?)row[field] ?? fallback;
            double age = Read("age") + 1, work = Read("work"), total = Read("total");
            double remaining = Math.Max(0, total - work), price = Read("price");
            double left = remaining * (price > 0 ? price : crew * Read("wage"));
            var materials = (JArray)row["materials"];
            foreach (var m in materials)
                left += Math.Max(0, (double)m[1] - (double)m[2] - (double)m[3]) * (double)m[5];
            double bill = left * 1.05;
            double shortfall = bill - Read("cash") - Read("credit");
            var result = new JObject { ["i"] = row["i"], ["age"] = age, ["bill"] = bill };
            if ((bool)row["private"] && shortfall > 0)
            {
                result["topup"] = shortfall;
                result["cover"] = 10 * shortfall;
            }

            double bought = Math.Min(Read("cp") * Read("speed"), remaining);
            if (bought > 0)
            {
                work = Math.Min(total, work + bought);
                result["work"] = work;
                result["sector"] = Read("sector") + bought;
            }
            result["bought"] = bought;
            result["pay"] = Read("pay");
            result["receipt"] = Read("pay") > 0;
            bool arrived = false;
            double fill = 1;
            foreach (var delivery in row["deliveries"])
            {
                double got = (double)delivery[0], wanted = (double)delivery[1];
                if (got > Eps) arrived = true;
                if (wanted > Eps) fill = Math.Min(fill, got / wanted);
            }

            bool retool = (bool)row["retool"], equipped = true;
            double done = total > 0 ? Math.Min(1, work / total) : 0;
            var skip = new JObject();
            foreach (var m in materials)
            {
                double required = (double)m[1], got = (double)m[2];
                if (retool)
                {
                    if (!(got >= .99 * required - Eps)) equipped = false;
                    continue;
                }
                // Undelivered materials for work already done are waived.
                double gap = (required - (double)m[4]) * done - got;
                if (gap > (double)m[3] + Eps) skip[(string)m[0]] = gap;
            }
            if (!retool) result["fill"] = fill;
            if (skip.Count > 0) result["skip"] = skip;

            double ask = Read("ask"), post = Read("post");
            bool stalled = ask > Eps && post < ask - Eps;
            if (stalled != (bool)row["stall"])
            {
                result["stall"] = stalled ? 1 : 0;
                result["fraction"] = work / Math.Max(Eps, total);
            }
            result["post"] = post;
            bool idle = retool ? !arrived : work + Eps < total && !(bought > Eps) && !arrived && !(post > Eps);
            double stuck = idle ? Read("stuck") + 1 : 0;
            if (stuck >= 52)
            {
                result["foreclose"] = new JObject { ["factor"] = stalled ? "no_cash" : "no_progress", ["value"] = 52 };
                stuck = 0;
            }
            result["stuck"] = stuck;

            // The last level opens with the site's outstanding cash and loan.
            double size = Read("size");
            if (!retool && !(bool)row["rail"] && size > 1)
            {
                double all = Read("all", size);
                double levels = Math.Min(Math.Floor(all * Math.Min(1, work / total) + Eps), all - 1) - (all - size);
                if (levels > 0) result["levels"] = levels;
            }
            if (equipped && work + Eps >= total && (total > 0 || age >= Read("weeks")))
            {
                result["finish"] = true;
                return result;
            }
            double rate = Math.Min(Read("rate", 20), Math.Max(0, total - work));
            double fraction = total > 0 ? Math.Min(1, (work + rate) / total) : Math.Min(1, (age + 1) / Math.Max(1, Read("weeks")));
            var want = new JObject();
            foreach (var m in materials)
            {
                string id = (string)m[0];
                double fallback = (double)m[4], waived = (double?)skip[id] ?? (double)m[3];
                want[id] = Math.Max(0, ((double)m[1] - fallback) * fraction + fallback - (double)m[2] - waived);
            }
            result["want"] = want;
            return result;
        }
    }
}
