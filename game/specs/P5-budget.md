# P5-A spec: budget, taxes, bonds and default, public works programme

> **Reconcile (specs/INDEX.md; overrides any line below):**
> - **R16 / R17** the "Hook edits" row of s.1 shrinks: wave 0 pre-wires `initFiscal` in `createSim`, `fiscal.weekly` at 6.3b in `stages/finance.js`, `fiscal.COMMANDS` in `commands/index.js`, and hook call sites; register `HOOKS.runCap`, `upkeepFund`, `noteIncome`, `noteBuy` (duty), `reliefPerWorker` (R23: `k[poorRelief] x Wf(s)`), `taxActPassed` (R30: sets `on`, `passed`, `onWeek`). Structural edits this package still makes (merged after P4-labour): `production.js` (public rows run = `min(1, level)` with no glut rule; settle routed by `bd.ownerType`; `buildingTax`), `firms.js` (`cover`, `openVintage`), `investment.js` (`ownerType`, `purpose`, `projectCost`, `crewPerUnit`), `bonds.js` (s.6), and scenario keys in `tools/scenario-keys/p5budget.js`.
> - **R7** every payment to or from households goes through `core/people.js`: head tax `hhPayOut(s, TREASURY, n, due, 'adults')`, duties `hhPayOut(.., 'cash')`, income lower band `hhPayOut(.., 'wages')`, relief `hhPayIn(TREASURY, n, s, f x need, 'jobless')`, public-building bonus `hhPayIn(.., 'wages')`. "Paid = min(eff x due, cash)" holds per group. `A(s)` = `people.adults`, `u(s)` = `people.jobless ÷ people.labourForce` (the stand-in of s.5.1 moves into the façade stub).
> - **R8** `nations.publicSpending` and `nations.poorRelief` are P5-politics mirrors; create them with defaults 0 / 1 if absent; never write them after start.
> - **R9** the tax-crisis and default cards are event **M09** in the shared card store: `openCard({ event: 'M09', stage: 'crisis' | 'default', ... })`, choices answered by `event_choose`; commands `tax_crisis_choice` and `default_choice` are dropped. Rules of s.6 unchanged.
> - **R11** this spec owns money and run of public buildings: rows with `public: true` are TREASURY-owned at creation (`makeBuilding` / `openVintage` set `ownerType`); P6-paths only reads `bd.run`. Collection capacity `cap(s)` = `progress.svc.collectCap[s]` when `world.progress` exists, else Σ tax-office levels x run (+ `capBonus`).
> - **R12** `bd.ownerType` is the only state-ownership flag (P5-politics' Planned buy-out sets it); non-public TREASURY plants book their covers to STATE_WORKS (P).
> - **R14** `redeemBond` and `redeemEarly(ctx, n, R)` already exist (wave 0). This package owns `set_repay { pace, keep? }` (keep default = the 13-week buffer) and `repay_now`; P7 only issues them.
> - **R21** when `world.ai` exists every `fiscal.auto[n]` is 0 (P7 `initAi` sets it); command shape stays `set_works { on, level }`.
> - **R22** effective collection: `eff = min(collect(s) x stateTaxMult[s], ramp)`; land tax also x `farmTaxMult[n]` (P5-politics fields, default 1).
> - **R25** `taxOpen` = `gates.taxOpen` (wave 0); test maps without techs use `fiscal.testTech` as written here.
> - Budget-act stub: `HOOKS.budgetAct(ctx, n, tax)` returns `'pass'` or `'campaign'`; on `'campaign'` the tax stays off until `taxActPassed`.

Sources: `lon\design\drafts\v2\capital.md` s.2.1-2.4, s.6.1-6.4 (owner of taxes, lines, works, bonds); `money.md` s.12 (premium, ceilings, default); `tables\laws.md` law 12 Public spending (D5, P), law 7 Poor relief; `tables\tech_tree.md` S-AD1, T-28, T-36, T-42; `tables\buildings.md` s.9 (public buildings, works programme); test model `R4_publicworks.md` / `model4_publicworks.py` (works rule). Phase 1-3 contracts and `ARCHITECTURE.md` apply (dmath only, dense loops, typed arrays, reasons on change, money only through `pay` / `payAcross` / `bankOp`). **P** = provisional choice made here (tune in build). **Out of scope** (part B / later): the 17 law groups and campaigns (the budget act is a stub here), Interests, unrest, diplomacy, stamp duties (T-31, T-36 boom levy), state works queue and who builds tax offices / schools, highway works on legs, the AI fiscal rule (P7b), screens (P9).

Money unit: the nation's own currency. Weeks: 52 a year, months 4-4-5 (`MONTH_WEEKS`). Quarter `q(week) = 4 × year + floor(month / 3)` (calendar quarter, 13 weeks).

## 1. Files

| File | Owner | What |
|---|---|---|
| `core/fiscal/consts.js` (new) | P5-A | `TAX`, `BAND`, `LINE`, `RATE`, `LINE_OF_TYPE`, `FISCAL` constants (s.3) |
| `core/fiscal/taxes.js` (new) | P5-A | `collection`, `ramp`, `eff`, `collectWeekly` (head, duties, income), `buildingTax` (land / profit, called by `production.settle`), `noteIncome`, `noteDuty`, `taxOpen` |
| `core/fiscal/budget.js` (new) | P5-A | lines: `need`, `runCaps` (sets `bd.runCap`, `bd.upkeepFund`), `payBonus`, `payRelief`, `infraDecay`, `interestDue`, `repay`, unemployment stand-in `unemp`, `monthRing` |
| `core/fiscal/works.js` (new) | P5-A | `aiSwitch`, `target`, `startSites`, `fund` (monthly works bonds and site cash) |
| `core/fiscal/events.js` (new) | P5-A | `onTaxCrisis`, `onDefaultTest`, forced budget, `raiseTaxes` |
| `core/fiscal/index.js` (new) | P5-A | `initFiscal(world, tables)`, `weekly(ctx)` (stage 6.3b order, s.4), `COMMANDS` (s.7) |
| `tests/p5-budget.test.js`, `scenarios/p5_*.json` (new) | P5-A | s.10 |
| Hook edits (after P3 integration lands; one to a few lines each) | P5-A | `core/tick.js`: `createSim({ fiscal = true })` calls `initFiscal` after `initFinance` (only when finance is on). `core/stages/finance.js`: `fiscal.weekly(ctx)` between `banks.service` and `bonds.weekly`. `core/finance/bonds.js`: s.6 edits. `core/finance/firms.js`: `cover` and `openVintage` (s.5.4). `core/finance/investment.js`: `site.ownerType`, `purpose`; export `projectCost(ctx, type, s, size)` and `crewPerUnit`; `plan` counts only `ownerType === OWNERS` sites; `progress` skips owner top-ups for TREASURY sites; `abandonSite` returns cash to `ownerType`. `core/production.js`: `plan` run ≤ `bd.runCap`; upkeep staff wages and upkeep materials × `bd.upkeepFund`; `payWages` and `settle` call `noteIncome`; `settle` calls `buildingTax` at month end before the cash checks. `core/households_stub.js` `noteBuy`: `noteDuty`. `core/commands/index.js`: spread `fiscal.COMMANDS`. `tools/scenario.js`: axes `tax`, `band`, `line`; key `"fiscal": false`; paths `fiscal.<field>[...]`. |

Golden traces and Phase 1-3 scenarios: `initFiscal` turns on head and land tax at start, so traces move; re-record with `--record` at integration and say so, or add `"fiscal": false` to keep a scenario exact. `STATE_SHAPE_VERSION` unchanged (no released v2 saves). No random draws (no rng stream).

## 2. World state (`world.fiscal`, saved; nN nations, nS states, nG goods, 5 taxes, 3 bands, 11 lines; layout nation-major `[n × k + i]`)

| Field | Type / shape | Start | Meaning |
|---|---|---|---|
| `on` | U8 nN×5 | head, land, duty 1 (if the gate is open, s.3.2); profit, income 0 | tax switched on |
| `passed` | U8 nN×5 | = `on` | budget act passed once (first switch-on) |
| `onWeek` | I32 nN×5 | -1 (start taxes: no ramp) | week of the first switch-on (ramp) |
| `rate` | F64 nN×5 | head 0.25, land 0.10, duty 0 (rates per good below), profit 0.05, income 0 (bands below) | rate per tax |
| `band` | F64 nN×3 | lower 0, middle 0.03, upper 0.05 | income-tax band rates |
| `duty` | F64 nN×nG | 0.10 on goods `sugar, tea, coffee, tobacco, liquor, wine` when present, else 0 | duty per good |
| `lastQ` | I32 nN×5 | -1 | quarter of the last change per tax (switch, rate, band or duty) |
| `level` | F64 nN×11 | 1.0 (lines 0-7), works 1.0, interest 1 (fixed), repay 0 | slider level (share of need) |
| `pace` | F64 nN | 0.015 | repayment pace, share of debt a month |
| `works` | U8 nN | 0 | works programme on |
| `auto` | U8 nN | 1 | 1 = Part-A AI stand-in drives works switch, repayment, crisis and default choices (P7b replaces it) |
| `jobs` | F64 nS | 0 | works crews target J (ramped), crews |
| `uOverride` | F64 nS | NaN | scenario / test unemployment (NaN = stand-in) |
| `uRing` | F64 nN×12, `uCount` I32 nN | 0 | month-end private unemployment, last 12 months |
| `capBonus` | F64 nS | 0 | extra collection points (scenarios; Phase 6 methods may add) |
| `collect` | F64 nS | 0.60 | collection rate this week |
| `effRate` | F64 nN×5 | | effective collection (s.3.3) of the nation's capital state, for reports and checks |
| `crisis`, `defaultOpen` | U8 nN, I32 nN (-1) | 0, -1 | tax-crisis card open; week a default card opened |
| `forced` | U8 nN | 0 | forced budget in force |
| `revTotal`, `baseTotal` | F64 nN×6 | 0 | cumulative tax paid / tax due before collection (5 taxes + tariffs), since start |
| `spendTotal` | F64 nN×11 | 0 | cumulative spending per line |
| `worksIssued`, `worksPaid` | F64 nN | 0 | cumulative works bonds sold / treasury -> works sites |
| `repaying` | U8 nN | 0 | AI is repaying (reason on change) |
| `need` | F64 nN×11 | 0 | weekly need per line (report) |
| `interestYear`, `taxYear`, `interestPrev`, `taxPrev` | F64 nN | 0 | 52-week sums (rings `intRing`, `taxRing` F64 nN×52) and last year-end values (UI arrow) |
| `world.nations.publicSpending` | I8 nN | nations row `publicSpending` law id, default 0 Frugal | 0 Frugal, 1 Public works, 2 Grand projects (part B campaigns change it) |
| `world.nations.poorRelief` | I8 nN | row `poorRelief`, default 1 Parish | 0 none, 1 parish, 2 workhouses, 3 insurance (part B law) |
| `world.flows.taxWeek` | F64 nN×6 | zeroed by the tick | tax paid this week (P9 name), slot 5 = tariffs (copied from `nations.tariffWeek`) |
| `world.flows.spendWeek` | F64 nN×11 | zeroed | spending per line this week (P9 name) |
| `world.flows.wageBase` | F64 nS | zeroed | household wages paid this week (income tax lower band) |
| `world.flows.payoutBase` | F64 nN | zeroed | building payouts to OWNERS this week (upper band) |
| `world.flows.dutyBase` | F64 nS | zeroed | Σ duty-rate × households' spend on dutiable goods this week |
| buildings | `profitMonth` F64, `runCap` F64 (1), `upkeepFund` F64 (1) | | month profit sum (land / profit tax); line caps |
| sites | `ownerType` (HOLDER.OWNERS default, TREASURY), `purpose` ('private', 'works', 'state') | | public sites |

## 3. Taxes

### 3.1 Constants (`consts.js`)

`TAX = { HEAD:0, LAND:1, DUTY:2, PROFIT:3, INCOME:4 }` (+ slot 5 tariffs in `taxWeek`/`revTotal`). `BAND = { LOWER:0, MIDDLE:1, UPPER:2 }`.

| Tax | Gate (`taxOpen`) | Start rate | Range (P except income) | Base | Payer -> payee | When | Need points per state |
|---|---|---|---|---|---|---|---|
| Head | S-AD1 | 0.25 (£ a head a year, design scale) | 0-0.5 | adults of the state | `HOUSEHOLDS[s]` -> `TREASURY[n]` | weekly, 6.3b | 1 |
| Land | S-AD1 | 10% | 0-25% | month profit of farm buildings | `BUILDING` -> `TREASURY` | month end, in `settle` | 2 |
| Duties | T-28 | 10% per listed good | 0-50% per good | households' spend on the good | `HOUSEHOLDS[s]` -> `TREASURY` | weekly, 6.3b | 1 per good with duty > 0 |
| Profit | T-36 | 5% | 0-20% | month profit of other buildings | `BUILDING` -> `TREASURY` | month end, in `settle` | 3 |
| Income | T-42 | lower 0, middle 3%, upper 5% | lower 0-5%, middle 3-10%, upper 5-20% | lower: `wageBase[s]`; middle: none until P4; upper: `payoutBase[n]` | lower `HOUSEHOLDS[s]`, upper `OWNERS[n]` -> `TREASURY` | weekly, 6.3b | 5 |
| Tariffs (P2, unchanged) | law | | | | (P2) | (P2) | 1 per port or border state, only when `tariffLevel > 0` |

Gate: `taxOpen(world, tables, n, tax)` = P6 `gates.taxOpen` when `world.research` exists, else `centralbank.hasTech` when `tables.techs` exists, else (test model) `testTech[n×5+tax]` (U8, start 1 for head, land, duty; 0 for profit, income; scenarios set it).

Farm buildings (land tax): test model types `farm`, `plantation`; full tables group "Land: ..." except `timbercamp`, `fishery` (P). Farms pay land tax only, never profit tax (P). Treasury-owned buildings pay neither.

### 3.2 Formulas

- Farmhand wage per worker-unit per week `Wf(s)` = `wageWeek(world, tables, s, farmhands)` (test model: `wageWeek(s, -1)`).
- Adults `A(s)` = P4 `households.adults[s]` when present, else `households.pop[s]` (stand-in: pop counts adults; test maps count workers).
- **Head:** `due(s) = rate_head × Wf(s) ÷ 28.8 × A(s)` per week (£0.25 against a £28.8 Farmhand year = 0.868% of a Farmhand's yearly wage per adult; scales with the map's wage).
- **Land / profit** (month end, per building b): `due = rate × max(0, b.profitMonth)`; `b.profitMonth += acct.profit` every week in `settle`, reset after the tax.
- **Duties:** in `noteBuy` (households): `flows.dutyBase[s] += duty[n, g] × cost`; weekly `due(s) = dutyBase[s]` (rate already in). Paid after the purchase: no price wedge in the P1 stand-in (P4 needs may add it).
- **Income:** lower `due(s) = band_lower × wageBase[s]`; upper `due(n) = band_upper × payoutBase[n]`. `noteIncome` is called for: building wages and upkeep wages (`payWages`), site crews (`investment.progress`), public-building bonus (s.5.2). Not for relief.
- **Paid** = `min(eff × due, max(0, payer cash))`. Uncollected (`due - paid`) stays with the payer (design: "uncollected tax stays with the taxpayer"). `baseTotal += due`, `revTotal += paid`, `taxWeek += paid`.

### 3.3 Collection and ramp

- Capacity `cap(s) = Σ tax_offices levels in s × run × 1 point (P) + capBonus[s]`; need `need(s)` = Σ need points of taxes on in n (table above).
- `collect(s) = 0.60 + 0.35 × min(1, cap(s) ÷ need(s))` (need 0 -> 0.95). Recomputed weekly in 6.3b (cheap).
- `ramp(n, t) = 1` if `onWeek = -1`, else `min(1, 0.6 + 0.4 × (week - onWeek) ÷ 52)` (60% -> 100% over 4 quarters, linear by week).
- `eff(n, s, t) = min(collect(s), ramp(n, t))` (design "starts at most 60%"; P: min, not product). Upper band uses the pop-weighted mean `collect` of n.
- Ramp only on the first switch-on (`passed` 0 -> 1). Off then on again: no budget act, no ramp (P).

### 3.4 Changes (commands, s.7)

- One change per tax per calendar quarter: rejected `quarter` when `lastQ[n,t] === q(week)`. A switch, a rate, any band or any duty counts as that tax's change.
- First switch-on needs the budget act: `politics.budgetAct?.(ctx, n, tax) ?? true` (part B owns it; stub passes, P).
- Rates clamp to the range; out of range -> rejected `range`. Gate closed -> rejected `locked`.

## 4. Stage order (all fiscal work)

| Stage | Call | Does |
|---|---|---|
| 0 commands | `fiscal.COMMANDS` | set fields only (orders: `issueOrder`, `repayOrder`); never move money |
| 1 production | `plan` (hook) | `run = min(run, bd.runCap)`; upkeep × `bd.upkeepFund` |
| 1 production | `payWages` (hook) | `noteIncome(s, LOWER, w + u)` |
| 4 clearing | `noteBuy` (hook) | duty base |
| 4 clearing | `production.settle` (hook) | `profitMonth`; month end: `buildingTax(ctx, b)` before the cash checks; payout -> `noteIncome(n, UPPER, amount)`; covers of TREASURY-owned buildings go through `firms.cover` (s.5.4) |
| **6.3b finance** | `fiscal.weekly(ctx)` | in this order: (1) `collectWeekly`: collection rates, effRate, duties, head, income lower, income upper; copy tariffs to `taxWeek[5]`; (2) `budget.runCaps` for next week; `payBonus`; `payRelief`; (3) month end: `monthRing` (unemployment), `works.aiSwitch` (auto), `works.target` + `startSites`, `works.fund`, `budget.infraDecay`, `budget.repay` (orders and auto), `issueOrder` execution, ramp/forced timers; (4) rings: `taxRing`, `intRing` (interest due this week, s.5.3); year end `interestPrev/taxPrev` |
| 6.4 finance | `bonds.weekly` (edited, s.6) | coupons, redemptions, deficit issues; month end: premium, `fiscal.onTaxCrisis`, `fiscal.onDefaultTest` |
| 7 investment | `progress` | works sites build like any site (crews SITE -> HOUSEHOLDS, materials in clearing); finished -> TREASURY-owned building |

Why 6.3b: wages (stage 1), purchases and profits (stage 4) of the week are known; taxes land before bonds read the week's revenue and test the treasury; works sites get cash before stage 7 pays crews.

## 5. Budget lines

`LINE = { ADMIN:0, EDUCATION:1, HEALTH:2, POLICE:3, SUBSIDIES:4, INFRA:5, STATE_WORKS:6, RELIEF:7, WORKS:8, INTEREST:9, REPAY:10 }`. Slider lines 0-7 and WORKS: `0 ≤ level ≤ CAP[publicSpending]`, `CAP = [1.00, 1.25, 1.50]`; when the law steps down, levels clamp at the next 6.3b. INFRA effect capped at 1.0 (above 1 buys nothing, P). INTEREST is fixed (skipping it is default). REPAY uses `pace`.

### 5.1 What each line pays (all `pay(TREASURY[n] -> ...)`, booked in `spendWeek[n, line]`)

| Line | Need (weekly, report) | Payment | Effect of level f |
|---|---|---|---|
| ADMIN (`tax_offices`, `government_offices`), EDUCATION (`school`, `trade_school`, `university`), HEALTH (`hospital`, `sanitation_works`) | Σ over TREASURY-owned buildings of the line: last week's (wages + inputs + upkeep) ÷ max(run, 0.01) | running deficit by `firms.cover` (TREASURY -> BUILDING); bonus `(f - 1) × acct.wages` TREASURY -> `HOUSEHOLDS[s]` when f > 1 | `runCap = min(1, f)` (below 1: fewer staff, idle decay by P1 rule); `effect = f` for P4/P6 readers; EDUCATION writes `research.fund[n] = min(1, f)` (P6 field) |
| INFRA (TREASURY-owned non-public buildings: railways, ports, wagon yards; plus `telegraph_office`, `cable_station`, `telephone_exchange`, `tramway`) | Σ their weekly deficits | deficits by `firms.cover` | `upkeepFund = min(1, f)`; month end: `capacity -= capacity × D × (1 - min(1, f))`, D = 0.004 (railways, ports, works 0.0025) (buildings.md rule 3) |
| POLICE | 0 until part B (unrest) | none | stored |
| SUBSIDIES | `nations.subsidyWeek` (P2 export subsidies, already paid by P2) | report only | stored (P2 keeps its own rule) |
| STATE_WORKS | Σ weekly bills of TREASURY sites with `purpose 'state'` (none started in part A) | `works.fund` rule with purpose 'state', no bonds | stored |
| RELIEF | `k(law) × Wf(s) × J(s)`, jobless `J(s) = u(s) × L(s)` | `f × need(s)` TREASURY -> `HOUSEHOLDS[s]`, weekly | k: none 0, parish 0.4, workhouses 0.3 × 0.6 = 0.18, insurance 0.6 (laws.md 7; P4 owns the full rule) |
| WORKS | s.5.2 | s.5.2 | s.5.2 |
| INTEREST | `Σ bond.rate ÷ 52 × face` (bonds of n) | paid by `bonds.weekly` (COUPON / pay) | booked here from the same sum |
| REPAY | `pace × debt` a month | `bonds.redeemEarly` | s.5.3 |

Check, laws.md relief example: 54k jobless × 0.4 × 0.55 = £11.9k a week; Wf = 2.4 × 12/52 = 0.554 -> £11.96k. Matches.

Unemployment `u(s)`: `uOverride[s]` if not NaN; else P4 `households.jobless[s] / households.labour[s]` when present; else stand-in (test maps) `clamp(1 - E(s) ÷ L(s), 0, 1)`, `E(s)` = Σ private buildings in s of `capacity × run` (jobs) + crews of private sites, `L(s) = households.pop[s]`; full tables without P4: 0. **Private** unemployment leaves works crews out of E. Nation value: L-weighted mean. Month end: push into `uRing`; `avg3`, `avg12` = mean of the last 3 / 12 recorded months (fewer at start, at least 1).

### 5.2 Public works programme (`works.js`)

| Step | Rule |
|---|---|
| Switch (auto, month end) | on when `avg3 > 0.07`; off when `avg3 < 0.055` (R4 rule 2, P). Player (auto 0): `set_works` command; alert `works-advice` when avg3 crosses 0.07 upward (advisor flag) |
| Target (month end, per state of n) | `J*(s) = level_works × 0.6 × max(0, u_priv(s) - 0.03) × L(s) ÷ CREW` (CREW = 20 staff units of Hands on full tables, 1 job on the test model); off -> `J* = 0`. `jobs[s] += 0.25 × (J*(s) - jobs[s])` (test model ramp 25%/month) |
| Live crews | `live(s) = Σ live works sites in s of crewWeeks ÷ weeks` |
| New site (month end, works on) | `gap = jobs[s] - live(s)`; if `gap ≥ max(1, 0.05 × jobs[s])` and < 4 live works sites in s (P): type = railway if open (test model `fromYear`; full tables `gates.buildingOpen` + a rail leg at s), else wagon yard (`wagons` / `wagonyard`, the test model's road stand-in, P); `size = gap × buildWeeks(cpu) ÷ cpu`; `cost = projectCost`; `startSite({ state, type, owner: n, ownerType: TREASURY, purpose: 'works', size, cost, equity 0, loan 0, bank -1, priority: false })` |
| Funding (month end, after new sites) | per live works site i: `want_i = max(0, 1.2 × MONTH_WEEKS[next month] × cost_i ÷ weeks_i - cash_i)`; `F = Σ want_i`; `bonds.issue(ctx, n, { face: F, kind: '20y', purpose: 'works' })` (always bond-paid, P), `worksIssued += sold`; then each `pay(TREASURY[n] -> SITE[i], want_i)` in full, `worksPaid += want_i`, `spendWeek[WORKS]`. Unsold part leaves the treasury short: P3 deficit issue at 6.4 the same week |
| Stop | off: no new sites, `jobs` ramps to 0; live sites finish (P: differs from the test model's 25%/month ramp-down of jobs, s.9 D7) |
| Finished site | `firms.openVintage`: `bd.ownerType = site.ownerType` (TREASURY), no loan; payout -> treasury, deficit -> INFRA line |
| Abandoned (52 stalled weeks, P3) | cash back to TREASURY, no loan to write off |
| Size cap | `level_works ≤ CAP[publicSpending]` (Frugal still allows 100% of need: the programme is open under every step, laws.md 12) |

### 5.3 Debt: interest, repayment, issues

- Debt ratio `d = nations.debt ÷ nations.outputYear` (P3 fields). Premium: P3 `riskPremium` unchanged (debt step +1 point per 0.1 × output above 0.5). UI gauge marks 0.5 / 0.8.
- **Repayment** (month end, 6.3b): `R = min(pace × debt, max(0, treasury - buffer))`, `buffer = 13 × mean weekly spending of the last month` (all lines except REPAY). Auto: only in a **good year**: `avg12 < 0.05` and works off (test model `pw_good`), else 0; `repaying` flips -> reason. Player: whenever `pace > 0`. `bonds.redeemEarly(ctx, n, R)`: bonds of n by coupon rate descending (ties: lower id first), `x = min(face, left)`, holder paid `x` through P3 `payHolder` with op REDEEM (bank: deposits destroyed; owners: pay; foreign: metal ships), `face -= x`, `debt -= x`. `spendWeek[REPAY] += R`.
- **issue_bond** (player, "named project loan"): executed at 6.3b: `bonds.issue(ctx, n, { face, kind, purpose: 'named' })`.
- Interest line and gauge: `interestYear` = 52-week sum of coupons due; `taxYear` = 52-week sum of `taxWeek` slots 0-5. UI red ▲ only when `interestYear ÷ interestPrev > taxYear ÷ taxPrev`.

### 5.4 Hooks in P3 files

- `firms.cover(ctx, b, amount)`: if `ownerType === TREASURY`: pay the whole amount `TREASURY[n] -> BUILDING[b]` (the treasury may go below 0; P3 deficit bonds at 6.4), book `spendWeek[n, lineOf(b)]`, never an overdraft.
- `firms.openVintage`: copy `site.ownerType`, `site.purpose`.

## 6. Bonds and default (edits to `core/finance/bonds.js`)

| Edit | Rule |
|---|---|
| `recordWeek` revenue | `rev = Σ flows.taxWeek[n, 0..5]` (was tariffs only) |
| `serviceYear` (default test) | **interest only**: `Σ face × rate` (P, s.9 D2); maturing dated bonds are rolled over by the deficit issue; a failed rollover is an unpaid week (`unpaid`, already the second test) |
| `defaults30` | weighted: reschedule 1, partial 2, full 2 (design: premium +3 / +6) (P for full) |
| export `redeemEarly(ctx, n, amount)` | s.5.3 |
| month end, after `taxCrisis` | `fiscal.onTaxCrisis(ctx, n, crisis)` every month end (replaces nothing; the P3 alert stays, on change) |
| month end, default test true | `fiscal.onDefaultTest(ctx, n)` instead of `defaultOn(ctx, n, 'reschedule')` |

**Tax crisis** (`events.js`), month end, while `d > 0.8`: auto -> `raiseTaxes(n)` if no tax was changed this quarter: every tax that is on: `rate += 0.25 × (max - rate)` (each income band and each duty > 0 likewise), `lastQ = q`; reason. Player -> `crisis = 1` (card) until `d ≤ 0.8` or a choice: `raise_taxes` (same rule), `cut_spending` (lines 0-7 × 0.8, works off), `risk_default` (nothing). Crisis handled before the default test of the same month end.

**Default test** (P3 `mustDefault`, 52-week cooldown unchanged): auto -> `defaultOn(ctx, n, 'reschedule')` (temperament: P7b). Player -> `defaultOpen = week`, `forced = 1`: lines 0-7 capped at 0.8, works off, repay 0; command `default_choice { level }` -> `defaultOn(level)`, `forced = 0`; unanswered 4 weeks -> reschedule. Partial: alert `relations-hit` for part B diplomacy.

## 7. Commands (`fiscal.COMMANDS`; P7 placeholder names map 1:1)

| Kind | args | Checks (reject code) |
|---|---|---|
| `set_tax_on` | `{ tax, on }` | gate (`locked`), quarter, budget act (`no_act`) |
| `set_tax` | `{ tax, rate }` or `{ tax: 'income', band, rate }` | on, range, quarter |
| `set_duty` | `{ good, rate }` | good in the duty list (`not_dutiable`), T-28, range, quarter (counts for DUTY) |
| `set_spending` | `{ line, level }` | line 0-7, `0 ≤ level ≤ CAP` (`cap`), forced budget cap 0.8 (`forced`) |
| `set_works` | `{ on, level? }` | level ≤ CAP; forced -> on rejected |
| `set_repay` | `{ pace }` | 0-0.03 (P) |
| `repay_now` | `{ amount }` | sets `repayOrder`, paid at 6.3b up to `treasury - buffer` |
| `issue_bond` | `{ face, kind }` | kind in `10y, 20y, perpetual`, face > 0 |
| (`tax_crisis_choice`, `default_choice`) | dropped (R9) | answered with `event_choose { card, choice }` on the M09 card |

Scenario-only: `set fiscal.auto[<nation>]`, `fiscal.uOverride[<state>]`, `fiscal.capBonus[<state>]`, `fiscal.testTech[<nation>][<tax>]`.

## 8. Reason records and alerts (codes; on change only)

| Module | When | Record |
|---|---|---|
| works | auto switch | `kind 'budget'`, actor `{type:'nation', id}`, act `'works_on'` / `'works_off'`, amount avg3, because `[{unemployment_avg3}, {threshold}]` |
| works | site started | `kind 'invest'`, actor `{type:'nation', id}`, act `'build'`, target `{type:'building', id: type}`, where `{state}`, amount size, because `[{crews_target}, {crews_live}, {unemployment}]` |
| works | monthly bonds | P3 `bond issue` record (purpose `works`) |
| budget | auto repayment starts / stops | act `'repay_start'` / `'repay_stop'`, amount R, because `[{debt_output}, {unemployment_avg12}, {pace}]` |
| events | auto crisis raise | act `'tax_raise'`, target `{type:'tax', id}`, amount new rate, because `[{debt_output}]` |
| events | default choice (auto or player) | P3 `bond reschedule / partial_default / default` |
| alerts | | `works-advice` (player, avg3 crosses 0.07), `tax-crisis` (P3), `default-card`, `forced-budget`, `relations-hit`, `command-rejected` (codes above) |

Taxes, relief, line payments, coupons and routine repayments are rules: no records (visible in `flows.taxWeek`, `spendWeek`).

## 9. Design issues found and choices

| # | Issue | Choice |
|---|---|---|
| D1 | Premium "debt level" term (+1% per 50% of debt over a year's revenue) with revenue ~10% of output adds +2 points per 0.1 × output of debt from debt = 0.1 × output: at 0.45 × output +7 points, vs the test model's ~4 (its yield 5.8%), and steeper than the decided "+1 per 0.1 past 0.5" step. Ledger example "5.8% = 3.5% base + 1.4% debt level + 0.9% past default" cannot come from 3% per default | Kept as coded in P3 (money s.12 owns it); **needs Raymond**: drop or cap the revenue term once the output step applies. Coupons are fixed at issue, so old debt keeps its rate |
| D2 | P3 `serviceYear` counts dated principal (10y: face/10 a year): with revenue 0.1 × output the 40% default test fires near 0.27 × output, before the 0.5 and 0.8 marks | Interest only (P); rollover by deficit issue; unpaid week still defaults. Even so, at 0.8 × output with revenue 0.1 × output, interest ≥ 5% passes 40%: crisis and default arrive together (crisis handled first) |
| D3 | Partial default "+6 premium" vs P3 counting every default as 3 points | Weighted memory (s.6) |
| D4 | Works size: capital s.6.2 "share of yearly output, capped by the law's slider cap" vs laws.md 12 "open under every step; cap applies to routine lines"; P7 issue 9 picks `W = k × S52` | Level = share of need, need = test-model hiring rule (0.6 of jobless above 3%); cap 100/125/150% still allows the full programme under Frugal. UI shows it as a share of output. **Needs Raymond** (and P7b must issue `set_works {on, level}`) |
| D5 | Roads: no road building exists; T-01 highway works change legs | Wagon yards (test model's road stand-in) until railways open; highway works on legs later (part B / Phase 8) |
| D6 | "Paid with bonds" vs using a surplus first | Always a 20-year works bond, monthly (P) |
| D7 | Stopping: test model ramps works jobs down 25%/month; sites cannot stop midway without waste | No new sites; live ones finish (≤ 12-24 months). Spending lags the stop (P) |
| D8 | Ramp "starts at most 60%" with collection 60-95% | `eff = min(collect, ramp)` |
| D9 | Farms: land tax and profit tax both? | Land tax only (P) |
| D10 | Income bands: ranges, no start rates; tax ranges otherwise not given | Band minimums; ranges in s.3.1 (P) |
| D11 | Collection points per tax-office level not given | 1 point per level (P) |
| D12 | Head tax in £ vs map money | 0.868% of a Farmhand year's wage per adult, by state wage |
| D13 | Professions, jobless (P4) absent | Stand-ins: households = lower band, owners' payouts = upper, middle idle; jobs-based unemployment on test maps; `uOverride` |
| D14 | "Good years" undefined in the game; P7 adds "no Panic/Depression" | Test model: avg12 < 5% and works off; cap by treasury above a 13-week buffer (else repayment is refinanced by new debt) |
| D15 | "1.5% a month ≈ a 6% income tax" holds only near debt ≈ 0.33 × output (18% of debt a year) | Doc note only |
| D16 | Duties raise no price; owners' purchases untaxed (stand-in) | P4 needs may add the wedge |

## 10. Checks (one year, one seed, `test5`, `PHASE3_CHECKS`; money ledger must hold; `t5_a` pop 2700, `wageWeek` 90/13; month ends 3, 7, 12, 16, 20, 25, 29, 33, 38, 42, 46, 51)

| Scenario | Set-up | Expected |
|---|---|---|
| `p5_head_tax` | start: `fiscal.on[t5_a][land] = 0`; `fiscal.duty[t5_a][cloth] = 0.10` (scenario path, not a command) | head: `revTotal[t5_a][head]` = 0.6 × 0.25 × 90/13 ÷ 28.8 × 2700 × 52 = **5,062.5** (±0.1%); `revTotal[duty] = 0.6 × baseTotal[duty]` (±0.1%); `nations.treasury[t5_a]` end = Σ revTotal (no spending, no debt); money ledger holds |
| `p5_profit_ramp` | start: `testTech[t5_a][profit] = 1`, `capBonus[t5_a0..a2] = 100`; week 0 `set_tax_on {profit}`; week 5 `set_tax {profit, 0.08}`; week 14 the same | `effRate[t5_a][profit]` **0.80** at week 26, **0.95** at week 51 (ramp 0.992 capped by collect 0.95); `alerts.command-rejected` = **1** (week 5, `quarter`); `rate[profit]` 0.08 at end; `revTotal[profit] ÷ baseTotal[profit]` between 0.6 and 0.95 |
| `p5_works` | start: `auto[t5_a] = 0`, `uOverride` a0 0.10, a1 0, a2 0; revenue raised so the works debt cannot trip the 40% default test (D1): `testTech[t5_a][income] = 1`, `on[t5_a][income] = 1` (start tax, no ramp), `band[t5_a][lower] = 0.05` (~29k a year); week 0 `set_works {on, level 1}` | `J* = 0.6 × 0.07 × 1000 = 42`; `jobs[t5_a0]` after month ends: 10.5, 18.375, ... **40.670** at week 51; sites started at months 1-9 and 11 (gap < 1 at months 10, 12): `sites.count` **10**, live crews **40.226**; first site `wagons` size 10.5 × 69 ÷ 34.667 = **20.90**; relief a0 = 0.4 × 90/13 × 100 = 276.92 a week, `spendTotal[t5_a][relief]` **14,400**; `worksPaid ≥ worksIssued`; `bonds.debt[t5_a] > 0`; alert `default-card` 0 |
| `p5_works_ai` | start: `uOverride` all A states 0.08; week 26 event: 0.05 | `works[t5_a]` 0 at week 2, **1 at week 3**, 1 at weeks 29 and 33 (avg3 0.07, 0.06), **0 at week 38** (avg3 0.05); reasons `works_on` 1, `works_off` 1 |
| `p5_crisis_default` | start `finance {t5_a: {capital: 200000}}`; week 10 `bonds [{nation: t5_a, face: 400000}]` (output ~350k a year) | precondition `nations.debt[t5_a] ÷ nations.outputYear[t5_a] > 0.8 at week 12`; alert `tax-crisis` 1; head rate **0.3125** at week 12, **0.359375** at 16, **0.39453** at 29, **0.42090** at 42 (one raise per quarter while in crisis); reason `bond reschedule` 1 at week 12, `bonds.debt[t5_a]@12 ÷ bonds.debt[t5_a]@11` between 0.79 and 0.81 (20% loss plus that week's deficit issue); no second default (cooldown) |
| `p5_repay` | start: `nations.treasury[t5_a] = 1000000`, `uOverride` A states 0.04; week 0 `issue_bond {face 30000, kind 10y}` | `bonds.debt[t5_a]@0` = **30,000** (coupon 5% continent rate + 0.5 - 0.5 gold); 12 month-end repayments of 1.5%: end **30,000 × 0.985^12 = 25,024** (±0.1%); no default (interest 1.5k < 0.4 × revenue ≥ 2.03k from head tax alone); reason `repay_start` 1 |

Tests (`tests/p5-budget.test.js`): collection and ramp table; quarter lock; each tax's payer -> payee and cap by cash; redeemEarly order (dearest first); weighted defaults30; save -> load -> 52 weeks hash equal with fiscal on.
