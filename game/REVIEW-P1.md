# Phase 1 maths review (light)

Scope: maths only, read against build_plan.md Phase 1 and markets.md s.1.1–1.3 / s.2. Runs limited to
`node --test` and the 1-year, 1-seed `p1_year` scenario (owner direction).

## Checked
- **Price rule** (`core/market/clearing.js`): target = base x (1 + 0.75 x (buy - sell) / min(buy, sell)),
  clamp 0.25-1.75x, half-way step. One side zero -> floor or ceiling; both zero -> current price, so
  min(buy, sell) = 0 never divides. The 1%-of-base snap to the band edge is an extra (marked PROVISIONAL).
- **Clearing**: pro rata on both sides; `buy <= sell` with `sell = 0` gives r = 0 (no division). Rationing only at
  the ceiling; its result is bounds-checked (0 <= got <= order, total <= offered).
- **Settlement**: each buyer pays got x price split by seller share, so sellers receive exactly bought x price;
  goods out of sellers = goods into buyers (scaled by sold/bought); money only moves through `pay()`.
- **Stocks**: offer = this week's output + offer share x older stock (5% floor, 25% base, 50% at 1.5x, linear),
  so the offer never exceeds held stock (`takeHeld` throws below -1e-9). Spoilage 0.2% / 0.4% / 3% a week,
  taken from the owner and booked as used + spoiled. Store cell index (i mod nGoods) matches `at()`.
- **Rationing**: Traditional (stores, elite, rest; decrees get 0), Market/Mixed (highest bid, ties pro rata),
  Planned (rank list). The last share in a group is clamped to [0, order].
- **Production / upkeep**: wages and upkeep staff scale with capacity x run; idle decay
  1 - (1 - 0.004)^(12/52) a week = exactly 0.4000% a month (0.25% works). `planRun` guards full = 0.
- **Households / services**: orders capped at budget left / price, and skipped when price <= 0, so no
  Infinity or NaN orders; budgets never below 0.

## Fixed
- `saves/envelope.js`: after a table-change load that resets the services section, `services.initBases` is now
  called, so domestic service (priced from wages) does not restart at a base of 1. Golden traces unchanged.

## Not changed (noted)
- Service buildings show Made 0 while Sold > 0: `acct.made` is not counted for services. Adding it is a
  one-line change in `production.noteSale` but changes every golden trace (tried, then reverted); a
  bookkeeping counter only, no effect on prices, money or goods.
- A service whose wage-based base is 0 would sit at price 0 (no NaN, but no trade). Not reachable with
  the current tables.

## Output
- Worked example: target 2.3000; weeks 2.1500 2.2250 2.2625; sell 1150 -> 2.0652; no sellers 3.5,
  no buyers 0.5, both zero keeps 1.3; decay per month 0.004000.
- `node harness/run.js --scenario p1_year`: ledger holds (0 breaks), ran every week, golden matches;
  RESULT: PASS (3 checks passed).
- `node --test`: tests 101, pass 101, fail 0.
