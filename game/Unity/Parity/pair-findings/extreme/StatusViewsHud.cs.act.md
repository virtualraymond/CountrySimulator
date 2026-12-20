# StatusViewsHud.cs (act)

- C# file: `Unity/Assets/Simulation/Native/StatusViewsHud.cs`
- JavaScript reference: `ui/screens/topbar.js`
- Model: claude-opus-5-5 (high effort); 15409 tokens in, 13084 out, about $0.32
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## 1. Changes

1. **Price table loop** (hot-path restructuring / data layout). The original re-read `t["goods"]` twice per cell. It also re-read `t["goods"].Count` per cell and resolved and cast each good's `id` token again for every own state, which is about 4 JToken/dictionary lookups plus a string conversion per (state × good). The good ids are now cast once, during the first own state, in the original order, and reused as a `string[]` for later states. The table is fetched lazily, so an empty `own` still never touches `t["goods"]`. Estimated speedup: about 2–4× on this loop, which is the largest volume of work in the method (unmeasured).
2. **`JObject.FromObject(new { … })` replaced by a hand-built `JObject`** (allocations / reflection). This removes the anonymous-type allocations, the serializer contract lookup and the `JTokenWriter` pass. Property order, names (`short`) and value kinds (double → Float, int → Integer) are unchanged. Estimated speedup: about 10–30× for that one call, a fixed saving of tens of µs per call (unmeasured).
3. **Buildings loop: profit read once** (hot-path restructuring). `WeeklyAccount.Optional(account, Profit)` was computed twice for every building that is not on a plot, not closed and not short. It is now computed once and reused. The id cast still happens before the account read, as in the original, and Revenue is still evaluated lazily. Estimated speedup: about 1.2–1.4× on this loop (unmeasured).
4. **Projects copy: one lookup per key** (hot-path restructuring). `item[key]` was looked up twice per field; it is now looked up once. The `fields` array is a `static readonly` instead of being allocated per call. Estimated speedup: about 1.5× on this loop (unmeasured).
5. **Waiting list: LINQ `Select` replaced by a plain loop** (allocations). This drops the closure, the iterator and the `new JArray(IEnumerable)` path. A null queue still throws `ArgumentNullException` as `Select` did. Estimated speedup: about 1.2× on this small loop (unmeasured).
6. **`Enactment`: `Enumerable.Range(...).Count(lambda)` replaced by a `for` loop** (allocations). Each LINQ `Contains` is replaced by a manual early-exit loop over the same `Values<int>()` sequence, so conversion and exception behaviour are identical. The odds-field array is now `static readonly`. Estimated speedup: small, about 1.5–2× on this function, which runs once per call (unmeasured).

## 2. Risks

- **Change 2**: identical output assumes Newtonsoft.Json 12/13 behaviour, where `JTokenWriter.WriteValue(int)` and the implicit `int → JToken` conversion both create `new JValue(long)`. Serialized output is the same in every version.
- **Change 3**: assumes `WeeklyAccount.Optional` is a pure read of the account object. It returns the same value for the same inputs, so reusing it changes nothing.
- **Change 1**: on the first own state, the evaluation order of id casts and `cells` reads is unchanged. Later states reuse ids that were already cast successfully, so no result or exception can differ.
- **Not done (needs other files)**:
  - `At("labour","quotaHit",s)` looks the column up by string keys for every state. Exposing a cached `double[]` column accessor would remove this, but it needs a change in `Reader`/`world`.
  - Building rows are JTokens. A struct-of-arrays building index in the native world would make the buildings loop several times faster, but needs changes outside this file.

## 3. Optimised file

