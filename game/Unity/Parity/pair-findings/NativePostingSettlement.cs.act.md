# NativePostingSettlement.cs (act)

- C# file: `Unity/Assets/Simulation/Native/NativePostingSettlement.cs` (Settle, with callees to depth 2: 114 units, 87 KB)
- JavaScript reference: `settle`, `settleShares`, `settlePlot` in `core/production.js`, with callees (69 units, 74 KB)
- Model: claude-opus-5-5 (high effort); 73,801 tokens in, 22,484 out, about $0.74
- Kind: behaviour comparison only; no rewrite requested. Nothing applied and none of the findings checked against game code. About 40 helper functions were not in the bundles, so those parts are unverified.

---

## 1. Summary

For the normal case (`fin`, `fiscal` and `credit` stored as objects, single or several shares, plot buildings), the C# `Settle`, `SettlePlot` and the multi-share branch follow the JS `settle`, `settleShares` and `settlePlot` closely. The dividend/payout formula, tax split, cover, reserve and over-capacity statistics, the retained-earnings order and the upper-income note all agree. Two places can change results: how `fin` and `fiscal` are type-tested, and how the plot "packages" flag is read. Besides those, C# moves the account, EMA and share preparation ahead of the main loop, and there are a few edge-case gaps in NaN and error handling. Confidence is moderate to high for the code shown; several called helpers and constants are not in the bundle.

## 2. Differences

**1. Truthiness of `fin` / `fiscal`**
- **C#:** `Settle` decides with type tests:
  ```csharp
  bool fiscal = w.State["fiscal"] is JObject, finance = w.State["fin"] is JObject;
  ```
- **JS:** `settle` uses truthiness: `const owned = world.fin || world.fiscal;` and `if (world.fin && world.credit)`.
- **What differs:** In C#, `IssueSubsistence` explicitly accepts `fin == true` (`state["fin"] is JObject || OptionalFlag(state["fin"]) == true`), which suggests a boolean `fin` can occur. If `fin` is `true` (a boolean, not an object), JS treats the building as owned and C# does not. JS then normalises shares, uses `ownerOf`, charges loan service, and routes the cover through `firms.cover` (capped by `ownersCash`, possibly setting `coverShortWk`). C# instead takes the not-owned path: owner is `(Owners, n)`, there is no loan service, and the whole shortfall is paid from the owners with `Pay`.
- **Severity:** high, if such states exist.

**2. Plot subsistence "packages" test**
- **C#:** `SettlePlot` → `Distribute`:
  ```csharp
  double amount = lp["needs"]?["packages"] is JArray && i == co ? y*.05 : y;
  ```
- **JS:** `settlePlot` → `toGroup`: `LP.needs.packages && p === co ? y * PEASANT_MARKET_SHARE : y`, where `packages` is a `Float64Array` built by `compileNeeds`.
- **What differs:** If `labourParams.needs.packages` reaches C# in any form other than a `JArray`, C# pays cottagers the full `y` instead of `y*.05`. One such form is a typed-array marker `JObject` (`{"$ta":…}`), the form `AddColumn` produces. `PEASANT_MARKET_SHARE` (assumed .05) is also not shown.
- **Severity:** high if the representation differs; otherwise none.

**3. Preparation moved ahead of the loop (ordering)**
- **C#:** `Settle` runs a separate `Prepare(block)` pass before the main loop, possibly in parallel. It computes `Profit`, the `Sales` / `Revenue` / `Cost` EMAs and `NativeFirms.SettlementShares` for every building at once.
- **JS:** `settle` does each of these per building, inside the loop. They run after `postingFactor` for that building and after all earlier buildings (including plots) have settled.
- **What differs:** `normShares` / `SettlementShares` snapshot building state into the share. For a single share that includes `s.cash = bd.cash`, `loanIds`, `heldBy` and owner fields. In C# the snapshot is taken before earlier buildings settle; in JS, at the building's turn. If an earlier building's settlement changes a later building (for example a dividend paid to an owner of a type other than Owners/Treasury through `Pay(w,Building,b,owner.type,owner.id,div)`), the stored share mirror differs. The profit and EMA values themselves are unaffected, as far as visible: `postingFactor` writes `inFill`, `inFactor`, `shortInputs` and stocks, not wages, inputs or revenue.
- **Severity:** medium (edge case).

**4. Cover booking with line −1 (via `Cover` → `BookSpend`)**
- **C#:** `NativePublicFinance.BookSpend` calls `BookUnpaid`, which only adds to `lineMonth` if `line>=0 && line<=7`.
- **JS:** `bookSpend` uses `if (line <= LINE.RELIEF) ensureMonth(...).lineMonth[n] += amount;`, so line −1 is included. It also indexes `spendWeek[n*N_LINE + line]` with line −1.
- **What differs:** When `lineOf` returns −1 for a Treasury cover with `paid > 0`, JS adds to `lineMonth[n]` and C# does not. This can happen, for example, when the treasury share has `lv` 0 and so does not count as a treasury share. What C#'s `BookPaid` does with −1 is not shown.
- **Severity:** medium (edge case).

**5. Nation-array length**
- **C#:** `Settle` sizes `dividends` and `covers` from `p.T["nations"].Count` (the tables).
- **JS:** `settle` uses `world.dims.nNations`.
- **What differs:** If the two counts disagree, or an owner id is out of range, C# throws `IndexOutOfRangeException`. JS silently ignores the out-of-range typed-array write, and the post-loop `noteIncome` covers a different range of nations.
- **Severity:** medium (error path).

