# P5 part B spec: laws, Interests, unrest, revolution, diplomacy (`spec-p5-politics`)

> **Reconcile (specs/INDEX.md; overrides any line below):**
> - **R16 / R17** the s.1 integration-edit table is replaced by wave 0: `tick.js` politics slot, `initPolitics`, `POLITICS_COMMANDS` and every call site are pre-wired. Register hooks: `outMult`, `offerMult` (production), `priceCap` (clearing), `tariffFactor` (level = `unionLevel`, factor = `agreementFactor`, war = `warPoints`), `tariffMonth` (`diplo.tariffMonth`), `confAdd`, `confSpeed`, `noteFailure`, `lendOpen`, `premiumAdd`, `bondRefuse`, `investMult`, `hurdleAdd`, `privateInvest`, `lawWageFloor` (R23), `budgetAct`, `pushLaws`. Test-map tables `laws`, `interest_groups` come from wave 0 (professions: P4-labour's rows). Scenario keys go in `tools/scenario-keys/p5politics.js`.
> - **R8** `initLaws` and `enact` write the mirrors `nations.{econ, tariffLevel, standard, banking}` (as now) **and** `nations.{hours, combination, poorRelief, landTenure, immigration, education, pressFree, publicSpending, smoke, franchise, patents, movement, housing}` (step index, law-group order); `law-mirror` checks all of them. The s.4.3 "hook" fields read by P4 / Part A / P6 (`dues`, `cottagerOwn`, `enclose`, `cottagerMove`, `settle`, `arrivals`, `farePaid`, `schoolTarget`, `schoolCost`, `spendCap`, `moveCost`, `exitBan`, `exitFeeWeeks`, `housing`, `patents`, `minWageBasket`, `unionFloor`, `shift12/8`, `childWork`) are **not written**: consumers read the mirror and own the numbers. Fields this spec consumes itself stay in `lawFx`.
> - **R7** payments to households use `core/people.js`: campaign weeks and Press-bureau upkeep `hhPayIn(TREASURY, n, capital, c, {prof: 'professionals'})`; lockout mediation `hhPayIn(.., s, .., 'wages')`; seed loans `hhPayIn(.., {prof: 'cottagers'})`, repayments `hhPayOut(s, TREASURY, n, x, {prof: 'cottagers'})`; garrison `hhPayIn(.., 'heads')`. Strike / lockout wage moves call `people.wageShock(world, s, 1.05 | 1.10 | 0.95)` (R23).
> - **R5 / R6** inputs: `lit` = `people.literacy`; `ls / ls5` and `rw` = `people.lsRatio` (1 before P4-pop); `inc`, `heads`, `jobless`, `city`, `famine` from the façade (its stub replaces the s.3.3 stub column, so literacy defaults to 0.30, not 0.2).
> - **R9** all cards (L01-L11, H05, T03, agreement answers, petitions, revolution) are opened in the shared store with `openCard` (event ids from `events.json`); `politics.cards`, `nextCard`, `chooseCard` dropped; players answer with `event_choose`. Non-human nations take the default choice at once until P7 merges (as here). Cooldowns and triggers stay in this spec.
> - **R10** `politics.human` and `setHuman` dropped: human = `people.isHuman(world, n)` (`world.setup.player`).
> - **R12** Planned buy-out sets `b.ownerType = HOLDER.TREASURY` (P5-budget's field) instead of `b.stateOwned`; the `production.settle` edit is dropped (P5-budget routes by `ownerType`).
> - **R13** debt commission: the creditor's choice calls `HOOKS.startCommission(ctx, n, week + 520, m)` (P6-paths pays it); `diplo.commissions` keeps `{debtor, creditor, until}` for the −20 relations term only; the s.11 "debt commission" payment row is dropped.
> - **R15** `diplo.trade` / `tradePos` and the `traders` edit are replaced by `world.trade.book` (this package owns `core/trade/book.js` after wave 0): `book.ring[month][importer][exporter][g]` gold value; tariff-war and relation terms read it.
> - **R22** Part A inputs: `taxRate` = `fiscal.rate` x `fiscal.on` (consumption = mean of `fiscal.duty` over goods with duty > 0; income = upper band, P); `stampDuty` 0; `spendRatio` = Σ `flows.spendWeek` lines 0-7 ÷ Σ `fiscal.need` lines 0-7; `worksOn` = `fiscal.works`.
> - **R30** a budget-act campaign that succeeds calls `HOOKS.taxActPassed(ctx, n, tax)`.
> - **R25** with no techs table the tech gates are met (`gates.js`, wave 0), as s.4.1 says.

Status: spec for review (maths before code). Sources: `design/drafts/v2/politics.md` (P-), `tables/laws.md` (L-), `tables/interest_groups.md` (IG-, owns stances s.3 and leanings s.2), `tables/events.md` (E-), `tables/professions.md` s.6 (franchise and organisation per profession), `tables/map.md` s.4-5 (start laws, start clout rule). Rules from `ARCHITECTURE.md`, `core/{market,trade,finance}/CONTRACTS.md` apply (no DOM, no `Math.random`, `dmath.js`, dense loops, typed arrays, reasons on change only, ledger every week in tests). **P** = provisional (tune in build); **N** = new here (design gives no number). Part A (budget lines, taxes, bonds use, works programme) is a separate spec; this part reads its outputs (s.3.3). Internal names keep `clout` / `approval` until the global rename pass (UI shows Voice / Mood).

Units: money = the nation's own currency; time = weeks unless said; shares 0..1; clout shares sum to 1 per nation; approval −10..+10; unrest 0..100; relations −100..+100. `w` = weeks in the month that just ended (4 or 5, `MONTH_WEEKS`).

## 1. Files (builder creates and owns)

| File | Contents |
| --- | --- |
| `core/politics/CONTRACTS.md` | copy of s.2-s.13 as the code contract |
| `core/politics/consts.js` | group order `G = [millmasters, squires, exchange, leagues, grange, reform_clubs]` (= `interest_groups` row order), `LG` 17 law groups in `groupOrder`, step counts, `CLS` building classes, every number of this spec as a named constant |
| `core/politics/inputs.js` | `gather(ctx) -> pin` (s.3.2); stub fallback; `politics.fix` overrides |
| `core/politics/laws.js` | `initLaws`, `lawStep`, `lawOpen`, `enact`, `syncMirrors`, `applyFx` (s.4) |
| `core/politics/groups.js` | leanings, `computeClout`, wants (yearly), `computeApproval`, moods, defiant, leaders, temperament (s.5) |
| `core/politics/campaigns.js` | `odds` (pure), `runCampaigns`, windows, concessions, patronage, `budgetAct` (s.6) |
| `core/politics/unrest.js` | `updateUnrest`, `outMult` composition (s.7) |
| `core/politics/events.js` | trigger checks, cards, choice effects, cooldowns, timed mods (s.8) |
| `core/politics/revolution.js` | the L11 situation (s.9) |
| `core/politics/diplomacy.js` | relations, agreements, `agreementFactor`, `unionLevel`, tariff wars, embargo, defaults, `lendOpen`, orbits (s.10) |
| `core/politics/commands.js` | `COMMANDS` (s.12) |
| `core/politics/checks.js` | `PHASE5_CHECKS` additions (s.14) |
| `core/stages/politics.js` | `runPolitics(ctx)`, `initPolitics(world, tables, rng)` |
| `tests/p5-politics.test.js` | pure helpers: odds, clout example, unrest step, approval law term, agreement factor |
| `scenarios/p5_*.json` | s.15 |

Integration edits to existing files (one change, after P3 integration lands; each is 1-5 lines):

| File | Edit |
| --- | --- |
| `core/tick.js` | politics slot: `(ctx) => { runResearchStage?.(ctx); runPolitics(ctx); }` (P6 first); `createSim` calls `initPolitics` after `initFinance` (and when finance is off) |
| `core/commands/index.js` | spread `POLITICS_COMMANDS` |
| `core/production.js` `postSells` | `made *= politics.outMult[s*4 + cls(b)]`; offer `*= politics.offerMult[s*4 + cls(b)]` (goods not offered stay held: conserved) |
| `core/production.js` `settle` | building with `b.stateOwned` pays its excess to `TREASURY[n]`, covers from `TREASURY[n]` (not OWNERS) |
| `core/market/clearing.js` `updatePrice` | if `politics.priceCap` has a live record for (s, g): `price = min(price, cap × base)` |
| `core/trade/tariffs.js` `tariffRate` | `level = unionLevel(world, importer, exporter)` (outer tariff), `agreement = agreementFactor(world, importer, exporter)`, `+ warPoints(world, importer, exporter, g)` (s.10.3) |
| `core/trade/tariffs.js` `chargeTariff` | `diplo.tariffMonth[n] += amount` |
| `core/trade/traders.js` `dispatch` | `diplomacy.noteTrade(world, dstNation, srcNation, g, borderValue × par[dstNation])` (gold value; skip regions) |
| `core/finance/banks.js` | confidence target `+= politics.confAdd[n]` (above the floor 20); confidence step × `politics.confSpeed[n]`; `fail()` calls `politics.noteFailure(world, n, cutShare)`; new helper `confShock(world, n, d)`; foreign-loan check adds `lendOpen(world, m, n)` |
| `core/finance/bonds.js` | `premiumOf` adds `politics.premiumAdd[n]`; `issue`: home banks skip while `week < politics.bondRefuseUntil[n]`; foreign buyers need `lendOpen(world, m, n)` |
| `core/finance/investment.js` | `plan`: owners' monthly commit cap × `politics.investMult[n]`; skip private starts when `lawFx.privateInvest[n] = 0`; hurdle `+ lawFx.hurdleAdd[n]`; `foreignOk(m, n)` also needs `lendOpen` and `diplo.agree[m,n] ≥ 2` for owners' pools abroad (capital s.4) |
| `tools/make-test-maps.js` | copy `laws`, `interest_groups`, `professions` JSON into `maps/testmodel/` (test maps need them); nations rows may carry `laws` |
| `tools/scenario.js` | change-block keys and paths s.15.0 |

## 2. World state (plain data, saved; `world.politics`, `world.diplo`)

nN nations, nS states, nP professions (table order), nL = 60 law steps (`laws` row order), 6 groups, 17 law groups. Created by `initPolitics`.

| Field | Shape | Meaning |
| --- | --- | --- |
| `politics.law` | U8 nN×17 | step index in force (0-based, `order − 1`) |
| `politics.since` | I32 nN×17 | week the step came in force (start: 0) |
| `politics.lockUntil` | I32 nN×17 | no campaign or decree on the group before this week |
| `politics.window` | I32 nN×17 | window of opportunity open until this week |
| `politics.clout` | F64 nN×6 | share of power |
| `politics.weightS` | F64 nS×6 | political weight located in state s (local share for unrest, petitions) |
| `politics.approval` | F64 nN×6 | −10..+10 |
| `politics.parts` | F64 nN×6×9 | approval parts in order `law, custom, tax, budget, works, cond, phase, memory, orbit` (UI reasons) |
| `politics.mood` | I8 nN×6 | −2 defiant, −1 angry, 0 content, +1 pleased |
| `politics.lean` | F64 nN×nP×6 | current leaning (percent points, rows sum 100) |
| `politics.calc` | I8 nN×6×nL | calculated-want stance; 127 = use table |
| `politics.demand` | I16 nN×6 | top-demand law step (row index), −1 none; `demandSince` I32 nN×6 |
| `politics.leader` | U8 nN×6 | leader type 0/1 (IG s.6 rows in order) |
| `politics.retire` | I32 nN×6 | week the leader retires |
| `politics.lead` | I8 nN | group with most clout now; `leadSince` I32 nN |
| `politics.ruling` | I8 nN | governing group (lead held 104 weeks); `rulingSince` I32 nN |
| `politics.temper` | I8 nN | `ruling × 2 + leader[ruling]` (12 temperaments, IG s.6 row order) |
| `politics.unrest`, `unrestTarget` | F64 nS | 0..100 |
| `politics.outMult`, `offerMult` | F64 nS×4 | by class `CLS = {farm 0, mine 1, works 2, other 3}` (buildings `group`: Land -> farm, Mines -> mine, Works -> works, else other; test model: farm, plantation -> farm; mill, ironworks -> works; rest other) |
| `politics.investMult`, `confAdd`, `confSpeed`, `premiumAdd`, `farmTaxMult`, `researchMult`, `campaignCostMult` | F64 nN | mood and law outputs read by other phases (default 1 / 0) |
| `politics.stateTaxMult` | F64 nS | Part A tax collection multiplier (default 1) |
| `politics.bondRefuseUntil` | I32 nN | Run on the treasury |
| `politics.campaign` | Array(nN) of `null \| { lg, target, progress, start, paidWeeks, unpaid, half, conceded: [g], patron: [g], hist }`; `lg` = law-group index or `'tax:<id>'` (budget act) |
| `politics.promises` | [] `{ nation, group, lg, step, made, by }` |
| `politics.memory` | [] `{ nation, group, value, until, code }` approval grievance (−) or favour (+), flat until `until` |
| `politics.stanceMods` | [] `{ nation, group, step (laws row), add, until, code }` (bank-failure grievances, phase stance shifts) |
| `politics.orgMods` | [] `{ nation, prof (-1 all), add, since, decay (bool), until, code }` |
| `politics.mods` | [] `{ nation, state (-1 all), field, cls (-1 all), mult \| add, until, code }` timed effects of events |
| `politics.unrestAdds` | [] `{ state, add, until, code }` (target adds) |
| `politics.priceCap` | [] `{ state, good, cap, until }` |
| `politics.cards` | [] `{ id, code, nation, state, week, deadline, choices, data }`; `nextCard` I32 |
| `politics.cool` | [] `{ code, nation, state (-1 nation-wide), until }` |
| `politics.rev` | I8 nN (consecutive month ends in condition); `revCool` I32 nN |
| `politics.strikes` | [] `{ state, until, code }` |
| `politics.grainRing` | F64 nS×60 (month-end grain price; start = base); `grainYear` F64 nN×4 (yearly mean, newest first); `rwYear` F64 nN×nP×4 (real-wage index, yearly) |
| `politics.prevPhase`, `phaseEnd`, `prevPanic`, `prevCard`, `prevCrisisWeek` | I8/I32 nN (edge detection of P3 state) |
| `politics.human` | U8 nN (1 = player nation: gets cards; 0 = rule decides at once) |
| `politics.fix` | `null` or `{ clout, approval, jobless, unrest, heads, income }` typed arrays, NaN = computed (scenario / test only) |
| `nations.pressFree` | U8 nN (Free press in force; read by P6) |
| `diplo.rel`, `relTarget` | F64 nN×nN (symmetric; diagonal 0) |
| `diplo.agree` | U8 nN×nN symmetric: 0 none, 1 commercial treaty, 2 trade pact, 3 customs union; `diplo.pact` U8 nN×nN = (agree > 0) (P6 reads it) |
| `diplo.ally` | U8 nN×nN: 1 guarantee (row guarantees col), 2 alliance (symmetric) |
| `diplo.union` | I8 nN: customs-union leader index, −1 none |
| `diplo.trade` | F64 12×nN×nN×nG ring: gold value imported by row from col, by month; `tradePos` I8 |
| `diplo.tariffMonth` | F64 nN (tariff income this month; zeroed at month end) |
| `diplo.wars` | [] `{ a (raised first), b, good, since, rounds, lastMove }`; `diplo.warPts` [] `{ importer, exporter, good }` |
| `diplo.memory` | [] `{ a, b, value, start, fade (weeks), code }` one-off relation shocks, linear fade to 0 |
| `diplo.commissions` | [] `{ debtor, creditor, until }` |
| `diplo.sway` | F64 nN×nN (sway of row over col, report) |
| `diplo.hegemon` | I8 (−1 none) |

## 3. Order of calls

### 3.1 Commands (week start, `COMMAND_HANDLERS`)
They set orders only (s.12). Payments they imply are queued and paid by the stage at the next month end.

### 3.2 Stage 9 politics, `date.monthEnd` only, after P6 research and after Part A's monthly budget step, nations in index order

1. `inputs.gather` -> `pin` (s.3.2 table).
2. `diplomacy.monthEnd`: close the trade month; hegemon; relation targets and step; agreement lapse; AI answers; tariff-war AI moves; commissions pay; sway.
3. `laws.syncMirrors`: `law[n, econ/tariff/standard/banking]` = `nations.econ/tariffLevel/standard/banking` (those P1-P3 fields stay the source of truth).
4. `groups.computeClout`.
5. If `date.month === 11` (year end): `groups.yearly` (leanings drift, calculated wants, leader retirements, `grainYear`, `rwYear`).
6. Edge detection of P3 state (panic entry, continent crisis, new crisis card, new defaults) -> windows, memories (s.5.7, s.6.3, s.10.5); `groups.computeApproval`; moods; mood outputs (`investMult`, `confAdd`, ...); defiant actions; top demands.
7. `groups.temperament`.
8. `unrest.updateUnrest`.
9. `events.run`: card defaults (deadline passed), triggers, AI choices, queued payments.
10. `revolution.update`.
11. `campaigns.run` (w weekly draws; payments; enactment; promises).
12. `laws.applyFx`; `unrest.composeOut` (`outMult`, `offerMult`); expire timed records (`until <= week`).

### 3.3 Inputs (`inputs.gather`)

| `pin` field | Shape | From P4 (names mapped at integration) | Stub (P4 absent) |
| --- | --- | --- | --- |
| `heads` | S×P | people by profession | `households.pop[s] × share1836[p]` |
| `inc` | S×P | income per head per week (owners: dividends ÷ heads) | `wageWeek[s] × wageMultiplier[p]`; Proprietors 30×, Gentry 20× `wageWeek[s]` (P) |
| `wFarm` | S | Farmhand wage per week | `wageWeek[s]` |
| `lit` | S×P | literacy | nations row `literacy` ?? 0.2 |
| `city` | S | city share | 0 |
| `jobless` | S | jobless ÷ workforce | 0 |
| `ls`, `ls5` | S×P | living standard, 5-year expectation (labour s.7) | 1, 1 |
| `rw` | S×P | real-wage index | 1 |
| `yeoman` | S | share of Cottagers owning farm levels | 0 |
| `savings` | S×P | deposits held | `inc × 4` |
| `famine`, `arable`, `deathRate` | S | famine flag, unused arable flag, deaths per 1000 | 0 |
| Part A | nN | `taxRate[tax]` (head, land, consumption, profit, income), `stampDuty`, `spendRatio` (lines ÷ need), `worksOn`, `charters` count this month | 0 / 1 |
| P3 | nN | `nations.outputYear`, `debt`, `revenueYear`, `banks.phase/panic/conf/failures`, `central.card/lent`, `continent.crisis.lastWeek`, `invest.profitRing` (nation) | as P3 |

`weekOutput[n] = nations.outputYear[n] / 52` (P3 report); if 0, `Σ_{s∈n,g} flows.made × price` of this week. `politics.fix` entries replace computed values where not NaN.

## 4. Laws

### 4.1 Start, step, gates, locks
- Start: nations row `laws` `{ group: lawId }` (P8); missing groups take the test-map default: econ/tariff/standard/banking from their P1-P3 fields, then Customary hours, Unions banned, Parish relief, Common land, Passports and quotas, Parish schools, Licensed press, Frugal treasury, Nuisance laws, Property franchise, Registry, Free movement, No housing rules. `since = 0`.
- A campaign or decree moves **one step** (target = current ± 1); Housing (lg 17) may target any step (L open point 2).
- `lawOpen(n, row)`: tech gates via P6 `gates.lawOpen` (no techs table -> tech gates met, N) and these Phase 5 conditions:

| Step | Condition |
| --- | --- |
| Planned economy | Leagues clout ≥ 0.40 |
| Wage boards / Central bank | previous step in force (automatic: one step at a time) |
| Unions recognised | Tolerated in force ≥ 260 weeks |
| Settlers' grants | `pin.arable` true in ≥ 1 state of n |
| Broad franchise | heads-weighted national literacy ≥ 0.30 |
| Assisted passage | n has a state with `harbour` |
| Gold standard (any campaign ending on a metal from Paper) | P3 reserve rule (vault + central metal ≥ notes ÷ 3); if it fails at progress 1 the campaign holds at 1 (no draw cost refund), alert `reserves-short` |

- Gate is needed to **start**; losing it later never repeals. After any change (campaign, decree, charter, regime fall): `lockUntil = week + 26`, `since = week`.

### 4.2 `enact(ctx, n, lg, step, how)`
Writes `law`; for lg 1-4 also writes the mirror: `nations.econ`; `nations.tariffLevel`; `currency.switchStandard(world, n, step)`; `nations.banking = step`, `central.on = (step === 3)`. Planned economy starts the buy-out (s.4.4). Estates -> Common land (or Settlers' grants from Estates) issues compensation (s.4.4). Lock, reason, alert, promise check (s.6.4).

### 4.3 Step effects (`applyFx` writes `world.lawFx.<field>` F64 nN unless said; **live** = consumed in Phase 5 by this spec or a listed hook; **hook** = field written now, read by the named phase)

| # | Group | Field: value per step (in step order) | Consumer |
| --- | --- | --- | --- |
| 1 | Economic system | `nations.econ` (rationing); `hurdleAdd` 0.02 / 0 / 0 / 0; `privateInvest` 1/1/1/0; `stateBuild` 0/0/1/1; `coops` 0/0/1/1 | live P1, live P3 hooks; P7, P4 |
| 2 | Tariff | `nations.tariffLevel` 0/1/2 | live P2 |
| 3 | Monetary standard | `nations.standard` (P3 par, premium −0.5 gold / +1.5 paper already in `premiumOf`) | live P3 |
| 4 | Banking | `nations.banking`, `central.on` (owners' share, ratios by P3) | live P3 |
| 5 | Working hours | `shift12` 1/0/0/0, `shift8` 0/0/1/1 (methods), `childWork` 1/0/0/0; `minWageBasket` 0/0/0/1.2; unrest × 1/1/1/0.9; Leagues organisation +0.1 at Factory acts and Wage boards | P6, P4; unrest/org live |
| 6 | Combination | organisation Hands/Operatives/Mechanics −0.2 / +0.15 / +0.3; strike rule (s.8); `unionFloor` 0/0/1; unrest × 1/1/0.7 | live; P4 |
| 7 | Poor relief | `reliefRate` (× Farmhand wage) 0 / 0.4 / 0.3 (take-up 0.6) / 0.6; jobless unrest × 1 / 0.8 / 0.7 / 0.4 | Part A + P4; live |
| 8 | Land tenure | `dues` 0.40/0.25/0/0; `cottagerOwn` 0/0/1/1; `enclose` 0/0.02/0/0 per year; `cottagerMove` 0.25/1/1/1; `settle` 0/0/0/0.02 per year; Bonded: Farmhands lean Squires +15 (from Grange) | P4; lean live |
| 9 | Immigration | `arrivals` 0.1/0.6/1.0/1.0; `farePaid` 0/0/0/1 | P4 |
| 10 | Education | `schoolTarget` 0.05/0.20/0.50/0.85; `schoolCost` 0/0.3/0.6/0.6 per schooled child a year | P4, Part A |
| 11 | Press | unrest × 0.6/1/1.2; organisation all −0.25/0/+0.15; `pressResearch` 0.5/1/1.5; `prestigeWeek` −0.01/0/0; censors' upkeep 0.0002 × weekOutput a week at Press bureau; `confSpeed` 0.75/1/1.25; `nations.pressFree` 0/0/1 | live (upkeep, unrest, org, confSpeed); P6 |
| 12 | Public spending | `spendCap` 1.00/1.25/1.50; `greatWorks` 0/0/1 | Part A; P8 |
| 13 | Factory smoke | works class output × 1.03/1/0.96 (in `outMult`); `smokeHarm` 1.5/1/0; abatement forbids listed methods after 104 weeks' grace | live; P4, P6 |
| 14 | Franchise | franchise weight column (s.5.2) | live |
| 15 | Patents | `patents` 0/1/2 | P6 |
| 16 | Movement | `moveCost` 4/2/1; `exitBan` 1/0/0; `exitFeeWeeks` 0/8/0; stacked with Bonded: cottager moves ≥ ×0.2 | P4 |
| 17 | Housing | `housing` 0..3 (tenement cost +25%, slum ×1.2/1.1, rent cap 1.2 × 5-yr, public tenements) | P4 |

Traditional order's charter decree per project is represented by `hurdleAdd` only (N).

### 4.4 Buy-out and land compensation (money)
- Planned economy: at enactment `buyTotal[n] = Σ book of private buildings of n` (`b.book ?? b.capacity`, not closed, not stateOwned). Each month end: buy buildings in dense order until this month's purchases reach `buyTotal × w / 520`; each bought: `pay(TREASURY n -> OWNERS n, b.book)`, `b.stateOwned = 1`. Treasury may go negative (Part A bonds cover). Stops when none left or the law leaves Planned.
- Land reform compensation (L open point 3, P): when P4 moves farm levels Gentry -> Cottagers it calls `politics.compensate(n, bookValue)`: P3 `bonds` record `{ holderType: 'owners', holder: n, face: bookValue, purpose: 'land_reform', kind: '20y' }`, no money moves; Squires stance on that step counts −1 instead of −2 for 5 years (stanceMod).

## 5. Interests

### 5.1 Leanings (`lean`, yearly; IG s.2 owns the base)
For nation n, profession p: start from the IG s.2 row (percent). Then, in this order:
1. Cottagers: Squires −10y, Grange +10y (`y` = heads-weighted `pin.yeoman`).
2. Farmhands under Bonded tenancy: Squires +15, Grange −15.
3. Drift (all wage professions; not Proprietors, Gentry): `D = rwYear[now] / rwYear[3 years ago] − 1` (0 until 3 years of history). `shift = min(20, 100 × |D|)` points (N: 1 point per 1%). D < 0: to Leagues (town professions: Servants, Hands, Operatives, Mechanics, Bookkeepers, Merchants, Professionals) or Grange (Cottagers, Farmhands). D > 0: to Reform Clubs (Merchants: Exchange) (N). The shift is taken from the other groups in proportion to their current points.
4. Proprietors: by asset value of n's owners' pool: Σ `b.book` of n's buildings by class: farm -> Squires, mine + works -> Millmasters, other (transport, town services, ports) -> Exchange, plus `banks.capital[n]` -> Exchange. No buildings: 60/30/10 Millmasters/Exchange/Squires (IG s.2).
5. Gentry: the IG s.2 row (5/85/10) (N: one owners' pool in P3, so only Proprietors split by assets).
6. Merchants: income term goes 100% to the Exchange; head term by the row ("large Merchants", N approximation).

### 5.2 Clout (`computeClout`, monthly)
For state s in n, profession p:
- `F_p` = franchise weight of the Franchise step, professions.md s.6 column (Crown / Property / Broad): Cottagers 0.1 (yeoman 0.5) / 0.5 / 1.0; Farmhands 0.05/0.15/1.0; Servants 0/0/0.7; Hands 0.05/0.2/1.0; Operatives 0.05/0.3/1.0; Mechanics 0.1/0.7/1.0; Bookkeepers 0.2/0.9/1.0; Merchants 0.4/1.0/1.0; Professionals 0.5/1.0/1.0; Proprietors 0.8/1.0/1.0; Gentry 1.0/1.0/1.0. Cottagers under Crown: `0.1 + 0.4y`.
- `spare_p,s = heads × max(0, inc − 0.6 × wFarm) ÷ wFarm` (income in Farmhand-wage units, map.md OP2 (b)); Cottagers × (1 + y) (yeoman income term doubles).
- `org_p,s = clamp(base_p + Σ orgMods + 0.4 × (lit − lit0) + 0.2 × (city − city0) − leaguesSlump, 0.25, 1.5)`; base_p = professions.md s.6 1836 column (0.6, 0.5, 0.5, 0.6, 0.8, 1.0, 0.9, 1.0, 1.1, 1.2, 1.3 in table order); `lit0`, `city0` = values at start (saved in `politics.base0`, F64 S×P and S); law mods from s.4.3; Hands +0.1 in states with a mine or port building; `leaguesSlump` = 0.05 per 5 points of national jobless above 10% (Hands, Operatives, Mechanics). Decaying orgMods (credit phases) × 0.9^(years since).
- `weight_p,s = (heads × F_p + 2.0 × spare_p,s) × org_p,s`.
- `weightS[s, g] = Σ_p weight_p,s × lean[n,p,g]/100` (Merchants rule 5.1.6 split); `clout[n, g] = Σ_s weightS ÷ Σ_s,g weightS`. Marginal: clout < 0.05 (cannot campaign, strike, be Defiant or block: weight 0 in opposition, s.6.1).

Worked example (test `clout`, one state, `wFarm = 1`, Property franchise, Unions tolerated, Licensed press, start values so lit/city terms 0, no buildings):

| Prof | heads | inc | F | spare | org | weight |
| --- | --- | --- | --- | --- | --- | --- |
| Farmhands | 600 | 1.00 | 0.15 | 240 | 0.50 | (90 + 480) × 0.5 = 285.0 |
| Hands | 300 | 1.15 | 0.20 | 165 | 0.75 | (60 + 330) × 0.75 = 292.5 |
| Gentry | 10 | 20 | 1.0 | 194 | 1.30 | (10 + 388) × 1.3 = 517.4 |
| Proprietors | 10 | 30 | 1.0 | 294 | 1.20 | (10 + 588) × 1.2 = 717.6 |

Clout (total 1812.5): Millmasters 25.99%, Squires 36.91%, Exchange 14.73%, Leagues 13.66%, Grange 7.12%, Reform 1.59% (marginal). Same people under Broad franchise (total 2247.5): 21.36 / 35.68 / 11.88 / 18.32 / 10.51 / 2.25%.

### 5.3 Effective stance (`stance(n, g, row)`, integer −2..+2 after clamp)
`stance = clamp(calc[n,g,row] (127 -> laws.stances) + leaderShift + Σ live stanceMods, −2, 2)`.
- Leader shifts: IG s.6 (+1 on the two named steps of the group's leader type; "Parish→Board schools +1" = Board schools +1).
- stanceMods: bank failure (s.5.7); credit phases: Depression -> Millmasters Protectionist +1, Exchange Frugal treasury +1 (while in phase); after any bank failure Exchange Central bank +1 for 520 weeks; Leagues and Reform Central bank +1, Grange Free banking +1 for 260 weeks.
- Calculated wants (yearly, IG s.4; a test whose input is absent counts false): each true test writes its "if true" stances into `calc`, false restores 127. Inputs: imports/exports and home use from `diplo.trade` 12 months and `flows`; grain net exporter = Σ grain exports > imports; farm debt per Cottager (P4/P3, absent = false); vacancies (P4); tech rank by `nations.tech` count in thirds; debt service ÷ revenue (Part A / P3); city death rate (`pin.deathRate`); freight share of farm-gate price (P2 route freight ÷ source price, grain). Tariff exception wants (Millmasters protect / free entry) go to `wants[]` for the AI and UI only (no approval effect).

### 5.4 Approval (`computeApproval`, monthly)
`A[n,g] = clamp(law + custom + tax + budget + works + cond + phase + memory + orbit, −10, 10)` (or `fix.approval`).

| Part | Formula |
| --- | --- |
| law | `clamp( (2 × Σ_{17 groups} stance(step in force)) ÷ 6, −6, +6)` (N scale: politics' "doubled" stances over 17 laws would pin ±10) |
| custom | `min(2, 0.25 × #laws in force ≥ 1040 weeks with stance > 0)` |
| tax | Σ over head, land, consumption, profit, income: `clamp(ts × rate ÷ 0.10, −2, 2)`; ts: Land Mill +1, Sq −2, Ex 0, Lg +1, Gr −1, Ref +1; Profit −2/0/−1/+1/0/+1; Income −1/−1/−2/+2/0/+1; Consumption 0/0/0/−1/−1/0; Head 0. Customs are left out (the Tariff law stance counts them). Stamp duty `d`: Squires, Leagues `+min(1, d/0.05)`; Exchange, Millmasters `−min(1, d/0.05)`. Charters before T-33: memory Exchange +1, Squires −1 per charter, 104 weeks |
| budget | `bs × clamp((spendRatio − 1) ÷ 0.25, −2, 2)`; bs Mill 0, Sq −1, Ex −1, Lg +1, Gr 0, Ref +0.5 (N) |
| works | while `worksOn` and slump (national jobless ≥ 0.055 or phase Depression): Lg +2, Gr +1, Sq −1 if land tax rate > 0. Always: Exchange `−min(3, max(0, (debt/outputYear − 0.5) ÷ 0.1))` |
| cond (N) | real wage: `clamp(20 × rwg, −3, +2)`, `rwg` = weight-weighted mean over the group's professions of `ls/ls5 − 1`; Leagues `−min(3, max(0, (jobless − 0.06) × 50))`; grain ratio `gr` = 12-month mean ÷ 60-month mean of `grainRing` (nation, heads-weighted): Squires −3 if gr < 0.7, +2 if gr > 1.3; Grange −2 if gr < 0.8; Leagues −2 if any state's bread trigger (s.7) is on; Millmasters: nation profit last 12 months (`invest.profitRing`) < 0.8 × the 12 before: −2, > 1.2 ×: +1 |
| phase | IG s.5.2 table for `banks.phase[n]`, full while in phase, fading linearly to 0 over 26 weeks after it ends; Panic Exchange −1 instead of −3 if `central.lent[n] > 0` during the panic; Overheating Grange −1 only if farm debt high |
| memory | Σ live `memory` records of (n, g) |
| orbit | Squires, Leagues, Grange −2 if any other nation's `sway` over n > 60 |

Moods: `+1` if A ≥ 4; `−1` if A ≤ −5; `−2` if A ≤ −8 and clout ≥ 0.15; else 0. Strength `str = min(1, clout ÷ 0.25)` (N).

### 5.5 Mood outputs (recomputed monthly; reset to 1/0 first)

| Group | Pleased | Angry (Defiant includes Angry) |
| --- | --- | --- |
| Millmasters | `investMult × (1 + 0.3 str)` | `investMult × (1 − 0.5 str)`; lockouts can trigger (s.8) |
| Squires | farm `outMult × (1 + 0.05 str)` | `farmTaxMult = 1 − 0.15 str` |
| Exchange | `confAdd += 5 str` | `confAdd −= 10 str`; `premiumAdd += 0.01 str` |
| Leagues | works + mine `outMult × (1 + 0.03 str)` | strike threshold 25 instead of 35 |
| Grange | farm `outMult × (1 + 0.04 str)` | farm `offerMult × (1 − 0.10 str)` (grain withheld, stays held) |
| Reform Clubs | `researchMult × (1 + 0.08 str)` | rising unrest gap × (1 + 0.2 str) |

Unrest also lowers confidence (P-s.4): `confAdd −= min(8, 0.1 × max(0, avgUnrest − 20))` (N), avgUnrest = heads-weighted national mean.

### 5.6 Defiant actions (IG s.7; on entering mood −2; once per 156 weeks per (n, g))

| Group | Action |
| --- | --- |
| Millmasters | Capital strike: `investMult = 0` for 26 weeks (mods) (moving cash to foreign bonds: later) |
| Squires | Boycott: `campaignCostMult = 1.5` until a concession to the Squires is made |
| Exchange | Run on the treasury: `bondRefuseUntil = week + 13`; `premiumAdd += 0.03` for 13 weeks |
| Leagues | General strike in every state of n with (Operatives + Hands) ≥ 15% of heads (L03 situation, s.8) |
| Grange | Farm march: unrest +20 (direct) in farm states (farm-class output ≥ half of state output) |
| Reform Clubs | Monster petition card: accept -> window on Press or Franchise (group's top demand among them) 52 weeks; refuse -> memory Reform −2, Leagues −1, 104 weeks. Both: unrest +10 direct in city states (`city ≥ 0.3`; stub: capital) |

### 5.7 Bank failures and crisis cards (read from P3)
`noteFailure(n, cut)`: every group with savings in n: memory `−min(3, cut ÷ 0.05)` for 260 weeks (IG s.5.2); unrestAdds +10 for 26 weeks in every state of n; stanceMods of s.5.3; window Banking 52 weeks. New P3 crisis card (`central.card[n]` ≠ `prevCard`): lend -> Exchange +1; bailout -> Exchange +2, Reform −2, Leagues −1; fail -> Exchange −3; suspend_gold -> Exchange −4, Grange +2; memories 104 weeks (N duration).

### 5.8 Leaders and temperament (IG s.6, P)
- Start: leader type drawn 50/50 (`politics` stream), `retire = week + 52 × (15 + int(11))`, then each draw at retirement: the type that fits gets 60%: Millmasters Ironmaster if its Tariff want is protection; Squires Improving Landlord if `gr > 1.0` else Old Squire; Exchange Company Promoter in Expansion/Overheating else Banker; Leagues Firebrand if Unions banned or jobless > 0.10 else Union Secretary; Grange Prairie Tribune if grain yearly means fell 3 years running else Thrift Farmer; Reform Pamphleteer unless Free press (Schoolman) (N rules).
- At init `ruling = lead`, `rulingSince = 0`. `lead` = argmax clout (ties: lower index). `ruling` changes when a new `lead` has held 104 weeks, or immediately on a regime fall; `temper` recomputed on ruling or leader change; alert `temperament` + reason. AI dial shifts are owned by P7 (`TEMPER`), keyed on `ruling` (P7 currently keys on lead change, see s.16). For human nations temperament only picks leader stance shifts and events, never dials.

## 6. Campaigns

### 6.1 Odds (`odds(world, n, lg, target)`, pure; shown on cards and used by P7)
- `st_g = stance(n,g,target) − stance(n,g,current)`.
- `x_g = clout_g × clamp(st_g / 2, −1, 1) × m_g`; `m_g = 1.25` if (st_g > 0 and Pleased) or (st_g < 0 and Angry), else 1; opponent with a live concession × 0.5; patronised opponent 0; marginal opponent 0.
- `S = clamp(Σ x_g, −1, 1)`.
- `W = (26 − 14 S) × (0.5 if window open or budget act) × (0.8 if lead group has st > 0 and is Pleased)` weeks.
- `p = clamp(0.70 + 0.25 S, 0.35, 0.95)` (+0.10, cap 0.97, with the lead-pleased boost).
- `q = S < −0.1 ? clamp(−(S + 0.1) × 0.45, 0, 0.30) : 0`; `+0.05` (cap 0.35) if an Angry opponent has clout > 0.25.
- step `a = 1 / (W × (p − 0.6 q))` -> expected weeks = W (12 at S = +1, 40 at S = −1). Reports: `weeksLeft = ceil((1 − progress) × W)`.

### 6.2 Running (`runCampaigns`, per nation with a campaign)
- Weekly cost `c = 0.012 × weekOutput[n] × campaignCostMult[n]` (P; no £5k-90k clamp).
- For each of the `k = min(w, week + 1 − start)` weeks of the month, in order: if `treasury[n] ≥ c`: `pay(TREASURY n -> HOUSEHOLDS capital, c)` (P4: Professionals of the capital), draw `r = rng('politics').next()`: `r < p` -> `progress += a` (hist 'a'); `r < p + q` -> `progress = max(0, progress − 0.6a)` ('b'); else 's'. Else `unpaid += 1`, hist 'u', no draw. `progress ≥ 1` -> `enact` (gates rechecked; Gold reserve rule s.4.1), campaign cleared.
- Odds recomputed once a month (clout, approval of this month). Cancel: command; spent money is gone.

### 6.3 Windows (52 weeks, halve W)
panic entry (`banks.panic` 0 -> 1) -> Banking, Monetary standard; continent crisis (`continent.crisis.lastWeek` changed) -> Banking, Monetary for every nation; bank failure -> Banking; bread riot -> Poor relief, Tariff; general strike -> Combination, Working hours; famine (`pin.famine`) -> Poor relief, Movement; events that say "at half time" (s.8) -> their group.

### 6.4 Concessions, patronage, budget acts
- `concede { group, lg, step }` during a campaign, once per campaign: that group's opposition × 0.5 now; promise `{ by: week + 520 }` (N). Kept when the step is in force; broken if `by` passes, or a campaign moves lg away from `step`: memory −4 for 260 weeks. Lifts a Squires boycott if group = Squires.
- `patronage { group }`: queued payment `10 × c`, `TREASURY -> OWNERS n` (N payee: notables); group's opposition 0 for this campaign; memory Reform −2 for 104 weeks; under Free press unrestAdds +2 in every state for 26 weeks.
- `budgetAct(n, tax)` (Part A calls it the first time a tax is switched on): `opp = Σ clout of groups with tax stance < 0`. If `opp ≤ 0.5`: passes at once. Else a campaign `lg = 'tax:<id>'`, target = on, stances = the s.5.4 tax stances, W halved; it takes the one campaign slot; on success Part A starts the 60% -> 100% ramp.

## 7. Unrest (per state, monthly)

`T_s = clamp( (Wg + J + B + A + S_adds) × lawMult, 0, 100 )`, `U_s += (T_s − U_s) × (1 − 0.8^w)` (exactly a fifth of the gap per week for w weeks; rising gap × (1 + 0.2 str_Reform) while Reform is Angry, capped at the full gap).

| Term | Formula |
| --- | --- |
| Wg real-wage pressure | `150 × Σ_p heads × max(0, 1 − ls/ls5) ÷ Σ_p heads` (10% shortfall -> +15) |
| J joblessness | `max(0, 100 × jobless − 5) × reliefMult` (1 / 0.8 / 0.7 / 0.4) |
| B bread | +20 if grain price now > 1.4 × mean of `grainRing[s]` (60 months; fewer at start) |
| A angry groups | `Σ_{g Angry} 20 × weightS[s,g] ÷ Σ_g weightS[s,g]` (N 20) |
| S_adds | Σ live `unrestAdds` of s (bank failure +10, patronage +2, ...) |
| lawMult | Press 0.6 / 1 / 1.2 × Combination recognised 0.7 × Wage boards 0.9 |

Direct changes from events ("unrest −10 now") add to `U_s` and clamp 0..100. Output: `outMult[s, all] × (1 − 0.004 U_s)`. `composeOut`: `outMult[s,c] = (1 − 0.004 U_s) × smoke (works) × mood factors × Π live mods`; strikes set works and mine classes to 0 in the state.

Worked (state of t5_a, jobless 0.15, Parish relief, no other term): T = 10 × 0.8 = 8.0. U after month 1 (4 weeks) = 8 × 0.5904 = 4.723; month 2 = 6.660; month 3 (5 weeks) = 7.560 (= 8 × (1 − 0.8^13)). Under Press bureau T = 4.8, month 3 = 4.536.

## 8. Events, petitions, cards (Phase 5 set)
Rules (E s.1): trigger = condition at 2 consecutive month ends unless said; cooldown 104 weeks per state (nation-wide 156); a human nation gets a card with deadline `week + 4`, default = first choice at the first month end after it; AI nations take the first choice at once (P7 replaces). Effects apply at the month end after the choice. Durations count from that month end; outputs change at month ends.

| Code | Trigger | Choices (first = default) |
| --- | --- | --- |
| L01 Strike | U ≥ 35 (25 with Leagues Angry), state has works or mines, `rw` of Hands+Operatives+Mechanics below its value 3 months ago. Unions banned: no card, riot: U += 10. Recognised: fires only if `rng < 0.5`, then settles itself: P4 wage +5% | A wait: works + mines output 0 for `4 + int(9)` weeks; B concede: P4 wage +10% in state, memory Leagues +2 for 104; C break: memory Leagues −3 for 104, U += 15, orgMod Leagues professions −0.1 for 104 |
| L02 Lockout | Millmasters Angry and nation works profit down 2 quarters running (3-month sums) | A masters: P4 wage −5% in state, U += 5; B mediate: `TREASURY -> HOUSEHOLDS s` 0.025 × state works wage bill a week for 13 weeks; C men: memory Millmasters −3 for 104, `investMult × 0.8` for 52 |
| H05 Bread riot | bread trigger (s.7) and U ≥ 30 (city state when P4 gives `city`) | A disperse: U −= 10, memory Leagues and Grange −3 for 52; B ceiling: `priceCap { s, grain, 1.25, 26 weeks }`; C relief grain: P2 `override guarantee { state, good: grain, weeks: 13 }`. Any choice opens windows Poor relief and Tariff |
| L06 Rural rising | (Grange or Squires Angry) and `grainYear` fell 3 years running | A militia: U −= 15 in farm states, memory Grange −3 for 104; B moratorium: P3 loans to farm-class buildings of n `paused` 104 weeks (no interest, no principal), memory Exchange −3 for 104; C seed loans: `TREASURY -> HOUSEHOLDS s` 2 weeks of Cottager income per farm state, repaid `HOUSEHOLDS -> TREASURY` in 156 equal weekly parts (capped by cash, rest forgiven), farm `outMult × 1.05` for 52 |
| L03 General strike (situation) | ≥ 3 states striking and Leagues clout ≥ 0.25, or Leagues Defiant | A hold out: all classes × 0.9 in n until < 3 states strike; B half-time: windows Combination and Working hours, and if no campaign runs start one step up on Combination (else Working hours); C decree: strikes end, Press one step toward Press bureau now (lock), memory Reform −5 for 104 |
| L07 Reform petition | a group with clout ≥ 0.15 has the same top demand ≥ 104 weeks and its weight-weighted unrest ≥ 25 | A shelve: memory group −2 for 52; B promise: start the campaign (if the slot is free, else a promise `by week + 260`), memory group +3 for 52; C decree (not Economic system, Monetary, Banking, Franchise; gates met): step now, the opponent with the lowest st gets memory −6 for 104 |
| L10 Breaking away | U ≥ 80 in a non-capital state at 2 month ends | A garrison: U −= 20, `TREASURY -> HOUSEHOLDS s` 13 × campaign weekly cost c; B concessions: `stateTaxMult[s] = 0.5` for 260; C vote: alert `secession-vote` (state transfer deferred, s.16) |

Top demand (`demand[n,g]`): over every law group, steps current ± 1 (Housing: all), gates met: the step with the largest `stance − stance(current)` > 0; ties lower `groupOrder`. Leagues: jobless ≥ 0.08 -> Poor relief up first; Wage boards only while jobless < 0.08 (P-s.1).

## 9. Revolution (L11 situation)
- Condition at a month end: `angry = Σ clout of Angry groups > 0.5` and heads-weighted national unrest ≥ 60. `rev[n] += 1` if true, else `rev[n] = 0`. Alert `revolution-brewing` at 3. Fires at `rev = 6` (6 consecutive month ends, about 26 weeks), unless `week < revCool[n]`. Then `rev = 0`, `revCool = week + 156`.
- Rebels = the Angry groups. Choices (human card; AI: crush if ruling = Squires, else concede, P):
  - A concede a charter: up to 3 steps, taken from the rebels' IG s.7 charter lists in order of rebel clout, one step each in the listed direction, skipping groups at their end or gated (Planned never), each enacted now and locked.
  - B crush: `banks.confShock(world, n, −25)` once (P3 helper: `conf = max(floor, conf − 25)`, floor 20 only outside Panic), `prestige −20` (P6 hook), `lawFx.emigMult = 2` for 104 weeks (P4), memory −6 on every rebel for 520 weeks, U −= 20 in every state.
  - C regime falls: in every law group where the rebels' clout-weighted stance favourite (Σ_rebels clout × stance per step, max) differs from the step in force, move one step toward it, all at once, locked; `ruling` = the rebel with most clout, new leader drawn; alert `regime-fall` (national path choice: P6 hook).
- No single week can fire it: approval and clout are monthly, unrest moves 59-67% of the gap a month, and 6 month ends are needed.

## 10. Diplomacy

### 10.1 Relations (monthly, every pair a < b, kept symmetric)
`rel += (relTarget − rel) × (1 − 0.99^w)`, then clamp −100..100. `relTarget = clamp(Σ, −100, 100)` of:

| Term | Value |
| --- | --- |
| trade | `min(20, 50 × (shareAB + shareBA) / 2)`, share = 12-month gold value traded with the other ÷ own total foreign trade (+1 per 2%) |
| agreement | treaty +10, pact +15, union +25; guarantee +25; alliance +30 (highest of agree, plus ally) |
| shared border | −10 if any land leg joins their states |
| tariff war | −20 while a war record exists between them |
| embargo | −35 while either has a live P2 EMBARGO override on the other |
| hegemon | +10 if both ≠ hegemon (output > 1.5 × the next, or > 20% of the continent's `outputYear`) |
| capital controls | −10 while either has `credit.controls` on and the other's banks hold its loans or bonds |
| debt commission | −20 while running |
| memory | Σ `diplo.memory` (value × (1 − age ÷ fade)): default on their loans −30 over 520 (N fade); forgive +20 over 260; tariff-war round −10 over 104; cancelled agreement −10 over 104; claims −25 over 260 (later phase creates claims) |

### 10.2 Agreements
- `proposeAgreement { to, kind: treaty | pact | union | guarantee | alliance }`: needs rel ≥ 20 / 40 / 60 (union also: Monetary standards equal or adjacent in step order, joins the other's union or makes one led by the larger `outputYear`); count of trade agreements < 3 + floor(known Administration-strand techs ÷ 3) for both (N). Guarantee and alliance: rel ≥ 40 / 60 (N), effect only on relations and embargo (members cannot embargo each other: P2 override refused).
- Answer: human target -> card; AI -> accept iff threshold met and `Σ_g clout_g × (stance_g(Free trade) − stance_g(own tariff step)) ≥ 0` (N; P7 replaces with its score).
- Lapse: AI cancels when rel < threshold − 15; human gets alert `agreement-strained`. Cancel command: either side; memory −10.
- `diplo.pact[a,b] = agree > 0` for P6.

### 10.3 Tariff hook (`tariffRate`)
- `agreementFactor(importer, exporter)`: 1 none, 0.7 treaty, 0.4 pact, 0 same union; GOLD (overseas) 1.
- `unionLevel`: importer in a union and exporter outside it: use the leader's `tariffLevel` (importer's own exceptions kept, N).
- `warPoints`: +0.25 (PROTECT_POINTS) if a `warPts` record (importer, exporter, good).
- rate = `(TARIFF_LEVELS[level] + protect + warPoints) × agreementFactor`. Example: t5_a Moderate, pact with t5_b: grain from t5_b pays 0.10 × 0.4 = 0.04 of border value.

### 10.4 Tariff wars and embargoes
- Start: a nation a raises `tariffLevel` or adds PROTECT on good g, and b's 12-month exports to a of the affected goods > 10% of b's total exports: record war `{a, b}`; alert both; card for a human b (retaliate / accept / offer treaty).
- AI b with rel < 0 retaliates once per 13 weeks: `warPts { importer: b, exporter: a, good: b's largest import from a }`; each round memory −10; AI a answers the same way. `truce {with}`: accepted by AI when rel ≥ −40; removes both sides' warPts and the war.
- AI embargo: only below rel −40 and through P2 `override embargo` (P7 decides; P5 checks alliance refusal).

### 10.5 Loans, defaults, lending limits
- `lendOpen(world, m, n)` (banks of m may lend to borrowers in n, buy n's bonds; owners of m invest in n): `rel[m,n] ≥ −25` (N), no live embargo either way, plus P3's own rules (T-43 / T-39, `foreignLimit[m]` 0-40% default 20%, no capital controls at either end, full-default 15-year ban). Owners' pools abroad also need `agree[m,n] ≥ 2` (capital s.4).
- On a P3 default by n (`credit.defaults` new record), every creditor nation m holding n's bonds or loans: memory −30 over 520; human creditor gets a card, AI the default: forgive (memory +20 over 260, creditor Exchange memory −3 for 104, P3 write-off as already booked), reschedule (P3 bonds hook: term × 2, coupon × 0.5 on m's holdings), debt commission (record until `week + 520`; relations −20 while running; each month end `payAcross TREASURY n -> holders of n's bonds in m` = 0.5 × `tariffMonth[n]` as P3 REDEEM of those bonds pro rata; ends early when m's holdings reach 0; debtor's Squires, Leagues, Grange memory −2 while running), land for debt (deferred, s.16). AI creditor default choice: commission if Exchange rules m, else reschedule (N).
- Capital controls (P3 decree): relations term above.

### 10.6 Orbits (report + two effects)
`sway[m,n] = 100 × (share of n's imports from m × 1 + share of n's government debt held in m × 1.5 + share of n's building book owned by m's pools × 1) + 20 if m leads n's customs union`, capped 100. ≥ 40: n will not start a tariff war on m (AI); > 60: orbit approval −2 (s.5.4). Counter-pacts and claims: P7 / later.

## 11. Money: every payment (no other money moves; no goods moved by politics)

| When | Payer -> payee | Amount | Call |
| --- | --- | --- | --- |
| campaign week (paid) | TREASURY n -> HOUSEHOLDS capital | `c = 0.012 × weekOutput × campaignCostMult` | `pay` |
| Press bureau upkeep, per week | TREASURY n -> HOUSEHOLDS capital | `0.0002 × weekOutput` | `pay` |
| patronage | TREASURY n -> OWNERS n | `10 × c` | `pay` |
| Planned buy-out | TREASURY n -> OWNERS n | `b.book` per building bought | `pay` |
| state-owned building settle | (R12: P5-budget routes TREASURY-owned buildings) | — | — |
| lockout mediate | TREASURY n -> HOUSEHOLDS s | 0.025 × works wages in s a week, 13 weeks | `pay` |
| seed loans / repayment | TREASURY n -> HOUSEHOLDS s; back weekly ÷ 156 | 2 weeks of Cottager income | `pay` (repay capped by cash) |
| garrison | TREASURY n -> HOUSEHOLDS s | `13 × c` once | `pay` |
| bread riot C | via P2 guarantee (TREASURY -> TRADER, P2 table) | P2 rule | P2 |
| debt commission | (R13: paid by P6-paths `losses.commission`, not here) | — | — |
| land compensation | none (bond claim to OWNERS n) | book value | P3 bond record |

Weekly amounts are paid in the monthly run, one week at a time in week order. Treasury may go negative except for campaign weeks (unpaid weeks stall).

## 12. Commands (`core/politics/commands.js`; reject -> alert `command-rejected`)

| kind | args | Rejects |
| --- | --- | --- |
| `startCampaign` | `{ lawGroup, step }` (ids) | `busy`, `locked`, `not_adjacent`, `gate`, `marginal_none` (no non-marginal supporter) |
| `cancelCampaign` | `{}` | `none` |
| `concede` | `{ group, lawGroup, step }` | `no_campaign`, `used`, `not_opponent` |
| `patronage` | `{ group }` | `no_campaign`, `not_opponent` |
| `decree` | `{ lawGroup, step }` (only from an L03 C / L07 C card) | `no_card` |
| `chooseCard` | `{ id, choice }` | `unknown_card`, `bad_choice` |
| `proposeAgreement` / `cancelAgreement` | `{ to, kind }` | `relations`, `limit`, `standard`, `exists` |
| `answerAgreement` | `{ id, accept }` | `unknown` |
| `retaliate` / `truce` | `{ with, good? }` | `no_war` |
| `setHuman` | `{ on }` | — |
| `set_law` (scenario / debug) | `{ lawGroup, step }` | enacts at once, no campaign, no lock (scenario tool's `laws` key) |

## 13. Reason records and alerts (codes; on change only)

| Module | When | Record |
| --- | --- | --- |
| campaigns | enact | `kind 'law'`, actor `{nation}`, act `'enact'`, target `{type:'law', id: lawId}`, because `support`, `weeks`, `window`, `cost` |
| campaigns | stall starts / ends (unpaid) | act `'stall'` / `'resume'`, amount c |
| groups | mood changes | `kind 'politics'`, actor `{type:'group', id: groupId, nation}`, act `'pleased'/'content'/'angry'/'defiant'`, amount approval, because the 3 largest parts |
| groups | lead / ruling / leader changes | act `'lead'` / `'ruling'` / `'leader'`, target group, because `clout` |
| groups | calculated want flips | act `'want'`, target law step, because the test value |
| unrest | U crosses 35 / 60 / 80 (either way) | `kind 'unrest'`, actor `{type:'state'}`, act `'rise'/'fall'`, amount U, because the 3 largest terms |
| events | fires / chosen | `kind 'event'`, act code (`'L01'` ...), then act `'choice'` amount choice index |
| revolution | 3 / fire / outcome | act `'brewing'` / `'revolution'` / `'charter'` / `'crushed'` / `'regime_fall'` |
| diplomacy | agreement sign / cancel / lapse; war start / round / truce; commission start / end; `lendOpen` pair flips | `kind 'diplo'`, actor nation, target `{type:'nation'}`, act code, because `relations`, `trade_share` |

Alerts: `law-enacted`, `campaign-stalled`, `group-angry`, `defiant`, `strike`, `general-strike`, `bread-riot`, `revolution-brewing`, `revolution`, `regime-fall`, `temperament`, `agreement`, `agreement-strained`, `tariff-war`, `reserves-short`, `secession-vote`, `card` (human cards).

## 14. Ledger checks (`PHASE5_CHECKS` = `PHASE3_CHECKS` +)

| id | holds |
| --- | --- |
| money (existing) | politics payments are ordinary `pay`/`payAcross`: P3 money checks unchanged |
| `law-mirror` | `law[n,0..3]` = econ, tariffLevel, standard, banking after the stage |
| `clout-sum` | per nation Σ clout = 1 ± 1e-9, each ≥ 0 |
| `ranges` | approval −10..10, unrest 0..100, rel −100..100 and symmetric, outMult / offerMult ≥ 0 and ≤ 1.2 |
| `one-campaign` | at most one campaign per nation; progress 0..1 |

## 15. Scenario checks (one year, one seed, `PHASE5_CHECKS`)

### 15.0 Scenario tool additions
Change-block keys: `laws { <nation>: { <lawGroup>: <step id> } }` (through `set_law`), `politics { fix: { clout: {<nation>: [6]}, approval: {...}, jobless: {<state>: x}, unrest: {<state>: x}, bread: {<state>: 0|1}, heads / income: {<state>: {<prof>: x}} }, window: { <nation>: [<lawGroup>] } (open 52 weeks), human: [nations] }`, `diplo { rel: { "<a>|<b>": x } }`. Paths: `politics.<field>[<nation>][<group>]`, `politics.law[<nation>][<lawGroup>]`, `politics.unrest[<state>]`, `politics.campaign.progress[<nation>]`, `diplo.rel[<a>][<b>]`, `diplo.relTarget[...]`, `diplo.agree[...]`, `diplo.lendOpen[<m>][<n>]` (pseudo), `tariff.rate[<importer>][<exporter>][<good>]` (pseudo, `tariffRate`), `reasons.law`, `alerts.revolution`.

Month ends of the year: weeks 3, 7, 12, 16, 20, 25, 29, 33, 38, 42, 46, 51.

| File | Set-up | Expect (exact numbers from this spec) |
| --- | --- | --- |
| `p5_clout.json` | test5, t5_a fixed people (`fix.heads/income` = s.5.2 example on t5_a0, other states of t5_a 0 heads), Property franchise, Unions tolerated, Licensed press; at week 20 `laws` Franchise -> Broad | `politics.clout[t5_a][squires] at week 3` = 0.36913 ± 1e-4; millmasters 0.25989; leagues 0.13655; reform_clubs 0.01593 (marginal); `at week 25`: leagues 0.18320, squires 0.35675; `clout-sum` holds |
| `p5_campaign.json` | t5_a Free trade; `fix.clout` t5_a = [0.2, 0.3, 0.1, 0.2, 0.1, 0.1], `fix.approval` all 0; week 0 `startCampaign { tariff, moderate_10 }` | odds: S = 0.5, W = 19, p = 0.825, q = 0, a = 0.0637959 -> 16 successes needed; `nations.tariffLevel[t5_a] == 0 at week 12` (≤ 13 draws); `== 1 by week 33`; treasury falls by exactly Σ paid weeks × c (money ledger); a second campaign on Tariff before enact week + 26 is rejected `locked` |
| `p5_window.json` | as p5_campaign plus `politics.window { t5_a: [tariff] }` at start | W = 9.5, a = 0.1275917 -> 8 successes: enacted by week 16 |
| `p5_unrest.json` | test5, `fix.jobless` 0.15 and `fix.bread` 0 on every state; t5_a Parish relief, Licensed press; t5_b Parish relief, Press bureau; no angry groups (`fix.approval` 0) | `politics.unrestTarget[t5_a0] == 8 always`; `politics.unrest[t5_a0] at week 3` = 4.7232; `at week 12` = 7.5602; `[t5_b4] at week 12` = 4.5361; `politics.outMult[state=t5_a0][2] at week 12` = 1 − 0.004 × 7.5602 = 0.96976 (works class, used from week 13) |
| `p5_revolution.json` | t5_a `fix.approval` = −6 for squires, leagues, grange; `fix.clout` [0.1, 0.3, 0.1, 0.2, 0.1, 0.2] (angry 0.6); `fix.unrest` 65 all t5_a states; `human` []; variant B: at week 14 Leagues approval −4 | A: `alerts.revolution-brewing == 1 at week 12`; `alerts.revolution == 0 at week 20`, `== 1 at week 25`; ruling = Squires (most clout) so the AI crushes: reason act `crushed` amount −25 at week 25 (the conf drop inside the stage, floor kept). B: angry = 0.4 from week 16 -> `alerts.revolution == 0 at end`, `politics.rev[t5_a] == 0 at week 16` |
| `p5_treaty.json` | test5, `diplo.rel` t5_a\|t5_b = 45, t5_a Moderate; week 0 t5_a `proposeAgreement { to: t5_b, kind: pact }` | `diplo.agree[t5_a][t5_b] == 2 at week 0`; `tariff.rate[t5_a][t5_b][grain] == 0.04`; `diplo.rel[t5_a][t5_b] at week 3` = 45 + (relTarget@3 − 45) × 0.0394040; at week 20 set rel −30: `diplo.lendOpen[t5_b][t5_a] == 0 at week 20` and `== 1` at week 0 |

## 16. Design errors and ambiguities found (choice made; P = provisional)

| # | Issue | Choice |
| --- | --- | --- |
| 1 | Approval "laws in force, stance doubled" over 17 laws gives ±68 against a ±10 scale | law part = 2Σ ÷ 6, capped ±6; custom ≤ +2 (N, P) |
| 2 | Clout adds heads to money (units clash); map.md found total income over-weights workers | income in Farmhand-wage units, spare income above 0.6 × wFarm (map.md OP2 (b)) |
| 3 | Franchise weight flat (politics/IG) vs per profession (professions.md s.6) | per profession (map.md s.5 uses it) |
| 4 | Organisation: additive (politics) vs multipliers ×0.7 / ×0.6 (IG) on bases already low (professions.md); floor 0.5 cancels Press bureau for 0.5-base professions | professions.md base + additive mods, clamp 0.25-1.5 (P) |
| 5 | Bread: politics 1.4 × 5-yr vs E-H05 1.5 × 3-yr in a city | 1.4 × 60-month mean for unrest and the riot; city required once P4 gives city share |
| 6 | Bank-failure reaction: politics s.5 (Grange, Reform −2 for 2 years) vs IG s.5.2 (−1 per 5% lost, cap −3, 5 years) | IG s.5.2 (laws.md says IG owns it) |
| 7 | Tax approval: politics s.3 (stance × rate/10%, cap 2) vs IG s.3 note (−1 per 5 points above 5%); customs double-counted with Tariff | politics s.3 table; consumption from IG note; customs left out |
| 8 | Tariff war threshold 10% (politics) vs E-T03 5% | 10% |
| 9 | Press: "unrest rises ×0.6 as fast" (laws) vs target multiplier (politics s.4) | target multiplier |
| 10 | Agreement limit "+1 per 3 diplomacy techs": the tree has no diplomacy strand | Administration strand techs (N, P) |
| 11 | Unrest moves weekly, clout "every 4 weeks", campaigns draw weekly, but the politics stage is monthly | exact monthly forms: 1 − 0.8^w; clout monthly; w weekly draws per month end |
| 12 | Campaign cost "£5k-90k" has no v2 money scale | 1.2% of weekly output, no clamp (P) |
| 13 | Approval "live conditions" and budget-line stances have no numbers; "in a slump" undefined | cond and budget tables s.5.4 (N, P); slump = jobless ≥ 5.5% or Depression |
| 14 | Secession / defection / land for debt / claims change a state's nation: holders, currency and loans by state would all move | deferred: card outcome is an alert; needs a state-transfer rule in a later phase |
| 15 | Revolution "6 months", "regime falls" undefined; leader 60/40 "fit" rules not given | 6 consecutive month ends; regime fall rule s.9; fit rules s.5.8 (N) |
| 16 | IG s.6 two leader types per group vs P7 spec `TEMPER` one per group, phased in on lead change; design: temperament changes after the lead holds 2 years | P5 exports `lead`, `ruling` (2-year rule), `leader`, `temper`; P7 should key on `ruling` and may add leader types later |
| 17 | Gentry "by assets" but a fixed row given; P3 has one owners' pool | Gentry fixed row; Proprietors by the pool's assets |
| 18 | Test maps have no laws / interest_groups / professions / techs tables | make-test-maps copies the first three; no techs table -> tech gates met (P3 treats them as false; flagged) |
| 19 | Mood "estate farms +5%" (politics) vs "farm output +5%" (IG s.7) | all farm class (no estate split until P4) |
| 20 | No relations limit on lending abroad; default relation hit has no duration | `lendOpen` needs rel ≥ −25 (N); default −30 fades over 10 years (N) |
| 21 | Concession "a later step": no deadline | 10 years (N) |
| 22 | P6 reads `diplo.pact` as a number | `diplo.pact` is 0/1; levels in `diplo.agree` |
