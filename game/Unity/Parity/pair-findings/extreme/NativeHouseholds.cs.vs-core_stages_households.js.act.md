# NativeHouseholds.cs (act)

- C# file: `Unity/Assets/Simulation/Native/NativeHouseholds.cs`
- JavaScript reference: `core/stages/households.js`
- Model: claude-opus-5-5 (high effort); 5224 tokens in, 10232 out, about $0.23
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## 1. Changes

This file is mostly glue code. Its expensive work happens in `HouseholdOutcome`, `HouseholdMix`, `Servants`, `NativeWorld.Numbers` and `w.Column`, which live in other files. Within this file, no change can give an order-of-magnitude gain without changing those files, so the gains below are modest constant factors on the per-order and per-fill paths. All estimates are unmeasured.

1. **`NoteBuy` (runs once per fill), hot-path restructuring.** The public overload used to look up `scratch["hh"]` twice, once inside `PurchasesFor` and once for the `services` flag. It now looks it up once and passes the token to a new private overload. The evaluation order is unchanged: `Purchases` is resolved first, then the flag. Loop invariants are now hoisted: the `Got`/`QSlot`/`StapleGot`/`NeedSpend` arrays, `id*NSlots`, `s*NN`, `Staple` and `LuxuryFood`. The redundant `is JObject` type test on a field already typed `JObject` became a null check. Estimate: about 10–20% less overhead per `NoteBuy` call (unmeasured).
2. **`Post` (runs once per book × state), hot-path restructuring.** `NP` is hoisted, and the index `g*width+k` is now advanced by `width` each step instead of being recomputed with two multiplies. The `budget[g]` value is read once, after the `requested` check, so the short-circuit order and bounds behaviour are the same as before. Estimate: about 5–15% for the order-posting loop (unmeasured).
3. **`AfterMarket` owners array, allocations.** `Values(...).Select(x => (int)x).ToArray()` became a plain loop with the same `(int)` cast. This removes the enumerator, the delegate and the `ToArray` buffer growth and copies. It also drops `using System.Linq`. Estimate: negligible overall, since this runs weekly; about 2–3 allocations saved per call (unmeasured).
4. **`AfterMarket` local functions, allocations.** The `Supply` lambda and the `Availability` closure became static helpers. Only `Input` still needs a captured delegate, because `HouseholdOutcome.Calculate` takes one. Estimate: negligible (unmeasured).

## 2. Risks

- None of the changes above alter values, operation order, floating-point expressions or exception behaviour. For example, `cost * (qty / got)` and `left / qty` are kept exactly as written.
- Hoisting `needs.NP`, `NSlots`, `NN`, `Staple` and `LuxuryFood` assumes these are plain fields or pure getters, which is how they are used elsewhere.

Larger changes were left out because they need other files or could change behaviour:

- **Cache `HouseholdMix` across weeks.** This depends on whether `HouseholdMix` keeps mutable state between calls.
- **Use `w.Column<int>` for nations in `AfterMarket` instead of converting through doubles.** `MarketSupply` might mutate the array, and the `JArray` fallback path would change.
- **Avoid the `Values`/`NativeWorld.Numbers` copies of the supply columns.** This needs a typed accessor in `NativeWorld`.
- **Cache the `services` flag on `Purchases`.** Other code may write `hh["services"]`.

## 3. Optimised file

