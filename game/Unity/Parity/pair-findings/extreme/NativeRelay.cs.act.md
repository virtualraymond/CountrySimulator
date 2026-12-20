# NativeRelay.cs (act)

- C# file: `Unity/Assets/Simulation/Native/NativeRelay.cs`
- JavaScript reference: `core/trade/traders.js`
- Model: claude-opus-5-5 (high effort); 69116 tokens in, 10986 out, about $0.50
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## Changes

Most of the runtime of `Freeze` and `Run` is spent in the methods they call: `RelayOffers.Run`, `ReviewOffers.Select`, `OfferPacket.Assemble`, `NativeRoutes.Book`/`Key` and `TransportEdges`. None of those are in this file. The gains below are therefore local constant factors in this file's own work. All estimates are unmeasured.

1. **Public `Run` no longer builds a LINQ `ToDictionary` copy** (allocations / data layout). It now reads the rows into two arrays, in the same order and before `Freeze`, as before. This removes a second hash table, rehashing of every key and the LINQ selector delegates. Expected: about 2–4× faster for that conversion step on large route books (unmeasured).
2. **Price/demand fill is now a nested state × good loop** (hot-path restructuring). There is no `i / goods` division per cell. `Par[Nation[s]]` and the slice test are computed once per state, and `wanted` is null-checked directly instead of through lifted nullable comparisons. Expected: about 2–3× for that loop (unmeasured).
3. **Import/export rate fill is now nested nation × good** (hot-path restructuring). There is no per-cell division, `Law?[nation]` is read once per nation, and the `book.*` arrays are hoisted out of the loop. The `Tariffs` calls still happen in the same order. Expected: about 1.3–2× for that loop; the `Tariffs` calls dominate (unmeasured).
4. **`Array.ConvertAll` with lambdas replaced by plain loops** for spare/makers (allocations / indirection). This removes a delegate call per cell. Expected: about 1.5–3× for those two conversions (unmeasured).
5. **`incumbents` dictionary is presized to the row count** (allocations). This avoids repeated resize and rehash. Enumeration order is unchanged because it depends only on insertion order. Expected: small, about 1.1–1.3× on incumbent building (unmeasured).
6. **`using System.Linq` removed** (no runtime effect; just dead code).

## Risks

1. Public `Run`: a null `byKey` still throws `ArgumentNullException("source")`, as `ToDictionary` did. Duplicate keys cannot occur, because ordinal equality implies equality under any comparer the source dictionary uses. No behaviour change.
2. Hoisting `book.Law`, `book.ImportLevel`, `book.ExportLevel`, `book.Expected`, `book.Par` and `book.Nation` out of the loops assumes these are plain fields or side-effect-free getters, which is what they appear to be.
3. Malformed data (arrays shorter than `n × goods`): the same exception type is still thrown. In rare double-fault cases a different index may be the one that faults first. Valid data gives identical results.

These larger changes would need other files to change, so I left them out:
- An allocation-free key check instead of building a `NativeRoutes.Key` string per row. This would need knowledge of `Key`'s format.
- Reusing the `TransportEdges` and `Book` built in `Freeze` when `Run` immediately follows.
- Letting callers pass `TradeRow`s directly so the public overload avoids per-call `TradeRow.Read`.

