using System;
using System.Collections.Generic;
using System.Linq;
using System.Runtime.CompilerServices;
using Ledger.Simulation.Markets;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeTraders
    {
        // Stable through goods clearing. The next transaction gets a fresh scratch object.
        sealed class Orders
        {
            public readonly Dictionary<int, double> Plan = new Dictionary<int, double>();
            public readonly Dictionary<int, List<int>> Routes = new Dictionary<int, List<int>>();
            public Orders(NativeWorld w)
            {
                int width = Width(w), area = Area(w), i = 0;
                foreach (var route in w.State["trade"]["routes"])
                {
                    int dst = (int)route["dst"], src = (int)route["src"], good = (int)route["good"];
                    if (dst >= 0 && (double?)route["avg"] > 0)
                    {
                        int key = (int)route["nation"] * area + dst * width + good;
                        Plan.TryGetValue(key, out double amount);
                        Plan[key] = amount + (double)route["avg"];
                    }
                    if (src >= 0)
                    {
                        int key = src * width + good;
                        if (!Routes.TryGetValue(key, out var list)) Routes[key] = list = new List<int>();
                        list.Add(i);
                    }
                    i++;
                }
            }
        }

        static readonly ConditionalWeakTable<JObject, Orders> Books = new ConditionalWeakTable<JObject, Orders>();

        public static void PostSells(NativeWorld w, JArray reasons, JObject scratch, OrderBook book)
        {
            var plan = Books.GetValue(scratch, _ => new Orders(w)).Plan;
            var trade = w.State["trade"];
            var held = Values(w, trade["held"]);
            var inflow = Values(w, trade["inAvg"]);
            var landed = Values(w, trade["landed"]);
            var sold = Values(w, trade["soldAvg"]);
            int area = Area(w);
            for (int k = book.State * Width(w) + book.Item; k < held.Length; k += area)
            {
                double normal = -1;
                if (inflow != null)
                {
                    plan.TryGetValue(k, out double scheduled);
                    double amount = Math.Max(inflow[k], scheduled);
                    if (amount > 0) normal = amount;
                    if (landed[k] > 0 || inflow[k] > 0)
                    {
                        inflow[k] += (landed[k] - inflow[k]) / 13;
                        landed[k] = 0;
                    }
                    if (inflow[k] < 1e-12) inflow[k] = 0;
                }
                double sales = normal;
                if (sold != null)
                {
                    if (!(sold[k] >= 0) && normal >= 0) sold[k] = normal;
                    if (sold[k] >= 0) sales = sold[k];
                }
                if (held[k] > 0) book.AddSell(Holder.Trader, k / area, held[k], -3, sales, 0, 0, normal);
            }
        }

        public static void NoteSold(NativeWorld w, int id, int state, int good, double got)
        {
            var sold = Values(w, w.State["trade"]["soldAvg"]);
            if (sold == null) return;
            int k = id * Area(w) + state * Width(w) + good;
            sold[k] = sold[k] >= 0 ? sold[k] + (got - sold[k]) / 13 : got;
        }

        public static void TakeHeld(NativeWorld w, int id, int state, int good, double qty)
        {
            if (!(qty > 0)) return;
            int i = state * Width(w) + good, j = id * Area(w) + i;
            var held = Values(w, w.State["trade"]["held"]);
            double left = held[j] - qty;
            if (left < -1e-9 * Math.Max(1, qty)) throw new InvalidOperationException("Trader stock underflow");
            held[j] = Math.Max(0, left);
            Values(w, w.State["stocks"]["qty"])[i] -= qty;
        }

        static double Destination(NativeWorld w, int dst, int g)
        {
            if (dst >= 0) return Values(w, w.State["markets"]["pe"])[dst * Width(w) + g];
            int region = -1 - dst, i = region * Width(w) + g;
            var continent = w.State["continent"];
            if (!(continent["overseas"] is JObject o) || w.Column<sbyte>(o["side"])[i] != 1) return 0;
            var bullion = continent["bullion"] as JObject;
            double initial = (double?)bullion?["goldStock0"] ?? 0, current = (double?)bullion?["goldStock"] ?? 0;
            double normal = Values(w, o["normalPurse"])[region] * (initial > 0 && current > 0 ? current / initial : 1);
            if (normal > 0 && Values(w, o["purse"])[region] / normal < .2) return 0;
            return Values(w, o["price"])[i];
        }

        public static void PostBuys(NativeWorld w, JArray reasons, JObject scratch, OrderBook book)
        {
            var index = Books.GetValue(scratch, _ => new Orders(w)).Routes;
            if (!index.TryGetValue(book.State * Width(w) + book.Item, out var routes)) return;
            foreach (int i in routes)
            {
                var r = w.State["trade"]["routes"][i];
                if (!((double?)r["order"] > 0)) continue;
                double conv = (double?)r["conv"] > 0 ? (double)r["conv"] : 1.03;
                double bid = (Destination(w, (int)r["dst"], book.Item) - ((double)r["landed"] - conv * (double)r["srcPrice"])) / conv;
                if (bid > 0) book.AddBuy(Holder.Trader, (int)r["nation"], (double)r["order"], bid, BuyerClass.Trader, tag: i);
            }
        }

        sealed class Group
        {
            public int Nation;
            public readonly JArray Tags = new JArray();
            public double Quantity;
        }

        static int? At(NativeWorld w, JToken t, int i)
        {
            if (t is JArray list) return i < list.Count ? (int?)list[i] : null;
            if (!(t is JObject)) return null;
            var a = w.Column(t);
            return i < a.Length ? Convert.ToInt32(a.GetValue(i)) : (int?)null;
        }

        public static void PostFreightBuys(NativeWorld w, JArray reasons, JObject scratch, OrderBook book, int s, int k)
        {
            var prices = Values(w, w.State["services"]["price"]);
            int key = s * (prices.Length / (int)w.State["dims"]["nStates"]) + k;
            if (!(scratch["freight"]?[key.ToString()] is JArray list)) return;
            var trade = w.State["trade"];
            double bid = prices[key] * 1.75;
            bool pool = (bool?)trade["network"] == true && list.Count > 4;
            var groups = new List<Group>();
            var index = new Dictionary<(int, int?, int?, int?), Group>();
            for (int x = 0; x < list.Count; x += 4)
            {
                var r = trade["routes"][(int)list[x]];
                int tag = (int)list[x + 1], n = (int)r["nation"];
                double basis = (int)r["src"] < 0 ? (double)r["order"] : Math.Max(0, (double)r["waiting"] - ((double?)r["unpaid"] ?? 0));
                double qty = basis * (double)list[x + 2] * (double)list[x + 3];
                if (!(qty > 0)) continue;
                if (!pool)
                {
                    book.AddBuy(Holder.Trader, n, qty, bid, BuyerClass.Trader, tag: tag);
                    continue;
                }
                int slot = tag % 64, i = slot % 16;
                int? mode = slot >= 16 && slot < 32 ? 0 : At(w, r["legMode"] ?? r["modes"], i);
                var groupKey = (n, mode, At(w, r["legs"], mode == 5 ? i + 1 : i), At(w, r["dir"], i));
                if (!index.TryGetValue(groupKey, out var group))
                {
                    index[groupKey] = group = new Group { Nation = n };
                    groups.Add(group);
                }
                group.Quantity += qty;
                group.Tags.Add(tag);
            }
            foreach (var group in groups)
            {
                int tag = (int)group.Tags[0];
                if (group.Tags.Count > 1)
                {
                    var pools = (JArray)(scratch["freightPools"] ??= new JArray());
                    pools.Add(group.Tags);
                    tag = -1 - pools.Count;
                }
                book.AddBuy(Holder.Trader, group.Nation, group.Quantity, bid, BuyerClass.Trader, tag: tag);
            }
        }

        public static void NoteBuy(NativeWorld w, JArray reasons, JObject scratch, int id, int tag, double qty,
            double units, double cost, bool service, int state)
        {
            var routes = w.State["trade"]["routes"];
            if (service)
            {
                double fill = qty > 0 ? Math.Min(1, units / qty) : 1;
                void Apply(int t)
                {
                    int slot = t % 64;
                    var row = routes[t / 64][slot >= 32 ? "fillRail2" : slot >= 16 ? "fillRoad" : "fill"];
                    if (row is JArray values) NativeWorld.Put(values, slot % 16, fill);
                    else Values(w, row)[slot % 16] = fill;
                }
                if (tag < -1)
                {
                    var tags = (JArray)scratch["freightPools"][-tag - 2];
                    for (int j = 1; j < tags.Count; j++) Apply((int)tags[j]);
                    tag = (int)tags[0];
                }
                Apply(tag);
            }
            else
            {
                var r = routes[tag];
                state = (int)r["src"];
                NativeWorld.Put(r, "bought", (double)r["bought"] + units);
                NativeWorld.Put(r, "waiting", (double)r["waiting"] + units);
                Values(w, w.State["stocks"]["qty"])[state * Width(w) + (int)r["good"]] += units;
            }
            int from = Convert.ToInt32(w.Column(w.State["states"]["nation"]).GetValue(state));
            var par = Values(w, w.State["nations"]["par"]);
            var spent = scratch["tradeSpent"] ??= w.AddColumn(new double[(int)w.State["dims"]["nNations"]]);
            Values(w, spent)[id] += cost * (from == id || par == null ? 1 : par[from] / par[id]);
        }
    }
}
