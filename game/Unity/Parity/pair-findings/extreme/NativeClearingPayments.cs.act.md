# NativeClearingPayments.cs (act)

- C# file: `Unity/Assets/Simulation/Native/NativeClearingPayments.cs`
- JavaScript reference: `core/market/clearing.js`
- Model: claude-opus-5-5 (high effort); 21348 tokens in, 15883 out, about $0.40
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## Changes

Ranked from largest to smallest expected gain. All speedups are unmeasured estimates.

1. **Seller nation cached once per book in `SettleBook`** (algorithmic complexity). Before, `c.Country` ran for every buyer × seller pair. Now each seller's nation is filled in during the first paying buyer's pass and reused after that. This cuts calls from O(B·S) to O(B+S). Cache-filling follows the original call order, so even the exception path is unchanged. Estimated 2–5× on settlement of large books, depending on what `Country` costs.
2. **Active sellers packed into flat arrays with a precomputed share** (data layout / hot-path restructuring). Sellers with `Got > 0` are copied into parallel arrays of `Type`, `Id`, `Got` and `Got / sold`. The inner pair loop, the `NoteSale` loop and the `TakeHeld` loop then read these arrays and skip the struct reads and the `Got > 0` test. `cost * share` is bit-identical to the original `cost * (a.Got / sold)`. The arrays are thread-static and reused, and re-entry is safe because the buffer is taken out of the slot while in use. Estimated 1.2–1.5× on the inner loop.
3. **`Tariffs.FxRate(par, n, buyer)` worked out once per buyer, on first need** (hoisting). Before, it ran once per cross-border pair. The arithmetic `(part * fx) / net` is unchanged. Estimated 1.1–1.3× on books with foreign buyers.
4. **Buyer nation from the payment pass reused in the goods pass** (caching). Trader buyers no longer call `Country` a second time. Saves B calls per goods book, a small gain.
5. **`StateFunded` and `Flag` lookups shared** (repeated scans). `PostSites` no longer re-reads `done` and `abandoned`, or `worksAutoPause` a second time. `Fund` reuses the owner index and auto-pause flag that `StateFunded` already read. Estimated 20–30% fewer JSON lookups per site.
6. **`new[] { "spendMonth", "lineMonth", "siteMonth" }` in `Fund` replaced by a static readonly array** (allocations). Removes one allocation per funded site purchase. Small.
7. **Repeated `site["payWkG"]` and `site["got"]` lookups cached in locals** (hot path). Small.

`bought / sold` is now hoisted for `NoteSale`. The expression `got * (bought / sold) * price` evaluates in the same order as before. Loop order, call order and all floating-point expressions are unchanged.

## Risks

- **Change 1 and change 4** assume that `c.Country(w, type, id)` depends only on who the holder is. Settlement only moves money and goods, never ownership, so the cached nation should always match a fresh call.
- **Change 3** assumes `Tariffs.FxRate` is pure and that `payments.Par` is not changed by `PayAcross` within one buyer's loop. If `Par` could change mid-book, drop this cache.
- **Changes 2, 5, 6 and 7**: none.

## Optimised file

