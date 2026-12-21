# Audit: market cluster (prices, clearing, stocks, glut, rationing, traders, freight, tariffs, overseas)

> [Historical JavaScript reference](ARCHIVE.md). Check current design and Unity separately.

Mechanism-level audit, 16 Dec 2026. Each mechanism is checked on its own: rule as coded (file:line) against the design
(`lon\design\drafts\v2\markets.md`, `core/market/CONTRACTS.md`, `core/trade/CONTRACTS.md`, `specs/P10-employment.md`
owner blocks), its steady state, stability and bounds. No warm-up and no multi-year game run were used. Tests:
`tests/audit-market.test.js` (24 tests: 14 pass, 9 findings kept as `{ skip: 'FINDING ...' }`, 1 `test.todo`; each skipped
test was run un-skipped and fails for the stated reason). Where a test models a loop (one building, two markets, one
export route), it drives the real functions (`targetPrice`, `nextPrice`, `planRun`, `offerQty`, `svcRun`, `targetFlow`,
`stepFlow`, `marketSlope`, `nextCarry`, `depthFactor`); `planFlows`, `ports` and `traders.settle` are run on a 3-state
hand-built world.

Short answer to "do prices settle for a fixed supply and demand, and what makes weekly swings": the price rule itself
settles (monotone, half the gap a week, no overshoot). The swings come from the controllers wrapped around it: the
traders' flow rule under transit lag (T1), the freight carry see-saw (T3), the overseas export boom and bust (T4) and the
service glut kick (S2). Each is shown in a test with fixed supply and demand.

## OWNER ANSWERS AND FIXES (16 Dec 2026)

