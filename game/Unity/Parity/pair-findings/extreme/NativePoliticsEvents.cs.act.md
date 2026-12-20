# NativePoliticsEvents.cs (act)

- C# file: `Unity/Assets/Simulation/Native/NativePoliticsEvents.cs`
- JavaScript reference: `core/politics/events.js`
- Model: claude-opus-5-5 (high effort); 15653 tokens in, 15126 out, about $0.37
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## Changes

1. **Stage‑0 building scan in `EventInputs`** (hot‑path restructuring + data layout). `p["typeCls"]` is now looked up once per call instead of once per building. Each distinct building type's class is resolved once into a reused, thread‑local `Dictionary<string,int>`, which avoids repeated JObject lookups and `OptionalInteger` conversions. `columns.Owner.Length`, `Active` and `Wages` are hoisted out of the loop. Estimated ~1.5–3× on this loop (unmeasured). It is O(buildings) and is the largest per‑week loop in this file.
2. **`PayQueue` press packet and queue rebuild** (hot‑path restructuring + allocations). The nation count was re‑parsed through `state["dims"]["nNations"]` on every loop test; it is now read once. `pin["weekOutput"]` and `result["left"]` are hoisted. The LINQ `Where` over the queue is replaced by a plain loop with no enumerator or closure allocation. Estimated ~1.3–2× on the PayQueue overhead (unmeasured).
3. **L03 hold‑clear filter in `Events`** (algorithmic complexity + allocations). `clear.Contains` was a linear scan per mod, giving O(mods × cleared). It is now a `HashSet<int>`, giving O(mods + cleared). The LINQ closure and iterator are removed. Estimated ~2–10× on this step when it runs (unmeasured; it only runs when nations are cleared).
4. **`strikes` and `hold` packets in `EventInputs`** (allocations). The LINQ `Select`/`Where` chains are replaced by direct loops. The same `JArray` constructors and `Add` paths are used, so cloning behaviour is unchanged. Estimated ~1.2–1.5× on packet building (unmeasured).
5. **Trigger‑flag copy in `Events`** (hot‑path restructuring). The `CopyUntil` local function and its captured state are inlined into straight `Array.Copy` calls. `group["bits"]` is read once. Small gain, roughly 1.1× on group processing (unmeasured).
6. **`FirePoliticalEvent`** (allocations + hoisting).
   - The `new[] { 5, 4 }` array allocated per L03 event is replaced by an unrolled pair of statements.
   - `action["law"]` is parsed once instead of twice.
   - The capturing `Reason` local function becomes a static helper.
   - Small gain, under 1.1× overall (unmeasured).

## Risks

None of the changes above should alter behaviour:

- Evaluation order, JSON token cloning (adding parented tokens still clones them) and exception types are preserved.
- `ArgumentNullException("source")` is reproduced where the LINQ calls would have thrown it.
- A null building type bypasses the cache so the original JObject indexer still throws.

Larger gains need changes in other files, so they were left out:

- Passing typed arrays instead of `JObject`/`JArray` packets to `PoliticalEvents.Run` and `LawCampaigns.Run`.
- Caching `Owner`, `Unrest` and capital columns across stages. This would need invalidation hooks, because card responses (for example secession) can change them between stages.

