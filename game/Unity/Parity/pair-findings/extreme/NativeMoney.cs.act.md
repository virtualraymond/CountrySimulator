# NativeMoney.cs (act)

- C# file: `Unity/Assets/Simulation/Native/NativeMoney.cs`
- JavaScript reference: `core/money.js`
- Model: claude-opus-5-5 (high effort); 7996 tokens in, 19346 out, about $0.42
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## Changes

1. **Per-call column cache in `HhPayIn` / `PayToGroup`** (hot-path restructuring and data layout). Before, each paid group cost about 12 string-keyed `JObject` lookups, 4–5 `w.Column` resolutions and a `Scalar.Integer` parse. These came from `Professions` being recomputed, two `AddCash` calls, `incomeAcc` and `flows.treasuryOut`. A new `GroupPayer` struct resolves each array once, lazily, at the exact point the original first touched it, so exceptions are thrown at the same moment. After that it writes straight into the `double[]`. Estimated 5–10× on multi-group `HhPayIn` (unmeasured).
2. **`HhPayOut` closure removed and columns cached** (allocations and hot-path restructuring). The captured local function, which allocated a closure object plus a delegate frame per call, is replaced by a `HouseholdDebit` struct. Per group it now does a direct `cash[g] += -x` instead of an `AddCash` re-lookup. The destination column is resolved lazily once, and `taxG` from `ColumnOfSize` is resolved once instead of per group. Estimated 3–6× (unmeasured).
3. **`Weights` buffer pooled** (allocations). A `[ThreadStatic]` buffer is taken and given back, which is safe if a `covers` predicate calls back in. It is cleared to the same zero state as `new double[count]`. Counts of zero or below still use `new double[count]`, so the same `OverflowException` or `IndexOutOfRangeException` occurs. Removes one array allocation per `HhPayIn`/`HhPayOut`. Estimated 10–25% less GC pressure on those calls (unmeasured).
4. **Repeated `Professions` evaluation removed** (hoisting). `HhPayIn`'s int path and `HhPayOut` reuse the count and cash array they already fetched, with lookups in the same order. Small, about 5% (unmeasured).
5. **Unchanged, to keep behaviour exact:**
   * `AddCash`, `Pay`, `IssueSubsistence`, `NoteIncome`, `Payroll` and `ColumnOfSize`.
   * The `profIds` `ToObject<string[]>()` conversion. Replacing it could change string conversion semantics for non-string ids, and it is a cold path.
   * The floating-point accumulation order. Every sum and `+= -x` is done in the same order.

## Risks

- **Column caching:** all caching assumes `NativeWorld.Column<T>(marker)` is a side-effect-free lookup that returns the same array for the same marker. It also assumes `w.ClearingCash` and the household, nation, overseas and `incomeAcc` columns are not swapped during a single `HhPayIn`/`HhPayOut`/`PayToGroup` call. No code in this file swaps them.
- **`taxG` cache:** this assumes `AddColumn` returns a `JObject` marker. If it did not, the original would re-create (and zero) `taxG` on every group, while the cached version keeps one array. The existing `is JObject` checks in this file imply markers are `JObject`s.
- If either assumption does not hold in `NativeWorld`, change items 1 and 2 back to per-call lookups.

