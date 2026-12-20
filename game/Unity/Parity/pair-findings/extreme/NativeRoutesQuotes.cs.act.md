# NativeRoutesQuotes.cs (act)

- C# file: `Unity/Assets/Simulation/Native/NativeRoutesQuotes.cs`
- JavaScript reference: `core/trade/traders.js`
- Model: claude-opus-5-5 (high effort); 70020 tokens in, 14938 out, about $0.58
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## Changes

1. **Algorithmic: per-side partner lookup.** `side.FindIndex(...)` with two `Scalar.Integer` JToken reads per entry ran on every offer. That is O(offers × partners) token parsing per good. It is now a `Dictionary<long,int>` from (partner, region) to list index, reused across goods. Keys are unique per side, so the index is the same one `FindIndex` returned. The landed comparison still reads `Scalar.Real` on the found entry. Estimated 2–10× on this bookkeeping for large maps; overall maybe 5–25% of `QuoteTrade` depending on nation count (unmeasured).
2. **Hot-path hoisting: overseas region checks.** `costs.SourcePrice(~r,g)` and `Bid(w,r,g)` were evaluated once per port. They are now evaluated once per region, on the first port, and only for regions that have ports, as before. The region bid is also passed into `Offer`, so a region export no longer calls `Bid` a second time for `buyer`. This matches the JS, which reads ask and bid once per region. Estimated 2× fewer region-price calls; small to moderate overall (unmeasured).
3. **Algorithmic and allocations: `into`/`from` selection.** `OrderByDescending().ThenBy*().First()` is now a single linear scan with `CompareTo`. Ties keep the first element, which matches the stable sort followed by `First()`. NaN ordering is identical because it is the same default comparer. Avoids O(m log m) work, key arrays and closures for every good. Estimated 3–10× for this step; small overall (unmeasured).
4. **Allocations: removed LINQ and lambdas.**
   - `mine` is built with a plain loop.
   - The result sort is a stable index sort on precomputed `Scalar.Real(pay)` keys (descending, index tiebreak), which is exactly LINQ's stable `OrderByDescending`.
   - Reusable `imports`/`exports` lists and dictionaries replace new ones per good.
   - No lambdas now capture the per-good scope, so `Offer` and `Charge` use stack closures.

   Estimated 10–30% fewer allocations per call (unmeasured).
5. **Hot-path hoisting: trade overrides and exceptions.** `trade["overrides"] as JArray` and `trade["exceptions"] as JArray` are resolved once, lazily, at the first point the original evaluated them. Dictionary lookups disappear from each offer, and a null-`trade` error still occurs at the same point. Small gain (unmeasured).
6. **Allocations: `TradeDesk` arrays.** The `modes` and `{"imp","exp"}` arrays are now static. `TradeRows.Get(w)` is called once instead of twice. Tiny gain (unmeasured).

The `goods` sequence in `TradeDesk` is deliberately still lazy. Materialising it early could throw before `QuoteTrade`'s early return for a nation with no states.

## Risks

- **Change 2:** assumes `costs.SourcePrice` and `Bid` are pure within the call, i.e. `Offer` does not change what they read. The call count changes; results are identical if they are pure.
- **Change 6:** assumes `TradeRows.Get(w)` returns the same rows on consecutive calls, which the original already relied on for its `Count`.
- **Change 1:** assumes `Scalar.Integer` round-trips the int values stored in `partner` and `region`. The only writer is this function.
- **Not done:** building the offer objects only once per final winner, using raw doubles instead of `Scalar.Real` round-trips, would save more allocations. It depends on `Scalar.Real(JValue(double))` being exactly the identity, which I cannot verify from this file.
- **Not done:** memoising `Tariffs.BlockedBy` per nation pair and good, as the JS `rateMemo` does, would need changes in `Tariffs`.

## Optimised file