```csharp
using System;
using System.Collections.Generic;
using Ledger.Simulation.Markets;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeClearing
    {
        // Reused per-thread buffers for SettleBook (taken out of the slot while in use, so re-entry allocates its own).
        sealed class SettleBuffers
        {
            public Holder[] SType = new Holder[16];
            public int[] SId = new int[16];
            public int[] SNation = new int[16];
            public double[] SGot = new double[16];
            public double[] SShare = new double[16];
            public int[] BNation = new int[64];

            public void GrowSellers()
            {
                int n = SType.Length * 2;
                Array.Resize(ref SType, n);
                Array.Resize(ref SId, n);
                Array.Resize(ref SNation, n);
                Array.Resize(ref SGot, n);
                Array.Resize(ref SShare, n);
            }

            public void GrowBuyers(int need)
            {
                int n = Math.Max(need, BNation.Length * 2);
                Array.Resize(ref BNation, n);
            }
        }

        [ThreadStatic] static SettleBuffers settleBuffers;

        static readonly string[] FundMonthKeys = { "spendMonth", "lineMonth", "siteMonth" };

        // The book is denominated in the selling state's currency. Each foreign
        // buyer converts the individual seller's share, including the exchange fee.
        public static void SettleBook(NativeWorld w, JArray reasons, JObject scratch, OrderBook book, double price) =>
            SettleBook(w, reasons, scratch, book, price, null);

        static void SettleBook(NativeWorld w, JArray reasons, JObject scratch, OrderBook book, double price, Context c)
        {
            double sold = 0, bought = 0;
            if (book.UniformFills)
            {
                sold = book.SellerFill;
                bought = book.BuyerFill;
            }
            else
            {
                foreach (ref readonly var a in book.Sellers) sold += a.Got;
                foreach (ref readonly var b in book.Buyers) bought += b.Got;
            }
            if (!(sold > 0 && bought > 0)) return;
            const double net = 1 - .005;
            c ??= Get(w, scratch);
            int s = book.State, g = book.Item, n = c.nations[s];

            var buf = settleBuffers ?? new SettleBuffers();
            settleBuffers = null;
            try
            {
                // Active sellers (Got > 0) in posting order, with their share of the sales.
                int ns = 0;
                foreach (ref readonly var a in book.Sellers)
                {
                    if (!(a.Got > 0)) continue;
                    if (ns == buf.SType.Length) buf.GrowSellers();
                    buf.SType[ns] = a.Type;
                    buf.SId[ns] = a.Id;
                    buf.SGot[ns] = a.Got;
                    buf.SShare[ns] = a.Got / sold;
                    ns++;
                }
                Holder[] sType = buf.SType;
                int[] sId = buf.SId;
                int[] sNation = buf.SNation;
                double[] sGot = buf.SGot;
                double[] sShare = buf.SShare;
                int[] bNation = buf.BNation;
                int known = 0; // sellers whose nation is already cached (filled in order on the first paying buyer)

                int bi = -1;
                foreach (ref readonly var b in book.Buyers)
                {
                    bi++;
                    if (!(b.Got > 0)) continue;
                    double cost = b.Got * price;
                    if (b.Type == Holder.Site) Fund(w, reasons, scratch, b.Id, cost);
                    int buyer = c.Country(w, b.Type, b.Id);
                    if (bi >= bNation.Length) { buf.GrowBuyers(bi + 1); bNation = buf.BNation; }
                    bNation[bi] = buyer;
                    bool haveFx = false;
                    double fx = 0;
                    for (int k = 0; k < ns; k++)
                    {
                        double part = cost * sShare[k];
                        int seller;
                        if (k < known) seller = sNation[k];
                        else
                        {
                            seller = c.Country(w, sType[k], sId[k]);
                            sNation[k] = seller;
                            known = k + 1;
                        }
                        if (buyer == seller) c.Transfer(w, b.Type, b.Id, sType[k], sId[k], part);
                        else
                        {
                            var payments = w.LiveAccounts ? c.Payments ??= new NativeTrade.MarketPayments(w) : null;
                            if (buyer != n)
                            {
                                if (payments == null) part = NativeTrade.Convert(w, part, n, buyer) / net;
                                else
                                {
                                    if (!haveFx) { fx = Tariffs.FxRate(payments.Par, n, buyer); haveFx = true; }
                                    part = (part * fx) / net;
                                }
                            }
                            NativeTrade.PayAcross(w, reasons, scratch, (int)b.Type, b.Id, (int)sType[k], sId[k], part, null, buyer, seller, payments);
                        }
                    }
                    if (buyer != n) cost /= net;
                    switch (b.Type)
                    {
                        case Holder.Building:
                            NativePosting.NoteBuy(w, reasons, scratch, b.Id, b.Tag, b.Quantity, b.Got, cost);
                            break;
                        case Holder.Households:
                            if (w.LiveAccounts)
                                NativeHouseholds.NoteBuy(w, c.Purchases ??= NativeHouseholds.PurchasesFor(w, scratch), book.IsService, b.Id, g, b.Got, cost);
                            else NativeHouseholds.NoteBuy(w, reasons, scratch, b.Id, g, b.Quantity, b.Got, cost);
                            break;
                        case Holder.Trader when book.IsService:
                            NativeTraders.NoteBuy(w, reasons, scratch, b.Id, b.Tag, b.Quantity, b.Got, cost, true, s);
                            break;
                        case Holder.Site:
                            var site = (JObject)w.State["sites"][b.Id];
                            if (cost > 0)
                            {
                                Add(site, "paid", cost);
                                Add(site, "payWk", cost);
                                if (!book.IsService)
                                {
                                    // A completed construction week explicitly clears the goods record to JSON null.
                                    var wkG = site["payWkG"];
                                    if (wkG == null || wkG.Type == JTokenType.Null)
                                    {
                                        wkG = new JObject();
                                        site["payWkG"] = wkG;
                                    }
                                    Add(wkG, c.Goods.Id[g], cost);
                                }
                            }
                            if (book.IsService) NativeServices.NoteSiteService(w, reasons, scratch, b.Id, b.Got);
                            break;
                    }
                }

                double ratio = bought / sold;
                for (int k = 0; k < ns; k++)
                    if (sType[k] == Holder.Building)
                        NativePosting.NoteSale(w, reasons, scratch, sId[k], g, book.IsService, sGot[k], sGot[k] * ratio * price);
                if (book.IsService) return;
                for (int k = 0; k < ns; k++)
                {
                    switch (sType[k])
                    {
                        case Holder.Building: c.Stocks.TakeHeld((JObject)c.buildings[sId[k]], g, sGot[k]); break;
                        case Holder.Trader: NativeTraders.TakeHeld(w, sId[k], s, g, sGot[k]); break;
                        case Holder.Treasury: c.Stocks.TakeStore(s, g, sGot[k]); break;
                        default: throw new InvalidOperationException("Seller holds no stock");
                    }
                }
                int cell = s * c.Goods.Id.Length + g;
                double scale = sold / bought;
                bi = -1;
                foreach (ref readonly var b in book.Buyers)
                {
                    bi++;
                    if (!(b.Got > 0)) continue;
                    double units = b.Got * scale;
                    if (b.Type == Holder.Treasury) c.Stocks.AddStore(s, g, units);
                    else if (b.Type == Holder.Trader)
                    {
                        double cost = units * price / (bNation[bi] == n ? 1 : net);
                        NativeTraders.NoteBuy(w, reasons, scratch, b.Id, b.Tag, b.Quantity, units, cost, false, s);
                    }
                    else if (b.Type == Holder.Building && b.Tag >= 0)
                        c.Stocks.AddIn((JObject)c.buildings[b.Id], g, units);
                    else
                    {
                        (c.used ??= w.Column<double>(w.State["flows"]["used"]))[cell] += units;
                        if (b.Type != Holder.Site) continue;
                        var site = w.State["sites"][b.Id];
                        string id = c.Goods.Id[g];
                        var gotRow = site["got"];
                        if (gotRow[id] == null) continue;
                        Add(gotRow, id, units);
                        Add(site["gotWeek"], id, units);
                    }
                }
            }
            finally
            {
                settleBuffers = buf;
            }
        }

        static void Add(JToken row, string key, double value) => NativeWorld.Put(row, key, (Scalar.OptionalReal(row[key]) ?? 0) + value);

        static bool Flag(NativeWorld w, string field, int n) =>
            w.State["fiscal"]?[field] is JObject col && w.Column<byte>(col)[n] != 0;

        static bool StateFunded(NativeWorld w, JToken site) => StateFundedCore(w, site, true, out _, out _);

        // Same rule as StateFunded; also gives the owner nation and the worksAutoPause flag (valid when it returns true).
        // checkStatus = false skips "done"/"abandoned" when the caller has just checked them.
        static bool StateFundedCore(NativeWorld w, JToken site, bool checkStatus, out int n, out bool auto)
        {
            n = 0;
            auto = false;
            if ((checkStatus && (Scalar.OptionalFlag(site["done"]) == true || Scalar.OptionalFlag(site["abandoned"]) == true)) ||
                site["retool"] is JObject || Scalar.OptionalFlag(site["retool"]) == true || Scalar.OptionalFlag(site["foreclosed"]) == true ||
                Scalar.OptionalInteger(site["ownerType"]) != (int)Holder.Treasury || Scalar.Text(site["purpose"]) != "state") return false;
            n = Scalar.Integer(site["owner"]);
            if (w.State["fiscal"]?["worksPaused"] is JObject pause && w.Column<byte>(pause)[n] == 1) return false;
            auto = Flag(w, "worksAutoPause", n);
            return !auto || w.Column<double>(w.State["nations"]["treasury"])[n] > 0;
        }

        static void PostSites(NativeWorld w, JArray reasons, JObject scratch, OrderBook book, MarketState grid, int cell,
            Context c, JArray sites, List<int> indices)
        {
            double price = Math.Max(grid.Price[cell], grid.Expected[cell]);
            if (!(price > 0)) return;
            string id = c.Goods.Id[book.Item];
            if (w.State["scratchSectorBid"]?["bid"] is JObject marker)
            {
                int nation = c.nations[book.State];
                if (nation >= 0) price = Math.Max(price, w.Column<double>(marker)[nation * c.Goods.Id.Length + book.Item]);
            }
            Dictionary<int, double> reserved = null;
            foreach (int i in indices)
            {
                var site = sites[i];
                if (Scalar.OptionalFlag(site["done"]) == true || Scalar.OptionalFlag(site["abandoned"]) == true) continue;
                double q = Scalar.OptionalReal(site["want"]?[id]) ?? 0;
                if (!(q > 1e-9)) continue;
                double bid = price * (Scalar.OptionalFlag(site["priority"]) == true ? 1.2 : 1);
                double cash = Scalar.Real(site["cash"]);
                bool gov = StateFundedCore(w, site, false, out int owner, out bool auto);
                if (!gov) q = Math.Min(q, Math.Max(0, cash + Scalar.Real(site["credit"])) / bid);
                else
                {
                    int n = owner;
                    if (auto)
                    {
                        (reserved ??= new Dictionary<int, double>()).TryGetValue(n, out double used);
                        q = Math.Min(q, (cash + Math.Max(0, w.Column<double>(w.State["nations"]["treasury"])[n] - used)) / bid);
                        reserved[n] = used + Math.Max(0, q * bid - cash);
                    }
                }
                if (!(q > 1e-9)) continue;
                if (!gov && q * bid > cash) NativeFinance.Draw(w, reasons, scratch, i, q * bid - cash);
                if (!gov) q = Math.Min(q, Math.Max(0, Scalar.Real(site["cash"])) / bid);
                book.AddBuy(Holder.Site, i, q, bid, BuyerClass.Site);
            }
        }

        static void Fund(NativeWorld w, JArray reasons, JObject scratch, int i, double cost)
        {
            var site = w.State["sites"][i];
            double amount = cost - Scalar.Real(site["cash"]);
            if (!(amount > 1e-9)) return;
            if (!StateFundedCore(w, site, true, out int n, out bool auto)) return;
            int state = Scalar.Integer(site["state"]);
            var cash = w.Column<double>(w.State["nations"]["treasury"]);
            var f = w.State["fiscal"];
            if (auto) amount = Math.Min(amount, Math.Max(0, cash[n]));
            if (amount > 1e-9)
            {
                NativeMoney.Pay(w, (int)Holder.Treasury, n, (int)Holder.Site, i, amount);
                var flows = w.State["flows"];
                int line = n * 18 + 6;
                w.Column<double>(f["statePaid"])[n] += amount;
                w.Column<double>(flows["spendWeek"])[line] += amount;
                flows["spendState"] ??= w.AddColumn(new double[Scalar.Integer(w.State["dims"]["nStates"])]);
                w.Column<double>(flows["spendState"])[state] += amount;
                w.Column<double>(f["spendTotal"])[line] += amount;
                var keys = FundMonthKeys;
                for (int k = 0; k < keys.Length; k++)
                {
                    string key = keys[k];
                    f[key] ??= w.AddColumn(new double[cash.Length]);
                    w.Column<double>(f[key])[n] += amount;
                }
            }
            var paused = w.Column<byte>(f["worksPaused"]);
            if (!auto || cash[n] > 0) paused[n] = 0;
            else if (paused[n] != 2)
            {
                paused[n] = 2;
                reasons.Add(new JObject { ["week"]=Scalar.Integer(w.State["week"]), ["kind"]="budget",
                    ["actor"]=new JObject { ["type"]="nation", ["id"]=Scalar.Text(w.Data["nations"]["rows"][n]["id"]) },
                    ["act"]="works_autopause", ["amount"]=cash[n] });
            }
        }
    }
}
```