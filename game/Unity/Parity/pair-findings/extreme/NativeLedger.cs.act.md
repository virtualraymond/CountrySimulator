# NativeLedger.cs (act)

- C# file: `Unity/Assets/Simulation/Native/NativeLedger.cs`
- JavaScript reference: `core/ledger.js`
- Model: claude-opus-5-5 (high effort); 8252 tokens in, 14742 out, about $0.33
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## Changes

1. **Allocations / data layout: widening copy in `Values`.** Converting a `float[]` or `int[]` column to `double[]` used `Array.Copy` across element types. On Mono that goes through a per-element `GetValue`/`SetValue` path, which boxes every cell. It is now a typed loop (`f[i]` to `double` is exact, as before), with `Array.Copy` kept for any other element type. Estimated 10–50x on these copies (unmeasured). These copies run for every float column, for example `stocks.qty` when `qty32` is set, at both begin and end.
2. **Hot-path restructuring: nonfinite scan of every floating column.** Each column first gets a branch-free pass that sums `x*0` into four independent accumulators. The sum is ±0 when every cell is finite and NaN otherwise, which is the same trick the JS reference uses. The exact first-bad-cell scan only runs for a column that holds a bad cell. The reported index, value and order are unchanged. Estimated 1.5–3x on the full-world scan, more under IL2CPP where the loop can be vectorised (unmeasured).
3. **Allocations: no second copy.** `stocks.store` (end) and `nations.goldNet` (begin) were cloned even when `Values` had just made a fresh private copy. They are now cloned only when `Values` returned the live `double[]`. Estimated 2x on those columns: one O(n) copy and allocation removed (unmeasured).
4. **Allocations: JSON array path of `Values`.** `list.Values<double>().ToArray()` used an iterator plus a growing buffer. It is now a presized array and an index loop. When the token's value is already a `double` it is read directly, which is the first branch of Newtonsoft's `Convert`. Otherwise `Value<double>()` uses the same conversion and throws the same exceptions. Estimated 2–4x on that path (unmeasured).
5. **Allocations: `overseas.regions`.** Only the length of `overseas.purse` is needed. For a native column it is now read from `world.Column(...)` directly instead of widening a copy. JSON arrays and missing tokens still go through `Values`, so conversion errors and the null error are preserved. Estimated: one O(n) copy removed (unmeasured).
6. **Allocations: building rows.** `Rows(...)` used `Children<JObject>()`, which is `OfType` LINQ with an enumerator. It is now an index loop over the `JArray` with the same `is JObject` filter, in the same order. Small gain, under 1.2x (unmeasured).

## Risks

- None of the changes above should alter results, exceptions or order: every rewrite reproduces the original conversion, aliasing and lookup sequence.
- One change was left out because it depends on another file. Caching `goods.IndexOf` results per name in `Ownership` would only help if that table lookup is linear. It needs the table type, defined elsewhere, to be confirmed as a pure lookup with string keys.

