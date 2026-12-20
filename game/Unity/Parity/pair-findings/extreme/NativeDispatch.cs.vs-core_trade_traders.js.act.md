# NativeDispatch.cs (act)

- C# file: `Unity/Assets/Simulation/Native/NativeDispatch.cs`
- JavaScript reference: `core/trade/traders.js`
- Model: claude-opus-5-5 (high effort); 71137 tokens in, 9673 out, about $0.48
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## 1. Changes

Ranked by expected gain. All estimates are unmeasured.

1. **Per-route column lookups hoisted into lazy per-run caches** (hot-path restructuring / data layout). In the dispatch loop each `Col(...)` call did two string-keyed `JToken` lookups plus a `w.Column` resolution, and `world["continent"]["overseas"]` was re-read the same way. This covered stocks.qty, flows.shippedOut/shippedIn, stocks.inTransit, overseas inbound/wkSent, services.price, markets.price and fiscal spendWeek/spendTotal/spendMonth. Each array is now resolved once, on first use, so lookup order and failure points are unchanged. The JS reference reads `qty`, `inTransit`, `shippedOut` and `shippedIn` once at the top of `dispatch` in the same way. Estimate: ~1.3–2× on the per-route loop body.
2. **`Scalar.Integer(world["week"])` read once per run** instead of once per shipped lot (hoisting). The week cannot change inside dispatch. It is still read lazily, at the first lot. Estimate: ~5–10% of per-lot cost.
3. **Service id list built with a plain loop instead of `Where`/`Select`/`ToArray`** (allocations). This removes the iterator, delegate and closure allocations. Same rows, same order, same `Scalar.Text` calls. Estimate: small, once per run.
4. **`Fill`: `path.LegMode ?? path.Modes` hoisted out of the per-fill-slot loop** (hoisting). It is still only indexed under the same conditions. Estimate: <5% of `Fill`.
5. **`FoldHeld`: the `{"haulage","railfreight","shipping"}` array made `static readonly`** (allocations). This removes one allocation per run. Estimate: negligible but free.

## 2. Risks

- **Change 1**: the cached arrays assume that the `NativeTrade.*` calls made during the loop (`BuyFrom`, `ChargeTariff`, `PaySubsidy`, `PayAcross`, `Convert`, `NoteTrade`, `ChargeExportTariff`) do not replace the stocks, flows, markets, services, overseas or fiscal column objects in the world. The original code already makes this assumption for `spent`, `held`, `owner` and `par`, and the JS reference caches the stocks and flows arrays the same way. If any of those calls can reallocate one of these columns (for example an `Ensure` with a size mismatch), results would differ. That would need checking in `NativeTrade`.
- Changes 2–5: none.

## 3. Optimised file

