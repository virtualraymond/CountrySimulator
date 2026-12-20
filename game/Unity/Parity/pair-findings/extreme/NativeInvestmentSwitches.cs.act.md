# NativeInvestmentSwitches.cs (act)

- C# file: `Unity/Assets/Simulation/Native/NativeInvestmentSwitches.cs`
- JavaScript reference: `core/finance/investment.js`
- Model: claude-opus-5-5 (high effort); 70979 tokens in, 23438 out, about $0.75
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## Changes

1. **Know-how share index in `SwitchCandidates`** (algorithmic complexity). Before, every building that found a better method rescanned every building and re-parsed its JSON (`closed`, `plot`, `capacity`, `type`, `state`, recipe). Now the closed/plot/capacity/type checks run once, in one pass, grouped by type. Each type's nation filter, capacity total and recipe list are built once. Each `(type, best)` count of levels already on the method is summed once. The additions happen in the same building order, so `total` and `on` are bit-identical. The pass runs lazily at the same point the old loop first ran, and in the same evaluation order, so any exception surfaces where it did before. Estimate: switch scan goes from O(B_switching × N) to O(N + Σ members); about 10–100× on that phase for large worlds (unmeasured).
2. **Incremental first-match index in `Reopen`** (algorithmic complexity). Before, every reopenable building ran a linear `FirstOrDefault` over all candidates. Now candidates are scanned once, lazily, and grouped by state. Each candidate's `type` text is read only when a building in its state asks, which is exactly when the old predicate read it. First-match order and evaluation order are kept. Estimate: O(B × C) → O(B + C); about 10–50× on month-end reopen with many candidates (unmeasured).
3. **Per-call memo of `PriceSwitch(from, to)` and state-specific `MixLock(id, s)` in `SwitchCandidates`** (caching / hot-path). The old inner loop re-parsed method parts and gates for every building × mix, although they depend only on `(from, to)` and `(id, state)`. Estimate: 2–5× on the inner method loop (unmeasured).
4. **Hoisting and LINQ/closure removal** (allocations / hot-path):
   - The `week` read is hoisted out of the loop. It is still read lazily, at the first eligible building.
   - `b["method"]` is read once per building instead of once per mix.
   - `busy` is built with a plain loop instead of a LINQ chain.
   - The open-mixes filter is a plain loop.
   - `PriceSwitch` no longer uses `Skip(1)`.
   - `UpgradeOnUnlock` uses a short-circuiting loop instead of `Retooling().Contains`, keeping the same stop-at-first-match behaviour.
   
   Estimate: 1.1–1.5× on the affected paths (unmeasured).

## Risks

- **Changes 1 and 3:** they assume `Nation`, `recipes.ForBuilding`/`Find`, `PriceSwitch` and `NativeMethodGates.MixLock` do not change the world during one `SwitchCandidates` call. Nothing in that call writes to the world. The same `==` operator is used to compare recipes.
- **Change 2:** it assumes `NativeFirms.ReopenLevel` does not modify the `cands` array or the `state`/`type` fields of its entries. That array is the candidate list passed in, and `ReopenLevel` has no reason to touch it.
- **Not touched:** private helpers in this partial class (`Retooling`, `OwnersRetool`, `PriceSwitch`) keep their signatures in case other partial files call them.

## Optimised file

