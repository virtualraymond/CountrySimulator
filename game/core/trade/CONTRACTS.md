# Phase 2 contracts: legs, freight, traders, tariffs, exchange, overseas

Spec: `lon\design\plans\build_plan.md` s.2 Phase 2; `lon\design\drafts\v2\markets.md` s.3-8; `world.md` s.1-4; `tables\overseas.md` s.1-5; `tables\goods.md` s.1 (bulk, classes, spoilage) and s.2.7 (freight services). Phase 1 contract (`core/market/CONTRACTS.md`) and `ARCHITECTURE.md` rules still apply: no DOM, no `Math.random`, `core/dmath.js` only, dense-index loops, typed arrays, reason records on change only, ledger checks every week in tests and the scenario tool. Change a signature here first, then the code.

Rule that shapes everything: **prices exist only in states.** Hub, national and continent prices are reports. Overseas regions have their own price per good (off-map, in gold). Traders move goods between state markets; nobody trades at a report price.

## 1. Packages and files

| Pkg | Files (fill the `STUB(x)` bodies; keep the signatures; `DONE` helpers are fixed) | Tests |
| --- | --- | --- |
| A legs and freight services | `core/trade/legs.js`; `core/services.js` (`floorMult` reads `world.services.floor`); `tools/make-test-maps.js` (legs `railLevels`, states `seaZone`, `harbour`, port buildings on test5 / mid12) | `tests/p2-legs.test.js` |
| B traders and transit | `core/trade/traders.js`; new `core/stages/freight.js` (calls `runFreight`) wired into `tick.js`; hooks in `core/stages/clearing.js`, `core/market/clearing.js` (`settleBook`), `core/services.js` (`clearService`); `state.js` calls `initTrade` | `tests/p2-traders.test.js` |
| C tariffs, overrides, exchange | `core/trade/tariffs.js`; `core/commands/index.js` adds its `COMMANDS`; `core/money.js` (`cashCell`, `moneyTotal` learn TRADER and OVERSEAS); ledger checks `money-gold`, `money-nation` | `tests/p2-tariffs.test.js` |
| D overseas | `core/trade/overseas.js`; ledger checks `overseas-goods`, `shipments` | `tests/p2-overseas.test.js` |
| E checks and scenarios | `tools/scenario.js` (embargo / export_ban shocks become `override` commands; `trade.*`, `legs.*`, `overseas.*` paths); `scenarios/p2_*.json` (s.9) | `tests/scenario-tool.test.js` |

Lead (this contract): file layout, signatures, the pure helpers marked `DONE` (`freightUnits`, `transitWeeks`, `bulkClassOf`, `goodFreight`, `terrainFactors`, `fxRate`, `convert`, `landedCost`, `exceptionCap`, `marketSlope`, `targetFlow`, `stepFlow`, `cashScale`, `parseVolume`, `depthFactor`, `askFactor`, `purseFactor`). Stubs are not wired into the tick yet, so `node --test`, the harness and every Phase 1 scenario run unchanged. Wiring (`initTrade` in `createWorld`, the freight stage, the clearing hooks) lands in one integration change that re-records golden traces with `--record` and says so; `STATE_SHAPE_VERSION` stays 1 (no released v2 saves).

## 2. Order of calls (fixed)

**Stage 3 freight** (`core/stages/freight.js` -> `traders.runFreight`), weekly, after production (stage 1) and before clearing (stage 4):

