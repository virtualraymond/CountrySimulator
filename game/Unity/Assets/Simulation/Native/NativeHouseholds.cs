using System;
using System.Linq;
using Newtonsoft.Json.Linq;
using Ledger.Simulation.Markets;

namespace Ledger.Simulation
{
    public static partial class NativeHouseholds
    {
        static double[] Values(NativeWorld w, JToken marker)
        {
            if (marker == null || marker.Type == JTokenType.Null) return null;
            if (marker is JArray a) return a.ToObject<double[]>();
            var array = w.Column(marker);
            return array as double[] ?? array.Cast<object>().Select(Convert.ToDouble).ToArray();
        }

        static string Pack(double[] values)
        {
            if (values == null) return null;
            var bytes = new byte[8 * values.Length];
            Buffer.BlockCopy(values, 0, bytes, 0, bytes.Length);
            return Convert.ToBase64String(bytes);
        }

        static double[] Read(JToken value)
        {
            var bytes = Convert.FromBase64String((string)value);
            var data = new double[bytes.Length / 8];
            Buffer.BlockCopy(bytes, 0, data, 0, bytes.Length);
            return data;
        }

        static void Copy(NativeWorld w, JToken target, JToken value)
        {
            if (target == null) return;
            var dest = w.Column(target);
            var data = Read(value);
            if (data.Length != dest.Length) throw new ArgumentException(target.Path);
            if (dest is double[] d) data.CopyTo(d, 0);
            else for (int i = 0; i < data.Length; i++)
                dest.SetValue(Convert.ChangeType(data[i], dest.GetType().GetElementType()), i);
        }

        public static void PostBuys(NativeWorld w, JArray reasons, JObject scratch, OrderBook book)
            => Post(w, scratch, book, book.State, book.Item, book.IsService);

        public static void PostServiceBuys(NativeWorld w, JArray reasons, JObject scratch, OrderBook book, int s, int k)
            => Post(w, scratch, book, s, k, true);

        static void Post(NativeWorld w, JObject scratch, OrderBook book, int s, int k, bool service)
        {
            var tables = NativeData.Tables(w.Data);
            var needs = HouseholdBudget.PricesFor(tables);
            var hh = scratch["hh"];
            hh["services"] = service;
            // HouseholdBudget fills qG only for goods in a need's item list.
            if (service ? k == needs.KDom : needs.Uses[k].Length == 0) return;
            int width = service ? needs.NK : tables["goods"].Count;
            double price = w.Column<double>(w.State[service ? "services" : "markets"]["pe"])[s * width + k];
            if (!(price > 0)) return;
            var orders = w.Column<double>(hh[service ? "qK" : "qG"]);
            var budget = w.Column<double>(w.State["households"]["budget"]);
            var owners = w.Column<byte>(hh["owners"]);
            for (int p = 0; p < needs.NP; p++)
            {
                int g = s * needs.NP + p;
                double left = Math.Max(0, budget[g]);
                double qty = Math.Min(orders[g * width + k], left / price);
                if (qty > 0) book.AddBuy(Holder.Households, g, qty, left / qty,
                    owners[p] != 0 ? BuyerClass.Elite : BuyerClass.Household);
            }
        }

        sealed class Purchases
        {
            internal readonly HouseholdPrices Needs;
            internal readonly GameTables Tables;
            internal readonly int Goods;
            internal readonly int[] Nations;
            internal readonly double[] Budget, Spent, BuyK, BuyG, Got, QSlot, StapleGot, NeedSpend;
            internal double[] Duty,DutyBase;

            internal Purchases(NativeWorld w,JToken hh)
            {
                Tables=NativeData.Tables(w.Data);
                Needs=HouseholdBudget.PricesFor(Tables);
                Goods=Tables["goods"].Count;
                Nations=w.Column<int>(w.State["states"]["nation"]);
                var h=w.State["households"];
                Budget=w.Column<double>(h["budget"]);
                Spent=w.Column<double>(hh["spent"]);
                BuyK=w.Column<double>(h["buyK"]);
                BuyG=w.Column<double>(h["buyG"]);
                Got=w.Column<double>(hh["got"]);
                QSlot=w.Column<double>(hh["qSlot"]);
                StapleGot=w.Column<double>(hh["stapleGot"]);
                NeedSpend=w.Column<double>(h["needSpend"]);
            }
        }

