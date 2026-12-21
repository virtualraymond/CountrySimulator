# NativePrivatization.cs (act)

- C# file: `Unity/Assets/Simulation/Native/NativePrivatization.cs`
- JavaScript reference: `core/fiscal/nationalize.js`
- Model: claude-opus-5-5 (high effort); 10500 tokens in, 8507 out, about $0.21
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

**Note on the reference:** the JavaScript you supplied (`core/fiscal/nationalize.js`) covers nationalisation. This C# file implements privatisation, which that JS does not describe (the price comes from `statebuild.js`, and that logic is not shown). So the existing C# behaviour is treated as the contract here and kept exactly as it is.

Most of the cost of `Run` sits in code this file calls: `NormShares`, `PrivatizationPrice`, `BuildingMetrics.Read`, `Scalar.*` and the JSON token access. Those calls have side effects or need other files changed, so they are all kept, in the same order. The gains available inside this file are allocation and constant-factor gains.

## 1. Changes

1. **`Share` helper: LINQ replaced by an indexed loop** (allocations, hot path). Each call used to allocate an `OfType` iterator, a closure and a delegate, and went through interface enumeration. It runs once per candidate in the filter pass and twice per candidate in the sale pass. Estimated **3–5× faster per call** (unmeasured); allocations per call drop from about 3 to 0.
2. **`OrderByDescending` replaced by an in-place stable sort** (allocations, algorithmic constant). LINQ built a key array, a map array, a sorter object and an iterator. The new code sorts the candidate list directly with a cached static comparison. Ties are broken by insertion index, which gives exactly LINQ's stable descending order, NaN handling included (`double.CompareTo`). The sort is skipped when there are 0–1 candidates. Estimated **2–3× faster for this step** (unmeasured), and no allocation.
3. **Candidate buffer reused per thread** (allocations). The list is a `[ThreadStatic]` pooled buffer, detached from the pool while in use so reentrant or parallel calls stay safe. Candidates are stored as a struct and not as a tuple inside a LINQ pipeline. Estimated **saves 1–2 allocations plus list growth per call** (unmeasured).
4. **Building scan uses indexed `for` loops** (allocations, data access). The old code boxed the `List<JObject>` enumerator behind `IEnumerable<JToken>` and used the `JArray` / `JEnumerable` enumerator chain. The new code indexes `List<JObject>` or `JArray` directly, keeping the same `(JObject)` cast semantics, so a non-object row still throws `InvalidCastException`. Estimated **1.3–2× faster for loop overhead in forced mode** over all buildings (unmeasured).
5. **`Infrastructure` set uses `StringComparer.Ordinal`** (micro). Ordinal is the same equality as the default string comparer, but avoids the default-comparer indirection. Estimated **under 5%** (unmeasured).

## 2. Risks

- **Change 4:** the old enumerators would throw `InvalidOperationException` if `state["buildings"]` or `offers[n]` were modified during the filter pass. Nothing in this pass modifies them, so results are identical. The only difference would be in a scenario that already crashed.
- **Changes 1, 2, 3, 5:** none. The same calls run in the same order with the same short-circuiting, and the same exceptions occur on malformed data.
- **Not done, because it needs other files or could alter results:**
  - Caching Revenue/Cost reads across the `NormShares` call (it may mutate `b`).
  - Fusing the treasury and owners share scans (this would move evaluation and exception order around `NativeMoney.Pay`).
  - Hoisting `state["week"]` (it is re-read after `Pay`/`SyncOwner`).
  - Per-type caching of the `public` flag. This needs a typed index in `NativeData.Tables`.
  - Typed building/share arrays in place of `JObject`. This would change `NativeWorld`/`NativeFirms` and is the real order-of-magnitude change.
  - Extending the `offers` index to forced mode, so the scan does not cover every building. This needs the offer builder to include state-owned holdings abroad.

## 3. Optimised file

