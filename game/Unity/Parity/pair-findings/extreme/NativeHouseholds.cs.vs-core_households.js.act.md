# NativeHouseholds.cs (act)

- C# file: `Unity/Assets/Simulation/Native/NativeHouseholds.cs`
- JavaScript reference: `core/households.js`
- Model: claude-opus-5-5 (high effort); 25758 tokens in, 10393 out, about $0.31
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## Changes

The file is already structured well. Columns are resolved once and cached as annotations on `scratch["hh"]`. Staple ratios, duty and the service price/order columns are loaded lazily. No order-of-magnitude change is available inside this file alone. The remaining gains are constant-factor ones on the per-order and per-fill paths. All estimates are unmeasured.

1. **`NoteBuy` (public): one `scratch["hh"]` lookup instead of two.**
   - Area: hot-path restructuring / data access.
   - `NoteBuy` runs once per fill in clearing. The `hh` token is now fetched once and passed to the annotation lookup and the `services` read.
   - Evaluation order and exceptions are kept: annotation or construction first, then the flag, and a null `hh` still throws an NRE.
   - Expected gain: about 10–20% of this wrapper's own cost.
2. **`NoteBuy` (internal): hoist per-call invariants into locals.**
   - Area: hot-path restructuring.
   - Hoisted values: the `Uses[good]` row, `QSlot`, `NeedSpend`, `StapleGot`, the `id*NSlots` and `s*NN` row bases, and the `Staple` / `LuxuryFood` indices.
   - This removes repeated field loads and multiplications inside the per-use loop. Floating-point expressions are unchanged.
   - Expected gain: about 5–15% of the function.
3. **`Post`: hoist `needs.NP` and the `s*NP` row base, and keep `budget[g]` in a local.**
   - Area: hot-path restructuring.
   - `Post` runs once per (state, good) book. The change removes repeated field and array loads per profession.
   - Expected gain: about 5–10% of the loop.
4. **`AfterMarket`: replace `Values(...).Select(x => (int)x).ToArray()` with a plain loop.**
   - Area: allocations (LINQ, enumerator and iterator objects).
   - The same `(int)` truncation is used. A null source still throws `ArgumentNullException`, as LINQ did.
   - Expected gain: small, since this runs weekly. Removes two or three allocations per call.
5. **`AfterMarket`: turn the `Availability` local function into a static helper with an int clamp.**
   - Area: allocations / closures and hot-path.
   - It no longer captures method locals. `Math.Max(0, int)` becomes an equivalent integer clamp.
   - Expected gain: negligible to small.

Not changed, because the behaviour of other files is unknown:
- `Values`/`NativeWorld.Numbers` copies of supply and `qG`. Replacing them with live `w.Column<double>` views depends on `Numbers` semantics and on whether `Servants.UnmetStaple` or `HouseholdOutcome` mutate their inputs.
- Caching `HouseholdMix` across weeks.
- Caching the `services` `JProperty`. It could go stale if other code removes or re-adds the property.

## Risks

None. Every change keeps the same values, floating-point expressions, operation order and exception types.

Larger changes that would need other files:
- Making `Numbers` return a non-copying view for double columns (`NativeWorld`).
- Replacing the `hh["services"]` JSON flag with a typed field shared by all writers.
- Converting `Purchases.StapleRatio` from `double?[]` to a precomputed `double[]`. Other assembly code may depend on the field's type, and eager evaluation could change when errors are thrown.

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
            int np=needs.NP, gBase=s*np;
            for (int p = 0; p < np; p++)
            {
                int g = gBase + p;
                double requested = orders[g * width + k];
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
            var hh=scratch["hh"];
            var columns=PurchasesForToken(w,hh);
            bool service=Scalar.OptionalFlag(hh["services"])==true;
            NoteBuy(w,columns,service,id,good,got,cost);
        }

        internal static Purchases PurchasesFor(NativeWorld w,JObject scratch)
        {
            return PurchasesForToken(w,scratch["hh"]);
        }

        static Purchases PurchasesForToken(NativeWorld w,JToken hh)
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
            var uses = needs.Uses[good];
            if (uses.Length > 0)
            {
                var qSlot = columns.QSlot;
                var needSpend = columns.NeedSpend;
                var stapleGot = columns.StapleGot;
                int slotBase = id * needs.NSlots, needBase = s * needs.NN;
                int staple = needs.Staple, luxuryFood = needs.LuxuryFood;
                foreach (var (need, slot) in uses)
                {
                    if (!(left > 0)) break;
                    double planned = qSlot[slotBase + slot];
                    double qty = Math.Min(left, Math.Max(0, planned - prior));
                    prior = Math.Max(0, prior - planned);
                    if (!(qty > 0)) continue;
                    if (need == staple || need == luxuryFood)
                    {
                        double ratio;
                        if (needs.Packages == null) ratio = 1;
                        else
                        {
                            var tables = columns.Tables;
                            ratio = (columns.StapleRatio[good] ??=
                                Scalar.Real(tables["goods"][good]["basePrice"]) /
                                Scalar.Real(tables["goods"][needs.List[needs.Staple].Items[0].Index]["basePrice"])).Value;
                        }
                        stapleGot[id] += qty * ratio;
                    }
                    needSpend[needBase + need] += cost * (qty / got);
                    left -= qty;
                }
            }
            if (cost > 0 && columns.Fiscal is JObject fiscal)
            {
                int n = columns.Nations[s];
                double duty = (columns.Duty ??= w.Column<double>(fiscal["duty"]))[n * ng + good];
                if (duty > 0) (columns.DutyBase ??= w.Column<double>(w.State["flows"]["dutyBase"]))[s] += duty * cost;
            }
        }

        static void Availability(NativeWorld w, JToken h, string key, string market)
        {
            var prior=w.Column<byte>(h[key]);
            var supply=Values(w,w.State[market]?["supply"]);
            for (int i=0;i<prior.Length;i++)
            {
                int dec=prior[i]-1;
                prior[i]=(byte)(supply[i]>0 ? 4 : (dec>0 ? dec : 0));
            }
        }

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
            if (nationValues == null) throw new ArgumentNullException("source");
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

        static double[] Supply(NativeWorld w, JToken market) => Values(w, market?["sellOrd"] ?? market?["supply"]);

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