```csharp
using System;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeInvestment
    {
        public static int NextSwitchWeek(JToken bd, int b)
        {
            int? last = Scalar.OptionalInteger(bd["methodWeek"]);
            unchecked
            {
                uint x = (uint)(b * 2654435761L + (last ?? -1) * 40503L);
                x = (x ^ (x >> 16)) * 0x45d9f3b;
                x = (x ^ (x >> 16)) * 0x45d9f3b;
                return (last.HasValue ? last.Value + 4 : 0) + (int)((x ^ (x >> 16)) % 9);
            }
        }

        static bool SwitchAllowed(NativeWorld w, int n) =>
            At(w, w.State["lawFx"]?["privateInvest"], n, 1) != 0 && At(w, w.State["nations"]["econ"], n) != 3;

        static bool OwnersRetool(NativeWorld w, int n, JObject b)
        {
            if (Yes(b["closed"]) || Yes(b["plot"]) || Yes(b["hold"]) || b["ramp"] is JObject ||
                Yes(b["bankHeld"]) || !(Scalar.OptionalReal(b["capacity"]) > 0) || Yes(b["playerMethod"])) return false;
            if ((Scalar.OptionalInteger(b["ownerNation"]) ?? Nation(w, Scalar.Integer(b["state"]))) != n || (Scalar.OptionalInteger(b["ownerType"]) ?? 3) != 3) return false;
            var row = NativeData.Tables(w.Data).Find("buildings", Scalar.Text(b["type"]));
            return row != null && !Yes(row["public"]);
        }

        static bool PriceSwitch(GameTables tables, string from, string to)
        {
            if (from == null) return false;
            var p = NativeMethodGates.ReadParts(tables, from);
            var q = NativeMethodGates.ReadParts(tables, to);
            if (p == null || q == null || Scalar.Text(p["type"]) != Scalar.Text(q["type"])) return false;
            bool any = false;
            bool first = true;
            foreach (var group in p.Properties())
            {
                if (first) { first = false; continue; }
                if (Scalar.Text(group.Value) == Scalar.Text(q[group.Name])) continue;
                if (group.Name == "power") return false;
                if (group.Name == "technique" && (!Yes(tables.Find("methods", Scalar.Text(group.Value))?["fuel"]) ||
                    !Yes(tables.Find("methods", Scalar.Text(q[group.Name]))?["fuel"]))) return false;
                any = true;
            }
            return any;
        }

        static IEnumerable<int> Retooling(NativeWorld w) =>
            (w.State["sites"] as JArray ?? new JArray()).Where(x => x["retool"] is JObject && Live(x)).Select(x => Scalar.Integer(x["retool"]["b"]));

        // Same answer and evaluation order as Retooling(w).Contains(b): stops at the first match.
        static bool IsRetooling(NativeWorld w, int b)
        {
            if (!(w.State["sites"] is JArray sites)) return false;
            foreach (var x in sites)
                if (x["retool"] is JObject && Live(x) && Scalar.Integer(x["retool"]["b"]) == b) return true;
            return false;
        }

        // Per-type know-how of one SwitchCandidates call: nation n's open levels of the type, in building order.
        sealed class SwitchKnowHow
        {
            public double Total;
            public readonly List<Recipe> Recipes = new List<Recipe>();
            public readonly List<double> Caps = new List<double>();
            public Dictionary<string, double> On;
        }

        public static JArray SwitchCandidates(NativeWorld w, JArray reasons, JObject scratch, int n, double need)
            => SwitchCandidates(w, reasons, scratch, n, need, null, null);

        static JArray SwitchCandidates(NativeWorld w, JArray reasons, JObject scratch, int n, double need,
            IEnumerable<int> owned, IEnumerable<JObject> local)
        {
            var t = NativeData.Tables(w.Data);
            var result = new JArray();
            if (!t.Has("methods") || !t.Has("techs") || !SwitchAllowed(w, n)) return result;
            var recipes = CostRecipes(w);
            var busy = new HashSet<int>();
            if (w.State["sites"] is JArray siteList)
                foreach (var x in siteList)
                    if (x["retool"] is JObject && Live(x)) busy.Add(Scalar.Integer(x["retool"]["b"]));
            var buildings = (JArray)w.State["buildings"];
            var open = new Dictionary<string, string[]>();
            var margins = new Dictionary<(int, string), double>();
            var priced = new Dictionary<(string, string), bool>();
            var locked = new Dictionary<(string, int), bool>();
            var shares = new Dictionary<string, SwitchKnowHow>();
            Dictionary<string, List<JObject>> byType = null;
            bool haveWeek = false;
            int week = 0;

            double Value(int s, Recipe r)
            {
                if (!margins.TryGetValue((s, r.Id), out double value)) margins[(s, r.Id)] = value = Margin(w, recipes, s, r, 1);
                return value;
            }

            void Collect(SwitchKnowHow sh, JObject other)
            {
                if (Nation(w, Scalar.Integer(other["state"])) != n) return;
                double cap = Scalar.Real(other["capacity"]);
                sh.Total += cap;
                sh.Recipes.Add(recipes.ForBuilding(other));
                sh.Caps.Add(cap);
            }

            SwitchKnowHow ShareOf(string type)
            {
                if (shares.TryGetValue(type, out var sh)) return sh;
                sh = new SwitchKnowHow();
                if (byType == null)
                {
                    // First need: one pass in the original loop's evaluation order; later types reuse the grouping.
                    byType = new Dictionary<string, List<JObject>>();
                    foreach (JObject other in local ?? buildings.Cast<JObject>())
                    {
                        if (Yes(other["closed"]) || Yes(other["plot"]) || !(Scalar.OptionalReal(other["capacity"]) > 0)) continue;
                        string ty = Scalar.Text(other["type"]);
                        if (ty == null) continue;
                        if (!byType.TryGetValue(ty, out var list)) byType[ty] = list = new List<JObject>();
                        list.Add(other);
                        if (ty == type) Collect(sh, other);
                    }
                }
                else if (byType.TryGetValue(type, out var members))
                {
                    for (int j = 0; j < members.Count; j++) Collect(sh, members[j]);
                }
                shares[type] = sh;
                return sh;
            }

            foreach (int i in owned ?? Enumerable.Range(0, buildings.Count))
            {
                var b = (JObject)buildings[i];
                if (!OwnersRetool(w, n, b)) continue;
                if (!haveWeek) { week = Scalar.Integer(w.State["week"]); haveWeek = true; }
                if (week < NextSwitchWeek(b, i) || busy.Contains(i)) continue;
                string type = Scalar.Text(b["type"]);
                int s = Scalar.Integer(b["state"]);
                if (!open.TryGetValue(type, out var ids))
                {
                    var openList = new List<string>();
                    foreach (var id in Mixes(t, type))
                        if (NativeMethodGates.MixLock(w, t, n, id) == null) openList.Add(id);
                    open[type] = ids = openList.ToArray();
                }
                if (ids.Length < 2) continue;
                var current = recipes.ForBuilding(b);
                double margin = Value(s, current), gain = 0;
                string best = null;
                string from = Scalar.Text(b["method"]);
                for (int m = 0; m < ids.Length; m++)
                {
                    string id = ids[m];
                    if (!priced.TryGetValue((from, id), out bool canPrice))
                        priced[(from, id)] = canPrice = PriceSwitch(t, from, id);
                    if (!canPrice) continue;
                    if (!locked.TryGetValue((id, s), out bool isLocked))
                        locked[(id, s)] = isLocked = NativeMethodGates.MixLock(w, t, n, id, s) != null;
                    if (isLocked) continue;
                    var alt = recipes.Find(id);
                    if (alt == null || alt == current) continue;
                    double delta = (Value(s, alt) - margin) * 52;
                    if (delta > gain) { gain = delta; best = id; }
                }
                if (best == null) continue;
                var share = ShareOf(type);
                double total = share.Total, on;
                if (share.On == null) share.On = new Dictionary<string, double>();
                if (!share.On.TryGetValue(best, out on))
                {
                    on = 0;
                    if (share.Recipes.Count > 0)
                    {
                        var target = recipes.Find(best);
                        for (int j = 0; j < share.Recipes.Count; j++)
                            if (share.Recipes[j] == target) on += share.Caps[j];
                    }
                    share.On[best] = on;
                }
                result.Add(new JObject { ["sw"] = true, ["ret"] = double.PositiveInfinity, ["b"] = i,
                    ["alt"] = new JObject { ["id"] = best }, ["gain"] = gain, ["lost"] = 0, ["k"] = total > 0 ? on / total : 0,
                    ["levels"] = b["capacity"], ["bill"] = new JArray(), ["equipVal"] = 0 });
            }
            return result;
        }

        static JObject SwitchFactor(string factor, double value) => new JObject { ["factor"] = factor, ["value"] = value };

        static void ChangeMethod(NativeWorld w, JArray reasons, JObject scratch, int n, int i, string method, JArray because)
        {
            var b = w.State["buildings"][i];
            var index=w.State.Annotation<BuildingIndex>();
            var supply=index?.Supply;
            var before=supply!=null && Scalar.OptionalReal(b["capacity"])>0 ? index.Recipes.ForBuilding((JObject)b) : null;
            NativeFirms.SwitchNow(w, reasons, scratch, i, method);
            if(before!=null)
            {
                supply.Change(before,-1);
                supply.Change(index.Recipes.ForBuilding((JObject)b),1);
            }
            reasons.Add(new JObject { ["week"] = w.State["week"], ["kind"] = "invest", ["actor"] = new JObject { ["type"] = "owners", ["id"] = n },
                ["act"] = "retool", ["target"] = new JObject { ["type"] = "building", ["id"] = b["type"] },
                ["where"] = new JObject { ["state"] = b["state"] }, ["amount"] = 0, ["because"] = because });
        }

        public static string FundSwitch(NativeWorld w, JArray reasons, JObject scratch, int n, JObject it, double conf)
        {
            if (Scalar.OptionalReal(it["equipVal"]) > 0) throw new InvalidOperationException("Expected a free method switch");
            ChangeMethod(w, reasons, scratch, n, Scalar.Integer(it["b"]), Scalar.Text(it["alt"]["id"]),
                new JArray(SwitchFactor("gain_year_per_level", Scalar.Real(it["gain"])), SwitchFactor("know_how", Scalar.Real(it["k"])),
                    SwitchFactor("conf", conf)));
            return "free_switch";
        }

        public static string UpgradeOnUnlock(NativeWorld w, JArray reasons, JObject scratch, int n, int b, JArray ids, string why = "tech_unlock")
        {
            var bd = (JObject)w.State["buildings"][b];
            if (ids.Count == 0 || !SwitchAllowed(w, n) || !OwnersRetool(w, n, bd) || IsRetooling(w, b)) return null;
            var recipes = Recipes.Shared(NativeData.Tables(w.Data));
            var current = recipes.ForBuilding(bd);
            int s = Scalar.Integer(bd["state"]);
            double scale = Scale(w, bd), initial = Margin(w, recipes, s, current, scale), margin = initial;
            string best = null;
            foreach (string id in ids)
            {
                var recipe = recipes.Find(id);
                if (recipe == null || recipe == current) continue;
                double value = Margin(w, recipes, s, recipe, scale);
                if (value > margin) { best = id; margin = value; }
            }
            if (best != null) ChangeMethod(w, reasons, scratch, n, b, best,
                new JArray(SwitchFactor(why, 1), SwitchFactor("gain_year_per_level", (margin - initial) * 52)));
            return best;
        }

        static bool CanReopen(NativeWorld w, int n, JToken b) =>
            !Yes(b["closed"]) && !Yes(b["plot"]) && Nation(w, Scalar.Integer(b["state"])) == n && !Yes(b["hold"]) &&
            Scalar.OptionalReal(b["capacity"]) > 0 && (Yes(b["mothballed"]) || Scalar.OptionalReal(b["moth"]) > 0);

        public static bool HasMoth(NativeWorld w, int n) => HostBuildings(w,n).Any(b => CanReopen(w, n, b));

        static void ReopenBids(NativeWorld w,JArray reasons,JObject scratch,int n,List<Bid> bids)
        {
            var first=new Dictionary<(int,string),Bid>();
            foreach(var bid in bids) first.TryAdd((bid.State,bid.Type),bid);
            var buildings=(JArray)w.State["buildings"];
            foreach(int i in HostIndices(w,n))
            {
                var b=buildings[i];
                if(!CanReopen(w,n,b)) continue;
                first.TryGetValue((Scalar.Integer(b["state"]),Scalar.Text(b["type"])),out var bid);
                var because=bid==null ? new JArray() : new JArray(SwitchFactor("expected_return",bid.Return),
                    SwitchFactor("hurdle",bid.Hurdle));
                NativeFirms.ReopenLevel(w,reasons,scratch,i,because);
            }
        }

        // Incremental equivalent of cands.FirstOrDefault(x => OptionalInteger(x["state"]) == Integer(b["state"]) &&
        // Text(x["type"]) == Text(b["type"])): candidates are scanned once, grouped by state; a candidate's type is read only
        // when a building of its state asks, as the predicate reads it.
        sealed class ReopenMatcher
        {
            readonly JArray cands;
            int scanned;
            readonly Dictionary<int, List<int>> byState = new Dictionary<int, List<int>>();
            readonly string[] text;
            readonly bool[] hasText;

            public ReopenMatcher(JArray cands)
            {
                this.cands = cands;
                text = new string[cands.Count];
                hasText = new bool[cands.Count];
            }

            bool Matches(int k, JToken b, ref bool haveType, ref string bt)
            {
                if (!hasText[k]) { text[k] = Scalar.Text(cands[k]["type"]); hasText[k] = true; }
                if (!haveType) { bt = Scalar.Text(b["type"]); haveType = true; }
                return text[k] == bt;
            }

            public JToken First(JToken b)
            {
                if (cands.Count == 0) return null;
                int s = Scalar.Integer(b["state"]);
                bool haveType = false;
                string bt = null;
                if (byState.TryGetValue(s, out var seen))
                    for (int j = 0; j < seen.Count; j++)
                        if (Matches(seen[j], b, ref haveType, ref bt)) return cands[seen[j]];
                while (scanned < cands.Count)
                {
                    int k = scanned;
                    int? st = Scalar.OptionalInteger(cands[k]["state"]);
                    scanned++;
                    if (st.HasValue)
                    {
                        if (!byState.TryGetValue(st.Value, out var list)) byState[st.Value] = list = new List<int>();
                        list.Add(k);
                        if (st.Value == s && Matches(k, b, ref haveType, ref bt)) return cands[k];
                    }
                }
                return null;
            }
        }

        public static void Reopen(NativeWorld w, JArray reasons, JObject scratch, int n, JArray cands)
        {
            var buildings = (JArray)w.State["buildings"];
            ReopenMatcher match = null;
            for (int i = 0; i < buildings.Count; i++)
            {
                var b = buildings[i];
                if (!CanReopen(w, n, b)) continue;
                JToken c = null;
                if (cands != null)
                {
                    if (match == null) match = new ReopenMatcher(cands);
                    c = match.First(b);
                }
                var because = c == null ? new JArray() : new JArray(SwitchFactor("expected_return", Scalar.Real(c["perUnit"]["ret"])),
                    SwitchFactor("hurdle", Scalar.Real(c["perUnit"]["hurdle"])));
                NativeFirms.ReopenLevel(w, reasons, scratch, i, because);
            }
        }
    }
}
```