**6. NaN sweep in `HeldSettle`**
- **C#:** `NativeFirms.HeldSettle` breaks with `if (sweep<=0) break;` and has no `x>0` guard.
- **JS:** `heldSettle` uses `if (!(sweep > 0)) break;` and `if (x > 0)`.
- **What differs:** With a NaN `avail` or `reserve`, JS stops. C# calls `BankOp(..., NaN, ...)` for the first loan.
- **Severity:** medium (edge case).

**7. `lvAll` fallback**
- **C#:** `if(levels==0)levels=1;`
- **JS:** `settleShares` uses `S.reduce(...) || 1`.
- **What differs:** A NaN level sum becomes 1 in JS and stays NaN in C#.
- **Severity:** low.

**8. Missing `loanIds` on a share**
- **C#:** guarded with `slice["loanIds"] is JArray loans`.
- **JS:** `settleShares` iterates `for (const id of s.loanIds)` and throws if it is undefined. (JS `normShares` would already throw on the same data.)
- **Severity:** low (error path).

**9. `bankHeld` test**
- **C#:** `Scalar.OptionalFlag(bd["bankHeld"]) == true`
- **JS:** truthy `bd.bankHeld`.
- **What differs:** Non-boolean values such as `1` may be handled differently.
- **Severity:** low.

**10. Negative zero in `dividend`**
- **C#:** `paid` starts at `0`, then `paid += div`.
- **JS:** `a.dividend = div` directly.
- **What differs:** When the cover amount is 0, JS stores `-0` and C# stores `0`.
- **Severity:** low.

## 3. Not comparable

**C# helpers not in the bundle:**
- `Active` / `Week` (`Building`, `Nations`, `Plan`, `Plots.Shares`, `Alert`, `ProfitTax`).
- `NativeMoney.Pay`, and `AddCash`'s use of `w.ClearingCash`. If `ClearingCash` is non-null during `Settle`, reads of `bd["cash"]` would be stale.
- `WeeklyAccount.Read/Put/Add`, `BuildingMetrics.Read/Put/Add`, `ReportEvent.Emit` (event field mapping).
- `NumericColumn.At`, `Book.Instal`.
- `NativeFirms` `Has`, `Loans`, `D`, `Levels`, `Host`, `MirrorFields`, `SoleOwner.Restore`.
- `NativePublicFinance.BookPaid`, `Tariffs.FxRate` / `ExchangeFee`, `NativeMoney.Payroll.Transfer`, `Recipients.Spare` / `Parts`, `OwnerWeights`.

**JS helpers not in the bundle:**
- `parRate` (C# inlines `par[n]/par[owner.id]`).
- `isActive0` versus C#'s inline check: `closed` / `mothballed` / `capacity > 0`.
- `buildingTax` internals versus `ProfitTax`: `privateFrac`, `eff`, `ramp`.
- `hasTreasuryShare` versus C# `LineOf`'s `Direct`.
- `payees`, `ownership`, `contribution`, `lostShare`, `createdShare` (the dividend split).
- `households.cottagersOf`, `nProfOf`, `plotShares`, `plotWorkers` (versus `Plots.Shares`).
- `stepOf`, `par0OfState`, `landFactor`, `isSector`, `stopped`, `eosMult`, `delivered`, `itemId`, `shipMetal`.

**Constants not shown:** `P10.*` (MARGIN_EMA, RES_WEEKS, RES_RIDE, ROI and fill values, DEP_MIN and DEP_MAX), `GLUT.SALES_EMA`, `DEP.*`, `WF`, `PEASANT_MARKET_SHARE`, `GOV.*`, `HOLDER` / `INCOME` / `BAND` values, `LINE.*`, `BORROWER.BANK`. The C# literals (.25, 4, .5, 26/52/78, .3, .75, .8, 12/52) are assumed to match.

**Month end:** whether JS `ctx.date.monthEnd` equals C# `GameDate(week).MonthEnd`.

## 4. Checks to write

1. **Boolean `fin`.** State with `fin: true` (boolean), no `fiscal`, `credit` present; one non-plot building with `cash = -100`, `ownerType` set to Treasury, and an outstanding loan. Compare `a.svc`, `a.dividend`, `ownersCash`, `treasury` and `coverShortWk`.
2. **Plot packages flag.** A campaign whose needs have `values`, so `packages` exists; a plot with cottager share > 0 and `subsistOf > 0`. Compare cottager `incomeAcc` and `a.subsist`: is the amount `y*.05` or `y`?
3. **Treasury cover with line −1.** `fiscal` and `fin` on; a two-share building with Treasury share `lv = 0` and a private share with `lv > 0`; Treasury share cash negative after reconcile; treasury capped with positive cash. Compare `fiscal.lineMonth[n]` and `spendMonth[n]`.
4. **Ordering of the share snapshot.** Building 0 single-share with `ownerType` equal to a non-Owners/Treasury holder whose id is building 1 (or another cross-building route), positive profit. Then check `buildings[1].shares[0].cash` and `loanIds` after `settle`.
5. **Bank-held NaN sweep.** A bank-held building (`bankHeld: true`, `fin` and `credit` on, an owed loan) where `costE` is NaN (for example `acct.wages` missing). Check whether `BankOp` / REPAY is issued and how the loan principal changes. Separately, a state where `dims.nNations` differs from the tables' nation count.