```csharp
using System;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeRoutes
    {
        static readonly string[] QuoteDeskModes = {"road","river","canal","rail","coast","sea"};
        static readonly string[] QuoteDeskSides = {"imp","exp"};

        public static JArray TradeDesk(NativeWorld w, int n, JArray goods)
        {
            var t = NativeData.Tables(w.Data);
            var ids = goods.Values<string>().Where(x => x != null).Select(t["goods"].IndexOf).Where(x => x >= 0).Take(40);
            var quotes = QuoteTrade(w,n,ids);
            var nations = w.Column<int>(w.State["states"]["nation"]);
            var modes = QuoteDeskModes;
            foreach (var item in quotes)
            {
                item["good"] = t["goods"][Scalar.Integer(item["good"])]["id"];
                foreach (var dir in QuoteDeskSides)
                {
                    var side = item[dir];
                    side["at"] = End(t,Scalar.Integer(side["at"]));
                    foreach (var q in side["quotes"])
                    {
                        q["src"] = End(t,Scalar.Integer(q["src"])); q["dst"] = End(t,Scalar.Integer(q["dst"]));
                        bool region = Scalar.Integer(q["region"]) >= 0;
                        q["region"] = region;
                        q["partner"] = region ? null : t["nations"][Scalar.Integer(q["partner"])]["id"];
                        int s = Scalar.Integer(q["dear"]["state"]);
                        q["dear"] = s < 0 ? null : new JObject { ["state"] = End(t,s), ["mine"] = nations[s] == n,
                            ["mode"] = modes[Scalar.Integer(q["dear"]["mode"])] };
                    }
                }
            }
            return quotes;
        }

        /// <summary>Stable descending sort by Scalar.Real(q["pay"]) (same order as LINQ OrderByDescending).</summary>
        static JArray QuoteSortByPay(List<JObject> list)
        {
            int count = list.Count;
            var arr = new JArray();
            if (count == 0) return arr;
            var keys = new double[count];
            var order = new int[count];
            for (int i = 0; i < count; i++) { keys[i] = Scalar.Real(list[i]["pay"]); order[i] = i; }
            if (count > 1)
                Array.Sort(order, (a, b) =>
                {
                    int c = keys[b].CompareTo(keys[a]);
                    return c != 0 ? c : a.CompareTo(b);
                });
            for (int i = 0; i < count; i++) arr.Add(list[order[i]]);
            return arr;
        }

        public static JArray QuoteTrade(NativeWorld w,int n,IEnumerable<int> goods)
        {
            var t = NativeData.Tables(w.Data);
            var result = new JArray();
            var book = Book(w);
            int nStates = book.Nation.Length;
            int mineCount = 0;
            for (int s = 0; s < nStates; s++) if (book.Nation[s] == n) mineCount++;
            var mine = new int[mineCount];
            for (int s = 0, j = 0; s < nStates; s++) if (book.Nation[s] == n) mine[j++] = s;
            if (mine.Length == 0) return result;
            var graph = RouteUnits.For(t);
            var costs = new RouteCosts(t,graph,book);
            var paths = new NativePaths(w,book);
            var ports = SeaPorts(w,t,book);
            var (spare,gap) = NativeTraders.InventoryValues(w);
            var trade = w.State["trade"];
            var closed = Values<byte>(w,(w.State["legs"] as JObject)?["closed"]);
            var rows = TradeRows.Get(w);
            var live = new Dictionary<(int,int,int,int),TradeRow>(rows.Count);
            foreach (var r in rows) live[(r.Nation,r.Src,r.Dst,r.Good)] = r;
            int width = t["goods"].Count;
            double Convert(int nation) => Tariffs.FxRate(book.Par,nation,n);

            // block arguments: resolved at the point the original first read them (same exceptions, same values)
            bool blockArgsReady = false;
            JArray overrides = null, exceptions = null;

            var imports = new List<JObject>();
            var exports = new List<JObject>();
            var impIndex = new Dictionary<long,int>();
            var expIndex = new Dictionary<long,int>();

            foreach (int g in goods)
            {
                if (g < 0 || g >= width || graph.ClassAt(g) == RouteUnits.Local) continue;
                int Cell(int s) => s*width + g;

                // stable "first of the best" selection, same keys and comparer as the LINQ sorts
                int into = mine[0], from = mine[0];
                for (int i = 1; i < mine.Length; i++)
                {
                    int s = mine[i];
                    int ci = gap[Cell(s)].CompareTo(gap[Cell(into)]);
                    if (ci > 0 || (ci == 0 && book.Expected[Cell(s)].CompareTo(book.Expected[Cell(into)]) > 0)) into = s;
                    int cf = spare[Cell(s)].CompareTo(spare[Cell(from)]);
                    if (cf > 0 || (cf == 0 && book.Expected[Cell(s)].CompareTo(book.Expected[Cell(from)]) < 0)) from = s;
                }

                imports.Clear(); exports.Clear(); impIndex.Clear(); expIndex.Clear();

                void Offer(bool importing,int src,int dst,RouteUnits.Voyage sea = null,double regionBid = 0)
                {
                    var side = importing ? imports : exports;
                    var index = importing ? impIndex : expIndex;
                    int a = src < 0 ? sea.Port : src, b = dst < 0 ? sea.Port : dst;
                    var route = a == b ? new RouteUnits.Route { Good = g } : paths.Path(g,a,b);
                    if (route == null) return;
                    route.Sea = sea;
                    int sn = costs.NationOfEnd(src), dn = costs.NationOfEnd(dst), trader = dst < 0 ? n : dn;
                    int partner = importing ? sn : dn, region = sea?.Region ?? -1;
                    var c = costs.Quote(trader,src,dst,route);
                    double k = Convert(dn), x = c.SrcPrice*c.Fx;
                    long key = ((long)partner << 32) | (uint)region;
                    int at = index.TryGetValue(key, out var found) ? found : -1;
                    if (at >= 0 && Scalar.Real(side[at]["landed"]) <= c.Landed*k) return;
                    const double fee = 1 / (1-Tariffs.ExchangeFee);
                    var parts = new JObject { ["src"] = x*k,
                        ["freight"] = (sn == dn ? c.Before + c.After : c.Before*c.Fx*fee + c.After)*k,
                        ["fee"] = sn == dn ? 0 : x*(fee-1)*k, ["impDuty"] = c.Tariff*c.Border*k,
                        ["expDuty"] = c.ExpTariff*x*k, ["sub"] = (c.Subsidy*x + c.ImpSub*c.Border)*k,
                        ["margin"] = RouteCosts.MinimumMargin*x*k };
                    int state = -1, mode = -1;
                    double top = 0;
                    void Charge(int s,int m,double units)
                    {
                        double price = units * costs.ServicePrice(s,m) * Convert(book.Nation[s]);
                        if (price > top) { top = price; state = s; mode = m; }
                    }
                    var steps = graph.StepUnitsNow(route,book.Steam,book.Free);
                    for (int i = 0; i < route.Legs.Length; i++) Charge(steps.Start[i],route.Modes[i],steps.Plan[i]);
                    if (sea != null) Charge(sea.Port,RouteUnits.Sea,graph.SeaUnitsOf(g,sea));
                    double buyer = dst < 0 ? regionBid : book.Expected[Cell(dst)];
                    live.TryGetValue((trader,src,dst,g),out var old);
                    if (!blockArgsReady)
                    {
                        overrides = trade["overrides"] as JArray;
                        exceptions = trade["exceptions"] as JArray;
                        blockArgsReady = true;
                    }
                    var block = Tariffs.BlockedBy(t,overrides,exceptions,closed,
                        sn,dn,src,g,null) ?? ClosedLandLeg(closed,route);
                    var offer = new JObject { ["src"]=src, ["dst"]=dst, ["parts"]=parts, ["landed"]=c.Landed*k,
                        ["buyer"]=buyer*k, ["pay"]=(buyer-c.Landed)*k, ["block"]=block,
                        ["flow"]=old?.Flow ?? 0, ["waiting"]=old?.Waiting ?? 0,
                        ["dear"]=new JObject { ["state"]=state, ["mode"]=mode }, ["partner"]=partner, ["region"]=region };
                    if (at < 0) { index[key] = side.Count; side.Add(offer); } else side[at] = offer;
                }
                for (int s=0;s<nStates;s++) if (s != into) Offer(true,s,into);
                for (int s=0;s<nStates;s++) if (book.Nation[s] != n) Offer(false,from,s);
                for (int r=0;r<ports.Length;r++)
                {
                    bool first = true, canImport = false;
                    double bid = 0;
                    foreach (var port in ports[r])
                    {
                        if (first)
                        {
                            canImport = costs.SourcePrice(~r,g) < double.PositiveInfinity;
                            bid = Bid(w,r,g);
                            first = false;
                        }
                        if (canImport) Offer(true,~r,into,port);
                        if (bid > 0) Offer(false,from,~r,port,bid);
                    }
                }
                result.Add(new JObject { ["good"]=g,
                    ["imp"]=new JObject { ["at"]=into, ["need"]=Math.Max(0,gap[Cell(into)]), ["quotes"]=QuoteSortByPay(imports) },
                    ["exp"]=new JObject { ["at"]=from, ["spare"]=spare[Cell(from)], ["quotes"]=QuoteSortByPay(exports) } });
            }
            return result;
        }
    }
}
```