```csharp
using System;
using System.Collections.Generic;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static class NativePrivatization
    {
        static readonly HashSet<string> Infrastructure = new HashSet<string>(StringComparer.Ordinal)
        {
            "railway", "port", "wagons", "wagonyard", "canal", "levee", "school", "harbour", "construction"
        };

        struct Candidate
        {
            public JObject Building;
            public double Profit;
            public int Index;
        }

        // Descending by profit (Comparer<double>.Default semantics, NaN lowest), ties by insertion order:
        // identical to the stable Enumerable.OrderByDescending it replaces.
        static readonly Comparison<Candidate> ByProfitDesc = (a, b) =>
        {
            int c = b.Profit.CompareTo(a.Profit);
            return c != 0 ? c : a.Index.CompareTo(b.Index);
        };

        [ThreadStatic] static List<Candidate> pooledCandidates;

        static JObject Share(JArray shares, int type, int n)
        {
            int count = shares.Count;
            for (int i = 0; i < count; i++)
            {
                if (shares[i] is JObject s && Scalar.Integer(s["type"]) == type && Scalar.Integer(s["id"]) == n)
                {
                    var held = s["heldBy"];
                    if (held == null || held.Type == JTokenType.Null) return s;
                }
            }
            return null;
        }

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

            var candidates = pooledCandidates ?? new List<Candidate>();
            pooledCandidates = null; // detach while in use (reentrancy-safe)
            candidates.Clear();
            try
            {
                if (indexed)
                {
                    var list = offers[n];
                    for (int i = 0; i < list.Count; i++)
                        Consider(w, t, nation, list[i], forced, n, candidates);
                }
                else
                {
                    var arr = (JArray)state["buildings"];
                    for (int i = 0; i < arr.Count; i++)
                        Consider(w, t, nation, (JObject)arr[i], forced, n, candidates);
                }

                if (candidates.Count > 1) candidates.Sort(ByProfitDesc);

                for (int ci = 0; ci < candidates.Count; ci++)
                {
                    var b = candidates[ci].Building;
                    double profit = candidates[ci].Profit;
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
            finally
            {
                candidates.Clear();
                pooledCandidates = candidates;
            }
        }

        static void Consider(NativeWorld w, NativeData.TableSet t, object nation, JObject b, bool forced, int n, List<Candidate> candidates)
        {
            if (!forced && (Scalar.OptionalInteger(b["saleNation"]) != n || NativeWorld.IntegerAt(nation, Scalar.Integer(b["state"])) != n)) return;
            string type = Scalar.Text(b["type"]);
            if (Scalar.OptionalFlag(b["closed"]) == true || Scalar.OptionalFlag(b["plot"]) == true || !(Scalar.OptionalReal(b["capacity"]) > 0) ||
                Infrastructure.Contains(type) || Scalar.OptionalFlag(t.Find("buildings", type)?["public"]) == true ||
                !(BuildingMetrics.Read(b, BuildingMetrics.Field.Revenue) > BuildingMetrics.Read(b, BuildingMetrics.Field.Cost))) return;
            if (Scalar.OptionalInteger(b["ownerType"]) != 4 && !((b["shares"] as JArray)?.Count > 1)) return;
            if (Share(NativeFirms.NormShares(w, b), 4, n) == null) return;
            double levels = Scalar.OptionalReal(b["levels"]) ?? 0;
            if (!(levels > 0)) levels = Math.Ceiling(Math.Max(Scalar.OptionalReal(b["built"]) ?? 0, Scalar.Real(b["capacity"])) - 1e-6);
            candidates.Add(new Candidate
            {
                Building = b,
                Profit = (BuildingMetrics.Read(b, BuildingMetrics.Field.Revenue).Value - BuildingMetrics.Read(b, BuildingMetrics.Field.Cost).Value) / Math.Max(1, levels),
                Index = candidates.Count
            });
        }
    }
}
```

**Compile note:** the extracted `Consider` helper needs explicit types for `t` and `nation`. Their real types are not visible in this file, so I used `NativeData.TableSet` and `object`. If they differ, replace those two parameter types with whatever `NativeData.Tables(...)` and `NativeWorld.Column(...)` return. Writing them as `var` at the call site and matching the declared types is enough.