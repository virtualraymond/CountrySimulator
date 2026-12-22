# Stock market build spec (18 Dec 2026)

**Historical build plan.** All testing and launch instructions below are superseded by [current setup](SETUP.md#unity-integration). Raymond owns playtesting. Only Raymond initiates and batches comparison and performance tests, benchmarks, traces, profiling and runtime comparisons. All measurement instructions below apply only within his explicitly requested batch. Never delegate or launch them automatically for debugging, review, submission or close-out. Reuse existing evidence and default to static analysis and labeled estimates.

Rules agreed with Raymond on 18 Dec 2026, logged in `design/markets-trade.md` and `design/pops-wages-needs.md`. Proof and parameters: `prototypes/stock-equilibrium/REPORT.md` (follow-up section) and `src/posted.js`, the reference implementation. No switch back to the old rule: the balance rule and the lost-goods rule are deleted.

## 0. Every decision agreed with Raymond (18 Dec 2026)

1. **Stock-based prices replace the flow rule** (the Victoria 3 balance rule, "buy against sell, up to 75%"). Real economics: prices come from stocks, not from this week's flows.
2. **All goods at once, no switch back.** The goods are linked (tools need iron, iron needs coal), so a part-change would import the old swings. Today's rule is deleted, not kept behind a toggle; nobody plays the game until it's ready.
3. **Buildings own their unsold goods.** No separate warehouse or merchant class: each building keeps what it made and didn't sell on its own shelf. Traders keep what they landed the same way.
4. **Each building sets its own price** from what it can see: its own shelf, what it produces, how fast the shelf is changing, and what the goods are normally worth.
5. **Buyers buy the cheapest first.** No slow drift of customers: within a state the goods are identical, so the cheapest units sell first, and a building that isn't selling learns it at once.
6. **The fast and slow model.**
   - *Fast:* the price. Each building's ask is read from its shelf every week, unit by unit, so the price reacts within the week.
   - *Slow:* the quantities. Every decision (staffing, method choice, construction, trade routes) reads the expected price, which moves half way to the market price each week, and staff move only a quarter of the way to their target each week.
   - *Rate of change:* a building can also price from where its shelf will be in `Td` weeks at the current pace (look-ahead). *Slow normal price:* its normal price can drift toward what the market pays at `mu` a week. Both are in the code as parameters. **In the prototype both made it worse** (look-ahead: a two-week flicker and fewer cases settling; drift: 30 and 21 of 32 cases settle instead of 32), so they start at 0. Raymond can switch them on.
7. **Input stocks at buildings** (about 4 weeks of use).
8. **Changing staff is free:** no severance or hiring cost; staff still move only part of the way each week.
9. **The corrected speeds from the prototype:** expected price λ 0.5 (not 0.1), staff 25% of the gap a week (not 10%), η 4 (not 2), normal cover of at least 4 weeks.
10. **Shortage means every shelf is empty;** it is rationed by the Economic system law, as before.
11. **Execute now,** without a game test by Raymond: tests in code and one one-year check.

## 1. What changes

| Today | New |
|---|---|
| Price posted before clearing, moved after it by the balance rule (0.25-1.75x base) | One clearing price per state and good, found in clearing from sellers' asks and buyers' bids; no floor or ceiling |
| A building offers this week's output plus a price-dependent share of older held stock (`offerQty`, `offerShare`); what it doesn't sell is lost (`loseUnsold`) | Everything made goes into the building's held stock (its shelf); its ask rises unit by unit as the shelf runs down; what doesn't sell stays held |
| Shortage only at the ceiling, rationed by law | Shortage when every shelf is empty at the buyers' bids; rationed by law |
| Inputs bought each week for this week's output; output × (0.5 + 0.5 × filled share) | Input stocks: order to refill about 4 weeks of use over 4 weeks; output limited by the input stock |
| Lay-offs in steps of 5% of full staff; hiring a share of vacancies | Staff move a quarter of the way to a target from the expected margin, at most +5% (+0.5% of full staff) or -3% of current staff; no extra cost |
| Decisions read last week's price | Decisions read the expected price `pe += 0.5 × (p - pe)` |

## 2. The clearing price (per state × good, in `clearGood`)

Sellers: every building holding good g in state s (output slots), and every trade sector holding landed g in s.
For seller k: shelf `H_k` (held units, this week's output already added), normal weekly output `F_k` (13-week average of what it added to the shelf), normal price `a` = the state's local base for g (`markets.base[i]`), the good's normal cover `c*` (weeks) and price flexibility `η`.

Units seller k sells at price p:

    keep_k(p) = F_k × (c* × min(20, (p / a_k)^(-η)) - Td × trend_k)   // the shelf it wants to keep at price p
    trend_k  += 0.3 × ((H_k,end - H_k,prev end) / F_k - trend_k)          // weekly shelf change, weeks of output (smoothed)
    a_k      += mu × (p* - a_k)                                          // slow normal price; starts at the local base
    (Td = 0 and mu = 0 to start, so keep_k = F_k × c* × (p/a)^(-η) and a_k = local base; see decision 6)
    offer_k(p) = H_k                       if p >= a × 0.05^(-1/η)      (sells everything)
               = max(0, H_k - keep_k(p))   otherwise

Its ask for the next unit, with `h` units left, is `a × (h / (F_k c*))^(-1/η)`, between `a × 20^(-1/η)` and `a × 0.05^(-1/η)`.

Buyers: the book's buy entries (qty, bid). Buildings, sites, stores and traders take their whole order at any price at or below their bid: `want_i(p) = qty_i if p <= bid_i else 0`. Households spend a budget, so they buy less as the price rises: `want_i(p) = min(qty_i, qty_i × bid_i / p)` (their bid is budget ÷ quantity).

Clearing: `p*` = the lowest p with `Σ offer_k(p) >= Σ want_i(p)`, found by bisection on log p (60 steps) between `a × 1e-3` and the top ask. If even at the top ask demand exceeds every shelf, `p*` = the top ask, every shelf sells out, and buyers with `bid >= p*` are rationed by the Economic system law (`rationing.allocate`). With a P5 price cap, `p* = min(p*, cap)`; if demand then exceeds supply, ration by law.

Trades: every unit at `p*`. Seller k sells `sold × offer_k(p*) / Σ offer(p*)`. Buyers get their full order if `Σ want <= Σ offer`, else rationing by law.

After clearing: `markets.price[i] = p*`, `lastPrice` = the old one, `pe[i] += 0.5 × (p* - pe[i])`, each seller's `F_k += (added_k - F_k)/13`. Band for reasons and flags: shortage when the book was rationed, glut when shelves exceed 2 × c* × F, else normal.

Services (can't be stored): same formula, with the shelf = this week's capacity and `c* = 0.5`, so a carrier with spare capacity asks under the normal price and one running full asks over it. Unsold capacity is lost, as today. The freight running-cost floor stays as each carrier's minimum ask.

## 3. Parameters

| Name | Value | Where |
|---|---|---|
| η (price flexibility) | 4, every good | goods table column `eta`, default 4 |
| c* (normal cover, weeks) | perishable (Fast spoilage) 2, slow-spoiling food 13, everything else 6; services 0.5 | goods table column `cover`, default by spoilage class |
| Normal output average | 13 weeks | constant |
| Look-ahead `Td` (rate of change) | 0 weeks (try 1-4) | constant, decision 6 |
| Normal price drift `mu` | 0 a week (try 0.02-0.05) | constant, decision 6 |
| Expected price speed λ | 0.5 a week | constant |
| Staffing | target ramp: margin 0 → none, 25% → full; 25% of the gap a week; +5% of staff + 0.5% of full staff; -3% of staff | `core/labour/market.js` |
| Input stocks | 4 weeks of use, refilled over 4 weeks | `core/production.js` |

Normal cover c* by good (code default in `core/market/clearing.js`, `COVER`): grain and potatoes 13; fish and meat (spoil `Fast`) 2; goods that are never stored (electricity, towngas: spoil `Never stored`) clear like services (shelf = this week's output, c* 0.5, unsold lost); every other good 6. η = 4 for all.

## 4. Build, file by file (game: `C:\Users\virtu.RAYMONDPC\lon\v2\game`)

Already done (lead): `world.markets.pe` and `world.services.pe` in `core/state.js` (Float64, same shape as `price`, start = start price).

### Agent A: market core
- **`core/market/clearing.js`**: delete `targetPrice`, `nextPrice`, `PRICE.K` and the balance rule. Add per-seller normal output to the `Book` (`sF`, Float64, per sell entry) and the clearing of section 2 (`clearUniform(ctx, book, { base, cap })` → `p*`, sets `bGot`/`sGot`). `settleBook` at `p*`. `updatePrice` becomes: `lastPrice = price; price = p*; pe += 0.5 (p* - pe)`; band +1 when rationed (shortage), -1 when the state's shelves exceed 2 × c* × normal output (glut), else 0; band reasons as today. Keep `PRICE.FLOOR` and `PRICE.CEIL` only as named constants where other code still needs a number for freight (see legs.js), not in clearing. `capCeil`/price caps: the cap caps `p*` (section 2).
- **`core/market/shortage.js`**: `isShortage` = `band === 1` (rationed this week), not price ≥ 1.75 × base.
- **`core/market/stocks.js`**: delete `offerShare`/`offerQty`. Add per-building normal output `b.outAvg[goodId]` (13-week average of units added to `held`) and input stocks `b.inStock[goodId]` with helpers `addIn`/`takeIn`; input stock is counted in a new per-state array `world.stocks.inQty` (state × good), which the goods ledger adds to `qty` (see ledger). Spoilage applies to `held` as today and to `inStock` at the same rates.
- **`core/production.js`**: `postSells` adds `made` to `held` and posts the whole shelf as one sell entry with `sF = outAvg`. Delete `loseUnsold` (goods); services keep losing unsold capacity. Inputs: `postBuys` orders `use + (4·use − inStock)/4` (at least 0) for each recipe input slot, where `use` = this week's full-run need; the bid stays the value added per unit, computed at `pe`. Bought inputs go into `inStock` (not `flows.used`). `inputFactor` = min over slots of `inStock / need` (capped at 1); delete `MIN_THROUGHPUT` (the 50% floor); production takes `need × factor` out of `inStock` into `flows.used`. Upkeep materials stay bought-and-used. Plots and cottage sales (`plotSell`, `cottageSell`) post their shelf the same way (their own `held` and `outAvg`).
- **`core/services.js`**: services and never-stored goods: the same `clearUniform`, with each carrier's shelf = this week's capacity and `sF` = capacity, c* 0.5; unsold capacity lost; the carrier's running-cost floor (today's `floorMult`) is the lowest price the clearing may return.
- **`core/households.js`**: order quantity from `pe` (not `price`): `min(want, budget / pe)`; bid = budget / qty as today. In `clearUniform` households want `min(qty, qty × bid / p)`.
- **`core/trade/traders.js`**: landed goods (`world.trade.held`) post as sellers with their own normal inflow (`world.trade.inAvg`, same shape as `trade.held`, 13-week average of landings). Replace `targetPrice`-based planning (`planTarget`, `endSlope`, `marketSlope`) with the prototype's rule (`prototypes/stock-equilibrium/src/posted.js` `routeFlows`): estimate a market's price from its total shelf S (Σ held + trader held in the state) and normal sales F (`markets.flowAvg`, new, 13-week average of units sold), `a × (S / (F c*))^(-1/η)`; a route's flow = its smoothed actual shipments + D/8, where D is the transfer that closes the landed-price gap counting goods already in the pipe (the 4b451e7 joint planning stays: all routes into a destination). Plan from actual shipments, never from unfilled orders. Route buy bids at the source: destination `pe` minus freight, tariff and minimum margin.
- **`core/trade/legs.js`**: replace `PRICE.CEIL`/`PRICE.FLOOR` uses with the leg's own constants (same numbers, local names), so freight rules don't change.
- **`core/ledger.js`**: goods check counts `stocks.inQty`; `stock-owners` check: `inQty = Σ buildings' inStock`.
- **Start**: in `core/state.js` after the start goods load, every building's `held` for each output = c* × its start weekly output (replacing start held), `outAvg` = start weekly output, `inStock` = 4 weeks of start input use. The goods ledger seals after that.
- **Tests**: rewrite the tests that pin the old rules (`tests/audit-market.test.js`, `tests/p1-clearing.test.js`, `tests/p1-production.test.js`, and others that assert the balance rule, offer-back, `loseUnsold` or the 50% floor) to the new rules. New tests: cheapest first (a fuller shelf sells more), one clearing price, unsold stays held, shortage only when shelves are empty, input stock limits output, goods conservation with stocks.

### Agent B: decisions and staffing
- **`core/labour/market.js`**: staffing per section 1: target staff `full × clamp(m / 0.25, 0, 1)` from the expected margin `m` (revenue at `pe` of a full week's output minus wages and inputs at `pe`, over revenue); move `0.25 × (target − emp)` a week, at most `+0.05 × emp + 0.005 × full`, at least `−0.03 × emp`. Hiring still goes through the labour market (vacancies filled only from workers available). Delete the 5%-of-full-staff lay-off steps (`LAYOFF_STEP`, `layoffRoom`'s rule, `M_LAYOFF` path), keep wage raises and cuts. `expectedWeek`/`expectedShort` read `pe`. A building that can't pay wages (cash rule as today) still lays off, by at most 3% of current staff a week.
- **Every decision reads `pe`, not `price`**: `core/finance/investment.js` (`itemPrice`, `marginWeek`, `bestItemPrice`, candidates, `switchCandidates`, `heldReturn`), `core/finance/firms.js` `heldPrice`, `core/ai/works.js` `priceSignal`, `core/ai/util.js` `priceIndex`, `core/labour/plots.js` valuations, `core/households.js` order sizing (agent A). Leave `price` where it is a payment or a report (clearing, budgets, CPI, politics, UI).
- **`worker/explain/prices.js`**: the tooltip explains the new price: shelf in weeks of normal sales against normal cover, the clearing price, expected price; no floor/ceiling lines.
- **Tests**: update the labour tests that pin the old lay-off steps; new test: staff move a quarter of the way, capped as above.

### Both
- Don't edit files outside your list; other sessions have uncommitted work in `ui/`, `worker/` (except `worker/explain/prices.js`) and `core/pm.js`.
- During implementation only compile. The lead runs outstanding targeted automated correctness checks once at the end and reruns only failed checks after fixes.
- Keep each file's line endings (CRLF or LF).

## 5. Result of the one-year check (18 Dec 2026, `node tools/stock-check.mjs 52 elel iron`)

Full game, 1836 start, events off, 52 weeks, every ledger check held.
- **Weekly price swing over all traded state markets: 1.66%** (the old rule: 5.1%; the prototype: 0.26%).
- Worst goods: fine furniture 12%, coal 3.3%, iron 3.2%, paper 3.2%, glass 2.4%, tools 2.4%. Rationed state-weeks are highest for glass (2,338), cloth (1,690) and iron (902): mostly states that don't make the good and import it.
- **Main open problem: traders overshoot.** Elelard makes no iron. Routes ramped up and landed about 20 weeks of iron (186 units against 8-10 a week sold), the price fell under base, routes cut back, and the shelf was empty again by week 40 (price at the top ask). Routes from overseas regions still use the old quarter-step (`stepFlow`) on top of the stock rule, so the plan is smoothed twice over a long sea lag: the classic bullwhip. Next step: plan every route with the stock rule alone (no `stepFlow`), counting goods at sea, and recheck the swing.
- Fixed during the check: a trader's shelf was judged against its 13-week average of landings, which is tiny while a route ramps up, so its first lots were dumped below base. It now uses the larger of that average and the flow its routes plan to land (`traders.js` `plannedInflow`). The swing fell from 2.24% to 1.66%.
- Shelves build up in some markets in year one (grain about 5 times its normal cover in Elelard, tools 4 times): the start has more capacity than demand. A balancing question for the start, not for the market rule.

## 6. Built and committed (fcee28a, 18 Dec 2026), and what is still open

Review by a Fable 5.2 agent (medium) found, and the build fixed: construction sectors bid 0 for materials (their expected price was never set); an empty market showed the top ask even when no buyer bid that high; building sites could overdraw their cash; services priced at 1.6-2.1x base (normal cover 0.5, now 0.2: base price at 80% use); route pipes counted one week short; `markets.supply` showed the whole shelf; three decision reads still on `price` (households' needs plan, plot income, site bids); importers started with empty shelves (now `initTraderStocks`). Clearing maths, settlement and goods and money conservation: no faults found.

One-year check after the fixes: weekly price swing about 2% (old rule 5.1%, prototype 0.26%).

Open, in order:
1. **Traders overshoot** (main gap to the prototype): routes from overseas still use the quarter-step on top of the stock rule, so the plan is smoothed twice over a long lag; import-only states swing between a 20-week glut and an empty shelf. Plan every route by the stock rule alone and recheck.
2. **Households don't buy less as the price rises within a week:** their bid is the whole remaining budget, so an early good can take it at a high price. Bid per good from the planned spend.
3. **A new building sells nothing until its shelf reaches normal cover** (6 weeks, 13 for grain) while paying wages. Real, but harsh for small new levels; watch in play.
4. **Price caps make sellers hold back** (a 1.25x bread cap keeps about 5 weeks of grain on each farm): real economics of a price ceiling, but the bread-riot cap may now cause the riot it answers. Ruling for Raymond if it shows.
5. **Building sites keep the 50% pace floor** (a site is not a building; left as it was).
6. `worker/explain/staff.js` still explains the old lay-off steps (another session's uncommitted file); `tools/price-triage.mjs` uses `PRICE.CEIL` as its shortage test; old saves have no migration (new fields are filled from a new game; buildings start with no input stock).
7. Tests: `famine-triage` A2 fails (the advisor names B1 "outbid" before A2 "a route drains the staple" once the drain empties the shelf; the order of checks in `worker/famine.js` is a judgement call); `p2-review-fixes` fix 6 was already failing.