```csharp
using System;
using System.Collections.Generic;
using System.Globalization;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed class NativeLedgerException : Exception
    {
        public JArray Breaks { get; }
        internal NativeLedgerException(JArray errors) : base(Describe(errors)) => Breaks = errors;

        static string Describe(JArray errors)
        {
            var b = errors[0];
            string Cell(string key) => Convert.ToString(((JValue)b[key]).Value, CultureInfo.InvariantCulture);
            return $"ledger break [{b["check"]}] week {b["week"]} at {b["holder"]}: expected {Cell("expected")}, got {Cell("actual")}" +
                (errors.Count > 1 ? $" (+{errors.Count - 1} more)" : "");
        }
    }

    // Project only the cells consumed by the existing weekly checks. Opening
    // values must be copied before any stage changes the underlying columns.
    public sealed class NativeLedger
    {
        readonly NativeWorld world;
        readonly WeeklyLedger ledger;
        JObject State => world.State;
        int Week => Scalar.Integer(State["week"]);
        NativeLedger(NativeWorld w)
        {
            world = w;
            ledger = new WeeklyLedger(Snapshot(false), NativeData.Tables(w.Data), Week);
        }
        public static NativeLedger Begin(NativeWorld w) => new NativeLedger(w);
        public void End(NativeWorld w)
        {
            if (w != world) throw new InvalidOperationException("Ledger belongs to another transaction");
            var errors = ledger.Report(Snapshot(true));
            if (errors.Count != 0) throw new NativeLedgerException(errors);
        }

        JObject Snapshot(bool end) => new JObject
        {
            ["week"] = Week, ["goods"] = Goods(end), ["money"] = Money(end), ["shipments"] = Shipments(end)
        };

        static bool Missing(JToken token) => token == null || token.Type == JTokenType.Null;

        double[] Values(JToken token) => Values(token, out _);

        // fresh = the returned array is a private copy (not aliased to a live column).
        double[] Values(JToken token, out bool fresh)
        {
            fresh = false;
            if (Missing(token)) return null;
            if (token is JArray list) { fresh = true; return ToDoubles(list); }
            var a = world.Column(token);
            if (a is double[] d) return d;
            fresh = true;
            return Widen(a);
        }

        static double[] ToDoubles(JArray list)
        {
            int n = list.Count;
            var r = new double[n];
            for (int i = 0; i < n; i++)
            {
                var t = list[i];
                // Same first branch as Newtonsoft's Convert<JToken,double>; otherwise the identical conversion path.
                r[i] = t is JValue v && v.Value is double dv ? dv : t.Value<double>();
            }
            return r;
        }

        static double[] Widen(Array a)
        {
            if (a is float[] f)
            {
                var c = new double[f.Length];
                for (int i = 0; i < f.Length; i++) c[i] = f[i];
                return c;
            }
            if (a is int[] n)
            {
                var c = new double[n.Length];
                for (int i = 0; i < n.Length; i++) c[i] = n[i];
                return c;
            }
            var copy = new double[a.Length];
            Array.Copy(a, copy, a.Length);
            return copy;
        }

        // Index of the first nonfinite cell, or -1. A sum of x*0 is 0 iff every cell is finite.
        static int FirstNonFinite(double[] a)
        {
            int n = a.Length, i = 0;
            double s0 = 0, s1 = 0, s2 = 0, s3 = 0;
            for (; i + 3 < n; i += 4)
            {
                s0 += a[i] * 0; s1 += a[i + 1] * 0; s2 += a[i + 2] * 0; s3 += a[i + 3] * 0;
            }
            for (; i < n; i++) s0 += a[i] * 0;
            if (s0 + s1 + s2 + s3 == 0) return -1;
            for (i = 0; i < n; i++)
            {
                double x = a[i];
                if (!(x >= double.MinValue && x <= double.MaxValue)) return i;
            }
            return -1;
        }

        static int FirstNonFinite(float[] a)
        {
            int n = a.Length, i = 0;
            float s0 = 0, s1 = 0, s2 = 0, s3 = 0;
            for (; i + 3 < n; i += 4)
            {
                s0 += a[i] * 0f; s1 += a[i + 1] * 0f; s2 += a[i + 2] * 0f; s3 += a[i + 3] * 0f;
            }
            for (; i < n; i++) s0 += a[i] * 0f;
            if (s0 + s1 + s2 + s3 == 0) return -1;
            for (i = 0; i < n; i++)
            {
                float x = a[i];
                if (!(x >= float.MinValue && x <= float.MaxValue)) return i;
            }
            return -1;
        }

        JObject Goods(bool end)
        {
            var stocks=State["stocks"];
            var live=new GoodsLedger.Columns { Qty=Values(stocks["qty"]), Stock=Values(stocks["inQty"]),
                Transit=Values(stocks["inTransit"]) };
            var packet=new JObject { ["qty32"]=world.Column(stocks["qty"]) is float[] };
            packet.AddAnnotation(live);
            if (!end) return packet;
            packet["dims"]=State["dims"];
            packet["week"]=Week;
            var flows=State["flows"];
            live.Made=Values(flows["made"]); live.Used=Values(flows["used"]);
            live.ShippedIn=Values(flows["shippedIn"]); live.ShippedOut=Values(flows["shippedOut"]);
            var store=Values(stocks["store"], out bool storeFresh);
            live.Owned=storeFresh ? store : (double[])store.Clone();
            live.Inventory=Ownership;

            // Preserve the first nonfinite cell of every floating column in world order.
            foreach (var section in State.Properties())
            {
                if (!(section.Value is JObject fields)) continue;
                foreach (var field in fields.Properties())
                {
                    if (!(field.Value is JObject marker) || marker["$ta"] == null) continue;
                    if (world.SparseTrade(marker) is NativeWorld.TradeColumn sparse)
                    {
                        int first=sparse.Length;
                        foreach (int i in sparse.Keys)
                        {
                            double value=sparse[i];
                            if (!(value>=double.MinValue && value<=double.MaxValue) && i<first) first=i;
                        }
                        if(first<sparse.Length) live.Invalid.Add((section.Name+"."+field.Name,sparse.Length,first,sparse[first]));
                        continue;
                    }
                    var array=world.Column(marker);
                    if (array is double[] doubles)
                    {
                        int i=FirstNonFinite(doubles);
                        if (i>=0)
                        {
                            double x=doubles[i];
                            live.Invalid.Add((section.Name+"."+field.Name,doubles.Length,i,x));
                        }
                    }
                    else if (array is float[] singles)
                    {
                        int i=FirstNonFinite(singles);
                        if (i>=0)
                        {
                            float x=singles[i];
                            live.Invalid.Add((section.Name+"."+field.Name,singles.Length,i,x));
                        }
                    }
                }
            }
            return packet;
        }

        void Ownership(double[] owned,double[] inside)
        {
            var goods=NativeData.Tables(world.Data)["goods"];
            int width=Scalar.Integer(State["dims"]["nGoods"]);
            void Inventory(JToken record,int state,double[] target)
            {
                if (!(record is JObject held)) return;
                if(held.Annotation<NativeWorld.Shelf>() is NativeWorld.Shelf row)
                {
                    for(int k=0;k<row.Count;k++)
                    {
                        var lot=row.Items[k];
                        int good=goods.IndexOf(lot.Good),i=state*width+good;
                        if(good>=0 && (uint)i<(uint)target.Length)target[i]+=lot.Quantity;
                    }
                    return;
                }
                foreach (var p in held.Properties())
                {
                    int good=goods.IndexOf(p.Name);
                    int i=state*width+good;
                    if (good>=0 && (uint)i<(uint)target.Length) target[i]+=Scalar.Real(p.Value);
                }
            }
            if (State["buildings"] is JArray buildings)
            {
                for (int k=0;k<buildings.Count;k++)
                {
                    if (!(buildings[k] is JObject b)) continue;
                    int state=Scalar.OptionalInteger(b["state"]) ?? -1;
                    Inventory(b["held"],state,owned);
                    if (inside!=null) Inventory(b["inStock"],state,inside);
                }
            }
            var held=world.TradeValues(State["trade"]?["held"]);
            if (owned.Length>0 && held!=null)
                foreach (int i in held.Positions())
                    if (held[i]!=0) owned[i%owned.Length]+=held[i];
            foreach (var route in TradeRows.Get(world))
            {
                int i=route.Src*width+route.Good;
                if (route.Waiting>0 && route.Src>=0 && (uint)i<(uint)owned.Length) owned[i]+=route.Waiting;
            }
        }

        JObject Money(bool end)
        {
            var n=State["nations"];
            var flows=State["flows"];
            var continent=State["continent"] as JObject;
            var overseas=continent?["overseas"] as JObject;
            bool fin=!Missing(State["fin"]);
            var live=new MoneyLedger.Columns {
                Par=end || !fin ? Values(n["par"]) : null, Nation=Values(State["states"]["nation"]),
                Households=Values(State["households"]["cash"]), Owners=Values(n["ownersCash"]), Treasury=Values(n["treasury"]),
                Buildings=State["buildings"] as JArray, Sites=State["sites"] as JArray,
                Overseas=overseas!=null, Purse=Values(overseas?["purse"])
            };
            if (end)
            {
                live.Normal=Values(overseas?["normalPurse"]);
                live.Subsist=Values(flows["subsist"]);
            }
            if (!fin)
            {
                live.GoldNet=Values(n["goldNet"], out bool goldFresh);
                if (!end && live.GoldNet!=null && !goldFresh) live.GoldNet=(double[])live.GoldNet.Clone();
            }
            else
            {
                var banks=State["banks"];
                var central=State["central"] as JObject;
                live.Gold=Values(banks["gold"]); live.Silver=Values(banks["silver"]);
                live.HoardGold=Values(banks["hoardGold"]); live.HoardSilver=Values(banks["hoardSilver"]);
                live.CentralGold=Values(central?["gold"]); live.CentralSilver=Values(central?["silver"]);
                if (end)
                {
                    live.Ops=Values(flows["bankOp"]); live.Cross=Values(flows["bankCross"]); live.Made=Values(flows["metalMade"]);
                    live.Deposits=Values(banks["deposits"]); live.Hoard=Values(banks["hoard"]); live.Issued=Values(banks["issued"]);
                    live.Books=new[]{Values(banks["loans"]),Values(banks["foreign"]),Values(banks["bondsHeld"]),Values(banks["foreignBonds"])};
                    live.Debt=Values(banks["cbDebt"]); live.Capital=Values(banks["capital"]);
                    var bullion=continent?["bullion"] as JObject;
                    live.Owed=Values(bullion?["owed"]);
                    live.SilverPrice=Scalar.OptionalReal(bullion?["silverPrice"]) ?? 1/15.5;
                    live.Loans=State["credit"]["loans"] as JArray;
                    live.Bonds=State["credit"]["bonds"] as JArray;
                }
            }
            var result=new JObject { ["week"]=Week, ["fin"]=fin, ["nations"]=State["dims"]["nNations"] };
            result.AddAnnotation(live);
            return result;
        }

        JObject Shipments(bool end)
        {
            var result = new JObject();
            var live=new ShipmentLedger.Columns();
            result.AddAnnotation(live);
            var overseas=(State["continent"] as JObject)?["overseas"] as JObject;
            if (overseas!=null)
            {
                live.Pool=Values(overseas["pool"]); live.Inbound=Values(overseas["inbound"]);
                if (end)
                {
                    var purse=overseas["purse"];
                    int regions=!Missing(purse) && !(purse is JArray) ? world.Column(purse).Length : Values(purse).Length;
                    result["overseas"]=new JObject { ["regions"]=regions };
                    live.Refill=Values(overseas["wkRefill"]); live.Bought=Values(overseas["wkBought"]);
                    live.Sent=Values(overseas["wkSent"]); live.Sold=Values(overseas["wkSold"]); live.Spoil=Values(overseas["wkSpoil"]);
                }
            }
            if (!end) return result;
            live.Lots=State["trade"]?["lots"] as JArray;
            live.Dispatched=world.Dispatched;
            live.Transit=Values(State["stocks"]["inTransit"]);
            live.Incoming=Values(State["flows"]["shippedIn"]);
            live.Outgoing=Values(State["flows"]["shippedOut"]);
            result["week"]=Week;
            result["nStates"]=State["dims"]["nStates"];
            result["nGoods"]=State["dims"]["nGoods"];
            return result;
        }
    }
}
```