Owner answers of 16 Dec 2026, coded the same day (tests: `tests/audit-market.test.js`, now 32 tests, all pass, none
skipped; `node --test` whole tree green except the investment cluster's own open items):

- **Oversupply = the reference rule** (replaces the glut rule, answer F and Q1 / Q2 / S2 below): every private building,
  goods and services, plans run 1 and offers all it makes (plus the offer-back share of older held stock); what it offered
  and did not sell is lost the same week (`production.loseUnsold`, booked as used + spoiled, `acct.unsold`); the price
  falls with the over-capacity and profits, wages and jobs fall instead (existing wage / lay-off rules).
  `production.planRun`, `svcRun`, `svcUnder` and the svcSales EMA are gone; answer J (c) (no carry while carriers run under
  1) is moot. Tests: "reference oversupply rule: run 1, held stock -> 0, price settles at the target of demand vs full
  output; goods conserved", "... graded by the over-capacity", "... (production.loseUnsold) ...", "services (reference
  rule) ...", "services (reference rule, was FINDING S2) ...".
- **Q3 keep** (short freight stays a sunk cost; small with T3 fixed). **Q4 (b)**: FIXED, an empty market drifts half-way
  to base each week (`targetPrice` both sides 0 -> base). Test: "empty market: no buy and no sell -> the price moves
  half-way back to base each week".
- Every BUG below: FIXED (test named in the table). O1 was already coded with finance on (`currency.worldOutput`).
- **ANSWERED (a), kept (test `reference oversupply rule and ANSWER Q1 (a) ...`).** **New model question**: what happens to goods offered and not sold. (a) lost the same week (coded: the
  reference game's unsold output; a lasting glut cannot pile up stock and pin the price at the floor); (b) kept as stock
  and offered back (design s.1.3; a lasting glut piles up stock for ever and holds the price at the floor); (c) kept up
  to N weeks of sales, the rest lost. Recommendation: (a).
- **ANSWERED (b) and CODED (test `ANSWER Q2 (b) ...`; `traders.searchRoutes` keeps a live, unblocked route unless the destination pays less than its cost; scenario p3_gold_zero re-expected).** **New model question**: the monthly route search drops a route whose landed cost (with the 3% minimum
  margin) is not below the destination price, but the flow rule's equilibrium is exactly that margin, so a settled route
  is dropped for a month whenever the margin dips a little below 0 at a search week (p2_gap: week 32, flow 74 -> 23 and
  back). (a) keep; (b) at the search, keep an existing route unless it is losing (destination price below its cost
  without the minimum margin: the flow rule's own `losing` test); (c) drop only below -x% (a band). Recommendation: (b).

---

## 1. State price rule

**Rule (coded).** `core/market/clearing.js:41-59`: target = base x (1 + 0.75 (buy - sell) / min(buy, sell)), clamped
0.25-1.75 x base (freight services: floor = carriers' running cost, `legs.js:752-772`); one side zero -> floor or ceiling;
both zero -> unchanged; price moves half-way each week, snapped to a band edge within 1% of base (SNAP, provisional).
`updatePrice` (`:380-389`) uses the local base `markets.base` (P8 s.8.4), then the P5 price cap. Matches markets.md s.1.1.

**Equilibrium / stability.** For fixed buy and sell the price is a first-order filter with pole 0.5: monotone, no
overshoot, within 1% of base of the target in 7 weeks (test). The snap is sticky, not oscillating: a target in the snap
zone holds the price at the edge (test). Bounded: any buy/sell sequence keeps the price in [floor, ceiling] (5,000-week
property test, both floors).

**Code vs design.** (a) Both sides zero keeps the last price, so a market that lost every buyer and seller can sit at the
ceiling or floor for ever (the reference game returns to base): model question Q4. (b) The P5 price cap is applied after
the band is set (`:387-388`): the band and its badge can say "ceiling" while the price is capped below it, and a capped
market with buy > sell clears pro rata instead of by the Economic system law (bug B10, minor).

**Tests.** price bounds; monotone convergence plus design worked example 1 (2.15, 2.225, 2.2625); sticky snap.

## 2. Clearing and settlement (book, pro rata, money and goods)

**Rule.** `clearBook` (`clearing.js:204-237`): buy <= sell -> buyers filled, sellers pro rata to offer; buy > sell below
the ceiling -> sellers sell all, buyers pro rata; at the ceiling -> `rationing.allocate`. `settleBook` (`:250-314`) pays at
the posted price through `money.pay` / `tariffs.payAcross`; goods leave sellers' held stock; trader buys stay in the
source stock as `route.waiting`.

**Bounds / conservation.** Sum got (buyers) = sum got (sellers) = min(buy, sell), each within its order (property test,
300 random books). Money and goods conservation are ledger checks every week (`PHASE2_CHECKS`), by construction.

**Interactions.** Households' budgets (households cluster) and buildings' bids feed the book; the trader's bid is the
destination price (`traders.js:1205-1215`), so under the Market law exports outbid local buyers at the ceiling (as
designed).

## 3. Rationing at the ceiling

**Rule.** `core/market/rationing.js:142-190`: Traditional STORE > ELITE > rest (decree matches 0); Market and Mixed by
bid, equal bids pro rata; Planned by `planOrder` (default hh_staple, state, industry, other), each rank in full.
`fillByKey` (`:105-128`) hands out the last group pro rata. Matches markets.md s.2 and the contract s.7.

**Bounds.** Sum got = min(offered, eligible orders), 0 <= got <= order, exactly one reason per call: property test over
all four laws and random classes. Order per law and decree: worked test.

**Note.** Planned 'hh_staple' is pro rata to orders, i.e. the same fill for every group (markets.md: "everyone gets 71%");
the code comment's "equal per head" is only true when orders are per head. No change needed.

## 4. Stocks, offer-back and spoilage

**Rule.** `core/market/stocks.js:13-23`: offer = this week's output + offerShare(price/base) x older held stock (5% at
the floor, 25% at base, 50% at 1.5x). Spoilage `:84-110` (buildings, stores), `traders.spoilHeld` (traders' goods,
`traders.js:1415-1445`), transit spoilage (`spoilTransit`). Conserving (ledger `goods`, `stock-owners`, `transit`).

**Code vs design.** markets.md s.1.3 describes stock forming "at the floor" (sell > buy at 0.25x); the code keeps unsold
output in stock at any price and always offers a share of it back. This is what fixes the glut price in s.5 (Q1).

## 5. Goods glut rule (run planning) with the offer-back and the price rule

> **Superseded 16 Dec 2026** by the reference oversupply rule (owner answer; see the top block): run 1, unsold output
> lost, the price settles at `targetPrice(base, demand, full output)`, graded by the over-capacity. Kept as the record.

**Rule.** `core/production.js:51, 287-297`: run = (S + (2S - held) / 4) / full, clamped 0..1, ramping to 1 below half
the 2-week stock target; S = sales EMA (0.25 a week, `settle` `:663`). Provisional (CONTRACTS s.8).

**Equilibrium.** One building, fixed demand D below full output F: run -> D/F, held -> 2 weeks of sales, price settles
and stays (test, D/F = 0.3, 0.6, 0.95). **But the settled price is the same 0.732 x base for every amount of spare
capacity**: at steady state buy = D and sell = D (1 + 2 x offerShare(p)), so p/base = 1 - 1.5 x offerShare(p/base) =
1.025/1.4 (test). A market with 5% spare capacity and one with 70% spare capacity both settle at 0.73 x base; above that
price the good must be short (run 1, stock drained). Model question Q1.

**Stability.** Converges, no cycle, held stock bounded (<= 10 x full in the test). With several sellers the split of
sales between them is neutral (any split with held = 2 x own sales is a steady state): path-dependent, not a runaway.

**Interactions.** Investment: profit per unit is read at 0.73 x base for any type with slack, so returns do not fall as a
type is over-built; growth is stopped only by the sells gate (run >= SELLS_RUN 0.75). Firms: the glut cut is what drives
loss weeks and mothballing.

## 6. Service glut rule (owner answer F)

> **Superseded 16 Dec 2026** by the reference oversupply rule: carriers run 1; S2 and J (c) are moot. Kept as the record.

**Rule.** `production.js:307-310` run = svcSales / full; `settle` `:669`: a week whose whole offer sold counts as **full
output** sold, else what it sold; EMA 0.25.

**Stability.** Bounded 0..1 (test). At a fixed demand the run decays toward demand from above and is kicked a quarter of
the way to full each time a week sells out; with +-5% weekly demand noise the carriers run at 0.64 on average for a
demand of 0.60 and the freight price swings 0.89-1.01 x base (finding S2, test skipped). The same rule was found
bang-bang by the firms/employment audit (its Q1); one fix serves both.

**Interactions.** Answer J (c): while the carriers plan to run under 1, `traders.dispatch` sets carry = null
(`traders.js:1318`), so the kick and the carry rule (s.9) feed each other.

## 7. Route search (monthly)

**Rule.** `traders.js:633-865`: every 4 weeks (Aurelith: one slice of states a week), the KEEP 3 cheapest sources within
8 land legs plus regions via ports; a new route needs landed + margin < price; a live route (flow > 0) is kept while its
cost (`costUnit`) is under the price (`:747-748`, the hysteresis that stops month-on, month-off routes). Not given its own
test here (no steady-state issue found by reading); a route not kept gets target 0 and steps down a quarter a week.

## 8. Trader flow rule (targetFlow, stepFlow, losing, cash)

**Rule (coded).** `traders.js:974`: target = flow + margin / (slope_dst + slope_src) every week, slope = `marketSlope`
= 0.75 x base / max(1, min(buy, sell)) (`:870-872`, `endSlope` `:341-351`); flow moves a quarter of the way
(`stepFlow` `:893-901`); losing (destination price < cost, `:981`) shrinks it 25% a week; new route 5 a week; orders
scaled by trade cash (`cashScale`). **Design** (markets.md s.4.3): "the amount that would close its margin to the
minimum, estimated from both states' price rules"; worked example 4 has a fixed target of 80.

**Equilibrium.** Destination price = 1.03 x source price + freight (+ duty). With 1 week of transit the flow settles there
(test: 129.1 a week).

**Stability (findings).**
- **T1, transit lag.** The target is rebuilt from the *current* flow while the margin still reflects goods bought weeks
  ago (still in transit, and the price moves only half-way a week). This is an integral controller with a delay: peak
  +19% at 2 weeks, +40% at 4, +80% at 8 weeks, and with the losing-shrink rule a **lasting cycle**: flow 99-139 around
  129, destination price +-6%, for ever (two-market test, fixed supply and demand). Using the flow that has actually
  landed (this route's arrivals this week) as the base of the target removes both the overshoot and the cycle (checked in
  the same model: settles at 129.1 for 1-8 weeks transit).
- **T2, slope.** `marketSlope` is the slope of the target only when buy = sell; for buy != sell the price rule's real
  slope is 0.75 x base x max / min^2, i.e. larger by max/min (an importer at buy 200, sell 100: x2). Trade markets are
  unbalanced by nature, so the step is too large by that factor (test).
- **T6, currency.** `endSlope` uses the goods row base (gold) instead of the local base `markets.base` (`:350`). In
  Rosrosmark (par0 0.5) the slope is half and the step to target doubles; Yorsevholm (1.2) a sixth smaller (test on a
  hand-built world with par0 0.5: target - flow = 2 x margin / local slope).

**Bounds.** Flow >= 0 (test); flow has no cap of its own, but its orders raise the source price (they are in the source
book), so the margin closes. Orders are capped by cash; one route's large order shrinks the shared cash scale of every
route of that nation (crowding, not a runaway).

**Trader cash.** Paid out above max(start cash, 8 weeks of purchases) (`excessCash` `:217-220`, test). **T7**: nothing
ever pays in except sales (no overdraft, no top-up from owners; markets.md s.4.3 promises "sales or an overdraft"). A
trade sector at 0 cash with nothing landed, waiting or in transit can never trade again: an absorbing state
(hand-built test: 8 weeks with a good margin, cash stays 0). Paths into it: freight sunk on goods that could not ship
(s.9), overseas sales capped by a thin purse (s.11), a bank failure's cut.

## 9. Dispatch, freight carry and transit

**Rule.** `dispatch` (`traders.js:1305-1376`): goods ship in proportion to the worst freight fill on the path; freight
bought for goods that cannot ship is sunk (provisional, CONTRACTS s.8). Carry (`nextCarry` `:1404-1408`): freight short
-> carry = what the tightest leg took (>= CARRY_MIN 5); full and held at the carry -> carry x 1.25; else none. Answer J
(c): no carry while the leg's carriers plan to run under 1. Transit `legs.transitWeeks` (`legs.js:136-147`), >= 1 week;
lots land at `arrive <= week` (`traders.js:536`).

**Stability (finding T3).** With one route on a leg that carries 50 a week and 200 waiting, the freight asked alternates
50 / 62.5 every week for ever (additive probe, cut to what was taken): a two-week see-saw in freight demand, freight
price and goods shipped, and 20% of the freight bought on the other legs of the route is sunk every other week (test).
Bounded (>= CARRY_MIN, finite; test).

## 10. Freight capacity, rail lines, ports, freight floors

**Rule.** `legs.allocateCapacity` (`legs.js:640-750`): requests over a river, canal, rail or port capacity go by road
(coast cuts the order). Rail capacity per leg comes from the owning railways' output (`rail.js:105-155`); port capacity =
port levels x 40 (`legs.js:330-366`). Freight floor = carriers' running cost per unit at full use / base, month end,
clamped [0.25, 0.999 x 1.75] (`legs.js:752-784`).

**Finding T8.** `legs.ports` (`:362`) sums every port's capacity, mothballed levels, whole-mothballed and closed ports
included; `rail.railNet` (`rail.js:123`) skips closed railways but counts mothballed levels. Capacity is then overstated:
`allocateCapacity` does not divert to road, while the mothballed levels sell nothing, so freight is short, goods wait,
and the carry see-saw starts (test on ports).

**Freight floor stability.** At the floor the carriers' margin is about 0, so the P10 wage rule does not raise wages from
it: no ratchet. It is bounded by the clamp. Rail capacity follows the railways' capacity (no separate cap), in line with
the owner's "rails must carry goods".

## 11. Tariffs, exchange, overrides

**Rule.** `tariffs.js:93-136`: rate = (law level + protect + war) x agreement factor; border value = (source price +
freight before the border) x rate / (1 - 0.5% fee); duty charged at dispatch to the importer's own treasury; export
subsidy 10%; `payAcross` (`:162-204`) converts at par and books gold (`money-gold`, `money-nation` checks). Bounded and
conserving; no feedback loop of its own (it shifts the landed cost, so it moves the equilibrium of s.8, not its
stability).

**Guaranteed supply (finding T5).** `traders.js:982-986`: the guaranteed route's target = the destination's unfilled
order last week. Once the guaranteed goods land, the unfilled order is the gap minus the flow, so the flow settles at
**half** the gap: a state short by 100 a week gets 50 (real `planFlows` on a hand-built world, 80 weeks). markets.md s.5:
"Traders serve that state first ... up to its full order". The treasury's cost per week is bounded by the gap.

Embargo, export ban and closed legs block the same week and unship waiting goods (CONTRACTS s.11); not re-tested.

## 12. Overseas regions

**Rule.** `overseas.js:161-220`: bid target = ref x cycle x depthFactor(52-week shipped sum, normal) x purseFactor;
price moves 1/13 of the gap a week; ask mirrors with ASK_RISE; pools refill normal/52 a week up to normal/2. Sale at the
arrival bid, paid min(value, purse) (`:265`). Factors bounded: depth in [0.4, 1], ask in [1, 1.75], purse cuts bids,
0 under barter (test).

**Stability (finding T4).** The traders plan exports with the long-run slope (price x 0.3 x 52 / normal,
`traders.js:343-346`), but a week's extra flow moves the bid only after it enters the 52-week sum and the 1/13 step: the
margin stays open for months, the flow keeps rising, and the region floods. One export route at fixed source price:
flows boom and bust between 0 and 400 a week around an equilibrium of 97, the bid swings 4.2-9.9 (ref 10), and it never
settles (10-year model, test). Planning on the region's depth target with the goods already shipped and in transit
counted, from the 52-week average flow, settles at 85-96 a week with no cycle (checked in the same model).

**Bounds.** Flow >= 0 and the bid within [FLOOR, 1] x ref (test). **Finding O1 (design gap).** markets.md s.8: the purse
"refills when Aurelith buys from them and from the world's mines on overseas.md's timeline"; the code has no mine refill,
so a continent that exports more than it imports drains each purse to barter (bids 0) and the regions stop buying for
good (`test.todo`).

## 13. Interactions with other clusters (what could break this cluster)

- Firms / employment: the glut cut (s.5) and the service kick (s.6) set run, hence wages, loss weeks and mothballing; the
  service rule's bang-bang behaviour is shared with that audit.
- Investment: returns read prices pinned at 0.73 x base for any slack (Q1); SELLS_RUN reads the glut run; rule 2 reads
  `markets.buyLocal` (traders excluded, `clearing.js:327`).
- Households: the wealth-level steps move demand in steps (about 4-6% a level), which the price follows half-way a week.
- Fiscal / politics: P5 price caps bypass the band and the rationing law (B10); guarantee and subsidy costs hit the
  treasury; tariff revenue depends on T1's cycling flows.
- Finance: no overdraft for trade sectors (T7); a bank failure's cut can push a trade sector into the absorbing state.
- Rail lines: leg capacity from railway buildings; mothballed levels counted (T8).

---

## BUGS (code differs from an agreed rule)

| # | Where | What | Fix (one line) | Status (16 Dec 2026) |
| --- | --- | --- | --- | --- |
| T1 | `core/trade/traders.js:974` | Target flow rebuilt from the current flow while the margin reflects goods still in transit: overshoot up to +80%, and a lasting cycle (flow +-15%, price +-6%) with the losing rule for transit >= 2 weeks | Base the target on what this route landed this week: `targetFlow(landedThisWeek, margin, ...)` (keep `stepFlow`) | **FIXED: `route.arrived` (set in `arrive`) is the base; start routes seed it. The target is now solved exactly on both ends' clamped price rules (`traders.planTarget` / `solveFlow`): a slope at the current point (old or T2) cannot see through the band, and with the landed base a route into a market at its ceiling planned ~0 and never started (p2_no_cash, p2_embargo). Tests: "target flow sees through the ceiling ...", Test "trader flow: with 2-8 weeks transit the flow still settles (no lasting cycle) and overshoots by under 25%"** |
| T4 | `core/trade/traders.js:341-347, 974` | Export flows to a region boom and bust (0-4x equilibrium) because the region's bid reacts over 52 weeks | For a region end, plan on `ref x depthFactor(shipped52 + inTransit, normal)` and use the 52-week average flow as the base of the target | **FIXED: `overseas.planBid` (window + inbound) for margin and slope, base `route.avg52`. Tests "overseas export flow: settles near the equilibrium ...", "overseas.planBid: ..."** |
| T5 | `core/trade/traders.js:984` | Guaranteed supply settles at half the gap, not the full order (markets.md s.5) | `target = route.flow + demand x (1 - fill)` (the current flow plus what is still unfilled) | **FIXED: `target = route.arrived + demand x (1 - fill)` (landed, not flow, per T1). Test "guaranteed supply: ... (flow -> 100)"** |
| T6 | `core/trade/traders.js:350` | Slope uses the gold base, not the local base (P8 s.8.4); par0 0.5 doubles the step | `marketSlope(m.base ? m.base[i] : basePrice, ...)` | **FIXED. Test "target flow uses the LOCAL base price ..."** |
| T2 | `core/trade/traders.js:870-872` | `marketSlope` is the price rule's slope only at buy = sell; low by max/min otherwise | `K x base x max(buy, sell) / max(1, min(buy, sell))^2` | **FIXED, side-aware: `marketSlope(base, buy, sell, toBuy)` (kept for region-free checks; state ends now use the exact solve, T1): the side the route adds to x, other o: x <= o -> K base o / x^2, else K base / o (the audit's one-line form holds only when the route adds to the short side). Test "trader flow: marketSlope equals the slope ..."** |
| T3 | `core/trade/traders.js:1404-1408` | Carry see-saw: freight asked alternates +25% / cut every week on a full leg | Hold the carry at what was taken; grow it only when the leg's freight book had spare offer (supply > demand) last week | **FIXED: `nextCarry(carry, basis, minFill, spare)`, `freightSpare` (every freight market the route bought in had supply > demand). Tests "carry: one route on a leg that carries 50 ...", "carry (traders.dispatch): ..."** |
| T7 | `core/trade/traders.js:1447-1461` | No overdraft or top-up: a trade sector at 0 cash with nothing landed can never trade again (markets.md s.4.3) | In `settle`, owners top the trade cash back up to `startCash` when below it (mirror of the payout), until Phase 3 overdrafts exist | **FIXED: `traders.topUp` in `settle` (reason trade/top_up when over 25% of start cash). Tests "trader cash: a trade sector that has spent its cash ...", "trader cash (traders.topUp): ..."** |
| T8 | `core/trade/legs.js:362`, `core/trade/rail.js:123` | Port and rail capacity count mothballed (and, for ports, closed) levels | Sum `capacity - mothCap(b)` and skip `closed` | **FIXED: `openCap(b)`, closed skipped (ports and railNet). Tests "port capacity counts only OPEN port levels ...", "railway capacity (rail.railNet) ..."** |
| O1 | `core/trade/overseas.js:161-220` | Purses never refill from the world's mines (markets.md s.8, overseas.md bullion timeline) | Add the timeline's yearly bullion / 52 to each purse in `weekly` | **ALREADY CODED with finance on: `currency.worldOutput` (stage 6.1) adds the timeline's gold less Aurelith's mined gold to the purses weekly (finance off has no bullion: no refill). Test "overseas purses refill from the world mines ..."** |
| B10 | `core/market/clearing.js:387-388` | P5 price cap applied after the band: badge says ceiling under a cap, and a capped shortage clears pro rata, not by the law | Apply the cap inside `stepPrice` before `bandOf`, and let `clearBook` ration at `price >= min(ceiling, cap)` | **FIXED: `capCeil` in `stepPrice` (band) and `clearGood` (`clearBook` ceilMult). Test "price cap: the price never passes the cap ..."** |

## MODEL QUESTIONS (the rule itself is unsound or undecided)

**Q1. (ANSWERED 16 Dec 2026: (b), the reference rule; coded, see the top block.) Should a glutted price depend on how much spare capacity there is?** Now any market with spare capacity settles at
0.73 x base (5% or 70% spare, the same), because producers keep two weeks of stock and offer a share of it back every
week. Prices only say "short" or "not short"; investment is stopped only by the sells gate (run 0.75), so a profitable
type grows until about a quarter of its capacity is idle, and returns do not fall as it is over-built.
Options: (a) keep it, and know that "balanced" means 0.73 x base (tune base prices and the hurdle with that in mind);
(b) reference game rule: no output cut for gluts, buildings offer all they make, the price falls with over-capacity and
profits and jobs fall instead; (c) keep the cut but do not offer back the two-week working stock (only stock above it),
so a slack market settles at base and only a real glut pushes the price down.
Recommendation: (a) for now, it is stable and simple and fits "judge by building equilibrium"; choose (b) if you want
prices themselves to show over-building.

**Q2. (MOOT 16 Dec 2026: the reference rule replaces the service glut rule.) Service glut rule ("a sold-out week counts as full output").** It kicks the carriers' run up a quarter of the way to
full every time a week sells out, so with normal demand noise carriers run about 7% above demand and the freight price
swings about 12%. Options: (a) keep; (b) count a sold-out week as offer x 1.25 (capped at full output), a gentle probe;
(c) count it as what was sold plus the unmet orders. Recommendation: (c) (the buyers' orders are known in the freight
book), else (b).

**Q3. (ANSWERED 16 Dec 2026: (a) keep.) Short freight is a sunk cost.** Freight bought on the other legs of a route for goods the tightest leg could not
take is lost. With T3 fixed it is small. Options: (a) keep; (b) buy each leg's freight only for what the tightest leg can
take (one week later). Recommendation: (a) once T3 is fixed.

**Q4. (ANSWERED 16 Dec 2026: (b); FIXED, test "empty market: ...".) A market with no buyers and no sellers keeps its last price.** It can sit at the ceiling or the floor for ever.
Reference game: the price goes back to base. Options: (a) keep; (b) move half-way to base a week when both sides are 0.
Recommendation: (b), the reference rule.
