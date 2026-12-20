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
            Scalar.Integer(s["type"]) == type && Scalar.Integer(s["id"]) == n && (s["heldBy"] == null || s["heldBy"].Type == JTokenType.Null));

        public static void Run(NativeWorld w, JArray reasons, JObject scratch, int n, List<JObject>[] offers = null)
        {
            var state = w.State;
            double Law(string name) => state["lawFx"]?[name] is JObject field ?
                NativeWorld.NumberAt(w.Column(field), n) : double.NaN;
            if (!(state["politics"] is JObject) || Law("privateInvest") == 0) return;
            bool forced = Law("privatize") > 0;
            // Forced sales can include state-owned holdings abroad.
            bool indexed = !forced && offers != null;
            if (indexed && offers[n] == null) return;
            var t = NativeData.Tables(w.Data);
            var nation = w.Column(state["states"]["nation"]);
            var pool = w.Column<double>(state["nations"]["ownersCash"]);
            var candidates = new List<(JObject building, double profit)>();
            IEnumerable<JToken> rows = indexed ? (IEnumerable<JToken>)offers[n] : (JArray)state["buildings"];
            foreach (JObject b in rows)
            {
                if (!forced && (Scalar.OptionalInteger(b["saleNation"]) != n || NativeWorld.IntegerAt(nation, Scalar.Integer(b["state"])) != n)) continue;
                string type = Scalar.Text(b["type"]);
                if (Scalar.OptionalFlag(b["closed"]) == true || Scalar.OptionalFlag(b["plot"]) == true || !(Scalar.OptionalReal(b["capacity"]) > 0) ||
                    Infrastructure.Contains(type) || Scalar.OptionalFlag(t.Find("buildings", type)?["public"]) == true ||
                    !(BuildingMetrics.Read(b,BuildingMetrics.Field.Revenue) > BuildingMetrics.Read(b,BuildingMetrics.Field.Cost))) continue;
                if (Scalar.OptionalInteger(b["ownerType"]) != 4 && !((b["shares"] as JArray)?.Count > 1)) continue;
                if (Share(NativeFirms.NormShares(w, b), 4, n) == null) continue;
                double levels = Scalar.OptionalReal(b["levels"]) ?? 0;
                if (!(levels > 0)) levels = Math.Ceiling(Math.Max(Scalar.OptionalReal(b["built"]) ?? 0, Scalar.Real(b["capacity"])) - 1e-6);
                candidates.Add((b, (BuildingMetrics.Read(b,BuildingMetrics.Field.Revenue).Value - BuildingMetrics.Read(b,BuildingMetrics.Field.Cost).Value) / Math.Max(1, levels)));
            }
            foreach (var (b, profit) in candidates.OrderByDescending(x => x.profit))
            {
                var shares = NativeFirms.NormShares(w, b);
                var treasury = Share(shares, 4, n);
                double price = NativeFirms.PrivatizationPrice(w, b);
                if (treasury == null || !(price > 0)) continue;
                double levels = Scalar.Real(treasury["lv"]);
                double k = Math.Min(levels - (treasury["loanIds"].HasValues ? 1 : 0), Math.Floor(Math.Max(0, pool[n]) / price));
                if (!(k > 0)) continue;
                NativeMoney.Pay(w, 3, n, 4, n, k * price);
                var owners = Share(shares, 3, n);
                if (owners == null) shares.Add(owners = NativeFirms.NewShare(3, n, 0));
                double fraction = k / levels, cash = Scalar.Real(treasury["cash"]) * fraction;
                NativeWorld.Put(treasury, "lv", levels - k);
                NativeWorld.Put(treasury, "cash", Scalar.Real(treasury["cash"]) - cash);
                NativeWorld.Put(treasury, "book", Scalar.Real(treasury["book"]) - Scalar.Real(treasury["book"]) * fraction);
                NativeWorld.Put(owners, "lv", Scalar.Real(owners["lv"]) + k);
                NativeWorld.Put(owners, "cash", Scalar.Real(owners["cash"]) + cash);
                NativeWorld.Put(owners, "book", Scalar.Real(owners["book"]) + k * price);
                if (levels == k) treasury.Remove();
                NativeFirms.SyncOwner(b, Scalar.Integer(state["week"]));
                reasons.Add(new JObject { ["week"]=Scalar.Integer(state["week"]), ["kind"]="invest",
                    ["actor"]=new JObject { ["type"]="nation", ["id"]=Scalar.Text(t["nations"][n]["id"]) }, ["act"]="privatized",
                    ["target"]=new JObject { ["type"]="building", ["id"]=Scalar.Text(b["type"]) },
                    ["where"]=new JObject { ["state"]=Scalar.Integer(b["state"]) }, ["amount"]=k * price,
                    ["because"]=new JArray { new JObject { ["factor"]="levels", ["value"]=k },
                    new JObject { ["factor"]="price_level", ["value"]=price }, new JObject { ["factor"]="return",
                    ["value"]=profit } } });
            }
        }
    }
}
