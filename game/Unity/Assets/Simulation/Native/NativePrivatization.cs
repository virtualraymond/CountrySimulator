using System;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static class NativePrivatization
    {
        static readonly HashSet<string> Infrastructure = new HashSet<string>
        {
            "railway", "port", "wagons", "wagonyard", "canal", "levee", "school", "harbour", "construction"
        };

        static JObject Share(JArray shares, int type, int n) => shares.OfType<JObject>().FirstOrDefault(s =>
            (int)s["type"] == type && (int)s["id"] == n && (s["heldBy"] == null || s["heldBy"].Type == JTokenType.Null));

        public static void Run(NativeWorld w, JArray reasons, JObject scratch, int n)
        {
            var state = w.State;
            double Law(string name) => state["lawFx"]?[name] is JObject field ?
                Convert.ToDouble(w.Column(field).GetValue(n)) : double.NaN;
            if (!(state["politics"] is JObject) || Law("privateInvest") == 0) return;
            bool forced = Law("privatize") > 0;
            var t = NativeData.Tables(w.Data);
            var nation = w.Column(state["states"]["nation"]);
            var pool = w.Column<double>(state["nations"]["ownersCash"]);
            var candidates = new List<(JObject building, double profit)>();
            foreach (JObject b in state["buildings"])
            {
                if (!forced && ((int?)b["saleNation"] != n || Convert.ToInt32(nation.GetValue((int)b["state"])) != n)) continue;
                string type = (string)b["type"];
                if ((bool?)b["closed"] == true || (bool?)b["plot"] == true || !((double?)b["capacity"] > 0) ||
                    Infrastructure.Contains(type) || (bool?)t.Find("buildings", type)?["public"] == true ||
                    !((double?)b["revE"] > (double?)b["costE"])) continue;
                if ((int?)b["ownerType"] != 4 && !((b["shares"] as JArray)?.Count > 1)) continue;
                if (Share(NativeFirms.NormShares(w, b), 4, n) == null) continue;
                double levels = (double?)b["levels"] ?? 0;
                if (!(levels > 0)) levels = Math.Ceiling(Math.Max((double?)b["built"] ?? 0, (double)b["capacity"]) - 1e-6);
                candidates.Add((b, ((double)b["revE"] - (double)b["costE"]) / Math.Max(1, levels)));
            }
            foreach (var (b, profit) in candidates.OrderByDescending(x => x.profit))
            {
                var shares = NativeFirms.NormShares(w, b);
                var treasury = Share(shares, 4, n);
                double price = NativeFirms.PrivatizationPrice(w, b);
                if (treasury == null || !(price > 0)) continue;
                double levels = (double)treasury["lv"];
                double k = Math.Min(levels - (treasury["loanIds"].HasValues ? 1 : 0), Math.Floor(Math.Max(0, pool[n]) / price));
                if (!(k > 0)) continue;
                NativeMoney.Pay(w, 3, n, 4, n, k * price);
                var owners = Share(shares, 3, n);
                if (owners == null) shares.Add(owners = NativeFirms.NewShare(3, n, 0));
                double fraction = k / levels, cash = (double)treasury["cash"] * fraction;
                NativeWorld.Put(treasury, "lv", levels - k);
                NativeWorld.Put(treasury, "cash", (double)treasury["cash"] - cash);
                NativeWorld.Put(treasury, "book", (double)treasury["book"] - (double)treasury["book"] * fraction);
                NativeWorld.Put(owners, "lv", (double)owners["lv"] + k);
                NativeWorld.Put(owners, "cash", (double)owners["cash"] + cash);
                NativeWorld.Put(owners, "book", (double)owners["book"] + k * price);
                if (levels == k) treasury.Remove();
                NativeFirms.SyncOwner(b, (int)state["week"]);
                reasons.Add(JObject.FromObject(new { week = (int)state["week"], kind = "invest", actor = new { type = "nation", id = (string)t["nations"][n]["id"] },
                    act = "privatized", target = new { type = "building", id = (string)b["type"] },
                    where = new { state = (int)b["state"] }, amount = k * price,
                    because = new[] { new { factor = "levels", value = k }, new { factor = "price_level", value = price },
                        new { factor = "return", value = profit } } }));
            }
        }
    }
}