```csharp
using System;
using System.Collections.Generic;
using System.IO;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static class NativeRelay
    {
        // Before opening orders, advertise from the unmodified market and rail network.
        public static void Freeze(NativeWorld w, JObject scratch)
        {
            scratch.Remove("offers");
            var trade = w.State["trade"] as JObject;
            if (Scalar.OptionalFlag(trade?["network"]) != true) return;
            var tables = NativeData.Tables(w.Data);
            int n = tables["states"].Count, goods = tables["goods"].Count, week = Scalar.Integer(w.State["week"]);
            int stride = week == 0 && TradeRows.Get(w).Count == 0 ? 1 : Math.Max(1, Math.Min(4, (n + 15) / 16));
            int first = week % 4;
            if (first >= stride) return;

            var book = NativeRoutes.Book(w);
            var inventory = NativeTraders.Inventory(w);
            var spareCol = w.Column<double>(inventory["spare"]);
            if (spareCol == null) throw new ArgumentNullException("array");
            var spare = new bool[spareCol.Length];
            for (int i = 0; i < spare.Length; i++) spare[i] = spareCol[i] > 0;
            var makersCol = w.Column<byte>(inventory["makers"]);
            if (makersCol == null) throw new ArgumentNullException("array");
            var makers = new bool[makersCol.Length];
            for (int i = 0; i < makers.Length; i++) makers[i] = makersCol[i] != 0;
            var markets = w.State["markets"];
            var flow = w.Column<double>(markets["flowAvg"]);
            var wanted = markets["localWanted"] is JObject column ? w.Column<double>(column) : null;

            var parArr = book.Par;
            int nations = parArr.Length;
            var imports = new double[goods * nations];
            var exports = new double[imports.Length];
            if (goods > 0)
            {
                var law = book.Law;
                var importLevel = book.ImportLevel;
                var exportLevel = book.ExportLevel;
                int i = 0;
                for (int nation = 0; nation < nations; nation++)
                {
                    var lawN = law?[nation] ?? 0;
                    for (int g = 0; g < goods; g++, i++)
                    {
                        imports[i] = Tariffs.ImportSubventionRate(nation, lawN, importLevel?[i] ?? 0);
                        exports[i] = Tariffs.SubsidyRate(nation, exportLevel?[i] ?? 0);
                    }
                }
            }

            var price = new double[n * goods];
            var demand = new bool[price.Length];
            if (goods > 0)
            {
                var expected = book.Expected;
                var natOf = book.Nation;
                int i = 0;
                for (int s = 0; s < n; s++)
                {
                    var p = parArr[natOf[s]];
                    bool slice = s % stride == first;
                    if (slice)
                    {
                        if (wanted != null)
                        {
                            for (int g = 0; g < goods; g++, i++)
                            {
                                price[i] = expected[i] * p;
                                demand[i] = flow[i] > 0 || wanted[i] > 0;
                            }
                        }
                        else
                        {
                            for (int g = 0; g < goods; g++, i++)
                            {
                                price[i] = expected[i] * p;
                                demand[i] = flow[i] > 0;
                            }
                        }
                    }
                    else
                    {
                        for (int g = 0; g < goods; g++, i++)
                            price[i] = expected[i] * p;
                    }
                }
            }
            // Bulk, general and fine have identical mode weights.
            var classes = new JArray(0, 0, 0, RouteUnits.Local, RouteUnits.Self);
            var transport = new TransportEdges(w, book, NativeRoutes.Ports(w));
            var packet = OfferPacket.Assemble(tables, stride, first, spare, makers, book.Par,
                imports, exports, book.Nation, price, demand, classes, transport);
            scratch["offers"] = RelayOffers.Run(packet);
        }

        // After arrivals, recheck each advertised path against current stock, policy and closures.
        public static void Run(NativeWorld w, JObject scratch, Dictionary<string, JObject> byKey,
            Action<int, int, int, RouteUnits.Route, RouteCosts.Breakdown> keep)
        {
            // Same as ToDictionary: null source -> ArgumentNullException("source"); every row read, in
            // enumeration order, before any other work.
            if (byKey == null) throw new ArgumentNullException("source");
            int count = byKey.Count;
            var keys = new string[count];
            var rows = new TradeRow[count];
            int c = 0;
            foreach (var x in byKey)
            {
                keys[c] = x.Key;
                rows[c] = TradeRow.Read(w, x.Value);
                c++;
            }
            RunCore(w, scratch, null, keys, rows, c, keep);
        }

        internal static void Run(NativeWorld w, JObject scratch, Dictionary<string, TradeRow> byKey,
            Action<int, int, int, RouteUnits.Route, RouteCosts.Breakdown> keep)
            => RunCore(w, scratch, byKey, null, null, 0, keep);

        private static void RunCore(NativeWorld w, JObject scratch, Dictionary<string, TradeRow> byKey,
            string[] keys, TradeRow[] rows, int count,
            Action<int, int, int, RouteUnits.Route, RouteCosts.Breakdown> keep)
        {
            if (scratch["offers"] == null) Freeze(w, scratch);
            if (!(scratch["offers"] is JObject offers)) return;
            var bytes = (byte[])offers["data"];
            if (bytes.Length == 0) return;
            var trade = w.State["trade"];
            var tables = NativeData.Tables(w.Data);
            var book = NativeRoutes.Book(w);
            var levels = NativeRoutes.Ports(w);
            var open = new TransportEdges(w, book, levels).OpenModes();
            var inventory = scratch["inventory"];
            var spare = w.Column<double>(inventory["spare"]);
            var makers = w.Column<byte>(inventory["makers"]);
            var sell = new byte[spare.Length];
            for (int i = 0; i < sell.Length; i++)
                if (spare[i] > 0 || makers[i] != 0) sell[i] = 1;
            bool Available(int leg, int m) => m == RouteUnits.Sea ||
                (m == RouteUnits.Coast ? levels[leg] > 0 : (open[leg] & (1 << m)) != 0);

            Dictionary<(int, int, int), RouteUnits.Route> incumbents;
            var bookNation = book.Nation;
            void Consider(string key, TradeRow r)
            {
                int src = r.Src, dst = r.Dst, g = r.Good, nation = r.Nation;
                if (!(r.Flow > 0) || src < 0 || dst < 0 || nation != bookNation[dst] ||
                    key != NativeRoutes.Key(tables, nation, src, dst, g)) return;
                var path = r.Path;
                var pathLegs = path.Legs;
                var pathModes = path.Modes;
                for (int j = 0; j < pathLegs.Length; j++)
                    if (!Available(pathLegs[j], pathModes[j])) return;
                incumbents[(g, dst, src)] = path;
            }

            if (keys != null)
            {
                incumbents = new Dictionary<(int, int, int), RouteUnits.Route>(count);
                for (int i = 0; i < count; i++) Consider(keys[i], rows[i]);
            }
            else
            {
                incumbents = new Dictionary<(int, int, int), RouteUnits.Route>(byKey.Count);
                foreach (var item in byKey) Consider(item.Key, item.Value);
            }

            using var reader = new BinaryReader(new MemoryStream(bytes, false));
            ReviewOffers.Select(tables, book, trade["overrides"] as JArray, trade["exceptions"] as JArray,
                3, sell, Available, incumbents, reader, true,
                (src, dst, path, cost) => keep(book.Nation[dst], src, dst, path, cost));
        }
    }
}
```