```csharp
using System;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    // Holder IDs are part of the order book and save format.
    public static class NativeMoney
    {
        public const int Building = 1, Households = 2, Owners = 3, Treasury = 4,
            Trader = 5, Site = 6, Overseas = 7;

        static void Check(int type)
        {
            if (type < Building || type > Overseas)
                throw new ArgumentOutOfRangeException(nameof(type), type, "Unknown cash holder");
        }

        public static void AddCash(NativeWorld w, int type, int id, double delta)
        {
            var state = w.State;
            switch (type)
            {
                case Building:
                    if(w.ClearingCash!=null){w.ClearingCash[id]+=delta;break;}
                    goto case Site;
                case Site:
                    var row = state[type == Site ? "sites" : "buildings"][id];
                    NativeWorld.Put(row, "cash", Scalar.Real(row["cash"]) + delta);
                    break;
                case Households:
                    w.Column<double>(state["households"]["cash"])[id] += delta;
                    break;
                case Treasury:
                    w.Column<double>(state["nations"]["treasury"])[id] += delta;
                    break;
                case Owners:
                case Trader:
                    w.Column<double>(state["nations"]["ownersCash"])[id] += delta;
                    if (type == Trader && state["trade"] is JObject trade && trade["moneyIn"] is JObject)
                    {
                        if (delta > 0) w.Column<double>(trade["moneyIn"])[id] += delta;
                        else w.Column<double>(trade["moneyOut"])[id] -= delta;
                    }
                    break;
                case Overseas:
                    w.Column<double>(state["continent"]["overseas"]["purse"])[id] += delta;
                    break;
                default: Check(type); break;
            }
        }

        // Array behind a holder type whose AddCash is a plain "column[id] += delta" with no side lines;
        // null means "use AddCash" (sites, rows without clearing cash, traders, unknown types).
        // Performs exactly the lookups AddCash would perform for that type.
        static double[] DirectCash(NativeWorld w, int type)
        {
            switch (type)
            {
                case Building: return w.ClearingCash;
                case Households: return w.Column<double>(w.State["households"]["cash"]);
                case Owners: return w.Column<double>(w.State["nations"]["ownersCash"]);
                case Treasury: return w.Column<double>(w.State["nations"]["treasury"]);
                case Overseas: return w.Column<double>(w.State["continent"]["overseas"]["purse"]);
                default: return null;
            }
        }

        // One holder's cash cell, resolved on first use (same point the original first looked it up).
        struct CashTarget
        {
            readonly NativeWorld world;
            readonly int type, id;
            double[] direct;
            bool resolved;
            internal CashTarget(NativeWorld w, int t, int i)
            {
                world = w; type = t; id = i; direct = null; resolved = false;
            }
            internal void Add(double delta)
            {
                if (!resolved) { direct = DirectCash(world, type); resolved = true; }
                if (direct != null) direct[id] += delta;
                else AddCash(world, type, id, delta);
            }
        }

        public static void NoteTreasuryOut(NativeWorld w, int n, double amount)
        {
            if (n >= 0 && w.State["flows"] is JObject flows && flows["treasuryOut"] is JObject column)
                w.Column<double>(column)[n] += amount;
        }

        public static void Pay(NativeWorld w, int fromType, int fromId, int toType, int toId,
            double amount, string purpose = null)
        {
            if (!(amount > 0)) return;
            Check(toType);
            AddCash(w, fromType, fromId, -amount);
            AddCash(w, toType, toId, amount);
            if (fromType == Treasury && purpose != "redeem") NoteTreasuryOut(w, fromId, amount);
        }

        internal static double[] ColumnOfSize(NativeWorld w, JToken owner, string key, int length)
        {
            if (owner[key] is JObject marker && w.Column<double>(marker) is double[] a && a.Length == length)
                return a;
            var values = new double[length];
            owner[key] = w.AddColumn(values);
            return values;
        }

        public static void IssueSubsistence(NativeWorld w, int n, int toType, int toId, double amount)
        {
            if (!(amount > 0)) return;
            AddCash(w, toType, toId, amount);
            var state = w.State;
            int length = Scalar.Integer(state["dims"]["nNations"]);
            ColumnOfSize(w, state["flows"], "subsist", length)[n] += amount;
            if ((state["fin"] is JObject || Scalar.OptionalFlag(state["fin"]) == true) &&
                state["banks"] is JObject banks && banks["deposits"] is JObject deposits)
            {
                w.Column<double>(deposits)[n] += amount;
                ColumnOfSize(w, banks, "issued", length)[n] += amount;
            }
        }

        public static void NoteIncome(NativeWorld w, int band, int id, double amount)
        {
            if (!(w.State["fiscal"] is JObject) || !(amount > 0)) return;
            if (band == 0 || band == 2)
                w.Column<double>(w.State["flows"][band == 0 ? "wageBase" : "payoutBase"])[id] += amount;
        }

        static int Professions(NativeWorld w) =>
            w.Column<double>(w.State["households"]["cash"]).Length / Scalar.Integer(w.State["dims"]["nStates"]);

        // Same lookups, same order as Professions(w); also hands back the households cash column.
        static int Professions(NativeWorld w, out double[] cash)
        {
            cash = w.Column<double>(w.State["households"]["cash"]);
            return cash.Length / Scalar.Integer(w.State["dims"]["nStates"]);
        }

        // One sender can pay many groups. Debit each amount in order and
        // publish the sender balance before any other account operation.
        internal struct Payroll
        {
            readonly NativeWorld world;
            readonly JToken building;
            readonly int index;
            readonly double[] cash,income;
            double balance;
            bool paid;
            internal Payroll(NativeWorld w,JToken row,int id,double[] groups,double[] earned)
            {
                world=w; building=row; index=id; cash=groups; income=earned;
                paid=false; balance=0;
            }
            internal void Transfer(int group,double amount)
            {
                if(!(amount>0))return;
                if(!paid)
                {
                    balance=world.ClearingCash?[index]??Scalar.Real(building["cash"]);
                    paid=true;
                }
                balance-=amount;
                cash[group]+=amount;
                income[group]+=amount;
            }
            internal void Finish()
            {
                if(!paid)return;
                if(world.ClearingCash!=null)world.ClearingCash[index]=balance;
                else NativeWorld.Put(building,"cash",balance);
            }
        }

        // Pay(from -> Households g) + incomeAcc[g], with every column resolved once, lazily,
        // at the same point the original first looked it up.
        struct GroupPayer
        {
            readonly NativeWorld world;
            readonly int fromType, fromId;
            readonly double[] households;
            CashTarget from;
            double[] income, treasuryOut;
            byte treasuryState; // 0 unresolved, 1 no column, 2 column
            internal GroupPayer(NativeWorld w, int type, int id, double[] hhCash)
            {
                world = w; fromType = type; fromId = id; households = hhCash;
                from = new CashTarget(w, type, id);
                income = null; treasuryOut = null; treasuryState = 0;
            }
            internal void Pay(int g, double amount)
            {
                if (!(amount > 0)) return;
                // Pay(w, fromType, fromId, Households, g, amount): Check(Households) always passes.
                from.Add(-amount);
                households[g] += amount;
                if (fromType == Treasury)
                {
                    if (treasuryState == 0)
                    {
                        if (fromId >= 0 && world.State["flows"] is JObject flows && flows["treasuryOut"] is JObject column)
                        {
                            treasuryOut = world.Column<double>(column);
                            treasuryState = 2;
                        }
                        else treasuryState = 1;
                    }
                    if (treasuryState == 2) treasuryOut[fromId] += amount;
                }
                if (income == null) income = world.Column<double>(world.State["households"]["incomeAcc"]);
                income[g] += amount;
            }
        }

        public static void PayToGroup(NativeWorld w, int fromType, int fromId, int s, int p,
            double amount, bool note = false)
        {
            if (!(amount > 0)) return;
            int count = Professions(w, out var hhCash);
            var payer = new GroupPayer(w, fromType, fromId, hhCash);
            payer.Pay(s * count + p, amount);
            if (note) NoteIncome(w, 0, s, amount);
        }

        [ThreadStatic] static double[] weightPool;

        static double[] RentWeights(int count)
        {
            if (count <= 0) return new double[count]; // same Overflow / empty-array behaviour as before
            var a = weightPool;
            if (a != null && a.Length >= count)
            {
                weightPool = null;
                Array.Clear(a, 0, count);
                return a;
            }
            return new double[count];
        }

        static void ReleaseWeights(double[] a)
        {
            if (a.Length > 0) weightPool = a;
        }

        // Select a profession by index or {prof:id}. A predicate covers insured trades.
        // Returns a buffer of at least `count` entries; only [0, count) is meaningful.
        static double[] Weights(NativeWorld w, int s, object basis, out int count, out double[] hhCash)
        {
            var h = w.State["households"];
            var l = w.State["labour"];
            int n = Professions(w, out hhCash), offset = s * n;
            count = n;
            var weights = RentWeights(n);
            var covers = basis as Func<int, bool>;
            if (basis is JObject || basis is int)
            {
                var prof = (basis as JObject)?["prof"];
                int p = basis is int i ? i : prof?.Type == JTokenType.Integer ? Scalar.Integer(prof) :
                    Array.IndexOf(l["profIds"].ToObject<string[]>(), Scalar.Text(prof));
                if (p >= 0 && p < n) weights[p] = 1;
            }
            else
            {
                if(covers!=null || basis as string=="jobless" || basis as string=="wages")
                {
                    bool wages=covers==null && basis as string=="wages";
                    var working=w.Column<byte>(l["wp"]);
                    var employed=w.Column<double>(h["employed"]);
                    var source=w.Column<double>(l[wages?"wage":"supply"]);
                    var plots=!wages && h["onPlot"] is JObject plot ? w.Column<double>(plot) : null;
                    for(int p=0;p<n;p++)
                    {
                        if((covers!=null && !covers(p)) || working[p]==0)continue;
                        int g=offset+p;
                        weights[p]=wages ? source[g]*employed[g] : Math.Max(0,source[g]-employed[g]-(plots?[g]??0));
                    }
                }
                else
                {
                    var source=w.Column<double>(h[basis as string=="cash"?"cash":"heads"]);
                    for(int p=0;p<n;p++)weights[p]=Math.Max(0,source[offset+p]);
                }
            }
            double total = 0;
            for (int p = 0; p < n; ++p) total += weights[p];
            if (!(total > 0))
            {
                var heads=w.Column<double>(h["heads"]);
                for (int p = 0; p < n; ++p)
                    total += weights[p] = Math.Max(0, heads[offset+p]);
            }
            if (!(total > 0)) { weights[0] = 1; total = 1; }
            for (int p = 0; p < n; ++p) weights[p] /= total;
            return weights;
        }

        public static double HhPayIn(NativeWorld w, int fromType, int fromId, int s, double amount, object basis = null)
        {
            if (!(amount > 0)) return 0;
            if (basis is int profession)
            {
                int professions = Professions(w, out var hh);
                if ((uint)profession < (uint)professions)
                {
                    var single = new GroupPayer(w, fromType, fromId, hh);
                    single.Pay(s * professions + profession, amount);
                    return amount;
                }
            }
            var weights = Weights(w, s, basis, out int count, out var hhCash);
            var payer = new GroupPayer(w, fromType, fromId, hhCash);
            int offset = s * count;
            for (int p = 0; p < count; ++p)
                if (weights[p] > 0) payer.Pay(offset + p, amount * weights[p]);
            ReleaseWeights(weights);
            return amount;
        }

        // Households group g -> one holder, capped by the group's cash; optional tax band column.
        struct HouseholdDebit
        {
            readonly NativeWorld world;
            readonly JToken households;
            readonly double[] cash;
            readonly int toType, tax;
            CashTarget to;
            double[] taxG;
            internal HouseholdDebit(NativeWorld w, JToken h, double[] groups, int type, int id, int band)
            {
                world = w; households = h; cash = groups; toType = type; tax = band;
                to = new CashTarget(w, type, id);
                taxG = null;
            }
            internal double Pay(int g, double requested)
            {
                double x = Math.Min(requested, Math.Max(0, cash[g]));
                if (!(x > 0)) return 0;
                // Pay(w, Households, g, toType, toId, x)
                Check(toType);
                cash[g] += -x;
                to.Add(x);
                if (tax >= 0)
                {
                    if (taxG == null) taxG = ColumnOfSize(world, households, "taxG", cash.Length * 5);
                    taxG[g * 5 + tax] += x;
                }
                return x;
            }
        }

        public static double HhPayOut(NativeWorld w, int s, int toType, int toId, double amount,
            object basis = null, int tax = -1)
        {
            if (!(amount > 0)) return 0;
            var h = w.State["households"];
            var cash = w.Column<double>(h["cash"]);
            var debit = new HouseholdDebit(w, h, cash, toType, toId, tax);
            if(basis is int profession)
            {
                int professions = cash.Length / Scalar.Integer(w.State["dims"]["nStates"]);
                if((uint)profession<(uint)professions)return debit.Pay(s*professions+profession,amount);
            }
            var weights = Weights(w, s, basis, out int count, out _);
            double paid = 0;
            int offset = s * count;
            for (int p = 0; p < count; ++p)
                if(weights[p]>0)paid+=debit.Pay(offset+p,amount*weights[p]);
            ReleaseWeights(weights);
            return paid;
        }
    }
}
```