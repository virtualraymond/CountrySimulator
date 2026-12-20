# NativePoliticalAiCivic.cs (act)

- C# file: `Unity/Assets/Simulation/Native/NativePoliticalAiCivic.cs`
- JavaScript reference: `core/ai/cabinet.js`
- Model: claude-opus-5-5 (high effort); 14137 tokens in, 21123 out, about $0.48
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## Changes

1. **Movements: per-law keys computed once instead of once per movement** (hot-path restructuring, allocations). The original re-read `w.Data["laws"]["rows"][row]`, `Scalar.Text(law["id"])` and `Substring` for every movement × law pair. Now the law tokens and key suffixes are built during the first movement, interleaved in the same order as before, and reused. Group text is cached the first time a stance lookup needs it. Estimated 3–8× on the data-building loop (unmeasured).
2. **Movements: stance rows cached by movement type** (caching). Movements of the same type give identical stance rows from read-only data, so later movements copy the first row with `Array.Copy`. The `stances` lookup still runs at the first occurrence of each type, so any error is thrown at the same point. Estimated 2–5× more when types repeat (unmeasured).
3. **OwnerShares: LINQ `OfType/Where/OrderBy/ThenBy/ToArray` replaced by a manual filter and a small stable insertion sort** (allocations, LINQ removal). The sort keys and total order are the same as LINQ's, including the index tie-break. Keys are still computed for every kept share, in the same primary, secondary, tertiary order. A null `loanIds` still throws `ArgumentNullException`. The `lv` value from the filter is reused as the sort key. Estimated 2–4× per building quote (unmeasured).
4. **Movements: `List<double>` + `ToArray` replaced by one preallocated `double[]`; `SelectMany` replaced by a fill loop** (allocations). Zero entries are left at their default. Estimated 1.2–1.5× on this part (unmeasured).
5. **Nationalize / OwnerShares: invariant lookups hoisted out of loops** (hot-path hoisting). `w.Data["buildings"]` and `w.State["states"]` are passed to a private overload of `OwnerShares`; the public signature is unchanged and delegates to it. `s["households"]` and `s["states"]` are also hoisted out of the per-household loop. Estimated 1.1–1.3× (unmeasured).
6. **Movements: `.Where(...).ToArray()` and `.Count(...)` replaced by plain loops** (LINQ and closure removal). The null-list `ArgumentNullException` is kept, and the action count still runs after `Read(ruling)`. Estimated small gain, about 1.05× (unmeasured).

## Risks

none — the order of evaluation, the exception points and all values sent to `CivicDesk.Run` / `ctx.Queue` are unchanged.

Bigger changes left out because they need other files:
- Replacing `Read` / `w.Column` per-element access with direct `double[]` column access.
- Indexing `NativeFirms.LoanById`.
- Giving `CivicDesk.Run` typed inputs instead of `JObject` payloads.

## Optimised file

