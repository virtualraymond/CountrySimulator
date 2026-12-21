# Specs index: build order, parallel waves, shared edits, reconcile fixes, questions for Raymond

> [Historical JavaScript reference](ARCHIVE.md). Check current design and Unity separately.

Specs in this folder: `P4-labour.md` (P4-A), `P4-population.md` (P4-B), `P5-budget.md` (P5-A), `P5-politics.md` (P5-B), `P6-research.md` (P6-A), `P6-paths-verdict.md` (P6-B), `P7-ai.md`, `P8-map-start.md`, `P9-screens.md`. Each spec now starts with a **Reconcile** block: it overrides any line of that spec it contradicts. Fix ids R1-R32 are defined in s.6 below.

## 1. Can every phase be built at once? (answer to Raymond's question)

Almost. The blocker is not the maths: it is that P1-P3 files would be edited by 7 packages at once, and that P5, P6 and P7 call each other. **Wave 0** removes both: the lead puts every cross-phase call site, stub module and shared store in first (about 1 day of lead work, no game rule changes). After that, one wave builds everything that only needs P3 plus the stubs:

| Wave | Packages (parallel inside a wave) | Needs | Merge order inside the wave |
|---|---|---|---|
| **0** (lead, alone) | scaffolding s.3: `core/hooks.js`, `core/people.js` stub, card store, `world.setup`, `gates.js`, trade book, stage stubs pre-wired in `tick.js` / `createSim` / `createWorld` / `commands/index.js`, hook call sites in P1-P3 files, scenario-tool plug-in points, test-map tables | P3 merged | one commit; P1-P3 scenarios and goldens re-run (only the tables hash may move: re-record with `--record` and say so) |
| **1** | P4-labour, P4-population, P5-budget, P5-politics, P6-research, P6-paths, P7a, P8-map (pipeline, converter, checks, legs, reserves only), P9 U0 + U1 then U2-U13 | wave 0 | **P4-labour first** (structural: `HOLDER.HOUSEHOLDS` becomes per group), then P4-pop, P5-budget, P5-politics, P6-research, P6-paths, P7a, P8-map, P9 (screens last; they read fields with `?.`). After each merge the next package rebases and re-runs **its own** scenarios only |
| **2** | P7b (Works, Cabinet, tax/spend, retaliation), P8-start (warm-up, start tables, local base prices, `createWorld` from start tables), P9 explain modules for P4-P7 | all of wave 1 merged | P7b, then P8-start (the warm-up must run with the final labour, budget and politics rules), then P9 explain |

So the honest answer: **yes for 9 of 11 packages in one shot (wave 1)**; P7b and the P8 warm-up must wait, because P7b drives P4-P6 commands and the warm-up freezes a start that every rule changes. The task's order (4, 5, 6, 9 together, then 7 and 8) is the safe version of the same plan; moving P7a and the P8 map pipeline into wave 1 costs nothing because they touch no wave-1 file (s.4).

Status today: P0-P3 committed on branch `v2` (`fb03dcf`); all 9 specs written, reconciled here, **none built or run**. Every expected number in the specs is hand-computed.

## 2. Tick order (one table for every stage; `STAGES` ids unchanged)

