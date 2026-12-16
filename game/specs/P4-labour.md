# P4 part A spec: professions, jobs, hiring, wages, needs, savings, Cottagers (D1), Servants (D2)

> **Reconcile (specs/INDEX.md; overrides any line below):**
> - **R1** heads are in **thousands** (as `states.pop`, P4-pop, P8). Full tables: `HPS = 1` (su = 1,000 workers = 1 thousand worker-heads), `RU_GOOD = 0.24` goods per ration per thousand heads per month, `RU_LODGING = 1` place per thousand heads per month. Every formula keeps its numbers; the test model is unchanged.
> - **R2** when `world.pop` exists: `W[s,p] = pop.n[g, work] x PW[p]`, `PW = PART ÷ start work share` (0.45 / 0.56 = 0.80357; servants 0.70 / 0.93 = 0.75269; test model 1). Without pop: `heads x PART / HPS` as s.4.1.
> - **R3** with pop on, `households.heads` is written by P4-pop (Σ ages); this spec only reads it. This spec alone writes `households.pop / labour / jobless` (weekly, stage 2).
> - **R4** Lodging multiplier with pop on = `pop.city[s,p] ÷ heads[s,p]` (replaces s.12 issue 9's profession rule).
> - **R5** add `households.cpi` F64 nS (Basic basket C1 at this week's prices ÷ C1 at base prices, set in `setBudgets`) and `households.realSpend` F64 G (actual spending per head per month ÷ cpi, stage 5).
> - **R7 / R31** this package owns `core/people.js` (façade, INDEX s.3): replace the wave-0 stub bodies, keep the names; `stateSums(world)` replaces the `worker/host.js` edit (P9 owns `worker/*`).
> - **R8** law steps come from mirrors written by P5-politics: `nations.landTenure` (default 2), `nations.combination` (default **0 banned**, not 1), `nations.hours` (Wage boards = 3: SHARE +0.03). Create them with these defaults if absent.
> - **R16 / R23** keep the wave-0 hook calls when moving code: `HOOKS.noteIncome` in `payWages` / `payToGroup` (wages and crews), `HOOKS.noteBuy` in `noteBuy`. Floors: `relief = HOOKS.reliefPerWorker(world, s)`, `minWage, union = HOOKS.lawWageFloor(world, s, p)`. Export `wageShock(world, s, mult)`: `wage[s, WP] x= mult`, `wageMonth` likewise (strikes, lockouts).
> - **R18** ledger check `people` (s.10) is renamed **`labour-groups`** (P4-pop owns `people`).
> - **R24** the test professions / needs tables and `staffProf` go into `maps/testmodel` in wave 0 (send the rows of s.11 to the lead).
> - P8 later reads local base prices: `plotYield` uses `markets.base[s, staple]` when it exists (else `goods.basePrice`).

Sources: `lon\design\drafts\v2\labour.md` s.1-9 (owner of wage, hiring, savings rules), `tables\professions.md` s.1-5, 8 (ladders, baskets, servant numbers), `tables\buildings.md` s.1-2 (wage anchor, staff unit, crew), `tables\goods.md` s.2.7, s.3 (weights, services, board), `plans\build_plan.md` Phase 4. Phase 1-3 contracts and `ARCHITECTURE.md` rules apply: `core/dmath.js` only, dense-index loops, typed arrays, money only through `pay` / `payAcross` / `bankOp`, goods only through the `stocks.js` helpers, reasons on change only. **P** = provisional choice made here (tune in build). Issues found: s.12.

**Out of scope (part B / later):** births, deaths, age groups, famine, epidemics; moves between professions (labour s.7), 13-week demotion, training and apprenticeship delays, migration; poor relief payments (P5 pays them, s.9 gives the hook); literacy and education; Cottagers buying farm levels (the ownership flag works, the purchase decision does not exist yet); wage premium (+15%); living-standard lines other than goods; rising expectations; Domestic-service substitutes (laundries, appliances); the Services need group (s.5.6).

## 1. Units and constants (`core/labour/params.js`)

| Name | Full tables | Test model (`!tables.methods`) | Meaning |
| --- | --- | --- | --- |
| `HPS` | 1 (R1; heads in thousands) | 1 | heads per staff unit (su). Staff, openings, workers: su |
| `WF` | 12/52 | 12/52 | month -> week |
| `RU_GOOD` | 0.24 (R1: per thousand heads) | 1 | goods units per ration per head-unit per month (professions s.3) |
| `RU_LODGING` | 1 (R1: per thousand heads) | (no lodging) | lodging units per place per head-unit per month (£0.3 a place) |
| `ANCHOR_WEEK` | 2.4 x WF = 0.553846 | states row `wageWeek` | Farmhand wage per su per week at start |
| `KEEP` | 0.35 | 0.35 | production staff kept when run < 0.35 (labour s.4) |
| `RISE` | 0.25 | 0.25 | share of the gap to target closed per week (up) |
| `STICKY` | 0.99 | 0.99 | wage >= STICKY x wage at month start |
| `SHARE` | 0.6 (+ bargaining s.4.4) | 0.6 | wage-share target, P (0.55-0.7 tune in build) |
| `DRIFT_UP`, `DRIFT_UP_SLACK`, `DRIFT_DOWN` | 0.003, 0.0015, 0.0015 a month | same | s.4.4, P |
| `GUARD` | 0.9 | 0.9 | no market raise when state share12 >= GUARD (P, s.12 issue 3) |
| `MIX_STEP` | 0.10 a month | same | within-group shares move 10% to target |
| `OWNERS_SPEND_WEEK` | 0.06 x WF | same | owners' draw (Phase 1 rate, kept) |
| `SHOP_MADE`, `SHOP_STAPLE` | 0.2, 0.05 | 0 (no shoptrade) | shop trade per unit received |
| `PLOT_SHARE` | 0.8 | 0.8 | plot output value per Cottager worker at base price and fertility 1, x Farmhand start wage |

Per-profession table `PROF` (keyed by professions id; rows in professions table order, index `p`):

| id | PART (workers/head) | wage x anchor at start | save rate | saved from income above | seeks wage work | town (Lodging) |
| --- | --- | --- | --- | --- | --- | --- |
| cottagers | 0.45 | plot (s.6) | tier: 0 / 0.03 / 0.08 | Basic cost C1 | no | no |
| farmhands | 0.45 | 1.0 | 0.01 | Subsistence C0 | yes | no |
| servants | 0.70 | 0.9 (cash) | 0.03 | 0 (all cash income) | yes (servant jobs only) | jobless share only |
| hands | 0.45 | 1.15 | 0.02 | C0 | yes | yes |
| operatives | 0.45 | 1.3 | 0.04 | C0 | yes | yes |
| mechanics | 0.45 | 2.2 | 0.08 | C0 | yes | yes |
| bookkeepers | 0.45 | 1.8 | 0.08 | C0 | yes | yes |
| merchants | 0.45 | 2.0 | 0.15 | 0 | yes | yes |
| professionals | 0.45 | 3.0 | 0.10 | 0 | yes | yes |
| proprietors | 0 | draw (s.7) | 0 (P: the owners' pool is their saving) | - | no | yes |
| gentry | 0 | draw (s.7) | 0 (P) | - | no | no (own houses) |

Test model: PART = 1 for every profession (test pop counts workers); start wage = `wageWeek` for every wage profession, servants 0.9 x `wageWeek`.

Wage profession set `WP` = farmhands, servants, hands, operatives, mechanics, bookkeepers, merchants, professionals.

## 2. World state (`core/state.js`, saved; G = nStates x nProf, group index `g = s x nP + p`)

`world.households` (replaces the Phase 1 stand-in; field `cash` keeps its name so `money.cashCell` changes only its index):

| field | type | meaning |
| --- | --- | --- |
| `heads` | F64 G | people in the group, thousands (R1; part A: changed only by scenarios; with pop on written by P4-pop, R3) |
| `cash` | F64 G | group money (= its deposit, Phase 3) |
| `budget` | F64 G | goods / service orders still payable this week (set by `setBudgets`, cut by `noteBuy`) |
| `incomeAcc` | F64 G | income credited since the last `setBudgets` (every `payToGroup`) |
| `incomeLast` | F64 G | the income `setBudgets` used this week (incl. in kind for Cottagers) |
| `spendPlan` | F64 G | X of s.5.3 this week |
| `level` | F64 G | lambda 0..4 (s.5.3) of the week's actual spending incl. in kind |
| `spendRef` | F64 G | spending per employed head per week, EMA 13 weeks |
| `employed` | F64 G | workers of the group in a job this week (su), any profession's opening |
| `svcWant` | F64 G | servant su the group wants next week (s.8) |
| `svcHired` | F64 G | servants it employs this week (su) |
| `foodFill` | F64 G | staple got ÷ staple ordered this week (1 if none ordered; part B famine reads it) |
| `tier` | I8 nS | Cottager tier 0 plot-bound, 1 smallholders, 2 yeomen |
| `mix` | F64 nS x nSlots | within-need shares; slots = needs rows x their goods, flattened in table order |
| `avail` | U8 nS x nGoods | weeks left of "available" (s.5.2) |
| `pop`, `labour`, `jobless` | F64 nS | per state: sum of heads; workers in WP; jobless in WP (read by P5 relief and unemployment) |

`world.labour` (per group unless said):

| field | type | meaning |
| --- | --- | --- |
| `wage` | F64 G | going wage, money per su per week (Cottagers: plot income per worker; P/G 0) |
| `wageMonth` | F64 G | wage at the start of this month (sticky cap) |
| `noted` | F64 G | wage at the last 'wage' reason |
| `openUp`, `openProd` | F64 G | upkeep / production (incl. sites, servants) openings this week, su |
| `hired` | F64 G | openings of profession p filled this week (own + substitutes), su |
| `fillUp`, `fillProd` | F64 G | fill shares 0..1 |
| `from` | F64 nS x nP x nP | su of donor q in openings of p this week (`[s][p][q]`) |
| `vaMonth`, `wbMonth` | F64 nS | value added / wage bill of private buildings this month |
| `va12`, `wb12` | F64 nS | 12-month EMA (s.4.4) |
| `months` | I32 1 | month ends recorded |
| `plotYield` | F64 nS | plot output per Cottager su per week at fertility 1 |

Buildings gain: `staffFill`, `upkeepFill` (0..1, last week), `plot` (bool), `ownerGroup` (-1, or the Cottagers profession index: Cottager-owned level), `acct.upkeepWages`, `acct.eaten` (plots). Plots: one record per state, id `<stateId>:plots`, type `plots`, appended after `startBuildings` by `initPeople` (indices fixed: nB0 + s). Phase 3 code skips `bd.plot` (investment profit cells, firms mothball / scrap / default, decay).

Nations gain `landTenure` I8 (0 bonded, 1 estates, 2 common land, 3 settlers' grants; row `landTenure` law id; default **2 common land**, P) and read `combination` I8 if Phase 5 adds it (else 1 tolerated).

`STATE_SHAPE_VERSION` stays 1 (no released v2 saves). New ledger check `people` (s.10).

## 3. Where it runs (fixed order)

| Stage | Calls (in order) | File |
| --- | --- | --- |
| 1 production | `services.initBases` (week 0) -> `production.beginWeek` -> `production.plan` (plots: run 1; mothballed/closed 0). **`payWages` and `decay` move to stage 2** | `core/stages/production.js` (edit) |
| 2 labour | (a) month start (`weekOfMonth === 0`): `wageMonth = wage`; (b) `households.ownersDraw`; (c) `labour.openings`; (d) `labour.hire`; (e) `labour.payWages` (buildings, then servants); (f) `production.decay` (moved, s.4.3); (g) `labour.updateWages` (weekly step; month end: drift after it) | `core/stages/labour.js` (new), `core/labour/market.js` |
| 4 clearing | `households.setBudgets` (s.5) at step 1, as now; `production.postSells` realises plots (s.6); `households.postBuys` / `postServiceBuys` per group; `production.settle` pays plots and Cottager-owned levels (s.6) | existing stage file, new `core/households.js` |
| 5 households | `households.afterMarket`: fills, level, spendRef, avail; `labour.recordWeek` (VA, wage bill); month end: `mix` step, P/G surplus cash -> OWNERS, VA EMA roll, unemployment alert; then `households.planServants` (svcWant for next week) | `core/stages/households.js` |
| 7 investment | `investment.progress` pays crews through `labour` fills (s.4.5) | `core/finance/investment.js` (edit) |

## 4. Labour market (`core/labour/market.js`)

### 4.1 Openings (stage 2c), per building b in state s, recipe r, planned run `ru = bd.run`

```
skip if bd.plot or bd.mothballed or bd.closed or capacity <= 0
prod staff x:   openProd[s, x.prof] += x.perCap x capacity x max(ru, KEEP)
upkeep staff x: openUp[s, x.prof]   += x.perCap x capacity x ru
site i (live):  openProd[s, hands]  += crewWk_i x CREW   (crewWk_i as investment.progress; CREW = 20 full, 1 test)
servants:       openProd[s, servants] = sum_e svcWant[s, e]   (planned last week, s.8)
```
Workers `W[s,p] = heads[s,p] x PART[p] / HPS`. Cottagers, Proprietors, Gentry post no wage supply.

### 4.2 Hiring (stage 2d), per state, professions in table order

1. Own: `own_p = min(W_p, openUp_p + openProd_p)`; `from[s][p][p] = own_p`; `jobless_q = W_q - own_q` (q in WP).
2. Substitutes, for p in table order, donors in this order, `take = min(unfilled_p, jobless_q)`:

| opening p | donors q (in order) |
| --- | --- |
| farmhands | hands, operatives, mechanics |
| hands | operatives, mechanics |
| operatives | hands, farmhands, servants, mechanics |
| bookkeepers | merchants, professionals |
| merchants | professionals |
| mechanics, professionals, servants | none (part A) |

3. `hired_p = Σ_q from[s][p][q]`; `fillUp_p = min(1, hired_p / openUp_p)` (1 if openUp 0); `fillProd_p = clamp((hired_p - openUp_p) / openProd_p, 0, 1)` (1 if openProd 0). Upkeep is filled first.
4. `employed[s,q] = Σ_p from[s][p][q]`. Building fills (staff-weighted, P): `staffFill_b = Σ_x x.perCap x fillProd[s,x.prof] / Σ_x x.perCap` (1 if no staff), `upkeepFill_b` likewise over upkeep staff.
5. Effective run: `bd.run = min(ru, staffFill_b x max(ru, KEEP))` (postSells, postBuys, decay read it). Plots: `capacity = W_co - Σ Cottager-owned staff` of the state (Cottagers working their own levels; s.6.3), `run = 1`.
6. Reason (on change): `staffFill_b` crosses 0.95 -> `kind 'hire'`, actor building, act `'short'` / `'staffed'`, target `{type:'profession', id}` of the worst-filled profession, amount staffFill, because `openings`, `jobseekers` (W) of that profession.

### 4.3 Payments (stage 2e) and decay (2f)

| Who | Payer -> payee | Amount (per week) |
| --- | --- | --- |
| building b, prod staff x | BUILDING b -> `HOUSEHOLDS[s,q]` for each donor q | `x.perCap x cap x max(ru,KEEP) x fillProd[s,p] x wage[s,p] x from[s][p][q] / hired_p` (p = x.prof) -> `acct.wages` |
| building b, upkeep staff | same, with `cap x ru x fillUp[s,p]` | -> `acct.upkeep` and `acct.upkeepWages` |
| employer group e, servants | `HOUSEHOLDS[s,e]` -> `HOUSEHOLDS[s,servants]` | `svcHired_e x wage[s,servants]`, `svcHired_e = fillProd[s,sv] x svcWant_e`, cut to `max(0,cash_e) / wage` if short (the cut servants are jobless this week; `employed` lowered) |

Wages are paid at the wage in force before this week's update (2g). Every payment into a group goes through `payToGroup(world, fromType, fromId, s, p, amount)` = `pay(...)` + `incomeAcc[g] += amount`. Decay (moved, P1 rule extended): `lost = capacity x (1 - bd.run x upkeepFill_b) x decayWeek` (unmanned upkeep share of running capacity wears at the idle rate, labour s.5 step 5); plots never decay.

### 4.4 Going wage (stage 2g), each (s,p), p in WP

```
D = openUp + openProd,  L = W  (totals, not vacancies vs jobless: s.12 issue 2)
t = w x (1 + 0.5 x (D - L) / min(D, L)), clamp [0.5 w, 2 w];  D = 0 < L: t = 0.5 w;  L = 0 < D: t = 2 w;  both 0: t = w
t > w and not (months >= 1 and share12[s] >= GUARD):  w' = w + RISE x (t - w)
t < w:  w' = t
month end, drift (after the weekly step):
  share12 = wb12 / va12 (skip drift if va12 <= 0 or months < 1);  tau = SHARE_n / share12  (same factor for all p: ladder kept)
  SHARE_n = SHARE + {banned -0.05, tolerated 0, recognised +0.05}[combination]   (Wage boards +0.03: Phase 5)
  tau > 1:  w' x= 1 + min(tau - 1, D >= L ? DRIFT_UP : DRIFT_UP_SLACK)
  tau < 1:  w' x= 1 - min(1 - tau, L > D ? DRIFT_DOWN : 0)              (no servants: they have no building)
always last:  w' = max(w', STICKY x wageMonth, floor[s,p])
floor[s,p] = max(plotFloor[s] (p != servants, only if heads[s,co] > 0), relief, minWage, union)   relief/minWage/union = 0 until P5
plotFloor[s] = plotYield[s] x yield(s) x mods.output[s,staple] x price[s,staple] x (1 - dues[landTenure])
```
Cottagers' `wage[s,co]` = last week's plot income per Cottager worker (s.6), P/G 0. Reason when `|w' / noted - 1| >= 0.05`: `kind 'wage'`, actor `{type:'state', id}`, act `'rise'` / `'fall'`, target profession, amount w', because `openings` D, `jobseekers` L, `share12`; then `noted = w'`.

VA and wage bill (stage 5, `recordWeek`), private buildings only (not plots, not TREASURY-owned): `vaMonth[s] += acct.profit + acct.wages + acct.upkeepWages` (= revenue - inputs - upkeep goods), `wbMonth[s] += acct.wages + acct.upkeepWages`. Month end: first month `va12 = vaMonth`, else `va12 += (vaMonth - va12) / 12` (same for wb12); `months += 1`; month sums to 0.

### 4.5 Exported helpers (keep the stub's names)

`wageWeek(world, tables, s, prof)` -> `labour.wage[s x nP + prof]` (prof < 0: farmhands); `unemployment(world, n)` -> Σ jobless ÷ Σ labour over n's states; `siteFill(world, s)` -> `fillProd[s, hands]`; `donors(world, s, p)` -> `from[s][p][*] / hired_p`; `payToGroup`; `payToJobless(world, fromType, fromId, s, amount)` (P5 relief: split over WP groups of s by jobless su). `investment.progress`: `work = crewWk x pShare x siteFill(s)`; pays `work x CREW x wage[s,hands]` to the Hands donors by `donors(s, hands)`. `crewWage` / `firms` crew cost: `CREW x wageWeek(hands)`, CREW = 1 in the test model (today's `CREW_UNITS` 20 would make test sites 20x dearer once a test professions table exists).

## 5. Needs and buying (`core/households.js`, replaces `households_stub.js`, same exports)

### 5.1 Quantities

Needs table rows `n` (order = spending order), levels `k` 0 Subsistence, 1 Basic, 2 Comfortable, 3 Prosperous; `Bq[n][k]` = row `basket` (null = 0). Per head per week, need n, level k, profession p:
```
q[p][n][k] = Bq[n][k] x M[p][n] x (k <= 1 ? Gt[p][n] : 1) x RU(n) x WF          RU = RU_LODGING for lodging, else RU_GOOD
```
`M` (professions s.4): Cottagers lodging 0, heat 0.5; Farmhands lodging 0; Servants: staple, lodging, heat x (1 - e_sv), clothing 0.5 (`e_sv` = employed share of servant workers this week); Professionals services 1.5; Proprietors modern 2; Gentry lodging 0, fine 1.5, heat 1.5, household 1.5; any profession with town = no (s.1): lodging 0. Gates `Gt` at k <= 1 (goods.md; ◐ = 0.5, P): household goods 1 for Op and up, 0.5 Fa, Sv, Ha, Cottager yeomen (tier 2), 0 other Cottagers; small comforts 1 for Ha and up, 0.5 Co, Fa, Sv. Domestic service `DS[p][k]` servants per head (professions s.4; k <= 1: 0): Mechanics 0 / 0.04, Bookkeepers 0.04 / 0.08, Merchants 0.08 / 0.15, Professionals 0.1 / 0.2, Proprietors 0.3 / 0.6, Gentry 0.5 / 1.0, Cottager yeomen 0.05 / 0.05, others 0.

### 5.2 Prices (at `setBudgets`, posted prices of the week)

```
avail[s,g] = 4 when markets.supply[s,g] > 0 (services: services.supply) last week, else max(0, avail - 1); a need's first good is always available
share_g (n) = mix[s, slot] over available goods of n, renormalised;   no available good: need n skipped (q = 0)
unit price  P[s][n] = Σ share_g x (price[s,g] + shop_g x price[s,shoptrade])     shop_g = SHOP_STAPLE staple goods, SHOP_MADE clothing / household / comforts / fine / modern goods, 0 heat and services
servant-week Psv[s] = wage[s,sv] + HPS x WF x (1.1 x RU_GOOD x P[s][staple] + 0.5 x RU_LODGING x P[s][lodging])    (board, goods.md: £0.68 a month)
per-head cost  c[s][p][k] = Σ_n q[p][n][k] x P[s][n] + DS[p][k] / HPS x Psv[s];   group  C_k = heads x c_k
mix (month end, stage 5): target_g = weight_g x price_g^-2 / Σ_avail; mix += MIX_STEP x (target - mix); unavailable goods target 0.  Start: target at start prices.
```
Lodging and service-priced needs use `services.price`. The Services need group is skipped in part A (s.12 issue 8).

### 5.3 Spending (stage 4 `setBudgets`, per group g = (s,p), heads > 0)

```
I   = incomeAcc[g] (+ V_plot for Cottagers, s.6); incomeLast = I; incomeAcc = 0
S   = rate_p x fear x max(0, I - Bline_p)        fear = 1.5 if world.fin and banks.phase[n] in {PANIC, DEPRESSION}, else 1
u   = jobless share of the group's workers (0 for Co, P, G)
X   = min(max(0, cash) + V_eat, I - S + u x heads x spendRef)                  (P, G: X = I, s.7)
level lambda:  X < C0: lambda = X / C0 (needs bought in table order, each in full until money ends, last in part)
               C_k <= X < C_{k+1} (k=0,1,2): lambda = k + 1 + phi, phi = (X - C_k)/(C_{k+1} - C_k); every need and DS at q_k + phi x (q_{k+1} - q_k)
               X >= C3: lambda = 4; E = X - C3; spend C3 + f x E, f = 0.5 (others: rest saved), 1 (P, G); the extra buys fine goods only (P, s.12 issue 4)
quantity of good g: Q_n x share_g;   budget[g] = Σ Q x (price + shop markup) - servant cash wages already paid this week (DS portion)
spendPlan = X;  spendRef = spendRef + (X_emp - spendRef) / 13 with X_emp = (I - S) / (heads x (1 - u)) when 1 - u > 0
```
`level` (stage 5) uses the week's actual spending (got x price + V_eat + servant wages) in the same formula. Orders (`postBuys(ctx, book, s, g)`): per group with Q > 0, `{type: HOUSEHOLDS, id: g, qty, bid: budget left / qty, cls: P,G -> ELITE, else HH}`; never more than `budget left / price`. Board goods for hired servants are part of the employer's staple and lodging Q. `postServiceBuys`: lodging as Q; shop trade = Σ_g got x shop_g (as the stub); the `service` (Domestic service) cell gets no household orders: servants are hired in s.4. `noteBuy` as the stub (id = group). Unfilled orders leave money in cash (no same-week rebuy). Reason when `floor(lambda)` changes: `kind 'needs'`, actor `{type:'group', id: 'state:profession'}`, act `'up'` / `'down'`, amount lambda, because `income` I, `basket_cost` C at the old level.

## 6. Cottagers (D1)

### 6.1 Plot (one `plots` building per state)

```
plotYield[s] = PLOT_SHARE x w0[s,farmhands] / base(staple)           (start only; staple = grain; w0 before floors)
recipe: output grain, perCap = plotYield[s] per Cottager su per week, yieldApplies (x farmYield), no inputs, staff, upkeep
made  = plotYield x capacity x 1 x yield(s) x mods.output[s,grain]                     (postSells, as any output)
dues  = {bonded 0.40, estates 0.25, common 0, settlers 0}[landTenure]
V_plot = made x price[s,grain] x (1 - dues)      (setBudgets uses the same expected made)
eaten = min(made, Q_staple of the Cottager plan at X = I - S)  ->  takeHeld + flows.used; acct.eaten; offer made - eaten by offerQty
V_eat = eaten x price[s,grain];  Cottagers buy only max(0, Q_staple - eaten) staple;  money spend X - V_eat <= cash
settle (plots, every week, no buffer): duesPay = min(revenue, dues x made x price)  BUILDING -> OWNERS[n];  rest of cash -> HOUSEHOLDS[s,co] by plain pay (NOT income: V_plot counted it)
wage[s,co] = V_plot / W_co (per su per week)
tier: r = (I / W_co) / wage[s,farmhands]:  < 0.9 plot-bound (rate 0), < 1.3 smallholders (0.03), else yeomen (0.08). Reason on tier change: kind 'cottagers', act 'tier', amount r
```

### 6.2 Cottager-owned levels (`ownerGroup = co`, scenario op only in part A)

Production staff of profession farmhands are posted as Cottager openings filled from the state's Cottager workers first (the rest from Farmhands, at most a third, labour s.3); their wage goes to `HOUSEHOLDS[s,co]` (income). `settle`: payout above the 4-week buffer -> `HOUSEHOLDS[s,co]` (income), covers from the Cottagers' cash (never below 0), then the Phase 3 overdraft. Plot capacity = W_co minus those workers.

## 7. Proprietors and Gentry (owners' pool, Phase 3 kept)

Stage 2b `ownersDraw`: for each nation n, `I_n = OWNERS_SPEND_WEEK x max(0, ownersCash[n])` split over n's P and G groups by heads; per group `draw = min(ownersCash, max(0, I_g - cash_g))`: OWNERS[n] -> `HOUSEHOLDS[s,P/G]` (income). X = I_g, all spent (extra above Prosperous on fine goods). Month end (stage 5): cash above I_g -> OWNERS[n]. A nation with no P/G heads draws nothing. Phase 1's OWNERS buy order at the capital is removed.

## 8. Servants (D2)

Stage 5 `planServants`: `svcWant[g] = DS at the group's spending (lambda, phi) x heads / HPS` from this week's plan (the employer's X at next week's prices is not known: last week's plan is used, P). Stage 2 hires them (s.4.1-4.3) and the employer pays the cash wage; board goods ride in the employer's orders (s.5.3). Servant openings are filled only by Servants. The servant wage follows s.4.4 (no drift; floor: relief only). Dismissal (hired falls >= 10% of last month's in a month): `kind 'fire'`, actor `{type:'state', id}`, act `'dismiss'`, target `{type:'profession', id:'servants'}`, amount su; alert `servants-dismissed` when >= 25% in a month.

## 9. Start (`core/labour/init.js` `initPeople(world, tables)`, called by `createWorld` after `initTrade`)

| Item | Rule |
| --- | --- |
| heads | table `startHouseholds` row `state:profession` (P8) if present; else full tables `pop x share1836`; test model: workers of each wage profession `= pop x D_p / Σ D` (D at run 1 week 0, so every profession has the same fill), Cottagers and Servants 0, Proprietors `0.01 x nation pop` in the capital |
| wage | `ANCHOR_WEEK x ladder` (s.1); then `max(w0, plotFloor)`; `wageMonth = noted = wage` |
| cash | states `hhCash` split over non-owner groups by heads; P/G 0 |
| spendRef | `wage x PART / HPS x (1 - rate)` (Cottagers: plot value per head) |
| mix, avail | targets at start prices; avail 4 where start stock > 0, else first goods only |
| plots | one per state (s.6), capacity = W_co |
| svcWant | one planning pass (s.5.3) with I = start income, cash = start cash, no orders, so week 0 already hires servants |

## 10. Ledger and money

Every flow is a `pay` between existing holders; nothing is minted. `HOLDER.HOUSEHOLDS` id becomes the group index g; nation of a group = `states.nation[(g / nP) | 0]`. Files that must learn it (builder edits after the Phase 3 merge): `core/money.js` (`cashCell`, `moneyTotal`, `nationCash`), `core/finance/banks.js` (holder nation, CUT holder list), `core/trade/tariffs.js` (holder nation), `core/finance/checks.js` (`deposits` rescan), `core/production.js`, `core/finance/investment.js`, `core/finance/firms.js`, `core/services.js`, `core/trade/legs.js` (import `wageWeek` from `core/households.js`), `core/market/clearing.js`, `harness/lib/phase1.js`, `worker/host.js` (per-state sums for snapshots), `tools/scenario.js` (`households.*[state][profession]`), tests and `scenarios/building_setup.json` that read `households.cash[state]`.

New check `labour-groups` (R18; added to the scenario tool's default ledger): heads >= 0; cash >= -1e-9 for every group; `employed <= W + 1e-9`; `Σ_q from[s][p][q] = hired_p <= openings_p`; plots' cash 0 after settle. Goods: plots use `addHeld` / `takeHeld`, so `goods` and `stock-owners` hold.

## 11. Scenarios (test5, 1 year, seed 1, `PHASE3_CHECKS + people`)

Numbers below are hand-computed from s.4-6 (w0 = 6.923077, base grain 10, cloth 40). Test needs table (builder adds to `maps/testmodel/` via `tools/make-test-maps.js`, with a test professions table and `staffProf` on test buildings: farm, plantation -> farmhands; mill -> operatives; ironworks, wagons, railway, port -> hands): staple {grain} basket 1.0 / 1.05 / 1.1 / 1.15; clothing {cloth} 0.1 / 0.25 / 0.5 / 1.0; fine goods {cloth} - / - / 0.1 / 0.5. Per head per month costs C = 14, 20.5, 35, 71.5.

| File | Set-up | Expect |
| --- | --- | --- |
| `p4_basket.json` | default start | a2 Hands: heads 33.3333, hired 30 (u = 0.1), I = 207.6923, S = 2.0, X = `households.spendPlan[t5_a2][hands]@0` = **228.3077**, `level@0` = **2.6331** (Basic +63%); grain ordered 8.3204, cloth 3.6276 a week |
| `p4_sticky.json` | default start (a2 Operatives: L 333.33 > D 300) | `labour.wage[t5_a2][operatives]@0` = **6.853846** (0.99 x w0), `@3` same, `@4` = 6.785308, `@51` = **6.136511** (0.99^12 x w0); never below `0.99 x wageMonth` (`from week 0`) |
| `p4_rise.json` | start: heads a0 farmhands 900, operatives 40, hands 126 | Hands a0: D 140, L 126, t = 1.055556 w; `labour.wage[t5_a0][hands]@0` = **7.019231** (x 1.0138889); `buildings[t5_a0:wagons].run@0` = **0.9** |
| `p4_short.json` | start: heads a1 farmhands 200, operatives 310, hands 115 | Operatives a1 fill 0.5 (no jobless donors): `buildings[t5_a1:mill].run@0` = **0.5**, `acct.wages@0` = **2146.154**; `labour.wage[t5_a1][operatives]@0` = **7.788462** (t = 1.5 w, +25% of the gap) |
| `p4_cottagers.json` | start: heads a2 cottagers 100 (common land) | plotYield 0.553846: `buildings[t5_a2:plots].acct.made@0` = **55.3846**, `acct.eaten@0` = **24.5093** (X = 24.0 a head-month, phi 0.2414), surplus offered 30.875; tier plot-bound (r = 0.8); `labour.wage[t5_a2][cottagers]@0` = 5.538462 |
| `p4_servants.json` | start: heads a1 servants 10 | a1 Proprietors (27 heads) at Prosperous want 0.6 x 27 = 16.2 su; `labour.hired[t5_a1][servants]@0` = **10**; `households.incomeLast[t5_a1][servants]@0` = **62.3077**; `labour.wage[t5_a1][servants]@0` = **6.713654** (0.9 w0 x 1.0775); plus `p4_year.json`: plain year, ledger holds, `money.total` = start, no group cash < 0, unemployment printed monthly |

## 12. Design issues found and choices made

| # | Issue (source) | Choice |
| --- | --- | --- |
| 1 | At reference prices the first methods already pay about **0.79 of value added** in wages (grain farm: wages 21.6 + 2.16 + upkeep 1.2 = 24.96 of VA 34 - 2.5 = 31.5; cotton mill 32.2 of 40.65), so a 0.6 target drifts every 1836 wage down (buildings.md s.1 vs labour s.6). Later methods sit near 0.6 (steam spinning 0.61) | **P:** down-drift at half rate (0.15%/month) and only when L > D; up-drift as designed. Owner to decide: accept the slide, start SHARE at 0.75 (model3's value), or drift up only |
| 2 | "openings - jobseekers" read as vacancies vs jobless is bang-bang (one side is always 0 with instant hiring) | totals: D = all openings, L = all workers of the profession. No frictional allowance (build plan drops the 3% floor), so any unemployment above about 2% gives the full 1%/month fall |
| 3 | Nothing in part A lowers openings when wages rise (glut rule ignores cost; methods are Phase 6; moves and migration part B): a short state's wage climbs without limit. test5 starts a0 and b3 3.8% short (jobs 1,040, pop 1,000) | **P:** no market raise while the state's share12 >= 0.9 (model3 stopped raises at 0.75) |
| 4 | Servant demand: labour s.2 (per 100 people: Gentry 60, Proprietors 50, Merchants and Professionals 15) vs professions s.4 (per head by level: Gentry 0.5 / 1.0 ...). Recount with s.4 and the 1836 levels gives about 2.6 per 100, not 3.2; supply is 4% x 0.7 = 2.8, so the servant wage starts drifting down. Spending above Prosperous on "fine goods and domestic service" would double owners' servants | professions s.4 used; the extra above Prosperous buys fine goods only (P) |
| 5 | Need gates ◐ (goods.md) undefined; professions s.3 costs and 1836 levels were computed with no gates | ◐ = 0.5 at Subsistence and Basic (P); Farmhands' 1836 level moves from Basic +2% to about Basic +10% |
| 6 | Plot income 0.8 x Farmhand: gross or after dues? Under Bonded tenancy 40% dues exceed what is left after the family eats (about 56% of output) | 0.8 = gross output value at base price and fertility 1; dues paid from sales revenue, capped at it. Default land law Common land (P) |
| 7 | Food balance with the 0.24 ration: 1836 supply about 0.34 grain a month per 1,000 people (Farmhands 0.108 su x 1.79 + Cottagers 0.158 su x 0.96) vs demand about 0.26: about 30% surplus | kept; check in build with P8's converged start (professions s.3 asks for it) |
| 8 | Services need (N3) has no priced good (schooling and medicine state-provided, fares unpriced, "£2.5 assumed") | skipped in part A; its money goes up the ladder |
| 9 | Lodging is "towns only" but towns come with cities (part B) | by profession: Ha, Op, Me, Bk, Mr, Pf, Proprietors and jobless Servants pay; Co, Fa, Gentry, employed Servants do not (P) |
| 10 | One owners' pool per nation (Phase 3) vs Proprietor / Gentry households saving 30% | P/G spend the 6%/month draw in full; the pool is their saving; idle cash returns monthly (P) |
| 11 | "Production staff x how busy (min 35%)" (labour s.4) makes buildings below run 0.35 pay more wages than Phase 1 | applied (KEEP); Phase 1-3 golden traces re-recorded |
| 12 | Test model: `CREW_UNITS` 20 would apply once a test professions table exists | CREW = 1 in the test model |
| 13 | Servant openings need the employer's plan before hiring, but budgets are set after hiring | last week's plan (stage 5); week 0 from the start plan |
