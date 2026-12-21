# Phase 1 contracts: state markets, production, rationing, services

## Freight booking amendment

Freight carriers produce once from opening inventory after household budgets and before goods orders. Reuse the same seller quantities in service settlement. Inputs bought during goods clearing replenish next week. Other services keep their existing timing.

In a freight market, use the previous week's delivered local hauling per building (lastCarting, default zero) for the provisional quote. Protect booked freight when actual local hauling differs. A journey missing a seller bids only on its missing services. Report the refused domestic order once in held goods and show each service deficit in freight points. Service demand includes current local orders. Only delivered services earn receipts. Keep shipping charges at origin, both rail sellers, road overflow, foreign exchange and the separate regional carrier share.

Reserve eligible waiting cargo first and cap new purchases by the remaining end-to-end space. Redistribute released trader capacity once before goods bids. A later shortage leaves capacity idle. Existing cargo keeps its owner, including cargo on unselected routes. No provisional money, additional goods clearing or retry after goods settlement.

> **18 Dec 2026: the price rule below is replaced.** Buildings and traders keep unsold goods on their own shelves and ask from them; buyers take the cheapest first; one clearing price per state x good (`clearUniform`); input stocks (the 50% throughput floor stays); no 25-175% band, no lost goods. Spec: `Kingdom Simulator/docs/ledger/STOCK-MARKET-BUILD.md`. Where this file still describes `targetPrice`, `offerQty`, `loseUnsold` or the ceiling, the spec wins.
> `markets.pe` and `services.pe` (expected prices, read by every decision) shadow `price`: any code that sets a start or base `price` must set `pe` too (construction's base once missed it and every sector bid 0).


Spec: `lon\design\plans\build_plan.md` s.2 Phase 1; `lon\design\drafts\v2\markets.md` s.1–2; `lon\design\tables\buildings.md` (s.1 units; no upkeep, no wear) and `goods.md` (base prices, bulk, services). Core rules from `ARCHITECTURE.md` apply (no DOM, no `Math.random`, `core/dmath.js` only, dense-index loops, reason records). Change a signature here first, then the code.

## 1. Packages and files

| Pkg | Files (fill the `STUB(x)` bodies; keep the signatures) | Tests |
| --- | --- | --- |
| A clearing and stocks | `core/market/clearing.js` (`clearingOrder`, `clearBook`, `settleBook`, `recordMarket`, `updatePrice`), `core/market/stocks.js` (`addHeld`, `takeHeld`) | `tests/p1-clearing.test.js` |
| B production | `core/production.js` (all), `saves/envelope.js` `REMAP_LISTS.buildings` | `tests/p1-production.test.js` |
| C rationing (+ stand-ins) | `core/market/rationing.js`, `core/households_stub.js` | `tests/p1-rationing.test.js` |
| D services (+ checks and scenarios) | `core/services.js`; harness scenarios `p1_*` (64-year ledger, ±5% settle, 40% grain shock, one scenario per law step) using `PHASE1_CHECKS` | `tests/p1-services.test.js` |

Already done and fixed (lead / this contract): `core/money.js` (`HOLDER`, `pay`, `moneyTotal`), `core/state.js` shape, `Book`, `PRICE`, `targetPrice`, `nextPrice`, `offerShare`, `offerQty`, `addHeld/takeHeld/heldOf/addStore/takeStore`, `listServices`, `isServiceGood`, `floorMult`, the stage files `core/stages/{production,clearing,households}.js` (the call order below) and the ledger checks `money` and `stock-owners`. Stubs are safe no-ops today, so `node --test` and the harness run.

## 2. Order of calls (fixed; in the stage files)

**Stage 1 production** (`core/stages/production.js`): week 0 only `services.initBases` → `production.beginWeek` → `plan` → `payWages`. No output is made here.

**Stage 4 clearing** (`core/stages/clearing.js`):
1. `households.setBudgets` (after wages).
2. For each good `g` in `clearingOrder(tables)` (inputs before outputs; service goods left out), for each state `s` 0..n-1, `clearGood(ctx, book, s, g)`:
   1. `book.reset(s, g, false)`
   2. `production.postSells` — realise output: `made = perCap × capacity × run × inputFactor × mods.output[s,g]` (× yield), `stocks.addHeld`, `flows.made += made`; then offer `offerQty(heldBefore, made, price/base)`.
   3. `production.postBuys(.., g, false)` — inputs (tag = slot), public buildings' running goods (tag −1, booked as inputs).
   4. `households.postBuys` — households of `s`; owners' pool if `s` is the nation's capital.
   5. `clearBook` — buy ≤ sell: buyers filled, sellers pro rata to offer. buy > sell below the ceiling: sellers sell all, buyers pro rata. buy > sell **at** the ceiling (`price === base × 1.75`, or at an explicit policy ceiling): `rationing.allocate(ctx, book, world.states.nation[s])`.
   6. `settleBook` — money and goods (s.3, s.4).
   7. `recordMarket` — `markets.supply/demand/fill/hhFill`.
   8. `updatePrice` — `lastPrice = price`; `price = nextPrice(price, targetPrice(base, demand, supply, 0.25, 1.75, price), base)`; `markets.band`; band reason.
3. Unfilled stock stays with its owner.
4. `services.clearServices` — for each service `k`, each state: `postServiceSells` → `postBuys(.., k, true)` (inputs of services, carting tag −2) → `households.postServiceBuys` → `clearBook` → `settleBook` (money only) → `services.supply/demand/sold/fill` → price with `floorMult` (freight 0.7, else 0.25).
5. `production.settle` — building accounts with owners.

**Stage 5 households**: `households.afterMarket` (no-op in Phase 1).

**Input factor** (16 December 2026). The local price when the first output posts determines the factor for every output of that method this week. If any recipe good or service reaches 175% of its local base, apply 0.5 once to staffed throughput. Otherwise apply 1. Inputs that clear later retain their previous quote at this point. This replaces cost-weighted fill penalties. Actual purchases, wages and upkeep still settle normally.

**Prices (16 December 2026).** Each weekly clearing settles trades at the posted price, then directly quotes local base times (1 + 0.75 * (buy - sell) / min(buy, sell)), bounded to 25-175% of base. No buyers gives the floor, no sellers gives the ceiling, and no orders on either side restores base. This replaces weekly smoothing and edge snapping. Existing freight floors and legal caps still apply. Only an actual price of 175% of local base triggers the input shortage penalty. Several short inputs together still halve throughput once. A lower legal cap can ration orders without triggering that penalty.

## 3. Money flows (every one through `money.pay`; nothing else touches cash)

| When | Payer → payee | Amount |
| --- | --- | --- |
| production `payWages` | building → `HOUSEHOLDS[state]` | `wageWeek × staff perCap × capacity × run` |
| clearing `settleBook` (goods) | buyer → each seller, pro rata to `sGot` | `bGot × price` |
| clearing `settleBook` (services) | buyer → service building | `bGot × services.price` |
| production `settle`, cash > 4 weeks of costs | building → `OWNERS[nation]` | the excess |
| production `settle`, cash < 0 | `OWNERS[nation]` → building | to bring cash to 0 |

Buyers: building (inputs, running goods, carting), `HOUSEHOLDS[s]` (orders capped by `budget`), `OWNERS[n]` (orders capped by `OWNERS_SPEND_WEEK × cash`), `TREASURY[n]` (state stores; none posted in Phase 1 except in rationing scenarios). Sellers: buildings only. Households and owners never go negative by design; owners may in Phase 1 through covers (alert `owners-overdrawn`, once per nation per month). No mint, no sink: ledger `money` holds exactly.

## 4. Goods flows

| Event | stocks.qty / held / store | flows |
| --- | --- | --- |
| output realised (`postSells`) | `addHeld` (+qty, + held[good]) | `made +=` |
| sold to a building, households or owners | `takeHeld` from each seller | `used +=` (used on purchase; no buyer inventories in Phase 1) |
| sold to `TREASURY` | `takeHeld` + `addStore` | — |
| services | never touch stocks or goods flows | `world.services.sold` only |

Ledger `goods` (made − used = Δstock) and `stock-owners` (`stocks.qty = Σ held + store`) hold by construction if only the `stocks.js` helpers move stock. Test-model service goods (`kind: 'freight'`) keep untouched goods cells.

## 5. World state added (`core/state.js`; plain data, saved)

- `nations.ownersCash` (from nations `ownersCash`), `nations.econ` (Int8, `ECON`: 0 Traditional, 1 Market default, 2 Mixed, 3 Planned; from nations `economicSystem` law id), `nations.planOrder[n]` (null = `PLAN_DEFAULT`), `nations.decrees` (`{ nation, good, buildingType }` ids).
- `markets.band` (Int8 −1/0/+1), `markets.hhFill`; `stocks.store`; `flows.spoiled` (legacy zero; tick zeroes every `flows` array); `mods.output` (per state × good, default 1: harvest shocks and scenario acts).
- `services.{base, price, lastPrice, supply, demand, sold, fill, band}` per state × service, axis `listServices(tables)` (services table, or test-model goods of kind `freight`). `dims` unchanged (`nServices = listServices(tables).length`).
- `households.{pop, cash, budget}` per state (from states `pop`, `hhCash`).
- `buildings[]` from `startBuildings` via `makeBuilding`: `{ id, type, method, state, capacity, built, run, cash, held: {goodId: qty}, inFill: [], short, emptyMonths, acct: { made, sold, revenue, wages, inputs, profit } }`. Iterate `held` through goods row order, never object keys.
- Units: full tables per level per month × 12/52; test model per job per week. No wear: capacity changes only by construction and by auto-downsize (firms.js, Victoria 3).
- Ledger: `PHASE1_CHECKS = goods, finite, money, stock-owners`. Phase 1 scenarios and tests must use it. `money` and `stock-owners` stay out of `DEFAULT_CHECKS` until the Phase 0 probe/test stages (unowned stock, treasury from nothing) are retired.

## 6. Reason records (`ctx.reason`; codes, no prose; on change only, never every week)

| Module | When | Record |
| --- | --- | --- |
| production `plan` | run rate changes by ≥ 0.05 | `kind 'produce'`, actor `{type:'building', id}`, act `'cut'`/`'raise'`, target main output good, amount new run, because `held_weeks` |
| production `postSells` or `postServiceSells` | first output detects a change in shortage status | `kind 'produce'`, act `'short'` or `'supplied'`, first short input as target when present, amount input factor, `input_price_ceiling` per short input |
| production `settle` | owners cover a deficit | `kind 'finance'`, actor `{type:'owners', id: nation id}`, act `'cover'`, target building, amount, because `loss` |
| clearing `updatePrice`, services | `band` changes | `kind 'price'`, actor `{type:'state', id}`, act `'ceiling'`/`'floor'`/`'normal'`, target `{type:'good'|'service', id}`, amount price, because `buy`, `sell` |
| rationing `allocate` | every call (only at the ceiling) | `kind 'ration'`, actor state, act `'ration'`, target good/service, amount buy − sell, because `law` (econ), `fill_min`, `fill_max` |

Stocks, payouts and wage payments are rules, not choices: no records.

## 7. Rationing (markets.md s.2), `allocate(ctx, book, nation)`

Book buyer fields: `bType/bId` (HOLDER), `bQty`, `bBid` (money per unit), `bCls` (`CLS`: STORE, ELITE, HH, BUILDING, TRADER, SITE), `bProf`, `bBuild` (buildings-table index, for decrees), `bTag`. Traditional: STORE → ELITE → rest pro rata; decree matches get 0. Market/Mixed: highest `bBid` first, equal bids pro rata (households' bid = budget left ÷ qty; buildings' bid = value added per unit input; owners 1.75 × price; treasury 1e300). Planned: `planOrder[n] ?? ['hh_staple','state','industry','other']`, each rank in full. Must satisfy Σ bGot = min(sellTotal, orders not barred by decree) (returned as `sold`; clearBook must set sGot pro rata to `sold`, not sellTotal), 0 ≤ bGot ≤ bQty.

## 8. Known gaps and owed items

- Aurelith's unclaimed states (`nation: null`) make `createWorld` throw (Phase 0 limit; Phase 8).
- Saves: `REMAP_LISTS.buildings` (pkg B); services restart from base on a tables change (`RESET_ON_REMAP`); `STATE_SHAPE_VERSION` stays 1 (no released v2 saves).
- Golden traces were re-recorded for the shape change; every package that changes behaviour re-records with `--record` and says so.
- PROVISIONAL numbers (tune in build): `GLUT_WEEKS`, `HH_SPEND_WEEK`, payout buffer 4 weeks, carting does not block sales, unfilled running goods have no effect yet. No harvest randomness in Phase 1.