1. `tariffs.expireOverrides` - overrides past 26 weeks drop (alert 2 weeks before).
2. `overseas.weekly` - ring slot for this week zeroed, pools refill, own cycle, region prices step 1/13 toward the depth target.
3. `traders.spoilTransit` - lots lose goods.md spoilage for the week.
4. `traders.arrive` - lots due land in `trade.held` at their destination (for sale this week) or are sold to their region.
5. Traders review destinations every four weeks, staggered on large maps. The default search compares all reachable sellers and keeps extra sources when the cheapest three lack volume. In the optional Earth experiment (`trade.network`), merchants relay separate home and foreign shortlists over open links using the previous week's offers. The workers only find leads. The main simulation checks current costs, restrictions and capacity, takes up to three new leads per market and retains paying live routes. A blocked or depleted offer can hide a supplier until a later review. Connected abstract regions use the full search.
6. `traders.planFlows` - margin from this week's posted prices; target flow; quarter step; overrides (blocked -> 0 the same week); guaranteed supply; `legs.allocateCapacity` (over capacity -> road, coast leg cuts the order); cash limit (`cashScale`, no money -> no orders) -> `route.order`.
7. Month end: `legs.monthEnd` - freight floors at the carriers' running cost.

**Stage 4 clearing** (Phase 1 order, with these inserts):

- 2.ii(b) after `production.postSells`: `traders.postSells` - landed goods offered in full (seller `HOLDER.TRADER`, tag −3).
- 2.iv(b) after `stores.postBuys`: `traders.postBuys` - route orders in the **source** state's book (`CLS.TRADER`, tag = route index, bid = landed value). Traders compete like any buyer; at the ceiling the Economic system law rations them (`CLS.TRADER` ranks as 'other' under Planned).
- 3b. **new** after `stocks.spoil`: `traders.spoilHeld` - `trade.held` and `route.waiting` spoil at the store rate.
- `settleBook`: TRADER sellers give up `trade.held`; TRADER buyers keep the goods in the source stock as `route.waiting` (no `used`); any buyer and seller of different nations pay through `tariffs.payAcross`.
- 4. in `clearService`, after `households.postServiceBuys`: `traders.postFreightBuys` - freight for goods waiting, per leg, in the state where the leg starts, from that leg's service (road/river/canal -> `haulage`, rail -> `railfreight`, coast/sea -> `shipping` in the port state). Freight clears after goods. In the Earth experiment, matching bids share a purchase only within the same service book, payer, leg, direction and mode. Each route receives the same fill fraction and keeps its own cargo, duties and arrival time.
- 4b. **new** after `services.clearServices`: `traders.dispatch` - waiting goods ship in proportion to the worst freight fill on their path; tariff, subsidy, carrier share and guarantee paid; lots created.
- 5. `production.settle`, then 5b. **new** `traders.settle` - trade-sector cash over 8 weeks of purchases to owners.

Why this order: prices are set once a week from that week's real flows (build plan tick order); goods arrive before the market they are sold in; freight is bought after the goods it carries are known; a lot bought in week w can land at the earliest in week w + 1 (transit at least 1 week).

## 3. Money: who pays whom

Every payment goes through `money.pay` (same nation) or `tariffs.payAcross` (different nations, or a region). Nothing else touches cash. Holders: Phase 1's, plus `HOLDER.TRADER` (5, id = nation, cash `trade.cash[n]`, own currency) and `HOLDER.OVERSEAS` (7, id = region, cash `continent.overseas.purse[r]`, gold).