```csharp
using System;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed partial class StatusViews
    {
        sealed partial class Reader
        {
            static readonly string[] OutlinerProjectFields = { "type","state","size","public","work","weeksLeft","stalled","shortages" };
            static readonly string[] EnactmentOddsFields = { "pass","adv","debate","stall","win","interval" };

            static bool Active(JToken x) => x != null && x.Type != JTokenType.Null &&
                (x is JContainer || (x.Type == JTokenType.String ? (string)x != "" : (bool)x));

            static bool ContainsInt(JToken list, int value)
            {
                foreach (var v in list.Values<int>())
                    if (v == value) return true;
                return false;
            }

            public void Outliner(JObject o, JObject works)
            {
                var prices = new JObject();
                var profits = new JObject();
                int vacancies = 0, shortages = 0, losses = 0, quota = 0;
                double[] cells = world.Column<double>(state["markets"]["price"]);
                int[] owner = world.Column<int>(state["states"]["nation"]);
                string[] goodIds = null;
                foreach (int s in own)
                {
                    if (At("labour","quotaHit",s) > 0) quota++;
                    var row = new JObject();
                    if (goodIds == null)
                    {
                        var goods = t["goods"];
                        int gc = goods.Count;
                        var ids = new string[gc];
                        int baseIdx = s * gc;
                        for (int i = 0; i < gc; i++)
                        {
                            string id = (string)goods[i]["id"];
                            ids[i] = id;
                            row[id] = cells[baseIdx + i];
                        }
                        goodIds = ids;
                    }
                    else
                    {
                        int gc = goodIds.Length;
                        int baseIdx = s * gc;
                        for (int i = 0; i < gc; i++)
                            row[goodIds[i]] = cells[baseIdx + i];
                    }
                    prices[(string)t["states"][s]["id"]] = row;
                }
                foreach (var b in state["buildings"])
                {
                    if (owner[(int)b["state"]] != n) continue;
                    var account = b["acct"] as JObject;
                    string bid = (string)b["id"];
                    var profit = WeeklyAccount.Optional(account,WeeklyAccount.Field.Profit);
                    profits[bid] = profit;
                    if (Active(b["plot"]) || Active(b["closed"])) continue;
                    if ((BuildingMetrics.Read(b,BuildingMetrics.Field.Vacancies)??0) >= 4) vacancies++;
                    if (Active(b["short"])) shortages++;
                    else if (profit < 0 && WeeklyAccount.Optional(account,WeeklyAccount.Field.Revenue) > 0) losses++;
                }
                double unfunded = At("invest","unfunded",n) ?? 0;
                o["statePrices"] = prices;
                o["profits"] = profits;
                o["confidence"] = At("banks","conf",n);
                string kind = unfunded > 0 ? "capital" : vacancies > 0 ? "labour" : "resources";
                o["binding"] = new JObject {
                    ["kind"] = kind,
                    ["capital"] = new JObject { ["count"] = unfunded, ["cost"] = At("invest","unfundedCost",n) ?? 0 },
                    ["labour"] = new JObject { ["count"] = vacancies, ["quotaStates"] = quota },
                    ["resources"] = new JObject { ["short"] = shortages, ["loss"] = losses }
                };
                if ((state["politics"] as JObject)?["campaign"]?[n] is JObject campaign)
                    o["enactment"] = Enactment(campaign);
                else o.Remove("enactment");
                o["paused"] = Active(works["paused"]) && !Active(works["cashHold"]);
                o["cashHold"] = works["cashHold"];
                var fields = OutlinerProjectFields;
                var projects = new JArray();
                foreach (var item in works["sites"])
                {
                    var project = new JObject();
                    for (int k = 0; k < fields.Length; k++)
                    {
                        string key = fields[k];
                        var v = item[key];
                        if (v != null) project[key] = v;
                    }
                    projects.Add(project);
                }
                o["projects"] = projects;
                var queue = works["queue"];
                if (queue == null) throw new ArgumentNullException("source");
                var waiting = new JArray();
                foreach (var x in queue)
                {
                    waiting.Add(new JObject {
                        ["type"]=x["type"],["state"]=x["state"],["size"]=x["size"],["queued"]=true
                    });
                }
                o["waiting"] = waiting;
            }

            JObject Enactment(JObject c)
            {
                var lg = c["lg"];
                int step = (int)c["target"];
                var odds = NativePolitics.Odds(world,n,lg,step,c);
                var votes = NativePolitics.CabinetVotes(world,n,lg,step);
                var conceded = c["conceded"];
                var patron = c["patron"];
                int open = 0;
                for (int i = 0; i < 8; i++)
                    if (votes[i] < 0 && !ContainsInt(conceded, i) && !ContainsInt(patron, i)) open++;
                JObject law = null;
                if (lg.Type == JTokenType.Integer && t.Has("laws"))
                {
                    int i = NativePolitics.LawRow(world,(int)lg,step);
                    if (i >= 0) law = t["laws"][i];
                }
                string key = lg.ToString();
                var enactment = new JObject {
                    ["name"]=(string)law?["name"] ?? key.Substring(Math.Min(key.Length,4))+" tax",
                    ["phase"]=(int?)c["phase"]??0,["phases"]=3,["setbacks"]=(int?)c["setbacks"]??0,["max"]=3,
                    ["success"]=(double)odds["pass"]+(double)odds["adv"],["next"]=(double?)c["next"]??(double)odds["interval"],
                    ["halted"]=Active(c["stalled"]),["mods"]=c["mods"] as JArray ?? new JArray(),["open"]=open
                };
                if (law != null) { enactment["group"]=law["group"]; enactment["law"]=law["id"]; }
                var oddsFields = EnactmentOddsFields;
                for (int k = 0; k < oddsFields.Length; k++) { var field = oddsFields[k]; enactment[field]=odds[field]; }
                return enactment;
            }
        }
    }
}
```