```csharp
using System;
using Newtonsoft.Json.Linq;
using Ledger.Simulation.Markets;

namespace Ledger.Simulation
{
    public static partial class NativeHouseholds
    {
        static double[] Values(NativeWorld w, JToken marker)
        {
            if (marker == null || marker.Type == JTokenType.Null) return null;
            if (marker is JArray a) return a.ToObject<double[]>();
            var array = w.Column(marker);
            return NativeWorld.Numbers(array);
        }

        static void Copy(NativeWorld w,JToken target,double[] data)
        {
            if (target == null) return;
            var dest = w.Column(target);
            if (data.Length != dest.Length) throw new ArgumentException(target.Path);
            NativeWorld.CopyNumbers(data, dest);
        }

        public static void PostBuys(NativeWorld w, JArray reasons, JObject scratch, OrderBook book)
            => Post(w, scratch, book, book.State, book.Item, book.IsService);

        public static void PostServiceBuys(NativeWorld w, JArray reasons, JObject scratch, OrderBook book, int s, int k)
            => Post(w, scratch, book, s, k, true);

        static void Post(NativeWorld w, JObject scratch, OrderBook book, int s, int k, bool service)
        {
            Post(w,OrdersFor(w,scratch),book,s,k,service);
        }

        internal static Orders OrdersFor(NativeWorld w,JObject scratch)
        {
            var hh=scratch["hh"];
            var data=hh.Annotation<Orders>();
            if(data==null) hh.AddAnnotation(data=new Orders(w,hh));
            return data;
        }

        internal static void Post(NativeWorld w,Orders data,OrderBook book,int s,int k,bool service)
        {
            var hh=data.Source;
            if(data.Service!=service)
            {
                data.Service=service;
                hh["services"]=service;
            }
            var needs=data.Needs;
            if (service ? k == needs.KDom : needs.Uses[k].Length == 0) return;
            int width=service ? needs.NK : data.Width;
            double price=(service ? data.ServicePrices ??= w.Column<double>(w.State["services"]["pe"]) : data.Prices)[s*width+k];
            if (!(price>0)) return;
            var orders=service ? data.ServiceOrders ??= w.Column<double>(hh["qK"]) : data.OrdersByGood;
            var budget=data.Budget;
            var owners=data.Owners;
            int np = needs.NP;
            int g = s * np;
            int idx = g * width + k;
            for (int p = 0; p < np; p++, g++, idx += width)
            {
                double requested = orders[idx];
                if (!(requested > 0)) continue;
                double left = budget[g];
                if (!(left > 0)) continue;
                double qty = Math.Min(requested, left / price);
                if (qty > 0) book.AddBuy(Holder.Households, g, qty, left / qty,
                    owners[p] != 0 ? BuyerClass.Elite : BuyerClass.Household);
            }
        }

        internal sealed class Orders
        {
            internal readonly JToken Source;
            internal readonly HouseholdPrices Needs;
            internal readonly int Width;
            internal readonly byte[] Owners;
            internal readonly double[] Budget,Prices,OrdersByGood;
            internal double[] ServicePrices,ServiceOrders;
            internal bool? Service;
            internal Orders(NativeWorld w,JToken hh)
            {
                Source=hh;
                var tables=NativeData.Tables(w.Data);
                Needs=HouseholdBudget.PricesFor(tables);
                Width=tables["goods"].Count;
                Budget=w.Column<double>(w.State["households"]["budget"]);
                Owners=w.Column<byte>(hh["owners"]);
                Prices=w.Column<double>(w.State["markets"]["pe"]);
                OrdersByGood=w.Column<double>(hh["qG"]);
            }
        }

        internal sealed class Purchases
        {
            internal readonly HouseholdPrices Needs;
            internal readonly GameTables Tables;
            internal readonly int Goods;
            internal readonly int[] Nations;
            internal readonly double[] Budget, Spent, BuyK, BuyG, Got, QSlot, StapleGot, NeedSpend;
            internal double[] Duty,DutyBase;
            internal readonly JObject Fiscal;
            internal readonly double?[] StapleRatio;

            internal Purchases(NativeWorld w,JToken hh)
            {
                Tables=NativeData.Tables(w.Data);
                Needs=HouseholdBudget.PricesFor(Tables);
                Goods=Tables["goods"].Count;
                Fiscal=w.State["fiscal"] as JObject;
                StapleRatio=new double?[Goods];
                Nations=w.Column<int>(w.State["states"]["nation"]);
                var h=w.State["households"];
                Budget=w.Column<double>(h["budget"]);
                Spent=w.Column<double>(hh["spent"]);
                BuyK=w.Column<double>(h["buyK"]);
                BuyG=w.Column<double>(h["buyG"]);
                Got=w.Column<double>(hh["got"]);
                QSlot=w.Column<double>(hh["qSlot"]);
                StapleGot=w.Column<double>(hh["stapleGot"]);
                NeedSpend=w.Column<double>(h["needSpend"]);
            }
        }

        public static void NoteBuy(NativeWorld w, JArray reasons, JObject scratch, int id, int good,
            double ordered, double got, double cost)
        {
            var hh = scratch["hh"];
            var columns = PurchasesFor(w, hh);
            NoteBuy(w,columns,Scalar.OptionalFlag(hh["services"])==true,id,good,got,cost);
        }

        internal static Purchases PurchasesFor(NativeWorld w,JObject scratch)
            => PurchasesFor(w, scratch["hh"]);

        static Purchases PurchasesFor(NativeWorld w,JToken hh)
        {
            var columns=hh.Annotation<Purchases>();
            if(columns==null)hh.AddAnnotation(columns=new Purchases(w,hh));
            return columns;
        }

        internal static void NoteBuy(NativeWorld w,Purchases columns,bool service,int id,int good,double got,double cost)
        {
            var needs=columns.Needs;
            columns.Budget[id] -= cost;
            columns.Spent[id] += cost;
            if (service)
            {
                columns.BuyK[id * needs.NK + good] += cost;
                return;
            }
            int ng = columns.Goods, s = id / needs.NP, k = id * ng + good;
            columns.BuyG[k] += cost;
            var fills = columns.Got;
            double prior = fills[k], left = got;
            fills[k] += got;
            var qSlot = columns.QSlot;
            var needSpend = columns.NeedSpend;
            int qBase = id * needs.NSlots;
            int nBase = s * needs.NN;
            var staple = needs.Staple;
            var luxury = needs.LuxuryFood;
            foreach (var (need, slot) in needs.Uses[good])
            {
                if (!(left > 0)) break;
                double planned = qSlot[qBase + slot];
                double qty = Math.Min(left, Math.Max(0, planned - prior));
                prior = Math.Max(0, prior - planned);
                if (!(qty > 0)) continue;
                if (need == staple || need == luxury)
                {
                    double ratio;
                    if (needs.Packages == null) ratio = 1;
                    else
                    {
                        var tables = columns.Tables;
                        ratio = columns.StapleRatio[good] ??=
                            Scalar.Real(tables["goods"][good]["basePrice"]) /
                            Scalar.Real(tables["goods"][needs.List[staple].Items[0].Index]["basePrice"]);
                    }
                    columns.StapleGot[id] += qty * ratio;
                }
                needSpend[nBase + need] += cost * (qty / got);
                left -= qty;
            }
            if (cost > 0)
            {
                var fiscal = columns.Fiscal;
                if (fiscal != null)
                {
                    int n = columns.Nations[s];
                    double duty = (columns.Duty ??= w.Column<double>(fiscal["duty"]))[n * ng + good];
                    if (duty > 0) (columns.DutyBase ??= w.Column<double>(w.State["flows"]["dutyBase"]))[s] += duty * cost;
                }
            }
        }

        static void Availability(NativeWorld w, JToken h, string key, string market)
        {
            var prior=w.Column<byte>(h[key]);
            var supply=Values(w,w.State[market]?["supply"]);
            for (int i=0;i<prior.Length;i++) prior[i]=(byte)(supply[i]>0 ? 4 : Math.Max(0,prior[i]-1));
        }

        static double[] Supply(NativeWorld w, JToken market) => Values(w, market?["sellOrd"] ?? market?["supply"]);

        public static void AfterMarket(NativeWorld w, JObject scratch, bool monthEnd)
        {
            var tables = NativeData.Tables(w.Data);
            var needs = HouseholdBudget.PricesFor(tables);
            var h = w.State["households"];
            var hh = scratch["hh"] as JObject;
            int ns = tables["states"].Count;
            Availability(w,h,"avail","markets");
            Availability(w,h,"availK","services");
            if (hh!=null && h["heads"]!=null)
            {
                double[] Input(string key,int size)
                {
                    var source=key is "heads" or "cpi" or "fE" ? h : key=="svcPaid" ? scratch["lab"] : hh;
                    var values=Values(w,source[key]);
                    if (values.Length!=size) throw new ArgumentException("Invalid household column "+key);
                    return key=="fE" ? (double[])values.Clone() : values;
                }
                var mask=hh["curves"]!=null ? w.Column<byte>(hh["mask"]) : null;
                var result=HouseholdOutcome.Calculate(ns,needs,Input,h["fE"]!=null,mask,PackageValues.Value);
                foreach (var column in result) Copy(w,h[column.Key],column.Value);
            }
            if (needs.Packages == null && !monthEnd) return;
            var mixer = new HouseholdMix(tables, needs);
            var nationValues = Values(w,w.State["states"]["nation"]);
            var owners = new int[nationValues.Length];
            for (int i = 0; i < owners.Length; i++) owners[i] = (int)nationValues[i];
            var goods = Supply(w, w.State["markets"]);
            var services = Supply(w, w.State["services"]);
            var orders = needs.Packages == null ? null : mixer.MarketSupply(owners,goods);
            var can = hh == null ? Makeable(w, tables, needs) : w.Column<byte>(hh["can"]);
            var mix = w.Column<double>(h["mix"]);
            var targets = new double[needs.NSlots];
            for (int s = 0; s < ns; s++)
                mixer.MixStep(s, owners[s], can, mix, goods, services, orders, false, targets);
        }

        public static void PlanServants(NativeWorld w, JObject scratch)
        {
            if (!(scratch["hh"] is JObject hh)) return;
            var tables = NativeData.Tables(w.Data);
            var needs = HouseholdBudget.PricesFor(tables);
            var h = w.State["households"];
            var heads = Values(w,h["heads"]);
            Servants.PlanServants(needs, heads, Values(w,hh["ds"])).CopyTo(w.Column<double>(h["svcWant"]), 0);
            var q = Values(w,hh["qG"]);
            var unmet = Servants.UnmetStaple(tables, needs, Values(w,hh["stapleQ"]), Values(w,hh["stapleGot"]), null, q);
            if (unmet != null) scratch["unmetStaple"] = w.AddColumn(unmet);
            else scratch.Remove("unmetStaple");
        }
    }
}
```