```csharp
using System;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativePoliticalAi
    {
        static int Movements(Desk ctx)
        {
            var w = ctx.W;
            int n = ctx.N;
            if (!(w.State["politics"] is JObject p) || !(p["mov"] is JObject mov)) return 1;
            var source = mov["list"];
            if (source == null) throw new ArgumentNullException("source");
            var picked = new List<JToken>();
            foreach (var m in (IEnumerable<JToken>)source)
                if (Scalar.Integer(m["nation"]) == n) picked.Add(m);
            if (picked.Count == 0) return 1;
            var list = picked.ToArray();
            int g = (int)Read(w, p, "ruling", n);
            int acting = 0;
            for (int i = 0; i < list.Length; i++) if (list[i]["action"] is JObject) acting++;
            double free = NativeMovements.Capacity(w, n) - 200 * acting;
            bool permitted = free >= 200 && NativeMovements.Press(w, n) != 0;
            var rows = NativePolitics.OrderedLaws(w);
            int total = 0;
            foreach (var a in rows) total += a.Length;
            var flat = new int[total];
            {
                int f = 0;
                foreach (var a in rows) foreach (int row in a) flat[f++] = row;
            }
            var data = new double[total * (1 + list.Length)];
            var moves = new JArray();
            bool rank = g >= 0 && free >= 200;
            if (rank) for (int k = 0; k < total; k++) data[k] = NativePolitics.Stance(w, n, g, flat[k]);

            JToken movRows = null, lawRows = null;
            var laws = new JToken[total];
            var keys = new string[total];
            var groups = new string[total];
            bool keysReady = false;
            var firstOff = new Dictionary<int, int>();
            int off = total;
            for (int mi = 0; mi < list.Length; mi++, off += total)
            {
                var m = list[mi];
                var action = m["action"] as JObject;
                bool ok = permitted && action == null;
                moves.Add(new JArray(m["id"], m["activism"], Scalar.Text(action?["kind"]) == "suppress", action != null, ok, ok));
                if (movRows == null) movRows = w.Data["movements"]["rows"];
                int type = Scalar.Integer(m["type"]);
                if (firstOff.TryGetValue(type, out int prev))
                {
                    if (rank && total > 0) Array.Copy(data, prev, data, off, total);
                    continue;
                }
                var stances = movRows[type]["stances"];
                for (int k = 0; k < total; k++)
                {
                    string key;
                    if (keysReady) key = keys[k];
                    else
                    {
                        if (lawRows == null) lawRows = w.Data["laws"]["rows"];
                        var law = lawRows[flat[k]];
                        laws[k] = law;
                        string id = Scalar.Text(law["id"]);
                        key = keys[k] = id.Substring(id.IndexOf('.') + 1);
                    }
                    if (rank)
                        data[off + k] = Scalar.OptionalInteger(stances?[groups[k] ?? (groups[k] = Scalar.Text(laws[k]["group"]))]?[key]) ?? 0;
                }
                keysReady = true;
                firstOff[type] = off;
            }
            var result = CivicDesk.Run(new JObject
            {
                ["desk"] = "movements",
                ["free"] = free,
                ["g"] = g,
                ["moves"] = moves,
                ["steps"] = new JArray(rows.Select(a => a.Length))
            }, data);
            foreach (var action in result["actions"])
            {
                var m = list[Scalar.Integer(action[0])];
                string act = Scalar.Text(action[1]);
                var activism = Factor("activism", m["activism"]);
                var support = Factor("support", m["support"]);
                var reason = act == "cancel_suppress" ? Details("movement", m["typeId"], null, activism) :
                    act == "suppress" ? Details("movement", m["typeId"], m["activism"], activism, Factor("conflict", action[2]), support) :
                    Details("movement", m["typeId"], m["support"], Factor("agreement", action[2]), support);
                if (ctx.Queue(act == "cancel_suppress" ? "movement_cancel_action" : "movement_" + act,
                    new JObject { ["movement"] = m["id"] }, act, reason, "movements")) break;
            }
            return 1;
        }

        // Read-only quote. A sole share mirrors the building, including stale saves.
        public static JObject[] OwnerShares(NativeWorld w, JObject bd, int n)
        {
            return OwnerShares(w, bd, n, w.Data["buildings"], w.State["states"]);
        }

        static JObject[] OwnerShares(NativeWorld w, JObject bd, int n, JToken buildings, JToken states)
        {
            string type = Scalar.Text(bd["type"]);
            int? row = Scalar.OptionalInteger(buildings["index"][type]);
            if (Scalar.OptionalFlag(bd["plot"]) == true || Scalar.OptionalFlag(bd["closed"]) == true || bd["into"]?.Type != null && bd["into"].Type != JTokenType.Null ||
                Read(w, states, "nation", Scalar.Integer(bd["state"])) != n || type == "school" || type == "trade_centre" ||
                row.HasValue && Scalar.OptionalFlag(buildings["rows"][row.Value]["public"]) == true) return Array.Empty<JObject>();
            var shares = bd["shares"] as JArray;
            if (shares == null || shares.Count <= 1)
            {
                double levels = Scalar.OptionalReal(bd["levels"]) ?? 0;
                if (!(levels > 0)) levels = Math.Max(1, Math.Ceiling(Math.Max(Scalar.OptionalReal(bd["built"]) ?? 0, Scalar.OptionalReal(bd["capacity"]) ?? 0) - 1e-6));
                shares = new JArray(new JObject
                {
                    ["type"] = Scalar.OptionalInteger(bd["ownerType"]) ?? 3,
                    ["id"] = Scalar.OptionalInteger(bd["ownerNation"]) ?? n,
                    ["lv"] = levels,
                    ["book"] = Scalar.OptionalReal(bd["book"]) ?? 0,
                    ["cash"] = Scalar.OptionalReal(bd["cash"]) ?? 0,
                    ["loanIds"] = bd["loanIds"] as JArray ?? new JArray(),
                    ["heldBy"] = Scalar.OptionalFlag(bd["bankHeld"]) == true ? bd["heldBy"] : null
                });
            }
            int size = shares.Count;
            var pick = new JObject[size];
            var lvs = new double[size];
            int c = 0;
            foreach (var t in shares)
            {
                if (!(t is JObject x)) continue;
                if (Scalar.Integer(x["type"]) != 3) continue;
                var hb = x["heldBy"];
                if (!(hb == null || hb.Type == JTokenType.Null)) continue;
                double lv = Scalar.Real(x["lv"]);
                if (!(lv > 0)) continue;
                pick[c] = x;
                lvs[c] = lv;
                c++;
            }
            if (c == 0) return Array.Empty<JObject>();
            // Keys in LINQ order: all primary, then all secondary (already held), then all tertiary.
            var loaned = new bool[c];
            for (int i = 0; i < c; i++)
            {
                var li = pick[i]["loanIds"];
                if (li == null) throw new ArgumentNullException("source");
                loaned[i] = li.HasValues;
            }
            var ids = new int[c];
            for (int i = 0; i < c; i++) ids[i] = Scalar.Integer(pick[i]["id"]);
            var order = new int[c];
            for (int i = 0; i < c; i++)
            {
                int cur = i, j = i - 1;
                while (j >= 0 && CompareShare(order[j], cur, loaned, lvs, ids) > 0)
                {
                    order[j + 1] = order[j];
                    j--;
                }
                order[j + 1] = cur;
            }
            var res = new JObject[c];
            for (int i = 0; i < c; i++) res[i] = pick[order[i]];
            return res;
        }

        static int CompareShare(int a, int b, bool[] loaned, double[] lvs, int[] ids)
        {
            int r = loaned[a].CompareTo(loaned[b]);
            if (r != 0) return r;
            r = lvs[a].CompareTo(lvs[b]);
            if (r != 0) return -r;
            r = ids[a].CompareTo(ids[b]);
            if (r != 0) return r;
            return a - b;
        }

        static int Nationalize(Desk ctx)
        {
            var w = ctx.W;
            var s = w.State;
            int n = ctx.N;
            if (Read(w, s["nations"], "econ", n) != 3) return 0;
            if (!(s["politics"] is JObject p)) return 2;
            var pieces = new List<double>();
            int count = Scalar.Integer(s["dims"]["nStates"]);
            if (p["rad"] is JObject rad)
            {
                var households = s["households"];
                if (households["heads"] is JObject)
                {
                    int groups = w.Column(rad).Length / count;
                    var statesTok = s["states"];
                    for (int state = 0; state < count; state++) if (Read(w, statesTok, "nation", state) == n)
                            for (int i = state * groups; i < (state + 1) * groups; i++)
                            {
                                pieces.Add(Read(w, households, "heads", i));
                                pieces.Add(Read(w, p, "rad", i));
                            }
                }
            }
            var buildings = new JArray();
            var all = (JArray)s["buildings"];
            var buildingData = w.Data["buildings"];
            var states = s["states"];
            for (int i = 0; i < all.Count; i++)
            {
                var bd = (JObject)all[i];
                var shares = OwnerShares(w, bd, n, buildingData, states);
                if (shares.Length == 0) continue;
                var parts = new JArray();
                foreach (var sh in shares)
                {
                    int owner = Scalar.Integer(sh["id"]);
                    var loans = new JArray();
                    foreach (var id in sh["loanIds"])
                    {
                        var l = NativeFirms.LoanById(w, id);
                        loans.Add(new JArray(Scalar.OptionalReal(l?["principal"]) ?? 0, Scalar.OptionalReal(l?["arrears"]) ?? 0));
                    }
                    parts.Add(new JArray(owner, sh["lv"], owner != n && !NativeBlocs.SameBloc(w, n, owner), loans));
                }
                buildings.Add(new JArray(i, NativeFirms.BasePrice(w, bd), parts));
            }
            var result = CivicDesk.Run(new JObject
            {
                ["desk"] = "nationalize",
                ["treasury"] = Read(w, s["nations"], "treasury", n),
                ["cut"] = NativeBlocs.Fx(w, n, "natNonMember"),
                ["buildings"] = buildings
            }, pieces.ToArray());
            foreach (var plan in result["plan"])
            {
                var id = all[Scalar.Integer(plan[0])]["id"];
                ctx.Queue("nationalize", new JObject { ["building"] = id, ["levels"] = plan[1], ["paid"] = plan[2] },
                    Scalar.Flag(plan[2]) ? "nationalize" : "nationalize_unpaid",
                    Details("building", id, plan[1], Factor("command_economy", 1), Factor("levels", plan[1])));
            }
            return 2;
        }
    }
}
```