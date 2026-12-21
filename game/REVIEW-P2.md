# Phase 2 maths review (light)

> [Historical JavaScript reference](specs/ARCHIVE.md). Check current design and Unity separately.

Scope: `core/trade/legs.js`, `traders.js`, `tariffs.js`, `overseas.js`, plus the money paths in `core/market/clearing.js` (`settleBook`) and `core/money.js`, checked against `core/trade/CONTRACTS.md` and markets.md s.3-8. Runs: `node --test` and the Phase 2 scenario files (one year, seed 1). The weekly minimums came from a throwaway probe that wraps the `transit` check. It is not saved in the repo.

## Checked and correct

- **Freight:** `freightUnits` matches worked example 3 (road 5.0, rail 0.7125). The river direction is the same in `legs` and `traders`. `transitWeeks` is correct, and so is the coast/sea split.
- **Costs and flows:** `landedCost` follows the spec (border, duty, subsidy, margin). The `targetFlow` slopes are converted and grossed up by the fee and the tariff, as the contract says. `stepFlow` and `cashScale` are correct.
- **Money across borders:** `payAcross` keeps gold constant, including the case where a region pays and the payee side keeps the fee. Tariffs are paid in the importer's money. The subsidy is paid in the exporter's money through `payAcross`. The carrier share plus the shipping bought at home equals the full sea freight.
- **Overseas:** the depth, ask and purse factors and the 1/13 step match the spec. `sellTo` never pays more than the purse holds.
- **Division by zero:** every place is guarded (`cashScale`, `targetFlow`, `marketSlope`, `endSlope`, `allocateCapacity`, `noteBuy`, the factor helpers).
- **Negative values and NaN:** no NaN anywhere. The only negative stocks are rounding dust: `stocks.qty` −5e-14 and `inTransit` −8e-16. No purse or pool went negative, and every ledger check held every week.

## Fixed

- **Trade cash could go negative through freight for goods carried over** (`traders.planFlows`, `basisOf`). Goods bought in earlier weeks that are still waiting for freight buy their freight again each week, but that freight was not counted in the cash limit. In `p2_ledger`, t5_b's trade cash fell from 40000 to 6416 over the year and was still falling about 800 a week.
  - Fix: `needed` now includes `waiting × freight per unit`. The freight for the carried goods is scaled by the same cash share (`route.unpaid`), so with no cash there is no freight either (R4 rule 6).
  - New test in `tests/p2-traders-transit.test.js`.
  - Effect: the only scenario that changed is `p2_ledger`, and only from week ~46. t5_b ends the year with 8017.8 instead of 6416.1.

## Follow-up (items 1-6 below fixed; rules in core/trade/CONTRACTS.md s.11, tests in tests/p2-review-fixes.test.js)

1. Freight carry caps target flow and freight buying. 2. Blocked route: waiting goods return to the trader's held stock at the source and are offered there. 3. `trade.held` and `route.waiting` spoil at the store rate. 4. `landedCost` divides by (1 - fee). 5. One steam rule (`legs.ports`) in `legUnits` and `seaRoute`. 6. `p2_overseas_flood` floods from week 1 against the region's normal trade, window pre-set to normal at week 16; passes in one year.

## Open (need the owner; not changed) - now fixed, see Follow-up

1. **Flows grow past what freight can carry.** The target flow is set from the two market prices only, so it ignores freight fill. In `p2_ledger` at year end:
   - Haulage at t5_b3 has demand 5717 against supply 646 (fill 0.113). Shipping at t5_b4 has fill 0.025.
   - Route t5_b3>t5_a2 cotton runs a flow of 1743 with 1561 units waiting. Route t5_b3>test_west cotton runs 1832 with 1622 waiting.
   - Multi-leg routes buy road freight every week for the whole waiting pile, and about 97% of it is sunk ("short freight is a sunk cost", contract s.8).
   - Money is conserved, but the trade sector bleeds and its cash sits in stuck goods.
   - Possible rule: when freight was short last week, cap the target at last week's shipped amount. Or buy freight only for what the tightest leg can take.
2. **Waiting goods on a blocked route still ship.** `dispatch` does not check `blocked`, so goods already bought cross an embargo or an export ban. Holding them back would strand them, because there is no sell-back rule.
3. **Goods that traders own never spoil.** Goods in `trade.held` and in `route.waiting` sit in `stocks.qty`, but `stocks.spoil` only covers buildings and stores.
4. **The exchange fee is estimated slightly low.** `landedCost` adds the fee as ×1.005, but `settleBook` charges ÷0.995. The difference is 0.0025%. When the cash limit binds exactly, trade cash can end about −2.5e-5 × that week's spend. `landedCost` is a DONE helper, so this was left as it is.
5. **Steam is priced two ways.** `legs.legCost` uses the steam rate at ports whose method id lacks `sail` (contract s.10). `traders.legUnits` and `overseas.seaRoute` always use sail, so a route can be chosen at one cost and priced at another. This does not affect the test maps (no port methods).
6. **`p2_overseas_flood` still fails, and the maths is right.**
   - The 52-week window starts full at normal (75 a week). Sales then run under normal for weeks 1-24: 0 before the first route at week 4, then about 70 a week.
   - That leaves a shortfall in the window, so the flood (144 a week from week 25) only pushes the window over normal around week 40.
   - At week 51 the window holds 4854.9 + 75 = 4930, or 1.26× normal. That gives a depth target of 0.921 × 12 = 11.05, and the price is at 11.673 after the 1/13 step.
   - Options: compare later weeks in a longer run, start the flood earlier, or accept it as a 5-year check.

## Actual output

```
node --test
ℹ tests 133
ℹ pass 133
ℹ fail 0

p2_rail_fall:      RESULT: PASS (7 of 7)    unchanged
p2_gap:            RESULT: PASS (6 of 6)    unchanged
p2_embargo:        RESULT: PASS (7 of 7)    unchanged
p2_export_ban:     RESULT: PASS (7 of 7)    unchanged
p2_no_cash:        RESULT: PASS (10 of 10)  unchanged
p2_ledger:         RESULT: PASS (6 of 6)    changed from week 46 (t5_b trade cash 8017.8 at week 51, was 6416.1)
  money (gold): start 877500 + injected 0 + overseas purses 318730 = end 1196230 (rel. error 1.9e-16)
  goods worst rel. error 4.6e-12
p2_overseas_flood: RESULT: FAIL (7 of 8)    unchanged
  [FAIL] Aurelith's sales (gold paid) rise less than 2x (weeks 48-51 vs weeks 18-21)  -- 2.024 vs 2 (week 51)
p2_year:           RESULT: PASS (2 of 2)    unchanged
```

"Unchanged" means the scenario printout is identical to the run before the fix, apart from the timing line.

Golden traces were not re-recorded. The fix only acts when the cash limit binds, and the Phase 1 harness samples start with no trade cash. Nothing is committed.