```csharp
using System;
using System.Collections.Generic;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativePolitics
    {
        // Reused per thread; cleared at the start of every use (typeCls may change between calls).
        [ThreadStatic] static Dictionary<string, int> s_typeClsCache;

        // Pay existing commitments even when the player disables new events.
        public static void Events(NativeWorld w, JArray reasons, JObject scratch)
        {
            var p = w.State["politics"];
            var pin = (JObject)scratch["politicsPin"];
            PayQueue(w, pin);
            if ((Scalar.OptionalInteger(p["eventsOff"]) ?? 1) == 1) return;
            // An immediate response to a card can change the next stage's inputs.
            for (int stage = 0; stage < 3; stage++)
            {
                var inputs = EventInputs(w, pin, scratch["bread"], stage, out var columns);
                var result = PoliticalEvents.Run(inputs, columns);
                var clearToken = result["clear"];
                if (clearToken.HasValues)
                {
                    var clear = new HashSet<int>();
                    foreach (int c in clearToken.Values<int>()) clear.Add(c);
                    var mods = p["mods"] ?? throw new ArgumentNullException("source");
                    var kept = new JArray();
                    foreach (var x in mods)
                        if (Scalar.Text(x["code"]) != "L03" || !clear.Contains(Scalar.Integer(x["nation"]))) kept.Add(x);
                    p["mods"] = kept;
                }
                foreach (var group in result["groups"])
                {
                    var bitsToken = group["bits"];
                    var bits = (bitsToken?.Type is null or JTokenType.Null ? null : (byte[])bitsToken);
                    var flags = bits == null ? null : w.Column<byte>(p["trig"][Scalar.Text(group["code"])]);
                    int pos = 0;
                    foreach (var action in group["actions"])
                    {
                        int end = Scalar.Integer(action["index"]) + 1;
                        if (bits != null) Array.Copy(bits, pos, flags, pos, end - pos);
                        pos = end;
                        FirePoliticalEvent(w, reasons, scratch, action);
                    }
                    if (bits != null) Array.Copy(bits, pos, flags, pos, bits.Length - pos);
                }
            }
        }

        static void PayQueue(NativeWorld w, JObject pin)
        {
            var state = w.State;
            var p = state["politics"];
            var law = w.Column<byte>(p["law"]);
            int weeks = new GameDate(Scalar.Integer(state["week"])).Month % 3 == 2 ? 5 : 4;
            var press = new JArray();
            int nNations = Scalar.Integer(state["dims"]["nNations"]);
            JToken weekOutput = nNations > 0 ? pin["weekOutput"] : null;
            int lawStride = LawKeys.Length;
            for (int n = 0; n < nNations; n++)
                press.Add(new JArray(law[n * lawStride + 10], CampaignCapital(w, n), weekOutput[n]));
            var result = LawCampaigns.Run(new JObject {
                ["queue"] = p["queue"], ["press"] = press, ["weeks"] = weeks, ["upkeep"] = .0002
            });
            foreach (var payment in result["payments"])
            {
                int n = Scalar.Integer(payment[1]), s = Scalar.Integer(payment[2]);
                double amount = Scalar.Real(payment[3]);
                string kind = Scalar.Text(payment[0]);
                if (kind == "seedRepay")
                {
                    NativeMoney.HhPayOut(w, s, NativeMoney.Treasury, n, amount, new JObject { ["prof"] = "cottagers" });
                    continue;
                }
                if (kind == "patron") NativeMoney.Pay(w, NativeMoney.Treasury, n, NativeMoney.Owners, n, amount);
                else amount = NativeMoney.HhPayIn(w, NativeMoney.Treasury, n, s, amount,
                    kind == "press" ? (object)new JObject { ["prof"] = "professionals" } : "wages");
                if (state["fiscal"] is JObject) NativePublicFinance.BookSpend(w, n, 13, amount);
            }
            var queue = (JArray)p["queue"];
            var left = result["left"];
            int qCount = queue.Count;
            for (int i = 0; i < qCount; i++) queue[i]["weeks"] = left[i];
            var keptQueue = new JArray();
            foreach (var q in queue)
                if (Scalar.OptionalInteger(q["weeks"]) > 0) keptQueue.Add(q);
            p["queue"] = keptQueue;
        }

        static JObject EventInputs(NativeWorld w, JObject pin, JToken bread, int stage, out PoliticalEvents.Columns columns)
        {
            var state = w.State;
            var p = state["politics"];
            int count = Scalar.Integer(state["dims"]["nNations"]);
            var packet = new JObject {
                ["stage"] = stage, ["N"] = count, ["S"] = state["dims"]["nStates"],
                ["NG"] = GroupKeys.Length, ["week"] = state["week"], ["cool"] = p["cool"]
            };
            double[] Values(JToken token) => NativeMovements.Numbers(w, token);
            columns = new PoliticalEvents.Columns {
                Owner = NativeWorld.Integers(w.Column(state["states"]["nation"])), Unrest = Values(p["unrest"])
            };
            if (stage < 2)
            {
                var strikes = p["strikes"] ?? throw new ArgumentNullException("source");
                var strikeArr = new JArray();
                foreach (var s in strikes) strikeArr.Add(new JArray(s["state"], s["until"]));
                packet["strikes"] = strikeArr;

                var mods = p["mods"] ?? throw new ArgumentNullException("source");
                var hold = new JArray();
                foreach (var m in mods)
                    if (Scalar.Text(m["code"]) == "L03") hold.Add(m["nation"]);
                packet["hold"] = hold;
            }
            var t = p["trig"];
            if (stage == 0)
            {
                packet["months"] = p["months"];
                packet["P"] = pin["nP"];
                packet["league"] = new JArray(LeagueJobs(w));
                columns.First = Values(t["L01"]);
                columns.Second = Values(t["L02"]);
                columns.Mood = Values(p["mood"]);
                columns.History = Values(p["rwHist"]);
                columns.Works = Values(p["worksRing"]);
                var law = w.Column<byte>(p["law"]);
                int lawStride = LawKeys.Length;
                var lawCol = new double[count];
                for (int n = 0; n < count; n++) lawCol[n] = law[n * lawStride + 5];
                columns.Law = lawCol;
                int nStates = columns.Owner.Length;
                var active = new bool[nStates];
                var wages = new double[nStates];
                columns.Active = active;
                columns.Wages = wages;
                columns.Heads = Values(pin["heads"]);
                columns.Real = Values(pin["rw"]);

                var typeCls = p["typeCls"];
                var clsCache = s_typeClsCache ??= new Dictionary<string, int>();
                clsCache.Clear();
                foreach (var b in state["buildings"])
                {
                    string type = Scalar.Text(b["type"]);
                    int cls;
                    if (type == null || !clsCache.TryGetValue(type, out cls))
                    {
                        cls = Scalar.OptionalInteger(typeCls[type]) ?? 3;
                        if (type != null) clsCache[type] = cls;
                    }
                    if (cls != 1 && cls != 2) continue;
                    int s = Scalar.Integer(b["state"]);
                    if (s < 0 || s >= nStates) continue;
                    if (Scalar.OptionalFlag(b["closed"]) != true) active[s] = true;
                    if (cls == 2) wages[s] += WeeklyAccount.Optional(b["acct"], WeeklyAccount.Field.Wages) ?? 0;
                }
            }
            else if (stage == 1)
            {
                packet["grainN"] = p["grainN"];
                columns.First = Values(t["H05"]);
                columns.Second = Values(t["L06"]);
                columns.Mood = Values(p["mood"]);
                columns.Grain = Values(p["grainYear"]);
                columns.Clout = Values(p["clout"]);
                columns.Bread = Values(bread);
            }
            else
            {
                columns.First = Values(t["L07"]);
                columns.Second = Values(t["L10"]);
                columns.Clout = Values(p["clout"]);
                columns.Demand = Values(p["demand"]);
                columns.Since = Values(p["demandSince"]);
                columns.Weights = Values(p["weightS"]);
                var capital = new double[count];
                for (int n = 0; n < count; n++) capital[n] = CampaignCapital(w, n);
                columns.Capital = capital;
            }
            return packet;
        }

        static void AddEventReason(NativeWorld w, JArray reasons, JToken nation, string code, int unit,
            string factor = null, JToken value = null)
        {
            reasons.Add(new JObject {
                ["week"] = w.State["week"], ["kind"] = "event", ["actor"] = new JObject { ["type"] = "nation", ["id"] = nation },
                ["act"] = code, ["amount"] = unit, ["because"] = factor == null ? new JArray() :
                    new JArray(new JObject { ["factor"] = factor, ["value"] = value })
            });
        }

        static void FirePoliticalEvent(NativeWorld w, JArray reasons, JObject scratch, JToken action)
        {
            var p = w.State["politics"];
            int n = Scalar.Integer(action["n"]), s = Scalar.Integer(action["s"]), unit = Scalar.Integer(action["unit"]);
            string code = Scalar.Text(action["code"]);
            var nation = w.Data["nations"]["rows"][n]["id"];
            ((JArray)p["cool"]).Add(new JObject { ["code"] = code, ["nation"] = n, ["state"] = s, ["until"] = action["until"] });
            var spec = new JObject { ["event"] = code, ["nation"] = n, ["unit"] = unit };
            if (code == "L01" || code == "H05")
            {
                NativeEvents.Alert(w, new JObject { ["kind"] = code == "L01" ? "strike" : "bread-riot",
                    ["nation"] = nation, ["state"] = w.Data["states"]["rows"][s]["id"] });
                int lawLevel = Scalar.Integer(action["law"]);
                if (lawLevel == 0)
                {
                    NativeMovements.AddUnrest(w, s, 10);
                    AddEventReason(w, reasons, nation, code, unit, "riot", 10);
                    return;
                }
                if (lawLevel == 2)
                {
                    if (w.Random["politics"].Next() < .5)
                    {
                        NativeEvents.WageShock(w, s, 1.05);
                        AddEventReason(w, reasons, nation, code, unit, "settled", 1.05);
                    }
                    return;
                }
            }
            if (code == "L03")
            {
                var windows = w.Column<int>(p["window"]);
                int baseIdx = n * LawKeys.Length;
                int i = baseIdx + 5;
                windows[i] = Math.Max(windows[i], Scalar.Integer(w.State["week"]) + 52);
                i = baseIdx + 4;
                windows[i] = Math.Max(windows[i], Scalar.Integer(w.State["week"]) + 52);
                NativeEvents.Alert(w, new JObject { ["kind"] = "general-strike", ["nation"] = nation });
                spec["kind"] = "situation";
                spec["unit"] = n;
            }
            if (code == "L07")
            {
                AddEventReason(w, reasons, nation, code, unit, "group", GroupKeys[Scalar.Integer(action["group"])]);
                spec["unit"] = new JObject { ["g"] = action["group"], ["row"] = unit };
            }
            else AddEventReason(w, reasons, nation, code, unit);
            NativeEvents.Open(w, reasons, scratch, spec);
        }
    }
}
```