```csharp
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
        static readonly string[] HeldServiceIds = { "haulage", "railfreight", "shipping" };

        static double[] Ensure(NativeWorld w, JObject obj, string key, int count)
        {
            if (obj[key] is JObject marker && w.Column(marker) is double[] values && values.Length == count)
                return values;
            var fresh = new double[count];
            obj[key] = w.AddColumn(fresh);
            return fresh;
        }

        // The ordering of the three fill books breaks ties. A missing second railway
        // seller falls back to the start of the leg, even on a reverse route.
        static double Fill(NativeWorld w, TradeRow row, RouteUnits.Route path, RouteUnits graph,
            Lazy<RouteCosts.Book> carriers, out int held)
        {
            double fill = 1, worst = 1;
            held = -1;
            var modes = path.LegMode ?? path.Modes;
            int legCount = path.Legs.Length;
            for (int group = 0; group < 3; group++)
            {
                int i = -1;
                foreach (double f in (group == 0 ? row.Fill : group == 1 ? row.FillRoad : row.FillRail2) ?? Array.Empty<double>())
                {
                    i++;
                    if (f < fill) fill = f;
                    if (!(f < worst)) continue;
                    if (i >= legCount)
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
            var ids = HeldServiceIds;
            int nServices = services.Length;
            for (int j = 0; j < ids.Length; j++)
            {
                int k = Array.IndexOf(services, ids[j]);
                if (k < 0) continue;
                for (int s = 0; s < states; s++)
                {
                    int i = s * nServices + k, dest = s * 3 + j;
                    double gap = Math.Max(0, demand[i] - supply[i]);
                    points[dest] += HeldEma * (gap - points[dest]);
                }
            }
        }

        public static void Run(NativeWorld w, JArray reasons, JObject scratch)
        {
            using var routeScope = TradeRows.Open(w);
            var world = w.State;
            var tables = NativeData.Tables(w.Data);
            var graph = RouteUnits.For(tables);
            var carriers = new Lazy<RouteCosts.Book>(() => NativeRoutes.Book(w));
            var serviceList = new List<string>();
            if (tables.Has("services"))
            {
                foreach (var s in tables.Rows("services")) serviceList.Add(Scalar.Text(s["id"]));
            }
            else
            {
                foreach (var g0 in tables.Rows("goods"))
                    if (Scalar.Text(g0["kind"]) is "freight" or "service") serviceList.Add(Scalar.Text(g0["id"]));
            }
            var services = serviceList.ToArray();
            int nServices = services.Length;
            int shipping = Array.IndexOf(services, "shipping");
            int goods = Scalar.Integer(world["dims"]["nGoods"]), states = Scalar.Integer(world["dims"]["nStates"]);
            var spent = Ensure(w, scratch, "tradeSpent", Scalar.Integer(world["dims"]["nNations"]));
            var legs = world["legs"] as JObject;
            var held = legs == null ? null : Ensure(w, legs, "heldWk", states * 4);
            var owner = w.Column<int>(world["states"]["nation"]);
            var par = w.Column<double>(world["nations"]["par"]);
            double[] Col(string obj, string key) => w.Column<double>(world[obj][key]);
            var trade = world["trade"];
            var lots = (JArray)trade["lots"];

            // Columns resolved once, on first use (same lookup order and failure points as before).
            double[] stockQty = null, stockTransit = null, flowOut = null, flowIn = null;
            double[] oceanInbound = null, oceanSent = null, servicePrice = null, marketPrice = null;
            double[] spendWeek = null, spendTotal = null, spendMonth = null;
            int week = 0;
            bool haveWeek = false;

            foreach (var r in TradeRows.Get(w))
            {
                int src = r.Src, dst = r.Dst;
                double basis = src < 0 ? r.Order : Math.Max(0, r.Waiting - r.Unpaid);
                r.FreightWait = 0;
                if (!(basis > 0)) continue;
                var path = r.Path;
                double fill = Fill(w, r, path, graph, carriers, out int index);
                if (fill < 1)
                {
                    double wait = basis * (1 - fill);
                    r.FreightWait = wait;
                    if (held != null && index >= 0) held[index] += wait;
                }
                r.Carry = null;
                if (!(fill > 0)) continue;
                int g = r.Good, n = r.Nation;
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
                    (stockQty ??= Col("stocks", "qty"))[i] -= q;
                    double remaining = r.Waiting - q;
                    r.Waiting = remaining < 1e-12 ? 0 : remaining;
                    (flowOut ??= Col("flows", "shippedOut"))[i] += q;
                }
                if (dst < 0)
                {
                    if (oceanInbound == null)
                    {
                        var ocean = world["continent"]["overseas"];
                        oceanInbound = w.Column<double>(ocean["inbound"]);
                        oceanSent = w.Column<double>(ocean["wkSent"]);
                    }
                    int i = (-1-dst) * goods + g;
                    oceanInbound[i] += q;
                    oceanSent[i] += q;
                }
                else
                {
                    int i = dst * goods + g;
                    (flowIn ??= Col("flows", "shippedIn"))[i] += q;
                    (stockTransit ??= Col("stocks", "inTransit"))[i] += q;
                }

                double duty = 0;
                if (a != b)
                {
                    double border = q * r.Border, value = q * r.SrcPrice;
                    if (dst >= 0 && r.Tariff > 0)
                        duty = NativeTrade.ChargeTariff(w, reasons, scratch, n, border, r.Tariff, g);
                    if (dst >= 0 && r.ImpSub > 0)
                        NativeTrade.PaySubsidy(w, reasons, scratch, b, n, border, r.ImpSub, g, "import");
                    if (a != Gold && b != Gold) NativeTrade.NoteTrade(w, b, a, g, border * par[b]);
                    if (a != Gold && r.Subsidy > 0)
                        NativeTrade.PaySubsidy(w, reasons, scratch, a, n, value, r.Subsidy, g, "export");
                    if (a != Gold && r.ExpTariff > 0)
                    {
                        NativeTrade.ChargeExportTariff(w, reasons, scratch, a, n, value, r.ExpTariff, g);
                        duty += NativeTrade.Convert(w, value * r.ExpTariff, a, n);
                    }
                }
                spent[n] += duty;
                var sea = path.Sea;
                if (sea != null && !sea.Steam && sea.Region.HasValue && r.SeaUnits > 0)
                {
                    double price = shipping < 0 ? 0 : (servicePrice ??= Col("services", "price"))[sea.Port * nServices + shipping];
                    double share = CarrierShare * q * r.SeaUnits * price;
                    double amount = NativeTrade.Convert(w, share, owner[sea.Port], n);
                    if (amount > 0)
                    {
                        NativeTrade.PayAcross(w, reasons, scratch, Trader, n, Region, sea.Region.Value, amount);
                        spent[n] += amount;
                    }
                }
                int guarantor = r.Guaranteed;
                if (guarantor >= 0 && dst >= 0)
                {
                    double loss = Math.Max(0, r.CostUnit - (marketPrice ??= Col("markets", "price"))[dst * goods + g]) * q;
                    if (loss > 0)
                    {
                        double paid = NativeTrade.Convert(w, loss, owner[dst], guarantor);
                        NativeTrade.PayAcross(w, reasons, scratch, Treasury, guarantor, Trader, n, paid);
                        if (world["fiscal"] is JObject && paid > 0)
                        {
                            int i = guarantor * BudgetLines + FoodGuarantee;
                            (spendWeek ??= Col("flows", "spendWeek"))[i] += paid;
                            (spendTotal ??= Col("fiscal", "spendTotal"))[i] += paid;
                            (spendMonth ??= Col("fiscal", "spendMonth"))[guarantor] += paid;
                        }
                        reasons.Add(new JObject {
                            ["kind"] = "finance", ["actor"] = new JObject { ["type"] = "nation", ["id"] = tables["nations"][guarantor]["id"] },
                            ["act"] = "guarantee", ["target"] = new JObject { ["type"] = "good", ["id"] = tables["goods"][g]["id"] },
                            ["amount"] = loss
                        });
                    }
                }
                r.Shipped = q;
                if (!haveWeek) { week = Scalar.Integer(world["week"]); haveWeek = true; }
                var lot=new ShipmentLedger.Shipment { Route=r.Key,Nation=n,Good=g,Source=src,Destination=dst,
                    Quantity=q,Arrival=week+graph.LagOf(path),Cost=r.CostUnit };
                if(w.LiveAccounts)(w.Dispatched??=new System.Collections.Generic.List<ShipmentLedger.Shipment>()).Add(lot);
                else lots.Add(lot.Export());
            }
            if (held != null) FoldHeld(w, legs, held, states, services);
        }
    }
}
```