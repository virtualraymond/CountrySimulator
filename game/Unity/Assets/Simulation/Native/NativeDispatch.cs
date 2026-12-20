using System;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static class NativeDispatch
    {
        const int Gold = -1, Treasury = 4, Trader = 5, Region = 7;
        const int FoodGuarantee = 11, BudgetLines = 18;
        const double CarrierShare = .5, HeldEma = .25;

        static double[] Ensure(NativeWorld w, JObject obj, string key, int count)
        {
            if (obj[key] is JObject marker && w.Column(marker) is double[] values && values.Length == count)
                return values;
            var fresh = new double[count];
            obj[key] = w.AddColumn(fresh);
            return fresh;
        }

        static IEnumerable<double> Values(NativeWorld w, JToken a)
        {
            if (a is JArray items) return items.Select(x => x.Type == JTokenType.Null ? 0 : (double)x);
            if (a is JObject) return w.Column<double>(a);
            return Array.Empty<double>();
        }

        // The ordering of the three fill books breaks ties. A missing second railway
        // seller falls back to the start of the leg, even on a reverse route.
        static double Fill(NativeWorld w, JObject row, RouteUnits.Route path, RouteUnits graph,
            Lazy<RouteCosts.Book> carriers, out int held)
        {
            double fill = 1, worst = 1;
            held = -1;
            for (int group = 0; group < 3; group++)
            {
                int i = -1;
                foreach (double f in Values(w, row[group == 0 ? "fill" : group == 1 ? "fillRoad" : "fillRail2"]))
                {
                    i++;
                    if (f < fill) fill = f;
                    if (!(f < worst)) continue;
                    if (i >= path.Legs.Length)
                    {
                        if (group == 0 && path.Sea != null)
                        {
                            worst = f;
                            held = path.Sea.Port * 4 + 2;
                        }
                        continue;
                    }
                    worst = f;
                    int state = graph.LegStart(path, i);
                    var modes = path.LegMode ?? path.Modes;
                    int mode = group == 2 ? RouteUnits.Rail :
                        group == 1 || i >= modes.Length ? RouteUnits.Road : modes[i];
                    if (mode == RouteUnits.Rail)
                    {
                        int l = path.Legs[i];
                        var book = carriers.Value;
                        if (!(book.LegacyRail?[l] > 0) && book.RailCapacity?[l] > 0)
                        {
                            var leg = graph.GetLeg(l);
                            double a = book.RailWeight[2*l], b = book.RailWeight[2*l+1];
                            if (group == 2)
                            {
                                if (a > 0 && b > 0) state = b > a ? leg.From : leg.To;
                            }
                            else state = b > 0 && (!(a > 0) || b > a) ? leg.To : leg.From;
                        }
                    }
                    int slot = mode == RouteUnits.Rail ? 1 : mode == RouteUnits.Coast || mode == RouteUnits.Sea ? 2 : 0;
                    held = state * 4 + slot;
                }
            }
            return fill;
        }

        static void FoldHeld(NativeWorld w, JObject legs, double[] week, int states, string[] services)
        {
            var held = Ensure(w, legs, "held", week.Length);
            var points = Ensure(w, legs, "shortPts", states * 3);
            for (int i = 0; i < week.Length; i++) held[i] += HeldEma * (week[i] - held[i]);
            var sv = w.State["services"];
            if (!(sv?["demand"] is JObject dm) || !(sv["supply"] is JObject sm)) return;
            var demand = w.Column<double>(dm);
            var supply = w.Column<double>(sm);
            string[] ids = { "haulage", "railfreight", "shipping" };
            for (int j = 0; j < ids.Length; j++)
            {
                int k = Array.IndexOf(services, ids[j]);
                if (k < 0) continue;
                for (int s = 0; s < states; s++)
                {
                    int i = s * services.Length + k, dest = s * 3 + j;
                    double gap = Math.Max(0, demand[i] - supply[i]);
                    points[dest] += HeldEma * (gap - points[dest]);
                }
            }
        }

        public static void Run(NativeWorld w, JArray reasons, JObject scratch)
        {
            var world = w.State;
            var tables = NativeData.Tables(w.Data);
            var graph = new RouteUnits(tables);
            var carriers = new Lazy<RouteCosts.Book>(() => NativeRoutes.Book(w));
            var services = (tables.Has("services") ? tables.Rows("services") :
                tables.Rows("goods").Where(g => (string)g["kind"] is "freight" or "service"))
                .Select(s => (string)s["id"]).ToArray();
            int shipping = Array.IndexOf(services, "shipping");
            int goods = (int)world["dims"]["nGoods"], states = (int)world["dims"]["nStates"];
            var spent = Ensure(w, scratch, "tradeSpent", (int)world["dims"]["nNations"]);
            var legs = world["legs"] as JObject;
            var held = legs == null ? null : Ensure(w, legs, "heldWk", states * 4);
            var owner = w.Column<int>(world["states"]["nation"]);
            var par = w.Column<double>(world["nations"]["par"]);
            double[] Col(string obj, string key) => w.Column<double>(world[obj][key]);
            var trade = world["trade"];
            var lots = (JArray)trade["lots"];
            foreach (JObject r in (JArray)trade["routes"])
            {
                int src = (int)r["src"], dst = (int)r["dst"];
                double Number(string name) => (double?)r[name] ?? 0;
                double basis = src < 0 ? Number("order") : Math.Max(0, Number("waiting") - Number("unpaid"));
                r["freightWait"] = 0;
                if (!(basis > 0)) continue;
                var path = NativeRoutes.Path(w, r);
                double fill = Fill(w, r, path, graph, carriers, out int index);
                if (fill < 1)
                {
                    double wait = basis * (1 - fill);
                    r["freightWait"] = wait;
                    if (held != null && index >= 0) held[index] += wait;
                }
                r["carry"] = JValue.CreateNull();
                if (!(fill > 0)) continue;
                int g = (int)r["good"], n = (int)r["nation"];
                int a = src < 0 ? Gold : owner[src], b = dst < 0 ? Gold : owner[dst];
                double q = basis * fill;
                if (src < 0)
                {
                    double ask = NativeTrade.AskPrice(w, -1-src, g);
                    q = NativeTrade.BuyFrom(w, reasons, scratch, -1-src, g, q, n);
                    if (!(q > 0)) continue;
                    spent[n] += NativeTrade.Convert(w, q * ask, Gold, n);
                }
                else
                {
                    int i = src * goods + g;
                    Col("stocks", "qty")[i] -= q;
                    double remaining = Number("waiting") - q;
                    r["waiting"] = remaining < 1e-12 ? 0 : remaining;
                    Col("flows", "shippedOut")[i] += q;
                }
                if (dst < 0)
                {
                    var ocean = world["continent"]["overseas"];
                    int i = (-1-dst) * goods + g;
                    w.Column<double>(ocean["inbound"])[i] += q;
                    w.Column<double>(ocean["wkSent"])[i] += q;
                }
                else
                {
                    int i = dst * goods + g;
                    Col("flows", "shippedIn")[i] += q;
                    Col("stocks", "inTransit")[i] += q;
                }

                double duty = 0;
                if (a != b)
                {
                    double border = q * Number("border"), value = q * Number("srcPrice");
                    if (dst >= 0 && Number("tariff") > 0)
                        duty = NativeTrade.ChargeTariff(w, reasons, scratch, n, border, Number("tariff"), g);
                    if (dst >= 0 && Number("impSub") > 0)
                        NativeTrade.PaySubsidy(w, reasons, scratch, b, n, border, Number("impSub"), g, "import");
                    if (a != Gold && b != Gold) NativeTrade.NoteTrade(w, b, a, g, border * par[b]);
                    if (a != Gold && Number("subsidy") > 0)
                        NativeTrade.PaySubsidy(w, reasons, scratch, a, n, value, Number("subsidy"), g, "export");
                    if (a != Gold && Number("expTariff") > 0)
                    {
                        NativeTrade.ChargeExportTariff(w, reasons, scratch, a, n, value, Number("expTariff"), g);
                        duty += NativeTrade.Convert(w, value * Number("expTariff"), a, n);
                    }
                }
                spent[n] += duty;
                var sea = path.Sea;
                if (sea != null && !sea.Steam && sea.Region.HasValue && Number("seaUnits") > 0)
                {
                    double price = shipping < 0 ? 0 : Col("services", "price")[sea.Port * services.Length + shipping];
                    double share = CarrierShare * q * Number("seaUnits") * price;
                    double amount = NativeTrade.Convert(w, share, owner[sea.Port], n);
                    if (amount > 0)
                    {
                        NativeTrade.PayAcross(w, reasons, scratch, Trader, n, Region, sea.Region.Value, amount);
                        spent[n] += amount;
                    }
                }
                int guarantor = (int?)r["guaranteed"] ?? -1;
                if (guarantor >= 0 && dst >= 0)
                {
                    double loss = Math.Max(0, Number("costUnit") - Col("markets", "price")[dst * goods + g]) * q;
                    if (loss > 0)
                    {
                        double paid = NativeTrade.Convert(w, loss, owner[dst], guarantor);
                        NativeTrade.PayAcross(w, reasons, scratch, Treasury, guarantor, Trader, n, paid);
                        if (world["fiscal"] is JObject && paid > 0)
                        {
                            int i = guarantor * BudgetLines + FoodGuarantee;
                            Col("flows", "spendWeek")[i] += paid;
                            Col("fiscal", "spendTotal")[i] += paid;
                            Col("fiscal", "spendMonth")[guarantor] += paid;
                        }
                        reasons.Add(new JObject {
                            ["kind"] = "finance", ["actor"] = new JObject { ["type"] = "nation", ["id"] = tables["nations"][guarantor]["id"] },
                            ["act"] = "guarantee", ["target"] = new JObject { ["type"] = "good", ["id"] = tables["goods"][g]["id"] },
                            ["amount"] = loss
                        });
                    }
                }
                r["shipped"] = q;
                lots.Add(new JObject { ["route"] = r["key"], ["nation"] = n, ["good"] = g, ["src"] = src,
                    ["dst"] = dst, ["qty"] = q, ["arrive"] = (int)world["week"] + graph.LagOf(path), ["unitCost"] = r["costUnit"] });
            }
            if (held != null) FoldHeld(w, legs, held, states, services);
        }
    }
}
