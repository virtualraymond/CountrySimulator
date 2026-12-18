# P6-B spec: public services, national paths, the Verdict of 1900, Receivership and Collapse, events framework

> **Reconcile (specs/INDEX.md; overrides any line below):**
> - **R11** public buildings: P5-budget owns their run (`min(1, line level)`) and all their money. Dropped here: `public.settleFund`, s.4.2 money table, `progress.fund`, `svc.spentCum`, the `production.js` row of the edit table, `set_service_funding`, the `collectionRate` helper and its unit test (P5-budget owns the formula). `public.outputs` reads `bd.run` as it is. `svc.collectCap` becomes **F64 nS** (per state, `Σ eff(tax_offices in s)`); P5-budget reads it.
> - **R9** the card engine of s.8 (steps 1, 2, 5: store, `event_choose`, overdue default, 6-a-year cap) is written by the lead in wave 0 as `core/events/cards.js` and owned here afterwards; every package opens cards with `openCard`. Non-human nations: default at once until P7 merges, then P7 answers within the 4 weeks.
> - **R10** `progress.player` and `progress.difficulty` move to `world.setup = { player, difficulty }` (wave 0); `progress_setup` writes it (this package owns the command; P7 reads it). M03 and M04 fire only for the human nation (`people.isHuman`); P7 plays AI crisis cards.
> - **R13** `losses.commission` is the only debt commission: also started by P5-politics through `HOOKS.startCommission(ctx, n, until, creditor)` (register it: `commissionUntil[n] = max(commissionUntil[n], until)`). It redeems with **`bonds.redeemBond(ctx, bond, x)`** (wave 0; s.1's `bonds.js` edit row is dropped).
> - **R16 / R17** `runProgress` last in stage 7, `initProgress` in `createSim`, the `COMMANDS` merge and the stage-7 `world.fin` guard are pre-wired in wave 0; register `HOOKS.onRegimeFall`, `HOOKS.mark`, `HOOKS.startCommission`. P5-politics calls them; `politics.pushLaws` is `HOOKS.pushLaws`.
> - **R6 / R29** feeds: `literacy` = `people.literacy` (nation, heads-weighted; P4-pop owns literacy); `schoolRate` is consumed by P4-pop's yearly literacy step; `eduLaw` = `nations.education` mirror (P5-politics) when present, else this stand-in. Other P4 feeds read the façade (`people.*`).
> - **R19** no `STATE_SHAPE_VERSION` bump, no migration.
> - **R24** the 7 public test rows of s.4.1 go into `maps/testmodel` in wave 0 (send them to the lead).
> - **R28** `flows.treasuryOut` exists from wave 0.

Sources: `lon\design\drafts\v2\progress.md` s.5, 7-11; `lon\design\tables\verdict.md` (all); `lon\design\tables\events.md` s.1, 4, 12; `buildings.md` s.9 (public buildings); `capital.md` s.6.1-6.2 (collection, budget lines); `labour.md` s.10 and `pop.md` s.2, 6 (who consumes the service outputs). Phase 1-3 contracts and `ARCHITECTURE.md` apply: dmath only (`log2(x) = dmath.log(x) / dmath.log(2)`; `Math.sqrt` is IEEE-exact, use `dmath.pow(x, 0.5)` if review-p0 refuses it), dense-index loops, typed arrays, reasons on change only, money only through `money.pay` / `tariffs.payAcross` / `banks.bankOp`. **P** = provisional choice made here (tune in build). Sibling specs: `P6-research.md` (P6-A: `research.lit`, `research.fund`, `research.first`, `nations.tech`), `P7-ai.md` (`world.ai`, `flows.treasuryOut`), `P9-screens.md` (U13 verdict/paths screens).

Not here: research (P6-A); Shop trade, Lodging, Domestic service (already P1 services / P4); taxes, budget, laws, unrest, revolution, works programme (P5); literacy, deaths, famine (P4). This spec only **produces** the service outputs those phases consume and **reads** their state through one feed module with stand-ins.

## 1. Files

| File | Owner | What |
|---|---|---|
| `core/progress/init.js` (new) | P6-B | `initProgress(world, tables)`: creates `world.progress`, `world.verdict`, `world.events` (s.3) |
| `core/progress/feeds.js` (new) | P6-B | `weekly(ctx)`: copies P4/P5/P7 values into `progress.feed` when their fields exist, else leaves them (scenarios pin them) (s.2.1) |
| `core/progress/public.js` (new) | P6-B | public buildings: `runOf`, `settleFund(ctx)`, `outputs(ctx)`, `collectionRate(cap, need)` (s.4) |
| `core/progress/paths.js` (new) | P6-B | archetype, fork, Destiny goal kinds and `GOALS` table (s.5) |
| `core/progress/verdict.js` (new) | P6-B | `accumulate(ctx)`, `closeYear(ctx)`, `score(world, tables, { early })`, pure `measures(raw)` (s.6) |
| `core/progress/losses.js` (new) | P6-B | `scanDefaults`, `onRegimeFall`, `regimeCheck`, `statesLost`, `commission`, `markYear` (s.7) |
| `core/progress/events.js`, `core/progress/triggers.js` (new) | P6-B | card engine; per-event registry (scope, hold, cooldown, trigger, needs, effects) (s.8) |
| `core/stages/progress.js` (new) | P6-B | `runProgress(ctx)`, order s.2 |
| `core/progress/commands.js` (new) | P6-B | `COMMANDS` s.9 |
| `tests/p6-verdict.test.js`, `tests/p6-progress.test.js`, `scenarios/p6_{services,verdict_year,receivership,collapse,events_panic}.json` | P6-B | s.11 |

**Edits to other owners' files (lead applies after P3 integration lands; one or two lines each):**

| File | Edit |
|---|---|
| `core/stages/investment.js` | `runInvestmentStage`: wrap the P3 body in `if (ctx.world.fin) { ... }` and call `runProgress(ctx)` last, always (works with finance off) |
| `core/tick.js` | `createSim`: `initProgress(world, tables)` after `initFinance` / `initResearch` |
| `core/production.js` | `plan`: buildings whose row has `public: true` get `b.run = public.runOf(world, b)` and skip the glut rule; `settle`: skip `public` buildings (they settle with the treasury in s.4) |
| `core/finance/bonds.js` | export `redeemEarly(ctx, bond, amount)` = existing `payHolder(ctx, bond, amount, 'REDEEM')`, `bond.face -= amount`, `nations.debt[issuer] -= amount` (for the debt commission, s.7.1) |
| `core/commands/index.js` | merge `progress/commands.js` `COMMANDS` |
| `tools/make-test-maps.js` (+ regenerate `maps/testmodel/buildings.json`) | 7 public rows (s.4.1); nations may carry `archetype` |
| `tools/scenario.js` | change-block key `progress: { defaults: [{nation, kind}] }` -> `bonds.defaultOn(ctx, n, kind)` (real path); string / object paths `progress.over.kind` etc. |
| `core/state.js`, `saves/migrations.js` | `STATE_SHAPE_VERSION` + 1 (next free number after P3 / P6-A), migration calls `initProgress` |

## 2. Where it runs

`runProgress(ctx)` = the last call of **stage 7** (investment), weekly, after every payment of the week. No new stage (written reason: all week flows are final there; `STAGES` stays frozen). Order:

| # | Call | Cadence |
|---|---|---|
| 1 | `feeds.weekly` | weekly |
| 2 | `losses.scanDefaults` (new `credit.defaults` entries since `progress.defSeen`) | weekly |
| 3 | `losses.regimeCheck` (feed `regimeFell` -> `onRegimeFall`; regime-danger alert), `losses.statesLost` | weekly |
| 4 | `public.settleFund`, then `public.outputs` | weekly |
| 5 | `losses.commission` | weekly |
| 6 | `events.run` (apply chosen / overdue cards, timers, evaluate triggers, fire) | weekly |
| 7 | `verdict.accumulate` | weekly |
| 8 | `date.weekOfYear === 51`: `losses.markYear` -> `paths.yearEnd` (fork default, goal values) -> `verdict.closeYear` (history row, scores; year 1900: final) | yearly |
| 9 | `progress.over` set this week and not yet scored: `verdict.score(.., { early: true })`, freeze | once |

Losses before events: a game-ending week fires no cards. P5, when it lands, calls `losses.onRegimeFall(ctx, n, how)` directly from politics (same week); until then a scenario sets `progress.feed.regimeFell[n] = 1` and step 3 consumes it (resets to 0).

### 2.1 Feeds (`progress.feed`, F64 nN unless said; source -> stand-in)

| Field | Source when present | Stand-in (field left as set) |
|---|---|---|
| `unemp` (0-1, this week) | P4 national unemployment | 0 |
| `unrest` (0-100, pop-weighted) | P5 | 0 |
| `literacy` (adult, 0-1) | P4 adults; else pop-weighted `research.lit` (P6-A) | nations row `literacy`, else 0.30 |
| `pop` (people) | P4 head count | `Σ households.pop[s] × 1000` (test maps and map.md hold thousands) |
| `workers` | P4 working-age in the 6 working professions | `0.45 × pop` |
| `wkInc` (own currency, week) | P4: wages + Cottager farm income of the 6 working professions, after rent | `Σ acct.wages` of the nation's non-public buildings |
| `inc` (own currency, week) | P4 households income + owners' profit + net income from abroad (P3 report field when added) | value added `Σ (acct.revenue − acct.inputs)` of all non-public buildings + `acct.wages` of public ones (s.6.1) |
| `spendWeek` | `flows.treasuryOut[n]` (P7 adds it) | 0 |
| `famineShare` | P4: share of the nation's pop in groups in famine (18 Dec 2026: was every person of a state with famine declared) | 0 |
| `greatWorks` (count) | world / P5 | 0 |
| `regimeFell` U8, `regimeHow` I8 | P5 (0 fell, 1 charter, 2 crushed) | 0 |

`progress.spendRing` F64 nN×13 gets `spendWeek` each week; `spend13[n]` = ring mean (weeks recorded so far).

## 3. World state added (saved)

`world.progress`: `difficulty` Int (0 gentle, 1 standard, 2 hard, 3 sealed ledger; default 1), `player` Int (nation index, −1 = none / AI-only: no game end), `archetype` I8 nN (archetypes row index from nations row `archetype`, −1), `fork` I8 nN (−1, 0 = set A, 1 = set B), `forkWeek` I32 nN, `feed` (s.2.1), `spendRing`, `fund` { `health`, `administration` } F64 nN (default 1; education funding is P6-A's `research.fund`), `eduLaw` I8 nN (stand-in for P5's Education law: 0 none, 1 Parish, 2 Board, 3 Compulsory; nations row else 1), `svc` { `places`, `schoolRate`, `tradeSchool`, `hospCover`, `sanCover` F64 nS; `collectCap`, `adminCap`, `spentCum` F64 nN }, `defSeen` Int, `restlessUntil` I32 nN (−1), `commissionUntil` I32 nN (−1), `commissionPaid`, `commissionTariff` F64 nN, `marks` F64 nN (points lost, ≥ 0), `markLog` [] `{nation, week, year, kind, pts}`, `yearAcc` { `unemp`, `unrest`, `famineMax` F64 nN, `weeks` Int }, `lastOwner` I32 nS, `over` null | `{ week, nation, kind: 'verdict'|'receivership'|'collapse' }`, `scored` U8.

`world.verdict` (Y = max(1, 1900 − startYear + 1) year slots, slot = year − startYear): history F64 Y×nN `va`, `inc`, `wkInc`, `workers`, `pop`, `unemp`, `weeks`; F64 Y×nN×nG `gp` (nation's mean gold price per good, year sum), `made` (nation's made per good); F64 Y×nG `pmed` (median over states of yearly mean gold price), F64 Y×nN×nSv `svcSold`; `acc` (same fields for the running year: `va, inc, wkInc, workers, pop` F64 nN, `stateP` F64 nS×nG gold-price sums, `gp`, `made`, `svcSold`, `weeks`); scores F64 nN: `share, standing, wRise, weight, r, pLevel, pRise, pros, g, growth, wRatio, wLevel, welfare, tree, lit, knowledge, stability, goalPts, workPts, destiny, total`, `rank` I8 nN, `grade` I8 nN, `goal` F64 nN×3 (progress 0-1), `final` U8, `endLine` string.

`world.events`: `hold` I16 nE×nS, `last` I32 nE×nS (−1e6), `stage` I8 nE×nS (open situation stage, 0 = none), `endHold` I16 nE×nS, `cards` [] `{ id, event, unit, nation, week, due, stage, choice: −1 }`, `nextId`, `cardsYear` I16 nN, `timers` [] `{ week, nation, kind, args }`, `goldRing` F64 nN×13. nE = rows of `data/tables/events.json` (69, existing); unit = state index for state-scope events, nation index for nation-scope.

## 4. Public services (education, health, administration)

### 4.1 Buildings
Full tables: the `buildings.md` s.9 rows with `public: true` and `line`: school, trade_school, university (education); hospital, sanitation_works (health); tax_offices, government_offices (administration). Owner = the nation's TREASURY. Test model rows (capacity in jobs, levels = capacity ÷ `jobsPerLevel`; `outPerJobWeek 0`, `inputsPerUnit {}`, `wearWeek 0.0009245004007478741` as `farm`): school 4, trade_school 4.5, university 10, hospital 8, sanitation_works 4.3, tax_offices 5.5, government_offices 7 jobs per level (the s.9 staff sums).

- **Run** (`runOf`, read by `production.plan`, so week w runs at the funding in force at its start): `run = min(1, f)`, f = `research.fund[n]` (education), `progress.fund.health[n]`, `progress.fund.administration[n]`; f range 0-1.5 (P5 caps by Public spending; above 1 has no effect here, P). Idle decay applies to `1 − run` by the existing P1 rule.
- **Wages and materials:** the existing P1 paths (`payWages` building -> HOUSEHOLDS[s]; inputs bought in clearing, building -> sellers).
- **Effective levels** `eff_b = levels_b × run_b × staffFill_b × inFactor_b` (staffFill P4, 1 until then; inFactor = P1 input factor, 1 on the test model).

### 4.2 Money (all `money.pay`, payer -> payee, same nation)

| When (stage 7 tail, step 4) | Payer -> payee | Amount |
|---|---|---|
| cash_b < 0 (wages paid before funding) | TREASURY[n] -> b | −cash_b |
| next-week need `need_b = runOf × levels × unitCost_b`, unitCost = `wageWeek_s × jobsPerLevel` (test model) or `Σ staff × wage + Σ materials × price` per level per week (full tables, per month × 12/52); cash_b < need_b | TREASURY[n] -> b | need_b − cash_b |
| cash_b > 2 × need_b | b -> TREASURY[n] | cash_b − need_b |

`svc.spentCum[n] += ` covers + top-ups − refunds. The treasury may go below 0; P3 `bonds.weekly` issues a deficit bond next week (existing rule). Nothing else moves.

### 4.3 Outputs (step 4, per week; consumers in brackets)

| Output | Formula | Consumer |
|---|---|---|
| `places[s]` | `150 × Σ eff(school in s)` (3 teachers × 50 pupils, P) | |
| `schoolRate[s]` | `LAW[eduLaw] × min(1, places ÷ (LAW[eduLaw] × children_s))`, LAW = [0.05, 0.20, 0.50, 0.85]; children_s = P4 age 5-14, stand-in `0.22 × pop_s`; children 0 -> cover 1 | P4 literacy: each year `lit += 0.05 × (schoolRate − lit)` |
| `tradeSchool[s]` | `min(2, Σ eff(trade_school))` | P4 apprenticeship 26 -> 13 weeks when ≥ 1 |
| university RP | P6-A owns (`research.rate`, linear `0.5 + 0.5 × fund`); P6-B adds nothing | P6-A |
| `hospCover[s]` | `min(1, Σ eff(hospital in s) ÷ 3)` | P4 deaths × `(1 − 0.08 × hospCover)` |
| `sanCover[s]` | `min(1, 20000 × Σ eff(sanitation_works) ÷ cityPop_s)`, stand-in cityPop = `0.2 × pop_s`; 0 people -> 1 | P4 city deaths × `(1.25 − 0.25 × sanCover)` |
| `collectCap[n]` | `Σ eff(tax_offices)` (one unit = one "need" unit of capital s.6.1) | P5 |
| `adminCap[n]` | `Σ eff(government_offices) × (1.4 if the building's method is Examined civil service)` | P5 (laws, campaigns) |
| `collectionRate(cap, need)` (pure) | `0.60 + 0.35 × min(1, cap ÷ need)`; need 0 -> 0.95 | P5 multiplies by its 60->100% quarterly ramp (D4) |

Reasons: `kind 'service'`, actor `{type:'nation', id}`, act `'fund'`, target `{type:'line', id}`, amount f, because `cover` — on change of f only.

## 5. National paths

- Archetype: `progress.archetype[n]` from nations row `archetype` (ids of `data/tables/archetypes.json`). −1: no goals (Destiny = great works only).
- **Fork:** command `choose_path { set: 'A'|'B' }` accepted once, from the first week of 1851 to the last week of 1865 (P: design says "around the 1850s-60s"); alert `fork-open` at the first week of 1851 for nations with an archetype. At the 1865 year end any nation still at −1 takes A (reason `kind 'path'`, act `'fork'`, because `default`). Before a fork, goals = set A (P: design's "pre-fork goals" are undefined).
- **Goal kinds** (evaluated at each year end; flows over the same last-5-year window as the Verdict, stocks at year end). `p = clamp(value ÷ x, 0, 1)` (`law_not`: 0/1). Points per goal: `p ≥ 1 ? 25 : 15 × p`.

| kind | value |
|---|---|
| `made_share {good}` | nation made ÷ continent made of the good (last 5 years) |
| `svc_share {service}` | nation's `services.sold` ÷ continent's (last 5 years) |
| `foreign {}` | `(banks.foreign + banks.foreignBonds) ÷ nations.outputYear` |
| `deposits_share {}` | `banks.deposits × par` ÷ continent sum |
| `techs {}` | owned techs (`nations.tech`) |
| `firsts {}` | techs with `research.first[t] === n` |
| `literacy {}` | `feed.literacy` |
| `pop_ratio {}` | pop ÷ pop of the first recorded year |
| `wage_g {}` | Welfare `g` (s.6.3) |
| `works {}` | `feed.greatWorks` |
| `law_not {group, step}` | 1 if the law group is not at that step (P5 field; 0 until P5) |

**`GOALS` (P content, tune in build; written in `paths.js` until a design table exists).**

| Archetype | Set A (fork name) | Set B (fork name) |
|---|---|---|
| merchant_admiralty | Carrying trade: svc_share shipping 0.30; made_share ships 0.30; made_share canned 0.25 | Overseas lending: foreign 0.30; made_share ships 0.20; techs 80 |
| forge_kingdom | Heavy industry: made_share steel 0.30; made_share coal 0.25; svc_share railfreight 0.20 | Machinery export: made_share machinery 0.30; made_share tools 0.30; techs 95 |
| granary_crown | Food exporter: made_share grain 0.25; made_share meat 0.20; pop_ratio 2.0 | Farm machinery: made_share machinery 0.15; made_share fertilizer 0.25; wage_g 1.6 |
| planters_republic | Emancipation and mills: law_not land_tenure bonded_tenancy; made_share cloth 0.20; literacy 0.40 | Staple exporter: made_share cotton 0.40; made_share rubber 0.40; made_share sugar 0.30 |
| bullion_state | Smelters: made_share steel 0.15; made_share copper 0.30; made_share explosives 0.30 | Banker to the continent: foreign 0.40; made_share gold 0.40; deposits_share 0.20 |
| lyceum_realm | Licensing inventions: techs 105; firsts 20; literacy 0.85 | High-skill exports: made_share machinery 0.20; made_share appliances 0.30; literacy 0.80 |
| frontier_union | Settler railway: pop_ratio 3.0; svc_share railfreight 0.25; made_share grain 0.20 | Resource exporter: made_share timber 0.30; made_share meat 0.30; pop_ratio 2.0 |
| teeming_empire | Mass manufacturing: made_share cloth 0.30; made_share clothes 0.30; made_share furniture 0.30 | Schooling drive: literacy 0.70; wage_g 1.8; techs 90 |
| counting_house_republic | Finance at home: deposits_share 0.25; techs 90; wage_g 1.6 | Investment abroad: foreign 0.50; deposits_share 0.15; works 1 |

## 6. The Verdict of 1900

### 6.1 Weekly accumulation (step 7, gold values = own currency × `nations.par[n]`)
`acc.va[n] += Σ_b∈n (acct.revenue − acct.inputs) × par` (non-public; the P3 `outputYear` definition) `+ Σ public acct.wages × par` (government output at cost, P); `acc.inc += feed.inc × par`; `acc.wkInc += feed.wkInc × par`; `acc.workers += feed.workers`; `acc.pop += feed.pop`; `acc.stateP[s,g] += price[s,g] × par[nation(s)]`; `acc.gp[n,g] += mean over n's states of price × par`; `acc.made[n,g] += Σ_s∈n flows.made[s,g]`; `acc.svcSold[n,k] += Σ_s∈n services.sold[s,k]`; `yearAcc.unemp += feed.unemp`, `yearAcc.unrest += feed.unrest`, `yearAcc.famineMax = max(., feed.famineShare)`, `weeks += 1`. Service goods of the test model (`kind freight|service`) are left out of every goods sum.

### 6.2 Year close (week 51)
Copy `acc` into slot y (`pmed[y,g]` = median over all nation-owned states of `stateP ÷ weeks`; per-week means for `workers`, `pop`), zero `acc`. Then score every nation.

**Real values (P).** Base year B = 1850 if recorded, else the first recorded year. Price index of nation n in year y: `I[n,y] = Σ_g q[B,g] × gp[n,y,g]/weeks ÷ Σ_g q[B,g] × pmed[B,g]`, q[B,g] = continent made in B; goods with q = 0 drop out; denominator 0 -> I = 1. `realVA[n,y] = va[n,y] ÷ I[n,y]`, `realInc` likewise; worker index = P4 basket index when present, else the same I. Recomputed from history at every score (B changes once, at the end of 1850).

**Windows.** last5 = recorded years `max(first, Y−4)..Y`; base36 = the first recorded year; welfare base = recorded years in 1848-1852, else the first min(5, n) recorded years. Early end: completed years plus the running year if it has ≥ 13 weeks (its sums × 52 ÷ weeks).

### 6.3 Measures (`clamp` to 0-100; all six as verdict.md s.2, checked against its worked examples, s.11)

| Measure | Formula |
|---|---|
| Weight | `s` = Σ_last5 realVA_n ÷ Σ_last5 realVA_all; `standing = 100 × min(1, sqrt(s ÷ 0.20))`; `wRise = clamp(50 + 50 × log2(s ÷ s0))`, s0 = share in base36; `weight = 0.6 standing + 0.4 wRise` |
| Prosperity | iph_n = mean over last5 of realInc ÷ pop; `r = iph_n ÷ median_n'(iph)` (9 nations: 5th; even count: mean of the middle two); `pLevel = clamp(50 + 40 log2 r)`; `pRise = clamp(50 + 50 log2(r ÷ r0))`, r0 = r in base36; `pros = 0.6 pLevel + 0.4 pRise` |
| Welfare | wri = mean over window of `realWkInc ÷ workers`; `g = wri(last5) ÷ wri(welfare base)`; `growth = clamp(20 + 80 × ln g ÷ ln 2.1)`; `wRatio = wri_n(last5) ÷ median_n'`; `wLevel = clamp(50 + 50 log2 wRatio)`; `welfare = 0.6 growth + 0.4 wLevel` |
| Knowledge | `tree = clamp((owned ÷ T − 0.40) ÷ 0.50 × 100)`, T = techs rows or 124 (test model: owned 0 -> 0); `lit = clamp((feed.literacy − 0.15) ÷ 0.75 × 100)`; `knowledge = 0.7 tree + 0.3 lit` |
| Stability | `clamp(100 − marks[n])`; early end: 0 |
| Destiny | `goalPts = Σ_3 goal points` (s.5) + `workPts = 12.5 × min(2, greatWorks)`; `destiny = min(100, goalPts + workPts)` |
| Total | `0.20 weight + 0.20 pros + 0.20 welfare + 0.15 knowledge + 0.10 stability + 0.15 destiny`; early end: `min(49, total)` |

Grade: total ≥ 80 Exemplar of Aurelith (0), ≥ 65 Commended (1), ≥ 50 Respectable (2), ≥ 35 Faltering (3), else Found Wanting (4). Rank: total descending, ties by nation index. Year 1900 close: `verdict.final = 1`, `progress.over = { week, nation: player, kind: 'verdict' }`. Early end: `endLine` = `"receivership:<year>"` / `"collapse:<year>"` (screens word it). After `over`, scores are frozen; the simulation (harness, AI) may keep running, marks keep recording. Reason per nation per year: `kind 'verdict'`, act `'year'`, amount total, because the six measures (biggest first). P5 prestige reads `verdict.total`.

## 7. Losses and Stability marks

### 7.1 Receivership
- `scanDefaults`: for each new `credit.defaults` entry `{nation n, week w, kind}`: mark (reschedule 5, partial 10, full 20, s.7.3). If kind is partial or full: `k` = partial + full entries of n with `week > w − 520`.
  - k = 1: `restlessUntil[n] = w + 520`; alert `creditors-restless` `{ nation, weeksLeft: 520 }` (UI counts down from the field).
  - k ≥ 2: Receivership. n = player and difficulty ≥ 1: `over = { week, nation: n, kind: 'receivership' }`. Otherwise (Gentle or AI): `commissionUntil[n] = week + 520`, alert `receivership`, P5 relations −20 with each creditor (hook; alert only until P5).
- **Commission** (step 5, while `week < commissionUntil[n]`): `due = 0.5 × nations.tariffWeek[n]` (P: verdict.md proposal; this week's tariff revenue); `paid = min(due, max(0, treasury[n]), debt[n])`; split over n's outstanding bonds pro rata to face, each through `bonds.redeemEarly` (bank holder: `bankOp REDEEM`; owners: `pay`; foreign: `payAcross`). `commissionTariff[n] += nations.tariffWeek[n]`, `commissionPaid[n] += paid`. No bonds: nothing paid.
- Reason `kind 'loss'`, actor nation, act `'receivership'` | `'commission'` (monthly sum), because `defaults_10y`.

### 7.2 Collapse
- `onRegimeFall(ctx, n, how)` (how: P5 outcome; stand-in 0): Collapse iff `treasury[n] < 2 × spend13[n]`. n = player and difficulty ≥ 1: `over = { kind: 'collapse' }`. Otherwise: mark regime fall (20), P5 applies the new regime and, on a Gentle Collapse, "two law groups one step toward the winners" (`politics.pushLaws(ctx, n, 2)`, P5 hook). A fall with money: mark 20, game goes on (every difficulty).
- `regimeCheck` alert `regime-danger` on change of `feed.unrest ≥ 45 AND treasury < 8 × spend13` (verdict.md s.3.2; progress.md's "unrest high" read as 45). Charter (how 1) mark 5, crushed (how 2) mark 10: P5 calls `losses.mark(ctx, n, kind)`.

### 7.3 Marks (points into `progress.marks[n]`, never expire; `markLog` entry each)

| Kind | Test | Pts | When |
|---|---|---|---|
| ruinous | `yearAcc.unemp ÷ weeks > 0.15` | 6 | year end |
| famine | `yearAcc.famineMax ≥ 0.10` | 6 | year end |
| turbulent | `yearAcc.unrest ÷ weeks ≥ 50` | 3 | year end |
| reschedule / partial / full | `credit.defaults` entry | 5 / 10 / 20 | scan |
| charter / crushed / regime_fall | P5 calls | 5 / 10 / 20 | that week |
| state_lost | `states.nation[s] ≠ lastOwner[s]`: the old owner loses 8 per state | 8 | weekly (then copy) |

## 8. Events framework (events.md s.1 rules 1-7)

**Registry** (`triggers.js`, keyed by `events.json` id): `{ scope: 'state'|'nation', hold, cooldown, kind (from table), when(ctx, unit) -> bool, end?(ctx, unit) -> bool, endHold?, stages?: [choices], choices: [{ id: 'A'|'B'|'C', needs?(ctx, n) -> bool, apply(ctx, n, unit) }] }`. Events without a registry entry never fire (batch 2+ arrive with their data owners).

**Weekly (`events.run`):**
1. Timers due (`week ≥ timer.week`): run them (e.g. hand the bank rate back to the desk: `setBankRate { auto: true }`).
2. Cards: `choice ≥ 0` (set by `event_choose` at stage 0) or `week ≥ due` (due = fired week + 4): apply that choice (overdue: first choice whose `needs` holds; reason act `'default'`), remove the card.
3. Triggers, events in table order, units in index order: `hold = when ? hold + 1 : 0`. Fire iff `hold === H` (H = registry hold, ≥ 1; a held condition fires once per run-up) and `week − last ≥ cooldown` and no open situation of the event on the unit. Fire: `last = week`; situation -> `stage = 1`; push a card (stage 1 choices); alert `event-card` `{ event, nation, unit, card }`; reason `kind 'event'`, actor `{type:'nation', id}`, act `'fire'`, target `{type:'event', id}`, because the trigger's numbers.
4. Open situations: `endHold = end ? endHold + 1 : 0`; `endHold ≥ endWeeks` -> `stage = 0`, reason act `'end'`.
5. **Cap (P, events.md open point 2):** a nation's 7th+ `event`-kind card in a calendar year is applied at once with the default choice; alert `gazette` instead of `event-card`. Situation cards are exempt.

Defaults: hold and cooldown per row below; else cooldown 104 weeks (state) / 156 (nation). No randomness (stream `events` reserved, unused). AI nations get the same cards; P7 answers with `event_choose`; until then the 4-week default applies. **Rule 1:** an `apply` only issues existing commands (through `COMMANDS` imported from `core/commands/index.js`, so the handler checks run) or calls ledgered functions (`bonds.issue`, `bankOp` paths); it never writes cash or stock.

**Batch 1 (fires on Phase 1-3 state now):**

| Id | Scope, kind | Trigger (`when`), hold, cooldown | Choices (`needs`) -> effect |
|---|---|---|---|
| M01 | nation, event | `banks.phase[n] === PHASE.OVERHEATING`, 8, 156 | A none. B (`tools.rate`): `setBankRate { rate: min(0.10, rateTarget + 0.01) }`, timer 26 weeks `auto`. C boom levy (`p5.boomLevy`, false until P5) |
| M04 | nation, situation | `banks.panic[n] === 1`, 1, 0; end: `panic === 0 && conf > 20`, 13 | A hold. B (`tools.rate`): `setBankRate { rate: max(0.02, rateTarget − 0.02) }`, timer 26 `auto`. C (`standard === GOLD`): `crisisCard { card: 'suspend_gold' }` |
| M03 | nation, event | `panic === 1 && loss12 > 0.5 × capital && conf < 40 && central.card === NONE`, 1, 52 | A `crisisCard fail`. B (`tools.lolr && capital > 0`): `crisisCard lend`. C (`banking ≥ CHARTERED`): `crisisCard bailout` (P3 BAILOUT op) |
| M06 | nation, situation | `phase === DEPRESSION || feed.unemp > 0.07`, 13, 156; end: `phase ≠ DEPRESSION && feed.unemp < 0.055`, 13 | A sound money. B works programme (`p5.works`). C relief (`p5.relief`). Until P5 only A: card goes to the Gazette, not counted in the cap |
| M07 | nation, event | `standard === GOLD` and vault gold fell > 10% over 13 weeks (`events.goldRing`, the P3 gold-drain test), 4, 156 | A (`tools.rate`): `setBankRate { rate: min(0.10, rateTarget + 0.02) }`, timer 26. B: `bonds.issue(ctx, n, { face: 0.10 × banks.deposits[n], kind: '10y', purpose: 'gold' })` (P: normal buyer order, not "abroad" only). C: `suspendGold {}` |

P3 allows one crisis card per Panic (`central.card`): M03 fires only while none is played, and M04 C uses it up (P).

Batch 2+ (registry entries land with their data; same engine): needs P4 (H04, D01-D06, L04, L05, L08, L09, P01-P06, R03, R06), P5 (H05, H06, L01-L03, L06, L07, L10, L11, M08-M10, X01-X06, T03, T06), world (H01-H03, H07-H09, G01-G04, G06), P2/P6-A data (T01, T02, T04, T05, T07, R01, R02, R04, R05, M02, M05, M11, M12, G05).

## 9. Commands (stage 0; never move money)

| Kind | Args | Rule (else `command-rejected` code) |
|---|---|---|
| `progress_setup` | `{ difficulty: 'gentle'|'standard'|'hard'|'sealed', player: nationId|null }` | week 0 only (`late`); mirrors P7 `initAi`'s player / difficulty (whichever lands first owns the setup) |
| `choose_path` | `{ set: 'A'|'B' }` | archetype ≥ 0 (`no_archetype`), fork −1 (`chosen`), 1851-1865 (`window`) |
| ~~`set_service_funding`~~ | dropped (R11) | P5-budget `set_spending { line, level }` |
| `event_choose` | `{ event, choice }` or `{ card, choice }` | an open card of the nation (`no_card`); choice `needs` true (`unavailable`) |

## 10. Reasons and alerts (codes)
Reasons: `service` (fund), `path` (fork: chosen | default), `verdict` (year), `loss` (receivership, commission, collapse, mark: amount pts, because kind), `event` (fire, choose, default, auto, end). Alerts: `fork-open`, `creditors-restless`, `receivership`, `regime-danger`, `collapse`, `game-over` (`{ kind, nation }`), `event-card`, `gazette`.

## 11. Checks (one year, one seed, `PHASE3_CHECKS`; plus pure tests)

**`tests/p6-verdict.test.js`** (`measures(raw)` with raw = s, s0, r, r0, g, wRatio, owned, literacy, marks, goal points, works): verdict.md s.4 playthroughs give totals **77.06 / 71.39 / 70.55** (table 77.1 / 71.4 / 70.5) and parts W 77.2 / 60.7 / 61.8, P 81.0 / 72.3 / 67.8, Wel 69.0 / 65.7 / 75.4, K 84.5 / 62.2 / 70.7; bands: Standing 2%/4%/8% -> 31.6/44.7/63.2; pLevel r = 2.38 -> 100; growth g = 1 -> 20, 2.1 -> 100, 1.6 -> 70.7, 0.85 -> 2.5. `receivership(defaults, n, week)`: verdict.md Cases A (yes, 431 weeks apart), B (no; marks 25), C (no). `isCollapse(60000, 40000)` true, `(120000, 40000)` false. `collectionRate(0, 2) = 0.60`, `(1, 2) = 0.775`, `(4, 2) = 0.95`.

**Scenarios** (test5; nation a = t5_a0-a2, pop 2,700k; b = t5_b3-b4; wageWeek 6.923077):

| File | Set-up | Expect |
|---|---|---|
| `p6_services` (R11: runs pinned, money is P5-budget's) | start: buildings add school 12 jobs (3 levels), hospital 16 (2), tax_offices 22 (4) in t5_a0; `buildings run` pins: school 1, tax_offices 1, hospital 0.5 for weeks 0-25; event week 26: hospital `run` 0 | `progress.svc.places[t5_a0] == 450`; `schoolRate[t5_a0] == 0.0020455` (= 0.20 × 450 ÷ 44,000); `abs(progress.svc.hospCover[t5_a0] − 0.33164) < 0.0005 at week 10`; `hospCover == 0` at end; `abs(buildings[t5_a0:hospital].capacity − 15.4332) < 0.001` (idle decay of half, then all); `progress.svc.collectCap[t5_a0] == 4`; ledger holds |
| `p6_verdict_year` | `startYear 1900`; start: `set research.lit` a states 0.70, b states 0.30 (or `progress.feed.literacy`); `progress.feed.unemp[t5_a] = 0.16`, `progress.feed.unrest[t5_b] = 55` | at end: `verdict.final == 1`; `progress.over.kind == "verdict"`; `verdict.share[t5_a] + verdict.share[t5_b] == 1`; `verdict.wRise == 50`, `verdict.pRise == 50`, `verdict.growth == 20` (both; one year: base = last5); `verdict.weight == 80` (both shares in 0.2-0.8); `verdict.r[t5_a] + verdict.r[t5_b] == 2`, `verdict.wRatio` likewise; `knowledge[t5_a] == 22`, `knowledge[t5_b] == 6`; `stability[t5_a] == 94`, `stability[t5_b] == 97`; `destiny == 0`; `total` = the weighted sum of the six (expression) |
| `p6_receivership` | `progress_setup { difficulty: 'standard', player: 't5_a' }`; start `set nations.treasury[t5_b] = −20000` (week-0 deficit bond); events week 5 and week 30: `progress.defaults [{t5_a, partial}, {t5_b, partial}]` | `alerts[creditors-restless] == 2 at week 5`; `progress.restlessUntil[t5_a] == 525`; `progress.over.kind == "receivership"`, `progress.over.week == 30`; `verdict.stability[t5_a] == 0`, `verdict.total[t5_a] <= 49`; `progress.commissionUntil[t5_b] == 550`; `progress.commissionPaid[t5_b] == 0.5 × progress.commissionTariff[t5_b]` (treasury covers it); `progress.marks[t5_b] == 20`; ledger holds |
| `p6_collapse` | setup standard, player t5_a; start `set progress.feed.spendWeek` a, b = 1000, `progress.feed.unrest[t5_a] = 50`; week 20: `set nations.treasury[t5_a] = 500`, `nations.treasury[t5_b] = 3000`, `progress.feed.regimeFell` a and b = 1 | `alerts[regime-danger] >= 1 by week 20`; `progress.over.kind == "collapse"`, `.week == 20`, `.nation == 0`; `progress.marks[t5_b] == 20`; `progress.feed.regimeFell[t5_b] == 0 at week 20` |
| `p6_events_panic` | (R32) `progress_setup { player: 't5_b' }` first; `p3_panic_fail` start and shocks; `laws { t5_b: { banking: 'central' } }`, `techs { t5_b: ['T-29'] }`; command week 13: `event_choose { event: 'M04', choice: 'B' }` (t5_b) | M04 and M03 fire at the week-12 month end: `alerts[event-card] == 2 at week 12` (if P3 already played a card, M03 does not fire: then 1; write the seen value down once); `central.rateTarget[t5_b] == max(0.02, central.rateTarget[t5_b]@12 − 0.02) at week 13`; M03 unanswered -> default A at week 16: `central.card[t5_b] == 3 at week 16`; M04 does not fire twice; ledger holds |

## 12. Design errors, ambiguities and choices

| # | Found | Choice |
|---|---|---|
| D1 | verdict.md s.2.3 "+60% = 72": the formula gives **70.7**; "−15% = 2" is 2.5 | formula kept; fix the example text |
| D2 | verdict.md s.4 "without the Rise parts the reformist total drops to about 65": recomputed **67.8** (W 61.8 -> 63.2, P 67.8 -> 52.8) | the argument stands, the number is wrong; fix the text |
| D3 | worked totals: Industrial Tree 89.4 shown 90; Reformist 70.55 shown 70.5 | rounding only; tests pin unrounded values |
| D4 | Tax collection: capital s.6.1 rate `60% + 35% × cap/need` (max 95%) vs progress s.5 ramp 60% -> 100% over 4 quarters | this spec only gives capacity and `collectionRate`; P5 multiplies ramp × rate (P) and must settle whether 95% or 100% is the ceiling |
| D5 | Destiny: "two sets per archetype, three goals each" never written; v1 NATIONS-AI has one set; "pre-fork goals" undefined; fork date undefined | s.5 `GOALS` (P, needs a design table and owner review); pre-fork = set A; fork window 1851-1865, default A |
| D6 | Real values "at 1850 continent median prices": no rule for years before 1851, for mixed currencies or for services | Laspeyres deflator on gold prices, base 1850 (first year before that), goods only, recomputed from history (P) |
| D7 | Prosperity's national income needs interest and dividends from abroad; P3 has no per-nation flow for it | `feed.inc` excludes it until P3/P5 add a report field (P); Counting-House and Bullion bankers are under-scored meanwhile |
| D8 | "Value added" of public buildings is negative under P3's `revenue − inputs` | Verdict counts public output at its wages (P); `bonds.outputYear` unchanged |
| D9 | School places per level, children age band, city share not given (buildings.md "school places per labour s.8") | 150 places a level, children 22%, city 20% of pop until P4 (P); schoolRate = law × cover of the law's target |
| D10 | Hospitals "up to 3 per state count" | cover = eff ÷ 3 (P) |
| D11 | progress s.5 "Administration capacity caps collection" vs buildings.md: tax offices give collection capacity, government offices give administration capacity | two outputs: `collectCap` (tax offices) caps collection, `adminCap` (government offices) for laws and campaigns |
| D12 | Underfunded universities "give half" | P6-A's linear rule; public buildings run = min(1, funding), so underfunding also idles capacity (decay), which the budget's "below 100% they lose capacity" supports (P) |
| D13 | Famine mark "in states holding 10%+ of the population" | max weekly share of pop in famine ≥ 10% during the year (P); 18 Dec 2026: only the people in famine count, not their whole state |
| D14 | Collapse warning: progress "unrest high", verdict.md "45+" | 45 |
| D15 | Debt commission: X02 "customs revenue goes to creditors" vs verdict.md proposal 50% | 50% of tariff revenue, paid as early redemption (P) |
| D16 | Events open point 2 (card cap) recommended, not settled | 6 event cards a nation a year, rest to the Gazette with the default choice (P) |
| D17 | M03 and M04 C both use P3's single crisis card per Panic | M03 offered only while no card is played (P) |
| D18 | M07 "reserves under 25% of notes" has no "notes" quantity in P3 | P3's gold-drain test (> 10% of the vault lost in 13 weeks) held 4 weeks |
| D19 | Rate choices set `central.manual`, which would freeze the AI desk for good | a 26-week timer hands the rate back (`auto`) (P); M03 B's "+1 point for 6 months" is P3's LOLR rule already |
| D20 | Open points kept as the design marks them: Weight/Stability weights stay 20/10 (verdict open point 1 (b) not adopted: it would give 77.3 / 72.9 / 71.3, checked); Rise parts (b), Literacy in Knowledge (b), early-end cap 49 (b) used as verdict.md writes them | provisional, owner may switch |
