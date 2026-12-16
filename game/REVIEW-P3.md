# Phase 3 light maths review

Scope: `core/finance/` banks, investment, firms, centralbank, bonds and currency, checked against `money.md`, `capital.md` and `core/finance/CONTRACTS.md`. Checked: the formulas, division by zero and NaN, negative balances, and whether money or metal is made or lost outside the lending rules. Not committed.

## Formulas that match the spec

- Loan rate, lending room, normal capital and the confidence target (60 + 100 x surprise - 300 x loss12 / normal capital).
- Confidence moves 5% of the gap up and 15% down. The floor is 20 outside a Panic. A failure sets it to at least 10.
- Panic starts above 1/3 of normal capital and ends below 1/6. A failure cuts deposits once, capped at 30%, and recapitalises to 1.6%.
- Dividends, the hoard target and the overdraft limit.
- Lender of last resort: 1.2 x the required reserve, solvent banks only, repaid 5% a month once confidence is above 40.
- Investment: expected profit, hurdle, mild pipeline, shortage cut, project size, start limit and build time.
- Firm rules: fire-sale price, 3 missed months, mothball and scrap.
- Bonds: risk premium parts and the debt step (+1 point per 0.1 x output above 0.5).
- Currency: gold timeline, silver ratio, par, and the payAcross metal shipping.

## Money and metal

- Every change to deposits goes through `bankOp`. LEND, BOND_BUY, DIVIDEND, MINT and PRINT create money. INTEREST, REPAY, COUPON, REDEEM, CUT, RECAP and BAILOUT destroy it.
- Write-offs and REVAL change only capital.
- Foreign loans and bonds ship metal both ways, and a short vault turns into an interbank loan.
- Divisions are guarded by `max(.,1)`, `> 0` tests or the 5-unit floor, so there is no NaN path.
- Payers are capped by their cash. The exceptions are the treasury (coupons, then a same-week bond issue), forced overdrafts (made on purpose) and the No-banking cover (a contract choice).

## Fixes

1. `firms.cover`: extending an **existing** overdraft skipped the post-failure freeze ("no new loans for 6 months") and the bank's lending room, which `newLoan` tests for new loans. Overdrafts are now capped by `banks.room` (0 while frozen), and the extension takes its amount off `room`.
2. `bonds.issue` / `foreignRoom` called `roomOf(world, n)` without tables. A Central-bank nation with T-44 therefore lost its `limitFactor`, and that wrong figure overwrote the `banks.room` cache until `banks.weekly` recalculated it. Tables are now passed in.

## Noted, not changed (PROVISIONAL or later phases)

- `bonds`: Phase 3 revenue is tariffs only, so `mustDefault` (service > 40% of revenue) can trigger a reschedule soon after any large issue. This waits for Phase 5 taxes.
- `centralbank.stepOwnersShare` uses the AI bounds for hot and cold even when `ai = false` (it is only called with `true`). LOLR repays 5% of what is left each month, so `lent` shrinks towards 0 but never reaches it.
- `compactSites` keeps an abandoned site whose written-off loan record has 0 owed, so the record stays and the site is never dropped. This costs memory only.
- `phaseOf` enters Expansion on lending growth alone (the spec also says confidence 40-70). This is a DONE helper pinned by tests.

## Runs (actual output, seed 1, one year)

`node --test`: tests 180, pass 180, fail 0.

| scenario | result | ledger |
| --- | --- | --- |
| p3_bond_ceiling | PASS (5 of 5) | held every week |
| p3_boom | PASS (6 of 6) | held |
| p3_conf_floor | PASS (8 of 8) | held |
| p3_contagion | PASS (5 of 5) | held |
| p3_gold_26 | PASS (4 of 4) | held |
| p3_gold_zero | PASS (4 of 4) | held |
| p3_ledger | PASS (3 of 3) | held |
| p3_lolr | PASS (6 of 6) | held |
| p3_panic_fail | PASS (10 of 10) | held |
| p3_shortage | PASS (5 of 5) | held |
| p3_shortage_base | PASS (3 of 3) | held |

p3_ledger year totals:
```
         t5_a         602500     1113.5      3.365    25367.0     140799          0     488178   rel. error 2.1e-15
         t5_b         550000    63138.2     10.075     308080    12094.5          0     909114   rel. error 1.3e-16
         gold (world): start 891540 + made 205572 + injected 0 + overseas purses 318730 = end 1415842 (rel. error 0.0e+0)
```
Every scenario's ledger line lists: goods, finite, stock-owners, transit, shipments, overseas-goods, money-banks, deposits, bank-balance, loan-book, bullion, hoard. The results are unchanged after the two fixes.