| # | Stage (cadence) | Calls in order (owner) |
|---|---|---|
| 0 | commands (week start) | `COMMAND_HANDLERS` (all packages' `COMMANDS`; never move money). AI commands queued by stage 10 last week land here |
| 1 | production (weekly) | `services.initBases` (wk 0) -> `production.beginWeek` -> `production.plan` (+ `HOOKS.runCap`, public rows run = runCap: P5-A; plots run 1: P4-A; reserves: P8) |
| 2 | labour (weekly) | (P4-A) month-start `wageMonth`; `ownersDraw`; `openings`; `hire`; `payWages` (+ `HOOKS.noteIncome`: P5-A); `production.decay` (moved from stage 1); `updateWages` (floors via `HOOKS.reliefPerWorker` P5-A, `HOOKS.lawWageFloor` P5-B); month-end drift |
| 3 | freight (weekly) | P2 unchanged (+ `HOOKS.tariffFactor`, `book.noteTrade`, `diplo.tariffMonth`: P5-B / wave 0) |
| 4 | clearing (weekly) | `households.setBudgets` (P4-A) -> postSells (+ `HOOKS.outMult/offerMult`: P5-B) -> postBuys (`noteBuy` + `HOOKS.noteBuy` duty: P5-A) -> clear (+ `HOOKS.priceCap`: P5-B) -> `production.settle` (ownerType routing, `buildingTax` at month end: P5-A; plots: P4-A) |
| 5 | households (weekly) | `households.afterMarket`, `labour.recordWeek`, month end: mix, P/G surplus, VA roll (P4-A) -> `popWeekly` (P4-B) -> `planServants` (P4-A) |
| 6 | finance (weekly) | P3 6.1-6.3 (`banks.*`, + `HOOKS.confAdd/confSpeed/noteFailure/lendOpen`: P5-B) -> **6.3b `fiscal.weekly`** (P5-A: taxes, lines, relief, works, repayment, M09 cards) -> 6.4 `bonds.weekly` (+ `HOOKS.premiumAdd`, `bondRefuse`: P5-B) |
| 7 | investment (weekly) | P3 body (when `world.fin`; + `HOOKS.investMult/hurdleAdd/privateInvest`: P5-B; works sites: P5-A) -> **`runProgress`** last (P6-B: feeds, defaults scan, losses, public outputs, commission, card engine weekly, verdict) |
| 8 | population (month end) | `runPopulation` (P4-B s.4 order; yearly literacy step R6) |
| 9 | politics (month end) | `book.roll` (wave 0 trade book) -> `runResearch` (P6-A) -> `runPolitics` (P5-B s.3.2; opens cards through the card store) |
| 10 | ai (weekly, own week offsets) | `runAi` (P7; issues commands into `sim.inbox` only) |
| - | ledger end | P3 checks + `labour-groups` (P4-A) + `people`, `people-moves`, `people-ok` (P4-B) + `law-mirror`, `clout-sum`, `ranges`, `one-campaign` (P5-B) + `research-points` (P6-A, tests only) |

Init order: `createWorld`: base arrays -> `initTrade` -> `labour.initShape` = `initPeople` (P4-A) -> `pop.initShape` (P4-B) -> `world.setup` default `{ player: -1, difficulty: 1 }`. `createSim`: `initFinance` -> `fiscal.init` (finance on) -> `research.init` -> `politics.init` (creates the law mirrors, R8) -> `pop.init` (rng; `pop: false` option keeps it off) -> `progress.init` -> `ai.init` (P7). P8-start later inserts start tables before `initTrade` (its s.7).

## 3. Wave 0: shared edits the lead makes first (so wave-1 packages never edit the same lines)

| File | Edit (wave 0) | Filled by |
|---|---|---|
| `core/hooks.js` (new) | `export const HOOKS = {...defaults}` + `registerHooks(obj)`; each owner registers from its stage file at import. Defaults below | owners |
| `core/people.js` (new) | façade over households (R7), stub bodies on the P1 per-state pool | P4-A replaces bodies (same names) |
| `core/events/cards.js` (new) | card store `world.events.cards`, `openCard(ctx, {event, nation, unit, choices, due, apply})`, command `event_choose {card, choice}`, overdue default, 6-a-year cap (P6-B s.8 steps 1, 2, 5) | P6-B owns after wave 0 |
| `core/research/gates.js` (new) | P6-A s.6 as written, plus R25 test-model rules | P6-A owns after wave 0 |
| `core/trade/book.js` (new) | trade book (R15): `noteTrade(world, importer, exporter, g, gold)`, `roll(world, month)`; `world.trade.book = { month, ring, year }` | P5-B owns after wave 0 |
| `core/stages/{labour,population,politics,research,progress,ai}.js`, `core/fiscal/index.js` | stubs exporting `run*` / `init*` / `initShape` = no-op and `COMMANDS = {}` | each owner |
| `core/tick.js` | import all stubs; politics slot `(ctx) => { roll(ctx.world, ctx.date.month); runResearch(ctx); runPolitics(ctx); }`; `createSim` init order s.2 with options `fiscal`, `pop` (default true) | nobody else |
| `core/state.js` | call `initPeople` / `initPopShape` stubs; `world.setup`; `world.events` | P8-start later |
| `core/commands/index.js` | spread every stub's `COMMANDS` + cards | nobody else |
| `core/money.js` | `flows.treasuryOut[n] += amount` when the payer is TREASURY and the op is not a redemption (P7 s.1) | P4-A (holder change) |
| `core/finance/bonds.js` | `redeemBond(ctx, bond, amount)` (payHolder REDEEM, face -, debt -) and `redeemEarly(ctx, n, amount)` (dearest first, ties lower id) (R14); call sites `HOOKS.premiumAdd(world, n)`, `HOOKS.bondRefuse(world, n)` | P5-A (later edits) |
| `core/finance/banks.js`, `investment.js`, `firms.js` | call sites: `HOOKS.confAdd`, `confSpeed`, `noteFailure`, `lendOpen`, `investMult`, `hurdleAdd`, `privateInvest` | P4-A, P5-A structural edits |
| `core/production.js`, `market/clearing.js`, `households_stub.js`, `trade/tariffs.js`, traders (at the `chargeTariff` call, where importer and exporter are known), `services.js` | call sites: `HOOKS.runCap`, `upkeepFund`, `noteIncome`, `outMult`, `offerMult`, `priceCap`, `noteBuy`, `tariffFactor`, `book.noteTrade`, `tariffMonth`, `rentCap` | P4-A, P5-A structural edits |
| `core/stages/finance.js`, `investment.js`, `households.js` | call `fiscalWeekly(ctx)` at 6.3b; `runProgress(ctx)` last in stage 7 (P3 body under `if (world.fin)`); `popWeekly(ctx)` after `afterMarket` | nobody else |
| `tools/scenario.js` | axes from tables (`profession`, `age` child/work/old, `tax`, `band`, `line`, `tech`, `group`, `lawGroup`, `region`); `init` key passed to `createSim` (`fiscal`, `pop`, `finance`); `techTable: "full"`; plug-in list `tools/scenario-keys/<pkg>.js` (each package adds its change-block keys there); ledger `"all"` = every registered check set | each package adds its own plug-in file + one import line |
| `tools/make-test-maps.js` + `maps/testmodel/` | add `professions`, `needs` (P4-A s.11 test rows), `staffProf` on test buildings, `laws`, `interest_groups`, 7 public building rows (P6-B s.4.1) | P4-A, P5-B, P6-B propose changes to the lead |
| `ARCHITECTURE.md` | s.4 table = s.2 here; AI cadence note (P7 issue 3); hooks and façade sections | lead |

`HOOKS` defaults: `runCap()=1`, `upkeepFund()=1`, `noteIncome()`, `noteBuy()`, `outMult()=1`, `offerMult()=1`, `priceCap()=Infinity`, `tariffFactor()={level:own, factor:1, war:0}`, `tariffMonth()`, `confAdd()=0`, `confSpeed()=1`, `noteFailure()`, `lendOpen()=true`, `premiumAdd()=0`, `bondRefuse()=false`, `investMult()=1`, `hurdleAdd()=0`, `privateInvest()=1`, `rentCap()=0`, `reliefPerWorker()=0`, `lawWageFloor()=0`, `taxActPassed()`, `budgetAct()='pass'`, `onRegimeFall()`, `mark()`, `pushLaws()`, `startCommission()`. Registered by: P5-A (`runCap`, `upkeepFund`, `noteIncome`, `noteBuy`, `reliefPerWorker`, `taxActPassed`), P5-B (`outMult`, `offerMult`, `priceCap`, `tariffFactor`, `tariffMonth`, `confAdd`, `confSpeed`, `noteFailure`, `lendOpen`, `premiumAdd`, `bondRefuse`, `investMult`, `hurdleAdd`, `privateInvest`, `lawWageFloor`, `budgetAct`, `pushLaws`), P4-B (`rentCap`), P6-B (`onRegimeFall`, `mark`, `startCommission`).

`core/people.js` façade (R7; stub value in brackets = the one stand-in every spec now uses): `nProf(tables)`, `heads(world,s,p)` [`households.pop[s] x share1836[p]`], `adults(world,s)` [`households.pop[s]`], `labourForce(world,s)` and `jobless(world,s)` [P5-A s.5.1 jobs stand-in], `unemployment(world,n)`, `wageWeek(world,tables,s,prof)` [P1 rule], `incomeWeek(world,s,p)` [P5-B s.3.3 stub], `literacy(world,s,p)` [states row `literacy` ?? nations row ?? 0.30], `cityShare(world,s)` [0], `fed(world,s,p)` [`hhFill` of staple], `famine(world,s)` [0], `cpi(world,s)` [1], `lsRatio(world,s,p)` [1], `staffFill(world,b)` [1], `stateSums(world)` (for snapshots), `hhPayIn(world, fromType, fromId, s, amount, basis)` and `hhPayOut(world, s, toType, toId, amount, basis)` (basis: `'heads' | 'adults' | 'cash' | 'jobless' | 'wages' | {prof}`; stub: one `pay` with HOUSEHOLDS `s`, payOut capped by cash; returns amount paid), `wageShock(world,s,mult)` [no-op], `isHuman(world,n)` [`n === world.setup.player`].

## 4. File ownership (each file has one owner; "shared" = edited by the listed packages in the merge order of s.1)

| Files | Owner |
|---|---|
| `core/hooks.js`, `core/tick.js`, `core/state.js` (till P8-start), `core/commands/index.js`, `core/stages/{finance,investment,households}.js`, `ARCHITECTURE.md`, `tools/make-test-maps.js`, `maps/testmodel/*` | lead (wave 0) |
| `core/people.js`, `core/households.js` (replaces `households_stub.js`), `core/labour/{params,market,init}.js`, `core/stages/labour.js`, `core/labour/checks.js` | P4-labour |
| `core/pop/*.js` (params, state, inputs, move, vital, city, disease, professions, migration, abroad, expect, checks), `core/stages/population.js`, `tests/p4-pop.test.js` | P4-population |
| `core/fiscal/{consts,taxes,budget,works,events,index}.js`, `tests/p5-budget.test.js` | P5-budget |
| `core/politics/*.js` (CONTRACTS.md, consts, inputs, laws, groups, campaigns, unrest, events, revolution, diplomacy, commands, checks), `core/stages/politics.js`, `core/trade/book.js` (after wave 0), `tests/p5-politics.test.js` | P5-politics |
| `core/research/{tree,research,gates,licences}.js`, `core/stages/research.js`, `tests/p6-research.test.js` | P6-research |
| `core/progress/*.js` (init, feeds, public (outputs only), paths, verdict, losses, triggers, commands), `core/events/cards.js` (after wave 0), `core/stages/progress.js`, `tests/p6-{verdict,progress}.test.js` | P6-paths |
| `core/ai/*.js`, `core/stages/ai.js`, `tests/p7-*.test.js` | P7 |
| `tools/map-export.js`, `tools/warmup.js`, `lon/design/tables/map_edits.md`, `tables/schemas/*` map rows, `data/aurelith/*` (generated), `tests/p8-map.test.js` | P8 |
| `index.html`, `debug.html`, `ui/**`, `worker/{snapshot,history,detail,why,overlays}.js`, `worker/explain/*`, `worker/host.js`, `worker/protocol.js`, `worker/client.js`, `tutorial/*`, `tools/make-tutorials.js`, `data/tutorial/*` | P9 (U0/U1 lead, then one owner per screen as P9 s.1) |
| **shared P1-P3 files** `core/money.js`, `core/finance/{banks,checks}.js`, `core/trade/{tariffs,legs}.js`, `core/market/clearing.js`, `core/services.js`, `harness/lib/phase1.js` | wave 0 call sites, then **P4-labour only** (holder change); P8 edits `legs.js`, `clearing.js`, `services.js` in wave 2 |
| shared `core/production.js` | wave 0 call sites -> P4-labour (payWages and decay move to stage 2, plots) -> P5-budget (public run = runCap, settle by `ownerType`, `buildingTax`) -> P8 (reserves, wave 1 map part: reserves only) |
| shared `core/finance/{investment,firms}.js` | wave 0 -> P4-labour (crews through labour, plots skipped) -> P5-budget (`ownerType`, `purpose`, `projectCost`, `cover`, `openVintage`) |
| shared `core/finance/bonds.js` | wave 0 (`redeemBond`, `redeemEarly`, hook sites) -> P5-budget (s.6 edits, `set_repay`, `repay_now`) |
| `tools/scenario.js` | lead; packages add `tools/scenario-keys/{p4labour,p4pop,p5budget,p5politics,p6research,p6paths,p7,p8}.js` + one import line each |
| scenario files | `scenarios/p4_*` (labour: basket, sticky, rise, short, cottagers, servants, year; pop: vital, famine, migrate, emigrate, cholera, city), `p5_*` (budget: head_tax, profit_ramp, works, works_ai, crisis_default, repay; politics: clout, campaign, window, unrest, revolution, treaty), `p6_*` (research: rp_basic, early, spread, experience, licence; paths: services, verdict_year, receivership, collapse, events_panic), `p7_*`, `p8_*`: **no name collides** |

## 5. Cross-spec reads (every read has one owner and one stand-in)

| Value | Owner (field) | Read by | Stand-in until the owner merges |
|---|---|---|---|
| people by state x profession, adults, jobless, unemployment | P4-A (`households.heads/adults/jobless/labour`; heads written by P4-B when pop is on, R3) | P4-B, P5-A, P5-B, P6-B, P7 | façade stub |
| wages, income per head, CPI, real-spend ratio | P4-A (`labour.wage`, `households.incomeLast`, `households.cpi`, R5) | P4-B, P5-A head tax, P5-B clout and unrest, P6-B Welfare | façade stub |
| literacy | P4-B (`pop.lit`, R6) | P5-B franchise and clout, P6-A public RP and absorption, P6-B Knowledge | façade stub (0.30) |
| city share, famine, fed | P4-B (`pop.city`, `pop.famine`) | P4-A Lodging (R4), P5-B, P6-B | 0 / 0 / staple fill |
| law steps | P5-B (`politics.law` + mirrors `nations.*`, R8) | P4-A, P4-B, P5-A, P6-A, P6-B | mirrors created by the first `init` that needs them with the same defaults (R8 table) |
| taxes on, rates, duty, works on, spending ratio | P5-A (`fiscal.*`) | P5-B approval (R22), P7b, P9 | 0 / 1 |
| tax-gate, law-gate, method-gate | P6-A (`gates.js`, wave 0) | P5-A, P5-B, P3 investment (P6-A switches `buildable`) | R25 |
| education funding | P5-A writes `research.fund[n]` | P6-A, P6-B | 1 |
| public building run and money | P5-A (`runCap`, `firms.cover`, R11) | P6-B outputs | pinned runs in P6-B scenarios |
| tax-collection capacity | P6-B (`progress.svc.collectCap[s]`) | P5-A `cap(s)` | P5-A's own count of tax-office levels x run |
| clout, ruling group, unrest, relations, pacts | P5-B (`politics.clout/ruling/unrest`, `diplo.rel/pact`) | P6-A spread (pact), P6-B feed, P7 | 0 / none |
| known techs, research rate | P6-A (`nations.tech`, `research.rate`) | P5-B, P7, P9 | P3 start techs |
| verdict total, marks | P6-B (`verdict.total`, `progress.marks`) | P5-B prestige hook, P9 | none |
| treasury spending | wave 0 (`flows.treasuryOut`) | P6-B feed, P7 cash band | (exists from wave 0) |
| bilateral trade | wave 0 / P5-B (`trade.book`, R15) | P5-B relations and tariff wars, P6-A spread | (exists from wave 0) |
| player nation, difficulty | wave 0 / P6-B (`world.setup`, R10) | P5-B cards, P6-B losses, P7, cards | `{player: -1, difficulty: 1}` |

## 6. Reconcile fixes (applied to the specs; each spec's Reconcile block lists its own)

| R | Conflict found | Fix | Specs edited |
|---|---|---|---|
| R1 | P4-A counted heads in people (`HPS` 1000) while `states.pop`, P4-B and P8 count thousands | heads in **thousands** everywhere; P4-A full tables `HPS = 1`, `RU_GOOD = 0.24` per thousand heads, `RU_LODGING = 1` (same numbers, other unit) | P4-labour |
| R2 | P4-A workers = heads x 0.45; P4-B workers = working-age x 0.75 (0.42 of people) | with pop on: `W = pop.n[g, work] x PW[p]`, `PW = PART ÷ start work share` = 0.45/0.56 = **0.80357** (servants 0.70/0.93 = 0.75269); P4-B uses PW wherever it used 0.75 (labour share now 0.563 x 0.80357 = 0.4524, closes DE1's gap). Test model: PW 1 and `initPop` puts all test people in the work age | P4-labour, P4-population |
| R3 | both P4 specs wrote `households.pop`; two sources of head counts | P4-B writes `households.heads[g]` = Σ ages (after every move and at month end) and `households.adults`; P4-A alone writes `households.pop/labour/jobless`; `initPop` takes `pop.n` from `households.heads` x the age mix (start shares stay P4-A's / P8's) | both P4 |
| R4 | Lodging by profession (P4-A issue 9) vs city people (P4-B) | P4-A Lodging multiplier = `pop.city[s,p] ÷ heads[s,p]` when `world.pop` exists, else its profession rule | P4-labour |
| R5 | nobody defined living standard, CPI or the 5-year expectation others read | P4-A adds `households.cpi[s]` (Basic basket at prices ÷ at base) and `households.realSpend[g]`; façade `lsRatio = realSpend ÷ pop.E` (P4-B), `ls = 5 x level + lsExpect − 1.5 x slumShare`; P5-B uses `lsRatio` for `ls/ls5` and `rw` | P4-labour, P5-politics |
| R6 | literacy has no owner (P4-A defers it; P4-B, P5-B, P6-A, P6-B all read it with different stand-ins 0.15 / 0.2 / 0.30) | P4-B owns `pop.lit` S x P (start: states row `literacy` ?? 0.30, P); year end `lit += 0.05 x (schoolRate[s] − lit)` with `progress.svc.schoolRate` (P, P6-B s.4.3 rule); movers carry it; one stub 0.30 | P4-pop, P5-politics, P6-research, P6-paths |
| R7 | P5-A, P5-B, P6-B pay `HOUSEHOLDS[s]` but P4-A makes the holder per group | every non-P4 household payment goes through `people.hhPayIn / hhPayOut` with a basis | P5-budget, P5-politics, P6-paths |
| R8 | law steps stored 4 times (`politics.law`, `nations.landTenure/combination` P4-A, `nations.movement/exitRule/immigration/housing` P4-B, `nations.publicSpending/poorRelief` P5-A, `progress.eduLaw` P6-B); defaults differ (combination 1 vs 0, immigration 2 vs 1); P4-B immigration factors 0 / 0.5 / 1 / 1.5 vs laws.md 0.1 / 0.6 / 1 / 1 | P5-B `enact` / `initLaws` write mirrors `nations.{hours, combination, poorRelief, landTenure, immigration, education, pressFree, publicSpending, smoke, franchise, patents, movement, housing}` (step index); consumers read mirrors and own the numbers; P5-B no longer writes `lawFx` fields that P4 / P5-A / P6 consume; defaults = P5-B test-map defaults (combination 0 banned, immigration 1 passports, movement 2 free, landTenure 2, poorRelief 1, publicSpending 0, education 1, housing 0, patents 1); P4-B exit rule = movement step (0 banned, 1 taxed 8 weeks, 2 free), command `popLaw` dropped; immigration per laws.md 0.1 / 0.6 / 1.0 / 1.0 (+ assisted fare), entry factor 1 inside one nation | P4-labour, P4-population, P5-budget, P5-politics, P6-paths |
| R9 | three card systems (P5-B `politics.cards` + `chooseCard`; P5-A tax-crisis / default cards + 2 commands; P6-B `world.events` + `event_choose`) and two AI rules (AI at once vs 4-week default) | one store `world.events.cards` (wave 0 `core/events/cards.js`), one command `event_choose {card, choice}`; owners keep their triggers and effects and open cards with `openCard`; P5-A cards are event `M09` (crisis stage: raise / cut / risk; default stage: reschedule / partial / full); P5-B L01-L11, H05, T03 and agreement answers likewise; non-human nation: default choice at once until P7 merges, then P7 answers within the 4 weeks; 6-a-year cap counts `event`-kind cards only | P5-budget, P5-politics, P6-paths, P7-ai, P9 |
| R10 | player and difficulty in `progress` (P6-B), `ai` (P7) and `politics.human` (P5-B) | `world.setup = { player, difficulty }` (wave 0); P6-B `progress_setup` command writes it; `politics.human` and `setHuman` dropped; P7 `isAI[n] = n !== setup.player`; M03 / M04 cards fire only for the human nation (P7's crisis desk plays AI cards) | P5-politics, P6-paths, P7-ai |
| R11 | public buildings funded twice: P5-A lines (`runCap`, `firms.cover`, bonus) and P6-B `settleFund` (own `progress.fund`, own run rule, own command) | P5-A owns run and money (rows with `public: true` are TREASURY-owned at creation; run = `min(1, level)`, no glut rule); P6-B keeps outputs only, reads `bd.run`; `progress.fund`, `set_service_funding`, the P6-B production hooks and `collectionRate` are dropped; `collectCap` becomes per state and P5-A reads it | P5-budget, P6-paths |
| R12 | state ownership flagged twice (`bd.ownerType` P5-A, `b.stateOwned` P5-B) | one field `bd.ownerType` (P5-A); Planned buy-out sets `ownerType = TREASURY`; settle routing is P5-A's; such plants book to line STATE_WORKS (P) | P5-budget, P5-politics |
| R13 | two debt commissions paying 0.5 x tariffs (P5-B monthly to creditors in m; P6-B weekly to all holders) | one: P6-B `losses.commission` (weekly 0.5 x `tariffWeek`, all bonds pro rata through `redeemBond`); P5-B's creditor choice calls `HOOKS.startCommission(ctx, n, until, creditor)` and keeps only the relations term | P5-politics, P6-paths |
| R14 | `redeemEarly(ctx, n, amount)` (P5-A) vs `redeemEarly(ctx, bond, amount)` (P6-B); `set_repay` / `repay_now` defined by P5-A and P7 | wave 0 adds `redeemBond(ctx, bond, x)` and `redeemEarly(ctx, n, R)`; P6-B uses `redeemBond`; P5-A owns `set_repay {pace, keep?}` (keep default = its 13-week buffer) and `repay_now`, run at 6.3b month end; P7 only issues them | P5-budget, P6-paths, P7-ai |
| R15 | two bilateral trade tallies (P6-A `research.tradeMonth` from `payAcross`; P5-B `diplo.trade` from traders) | one `world.trade.book` (gold value, importer x exporter x good, 12-month ring) fed at the tariff charge; P6-A `tradeYear = Σ_g book.year`; P6-A's `payAcross` edit dropped (trade term now counts goods only, not interest) | P5-politics, P6-research |
| R16 | ~25 one-line edits in P1-P3 files from 5 packages | `core/hooks.js` call sites placed in wave 0 (s.3); packages register | all |
| R17 | `tick.js` / `createSim` / `commands/index.js` edited by 6 packages | pre-wired stubs in wave 0 (s.3) | all |
| R18 | ledger check id `people` used by both P4 specs | P4-A's check renamed `labour-groups` | P4-labour |
| R19 | P6-A and P6-B each bump `STATE_SHAPE_VERSION` (+ migrations); others keep 1 | no bump in waves 1-2 (no released v2 saves); one bump when v2 saves are first released | P6-research, P6-paths |
| R20 | P7 changes temperament on a lead change with its own 104-week phase-in; P5-B's `ruling` already waits 104 weeks | P7 keys on `politics.ruling` and switches at once | P7-ai |
| R21 | P5-A `fiscal.auto` stand-in and P7 both drive works / repayment; works command `{on, level}` vs `{on, weekly}` | `ai.init` sets `fiscal.auto[n] = 0` for every nation; AI nations act through P7 commands; command shape is P5-A's `{on, level}` (D4 / P7 issue 9 question Q2) | P5-budget, P7-ai |
| R22 | P5-B writes `farmTaxMult`, `stateTaxMult` that P5-A never reads; P5-B reads tax names P5-A lacks | P5-A eff collection x `farmTaxMult[n]` (land tax) x `stateTaxMult[s]`; P5-B inputs: consumption = mean of active duties, income = upper band (P), stamp duty 0 | P5-budget, P5-politics |
| R23 | wage floors and strike wage moves cross owners | `HOOKS.reliefPerWorker` (P5-A: `k[poorRelief] x Farmhand wage`), `HOOKS.lawWageFloor` (P5-B: Wage boards and union floors), `people.wageShock` (P4-A) for strike / lockout +5% / +10% / −5% | P4-labour, P5-politics |
| R24 | three packages edit `make-test-maps.js` | wave 0 adds all their test tables once | P4-labour, P5-politics, P6-paths |
| R25 | test maps have no techs: P3 says gates closed, P5-B says open, P5-A uses its own `testTech` | `gates.js` without a techs table: laws and methods open; taxes from `fiscal.testTech` (P5-A defaults); central-bank tools closed (P3 unchanged) | P5-budget, P5-politics, P6-research |
| R26 | P9 asks P3 for `issueBond`, `repayBond` | P5-A `issue_bond {face, kind}`, `repay_now {amount}` | P9 |
| R27 | every package edits `tools/scenario.js` | wave 0 generic axes, `init` key, ledger `"all"`, per-package key plug-ins | all |
| R28 | P7 adds `flows.treasuryOut` but P6-B (wave 1) needs it | wave 0 adds it | P6-paths, P7-ai |
| R29 | P6-B `eduLaw` stand-in vs Education law | reads mirror `nations.education` (R8) | P6-paths |
| R30 | P5-B `budgetAct` campaign success had no way back to P5-A | `HOOKS.taxActPassed(ctx, n, tax)` (P5-A sets on, passed, onWeek) | P5-budget, P5-politics |
| R31 | P9 U1 and P4-A both edit `worker/host.js` | P9 owns `worker/*`; P4-A exposes `people.stateSums(world)` | P4-labour, P9 |
| R32 | P6-B `p6_events_panic` answers a card for t5_b, which is AI under R9 (default at once) | scenario sets `progress_setup { player: 't5_b' }` first | P6-paths |

Money between specs (checked): every new flow is a `pay` / `payAcross` / `bankOp` between existing holders; the two double payments found (public buildings R11, debt commission R13) now have one payer each; bond records without cash (P5-B land compensation, works bonds) change debt only, as P3 issues do. No spec mints or burns money or goods outside P3's bank and bullion rules.

## 7. Gaps with no owner (not questions; assign when the wave needs them)

State building projects (`state_build`, P5-A "state works queue"), the AI's `lend_abroad` and `nudge` commands (P7b placeholders with no P5 command), stamp duties (T-31 / T-36), state transfer (secession, land for debt, claims), explain modules for P4-P7 (P9 s.14), harvest quality and disasters (Q7).

## 8. Questions for Raymond (only real ones; each with a recommendation)

**Decided 16 Dec 2026 (PROVISIONAL): every recommendation below is adopted for the build (logged in the design bible).**

| Q | Question | Recommendation |
|---|---|---|
| Q1 | At 1836 prices wages are already 0.79 of value added, so a 0.6 wage-share target pulls every wage down from day one (P4-labour issue 1). | Start the target at **0.75** (the test model's value) and let it fall with better methods; drop the half-rate down-drift patch. |
| Q2 | Size of the public works programme: share of output (capital.md), "open under every step" (laws.md), or k x spending (P7). | **Need-based level** (0.6 of the jobless above 3%, the test model's rule), open under every Public spending step; the law caps only the level (100/125/150%). |
| Q3 | The bond premium's debt-to-revenue term is about twice as steep as the agreed "+1 point per 0.1 x output past 0.5" (P5-budget D1). | **Drop the revenue term**; keep the output step plus the default memory. |
| Q4 | The default test counts 10-year principal, so default fires near 0.27 x output, before the 0.5 / 0.8 marks (P5-budget D2). | **Interest only**, maturing bonds rolled over; an unpaid week still defaults. |
| Q5 | Tax collection ceiling: 95% (capital.md) or 100% after the ramp (progress.md)? | **95%**: effective rate = min(collection, ramp). |
| Q6 | AI hoarding rule: three versions (above the band top 13 weeks, 2x top, 1.5x top). | **1.5x the top for 13 weeks** triggers the surplus order. |
| Q7 | Harvest quality, wet/dry runs, blights and disasters (world.md s.5-6) belong to no phase. | Put them in the **P8 events package** (H01-H09 with their rules), built in wave 2. |
| Q8 | 1836 natural growth comes out at +0.44% a year (design 0.6-1.1%); the frontier "4x by 1900" needs 2.2% a year, not 1.6 + 1. | Base death rate **30‰ instead of 32** (gives about +0.65%); accept 5x for the frontier or lower its immigration. |
| Q9 | The 54 Destiny goals, the pre-fork goals and the fork window (1851-1865) were invented in P6-paths. | Build with the provisional table; Raymond reviews the 9 archetype rows before P8. |
| Q10 | The 3 unclaimed states: keep the s.8 people (all 11 professions) or s.12's "Cottagers and Hands only"? | **Cottagers and Hands only**, so the frontier fills by migration. |