| When | Payer -> payee | Amount | Currency |
| --- | --- | --- | --- |
| clearing, goods bought for a route | TRADER[n] -> selling buildings in the source state | `bGot × price` | source; payAcross if foreign |
| clearing, landed goods sold | buyers in the destination -> TRADER[n] | `bGot × price` | destination (= n's own, except exports run by the source nation) |
| clearing, freight per leg | TRADER[n] -> carrier buildings in the leg's start state | `bGot × services.price` | leg start state; payAcross if foreign |
| dispatch, tariff | TRADER[n] -> TREASURY[n] (importer) | rate × border value × q | importer's |
| dispatch, export subsidy | TREASURY[exporter] -> TRADER[n] | 10% × export value × q | payAcross |
| dispatch, overseas carrier share | TRADER[n] -> OVERSEAS[r] | `CARRIER_SHARE` × shipping cost (port without steam; PROVISIONAL) | payAcross (gold) |
| dispatch, import from a region | TRADER[n] -> OVERSEAS[r] | got × ask | payAcross (gold) |
| arrival, export to a region | OVERSEAS[r] -> TRADER[n] | min(qty × bid, purse) | payAcross (gold) |
| dispatch, guaranteed supply | TREASURY[g] -> TRADER[n] | max(0, unitCost − dst price) × q | same nation (home sources only) |
| any payAcross | payer -> OWNERS[payer nation] (overseas payer: OWNERS[payee nation]) | 0.5% exchange fee | converting side |
| traders.settle | TRADER[n] -> OWNERS[n] | cash above 8 weeks of purchases | own |

**Exchange and gold across borders.** Each nation's money is in its own currency; `nations.par[n]` = gold per unit (map nations `goldPar`, default 1), fixed until Phase 3. `fxRate(a, b) = par[a] / par[b]`; regions use gold (par 1). `payAcross` converts at that rate and books the gold that crossed: `goldNet[payer] −= g`, `goldNet[payee] += g` with `g = (1 − fee) × amount × par[payer]`. So a nation that imports more than it sells loses money at home (the gold-standard adjustment, markets s.7) and nothing is created: the continent's gold value of all money plus the purses is constant. Phase 3 replaces `goldNet` with real bullion moving between banks.

**Merchants with no money cannot buy** (R4 rule 6, firm): `planFlows` scales a nation's orders by `cashScale(trade.cash, needed)`; with 0 cash no goods and no freight are ordered. Nothing covers a trader's loss in Phase 2 (overdrafts are Phase 3). Start cash: nations row `traderCash`, else 10% of `ownersCash`, moved from owners (money unchanged).

## 4. Goods: transit and the extended ledger

| Event | stocks | flows | other |
| --- | --- | --- | --- |
| trader buys at the source (settleBook) | unchanged (seller's held -> `route.waiting`) | — | — |
| dispatch, land destination | `qty[src] −= q`; `inTransit[dst] += q` | `shippedOut[src] += q`, `shippedIn[dst] += q` | lot created |
| dispatch, to a region | `qty[src] −= q` | `shippedOut[src] += q` | `overseas.inbound[r] += q`, `wkSent[r] += q` |
| dispatch, from a region | `inTransit[dst] += q` | `shippedIn[dst] += q` | `overseas.pool[r] −= q`, `wkBought[r] += q` |
| transit spoilage | `inTransit[dst] −= loss` (or `inbound[r]`) | `used`, `spoiled` at dst += loss (or `wkSpoil[r]`) | — |
| arrival, land | `inTransit[dst] −= q`; `qty[dst] += q`; `trade.held[n,dst] += q` | — | — |
| arrival, region | — | — | `inbound[r] −= q`, `wkSold[r] += q` |
| landed goods sold | `trade.held` -> buyer, as Phase 1 | `used += ` | — |

Goods in transit are counted at their **destination** cell from dispatch. Transit time (`legs.transitWeeks`): road 1 week a leg, river and canal 1 per 2 legs, rail 1 per 4, sea the sail weeks (steam halves; Phase 6 techs), at least 1.

## 5. World state added (plain data, saved)

- `world.legs`: `railLevels` F64 (per leg; map legs `railLevels`, default 0), `canal` U8, `closed` U8 (override), `used` F64 (leg × 6 modes, goods this week), `full` U8 (leg × mode, over capacity last week). The static graph (`legGraph`) is rebuilt from tables, never saved.
- `world.trade`: `held` F64 (nation × state × good), `routes` [], `lots` [] (record shapes in `traders.js`), `exceptions` [] and `overrides` [] (ids, not indices; shapes in `tariffs.js`), `noCash` U8, `moneyIn`/`moneyOut` F64 (nation: this week), `weekIn`/`weekOut` F64 (last week).
- `world.nations`: `tariffLevel` I8 (from nations `tariff` law id; default free trade), tariffImp and tariffExp I8 per good (Low Tariffs where permitted, otherwise None. A zero cap clears only that sign and direction, including its cooldown, on enactment and load. Lifting the cap leaves it at None), `par` F64, `goldNet` F64, `tariffWeek` F64, `subsidyWeek` F64.
- `world.flows`: `shippedOut`, `shippedIn` (state × good; zeroed each tick).
- `world.services.floor` F64 (state × service): freight 0.7 until the first month end, then the carriers' running cost ÷ base (markets s.3.4); others 0.25.
- `world.continent.overseas`: `side`, `ref`, `price`, `normal`, `pool`, `inbound`, `shipped`/`bought` rings (region × good × 52), `purse`, `normalPurse`, `cycle`, `cycleOn`, `wkRefill`, `wkBought`, `wkSent`, `wkSold`, `wkSpoil` (shapes in `overseas.js`). Created at the end of week 0 from 52 × week 0 output (PROVISIONAL until the converged start).
- Map and table additions (pkg A, `tools/make-test-maps.js`, schema first): legs `railLevels`, `modes` kept for test maps; states `seaZone`, `harbour` on test maps (Aurelith already has them); nations `goldPar`, `tariff`, `traderCash` optional; a port building type on the test model (`port`, output `shipping`, 40 goods a week per level). `sea_legs` between zones: 1 sail week until a table exists (PROVISIONAL).

## 6. Reason records (codes, no prose; on change only)

| Module | When | Record |
| --- | --- | --- |
| traders `findRoutes` | a route is kept new / dropped | `kind 'trade'`, actor `{type:'trader', id: nation id}`, act `'route'`/`'drop'`, target `{type:'good', id}`, `where {from, to}` (state or region ids), amount landed, because `src_price`, `freight`, `tariff`, `fx`, `margin` |
| traders `planFlows` | flow crosses 0 or moves ≥ 25% since the last record | act `'start'`/`'stop'`/`'raise'`/`'cut'`, amount flow, because `margin`, `target_flow`, `cash_scale` |
| traders `planFlows` | blocked turns on | act `'blocked'`, because `{factor: 'embargo' \| 'embargo_good' \| 'export_ban' \| 'closed_leg', value: 1}` |
| traders `planFlows` | `noCash` changes | actor trader, act `'no_cash'`/`'cash_ok'`, amount cash, because `needed` |
| traders `dispatch` | guarantee pays a loss | `kind 'finance'`, actor `{type:'nation', id}`, act `'guarantee'`, target good, amount |
| overseas `sellTo` / `buyFrom` | first lot of a route after a gap | `kind 'trade'`, act `'sell_overseas'`/`'buy_overseas'`, actor trader, target good, `where` |
| overseas `weekly` | glut / purse state changes | `kind 'overseas'`, actor `{type:'region', id}`, act `'glut'`/`'normal'`/`'thin_purse'`/`'barter'`, target good, amount price, because `shipped_share`, `purse_share` |
| legs `allocateCapacity` | `full` changes | `kind 'freight'`, actor `{type:'leg', id}`, act `'full'`/`'free'`, target `{type:'mode', id}`, amount overflow to road |
| services price | freight at its floor | existing `'price'` record act `'floor'` = the "running below cost" badge |

Tariffs, fees, payouts and spoilage are rules, not choices: no records (visible as `tariffWeek`, `subsidyWeek`, `goldNet`, `flows.spoiled`).

## 7. Ledger checks (`PHASE2_CHECKS`, every week in tests and the scenario tool)

| id | holds |
| --- | --- |
| `goods` (extended) | per state × good: made − used + shippedIn − shippedOut = Δ(qty + inTransit) |
| `transit` | per state × good: inTransit = Σ land lots by (dst, good) (`transitTotals`) |
| `stock-owners` (extended) | qty = Σ buildings' held + store + Σ_n trade.held[n,s,g] + Σ route.waiting at s |
| `shipments` | per good: Σ shippedIn − Σ shippedOut = Σ_r wkBought − Σ_r wkSent |
| `overseas-goods` | per region × good: Δpool = wkRefill − wkBought; Δinbound = wkSent − wkSold − wkSpoil (wkSold: lots sold to the region on arrival, consumed off-map) |
| `money-gold` (replaces `money`) | Σ holders' cash × par of their nation + Σ purses = constant (no mint; Phase 3 adds mines and bank gold) |
| `money-nation` | per nation: Δ(Σ cash of its holders) × par = Δ goldNet |
| `finite` | as Phase 1 (covers the new typed arrays) |

## 8. Decisions fixed here (were open in the spec)

- **Route ends.** A flow into a state is run by the destination nation's trade sector; exports overseas by the exporting nation (markets s.4.1). One trade sector per nation in Phase 2.
- **Freight bought where the leg starts**, in that state's currency, all legs at once when the goods are bought (not leg by leg en route). Coast and sea legs buy shipping in the Aurelith port state in both directions.
- **Short freight.** Goods ship in proportion to the worst-filled leg; freight bought for goods that cannot ship is a sunk cost (PROVISIONAL; simple and conserving).
- **Overseas sale at arrival** price (trader risk before the telegraph); imports bought at dispatch.
- **Bulk classes.** `CLASS_MODE` is a hook, all 1.0: freight = bulk × length × terrain × mode exactly as decided; tune in build if classes must favour carriers differently.
- **Tariff** charged at dispatch on the border value (source price + freight before the border, converted, + fee). Exports to regions pay no tariff. No 'Free entry' exception (open point C, needs Raymond).
- **Exchange fee** to the payer-side owners' pool (the converting banks), Phase 3 bank income.

## 9. Light checks for Phase 2 (owner's standing rule: one year, one seed, scenario tool)

`scenarios/p2_rail_fall.json` (one plains leg road vs rail: freight per unit falls 87.5% at equal prices), `p2_gap.json` (two states, 50% gap, traders close it a quarter a week until gap ≈ freight + 3%), `p2_embargo.json` and `p2_export_ban.json` (flow 0 within 2 weeks, gap opens by at least the freight), `p2_no_cash.json` (trade cash 0 -> no orders), `p2_tariff.json` (worked example 5 numbers), `p2_overseas_flood.json` (double one export: region price falls, Aurelith sales rise less than 2×; 1 year instead of 5, per the light rule). Each must print the goods and money ledger with `PHASE2_CHECKS`. The full-map price-gap and 75-90% freight targets are tune-in-build diagnostics, not gates here.

## 10. Integration changes (merged after packages A-D; these override the sections above where they differ)

Package fixes reported by A-D:
- **Leg paths.** `legs.pathOf` returns a sea hop between two Aurelith ports as three steps COAST (port state), SEA (-1), COAST (port state); `route.legs[i]` for a COAST step is the port state index, for SEA it is -1 (traders take the leg start from `legs[i-1]`). `world.legs.portUsed` / `portFull` (per state) hold coast handling; `prevFrom` gives the state a path step starts in.
- **Capacity.** `allocateCapacity(world, tables, routes, reason)` takes the reason sink as 4th argument and writes `route.legMode` / `route.legShare`; the share off the planned mode goes by road.
- **Freight floor** counts the carriers' inputs (method inputs and running goods), not wages alone. Ports run steam when the method id lacks `sail`.
- **Trade cash.** No purse: HOLDER.TRADER pays from and into the owners' cash (markets-trade.md, 18 Dec 2026); `moneyIn`/`moneyOut` count it as trade lines; `noteBuy` puts goods bought for a route back into the source stock owned by the trader (counted by stock-owners).
- **Overseas.** `overseas.status` per region (normal / glut / thin_purse / barter); payAcross to or from a region (HOLDER.OVERSEAS = 7) charges the same 0.5% fee. The 52-week shipped / bought window starts full at `normal / 52` a week (the region's normal trade), so shipments over normal move the price from the first week; `soldCum` / `paidCum` are report-only totals.

Integration rules (decided here, Phase 2 rules unchanged):
- **Losing route** = destination price < the route's landed cost per unit (`costUnit`, which includes the 3% minimum margin); it shrinks by a quarter a week. Using margin < 0 made the flow saw-tooth around the equilibrium.
- **Live route kept.** At the monthly search a route with flow > 0 stays a candidate while its landed cost is under the destination price; a new route still needs landed + margin < price. Stops the month-on, month-off drop of settled routes.
- **Full modes stay a choice.** `cheapestPaths` no longer skips a mode that was full last week; `allocateCapacity` sends the overflow by road and the traders buy that part from haulage (`route.fillRoad`, service buy tag `ri*32 + 16 + i`, `OVER = 16`). Skipping made routes flip between rail and road each month at capacity.
- **Money.** `HOLDER.TRADER = 5` (cash `world.trade.cash[n]`), `HOLDER.OVERSEAS = 7` (`continent.overseas.purse[r]`, gold). `moneyTotal` is in gold: every nation's money × `par[n]` plus the purses. The purses are created at the end of week 0 (`initOverseas`); the money checks count that creation as part of the start (`moneyMemo` / `moneyChange`), so the week-0 ledger holds.
- **Snapshot.** `buildSnapshot(...).trade` (worker/host.js `tradeSnapshot`): legs (use / capacity per mode, closed), ports, routes, per-nation trade cash / goldNet / tariffWeek / par; `route.freightUnit` = freight per unit in the destination's money (report).
- **Scenario tool.** Paths `route.<field>[from>to:good]` (`*` wildcard; fields `count`, `freight`, any numeric route field), the default ledger is `phase2` (`PHASE2_CHECKS`), `embargo` / `export_ban` shocks issue `override` commands, `money.total` leaves out the overseas purses, paths into `continent.overseas` are n/a before the end of week 0, clause `from week A by week B`, reason filter `act`.
- **Test maps** (`tools/make-test-maps.js`): building type `port` (shipping, 20 per job), test5 sea zones (t5_a0 west_sea, t5_b4 east_sea), legs `railLevels: 0`, testmodel `overseas_regions` (test_west, test_east). Phase 1 scenarios set trade cash to 0 (kept with the owners) so they test Phase 1 alone.

## 11. Review P2 follow-up (REVIEW-P2.md "Open" 1-6; overrides the sections above where they differ)

- **Freight carry** (PROVISIONAL). `route.carry` = goods a week the tightest freight leg took when freight was last short (`basis x min fill`, at least `CARRY_MIN` 5); `null` = no limit. It caps the target flow and the goods freight is bought for (the rest keeps waiting, `route.unpaid`). Full fill while held at the carry: carry x 1.25 next week only when every freight market the route bought in had spare offer (services supply > demand, `traders.freightSpare`), else the carry holds (market audit T3 of 16 Dec 2026); full and not held: `null`. Reset when the route's path changes. `traders.nextCarry(carry, basis, minFill, spare)` (pure). Owner answer J (c) (no carry while carriers plan to run under 1) is moot under the reference oversupply rule of 16 Dec 2026: carriers always plan run 1.
- **Blocked with goods waiting.** When `blocked` is set in `planFlows`, the route's waiting goods move to `trade.held[n, src, g]` (same stock cell) and are offered in the source state that week (sold back at the local price); reason `trade` act `unship`. Lots already at sea still land.
- **Traders' goods spoil.** `traders.spoilHeld` (clearing 3b): `trade.held` and `route.waiting` lose `spoilRates[g]` a week, booked as `used` / `spoiled` at the cell.
- **Fee factor.** `landedCost` border = (srcPrice + freight.before) x rate / (1 - FX_FEE), the factor settleBook charges.
- **Steam.** `traders.legUnits` (coast and sea steps, steam of the step's start port) and `overseas.seaRoute` use `legs.ports(...).steam`, the rule of `legs.legCost`. Phase 6 adds the tech gate to all three.