        public static void NoteBuy(NativeWorld w, JArray reasons, JObject scratch, int id, int good,
            double ordered, double got, double cost)
        {
            var hh=scratch["hh"];
            var columns=hh.Annotation<Purchases>();
            if (columns==null) hh.AddAnnotation(columns=new Purchases(w,hh));
            var needs=columns.Needs;
            var tables=columns.Tables;
            columns.Budget[id] -= cost;
            columns.Spent[id] += cost;
            if ((bool?)hh["services"] == true)
            {
                columns.BuyK[id * needs.NK + good] += cost;
                return;
            }
            int ng = columns.Goods, s = id / needs.NP, k = id * ng + good;
            columns.BuyG[k] += cost;
            var fills = columns.Got;
            double prior = fills[k], left = got;
            fills[k] += got;
            foreach (var (need, slot) in needs.Uses[good])
            {
                if (!(left > 0)) break;
                double planned = columns.QSlot[id * needs.NSlots + slot];
                double qty = Math.Min(left, Math.Max(0, planned - prior));
                prior = Math.Max(0, prior - planned);
                if (!(qty > 0)) continue;
                if (need == needs.Staple || need == needs.LuxuryFood)
                {
                    double ratio = needs.Packages == null ? 1 : (double)tables["goods"][good]["basePrice"] /
                        (double)tables["goods"][needs.List[needs.Staple].Items[0].Index]["basePrice"];
                    columns.StapleGot[id] += qty * ratio;
                }
                columns.NeedSpend[s * needs.NN + need] += cost * (qty / got);
                left -= qty;
            }
            if (cost > 0 && w.State["fiscal"] is JObject fiscal)
            {
                int n = columns.Nations[s];
                double duty = (columns.Duty ??= w.Column<double>(fiscal["duty"]))[n * ng + good];
                if (duty > 0) (columns.DutyBase ??= w.Column<double>(w.State["flows"]["dutyBase"]))[s] += duty * cost;
            }
        }

        public static void AfterMarket(NativeWorld w, JObject scratch, bool monthEnd)
        {
            var tables = NativeData.Tables(w.Data);
            var needs = HouseholdBudget.PricesFor(tables);
            var h = w.State["households"];
            var hh = scratch["hh"] as JObject;
            int ns = tables["states"].Count;
            string Availability(string key, string market)
            {
                var prior = w.Column<byte>(h[key]);
                var supply = Values(w, w.State[market]?["supply"]);
                var buf = new byte[prior.Length + (prior.Length + 7) / 8];
                prior.CopyTo(buf, 0);
                for (int i = 0; i < prior.Length; i++)
                    if (supply[i] > 0) buf[prior.Length + (i >> 3)] |= (byte)(1 << (i & 7));
                return Convert.ToBase64String(buf);
            }
            var packet = new JObject { ["states"] = ns, ["goods"] = Availability("avail", "markets"),
                ["services"] = Availability("availK", "services") };
            if (hh != null)
            {
                foreach (var key in new[]{"heads","cpi","fE"})
                    if (h[key] != null) packet[key] = Pack(Values(w,h[key]));
                packet["svcPaid"] = Pack(Values(w, scratch["lab"]["svcPaid"]));
                foreach (var key in new[]{"eatG","stapleQ","stapleNeed","stapleGot","spent","homeValue","C"})
                    packet[key] = Pack(Values(w, hh[key]));
                if (hh["curves"] != null)
                {
                    packet["curves"] = Pack(Values(w, hh["curves"]));
                    packet["mask"] = Convert.ToBase64String(w.Column<byte>(hh["mask"]));
                    packet["v3Pkg"] = Package;
                }
            }
            var result = HouseholdOutcome.Run(packet, tables);
            foreach (var key in new[]{"avail","availK"})
                Convert.FromBase64String((string)result[key]).CopyTo(w.Column<byte>(h[key]), 0);
            foreach (var key in new[]{"foodFill","fE","level","realSpend"})
                if (result[key] != null) Copy(w,h[key],result[key]);
            if (needs.Packages == null && !monthEnd) return;
            var mixer = new HouseholdMix(tables, needs);
            var owners = Values(w,w.State["states"]["nation"]).Select(x => (int)x).ToArray();
            double[] Supply(JToken market) => Values(w, market?["sellOrd"] ?? market?["supply"]);
            var goods = Supply(w.State["markets"]);
            var services = Supply(w.State["services"]);
            var orders = needs.Packages == null ? null : mixer.MarketSupply(owners,goods);
            var can = hh == null ? Makeable(w, tables, needs) : w.Column<byte>(hh["can"]);
            var mix = w.Column<double>(h["mix"]);
            var targets = new double[needs.NSlots];
            for (int s = 0; s < ns; s++)
                mixer.MixStep(s, owners[s], can, mix, goods, services, orders, false, targets);
        }

        public static void PlanServants(NativeWorld w, JObject scratch)
        {
            if (!(scratch["hh"] is JObject hh)) return;
            var tables = NativeData.Tables(w.Data);
            var needs = HouseholdBudget.PricesFor(tables);
            var h = w.State["households"];
            var heads = Values(w,h["heads"]);
            Servants.PlanServants(needs, heads, Values(w,hh["ds"])).CopyTo(w.Column<double>(h["svcWant"]), 0);
            var q = Values(w,hh["qG"]);
            int ng = tables["goods"].Count;
            var columns = needs.Staple < 0 ? Array.Empty<double[]>() :
                needs.List[needs.Staple].Items.Where(x => !x.IsService).Select(x => x.Index).Distinct()
                    .Select(k => Enumerable.Range(0, heads.Length).Select(g => q[g * ng + k]).ToArray()).ToArray();
            var unmet = Servants.UnmetStaple(tables, needs, Values(w,hh["stapleQ"]), Values(w,hh["stapleGot"]), columns);
            if (unmet != null) scratch["unmetStaple"] = w.AddColumn(unmet);
            else scratch.Remove("unmetStaple");
        }
    }
}
