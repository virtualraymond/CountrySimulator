# P4 part B spec: population, ages, births and deaths, profession moves, migration, overseas people, cities and Lodging, cholera, expectations

> **Reconcile (specs/INDEX.md; overrides any line below):**
> - **R2** workers = working-age x `PW[p]` (P4-labour constant: 0.80357; servants 0.75269; test model 1). Every `0.75` below (seekers fallback, `x x 0.75 ≤ openings`, `freeLand −= x x 0.75`) reads `PW[p]`. Labour share at the s.5.5 steady state = 0.563 x 0.80357 = **0.452** (DE1 closed).
> - **R3** this spec writes `households.heads[g] = Σ_a pop.n[g, a]` after every `moveGroup` and at step 9, and `households.adults[s]`; it does **not** write `households.pop` (P4-labour's). `initPop` takes the start from `households.heads[g]` x the s.2 age mix (not from `states.pop x share1836`); test model: all start people in the work age.
> - **R6** add `pop.lit` F64 S x P (owner here): start = states row `literacy` ?? nations row `literacy` ?? 0.30 (P); at the year-end month: `lit += 0.05 x (schoolRate[s] − lit)` with `progress.svc.schoolRate[s]` when present (else unchanged); `moveGroup` carries it head-weighted; literate-only rules (s.7) use it. `inputs.lit` reads `pop.lit` (no P4-labour field).
> - **R5** `lsExpect` and `E` feed the façade `lsRatio = realSpend ÷ E` (P5-politics reads it); `realSpend`, `cpi` come from P4-labour.
> - **R8** law steps are read from P5-politics mirrors `nations.movement` (default 2), `nations.immigration` (default **1 passports**), `nations.housing` (default 0); create them with these defaults if absent. Exit rule = movement step (0 banned, 1 taxed 8 weeks, 2 free): field `nations.exitRule` dropped. Command `popLaw` dropped (scenarios `set nations.movement[...]`; the game uses P5-politics `set_law`); `quarantine`, `consent` stay. Immigration factor per laws.md: **Closed 0.1, Passports 0.6, Open 1.0, Assisted 1.0** + the treasury fare (s.10 row kept); the s.8.2 `entry` factor is 1 for moves inside one nation.
> - **R16** the Housing rent cap goes through `HOOKS.rentCap(world, s)` (register it; no `services.js` edit). The `popWeekly` call in stage 5 and `initPop` / `initPopShape` are pre-wired by wave 0.
> - **R18** `people`, `people-moves`, `people-ok` are this spec's check ids (P4-labour's renamed `labour-groups`).

Sources: `lon\design\drafts\v2\pop.md` (s.2-7), `tables\professions.md` (s.1, 3, 4, 8), `tables\overseas.md` (s.7), `labour.md` s.1, 3, 7, 8 (interface only), `world.md` s.4-5. Rules of `ARCHITECTURE.md` and the P1-P3 CONTRACTS apply (no `Math.random`, `dmath` only, dense loops, typed arrays, every payment via `money.pay` / `tariffs.payAcross`, reasons on change only). P = provisional (tune in build); DE = design error or gap fixed here (s.12).

Units: people in **thousands** (Aurelith `states.pop` is thousands); money in the nation's currency, so cash ÷ people = money per head (full tables: £ per head). Wages per **worker per month**. `mf` = month fraction = `MONTH_WEEKS[month] × 12/52` (4-week month 0.923, 5-week 1.154; 12 month ends = exactly one year). "x a month" rates are applied as `x × mf`; "x a year" rates as `x × mf / 12`.

## 1. Files (builder creates and owns)

| File | Contents |
|---|---|
| `core/pop/params.js` | every constant below (`POP`), per-profession constants keyed by profession id (s.2), overseas people profiles keyed by region id (s.8.1) |
| `core/pop/state.js` | `initPopShape(world, tables)` (called by `createWorld`), `initPop(world, tables, rng)` (called by `createSim`, option `pop = true`; false keeps P1-P3 goldens), `idx(s,p,a)` |
| `core/pop/inputs.js` | the only reader of P4-labour fields (s.3); applies `pop.pin` overrides (scenarios) |
| `core/pop/move.js` | `moveGroup(ctx, from, to, frac, opts)`: the one place people move (ages, cash, literacy, expectations, ties, flows) |
| `core/pop/vital.js` | famine counters (weekly), births, deaths, ageing, net cap (monthly) |
| `core/pop/city.js` | city people, places, slums, sanitation cover, disease pressure, rent memory |
| `core/pop/disease.js` | region cholera levels, seeding, spark, spread, cholera and typhus deaths |
| `core/pop/professions.js` | promotion and demotion rules (s.7) |
| `core/pop/migration.js` | prospects, move cost, internal and between-nation moves, out-cap (s.8) |
| `core/pop/abroad.js` | emigration, immigration, returns, remittances (s.8.3-8.5) |
| `core/pop/expect.js` | 5-year consumption memory (s.9) |
| `core/pop/checks.js` | `PHASE4_CHECKS` additions (s.11) |
| `core/stages/population.js` | `runPopulation(ctx)`: s.4 order; wired in `tick.js` replacing the `population` noop |
| `tests/p4-pop.test.js`, `scenarios/p4_*.json` | s.13 |

Small hooks in files others own (one call or line each): `core/stages/households.js` calls `popWeekly(ctx)` after `afterMarket` (P4-labour owns the file); `core/state.js` calls `initPopShape`; `core/tick.js` `createSim` calls `initPop`; `core/services.js` clamps the `lodging` price to `pop.rentCap[s]` when > 0 (Housing law, s.6.4); `core/commands/index.js` adds `popLaw`, `quarantine`, `consent`; `tools/scenario.js` learns the `age` axis (`child`, `work`, `old`) and the `pop.*` paths (s.13).

## 2. Per-profession constants (`params.js`, keyed by id; not table edits)

| Profession | city | mobility m_p | age mix at start (child/work/old) | servant beds per head | births × |
|---|---|---|---|---|---|
| cottagers | no | 1.0 (0.5 for the yeoman share, P4-labour `yeomanShare[s]`) | .37/.56/.07 | 0 | 1 |
| farmhands | no | 1.0 | same | 0 | 1 |
| servants | share `svCity[s]` (s.6.1) | 1.0 | .05/.93/.02 (0.7 workers per head) | 0 | 0.6, births go to **hands** children (labour s.7) |
| hands, operatives | yes | 1.0 / 0.5 | .37/.56/.07 | 0 | 1 |
| mechanics, bookkeepers, merchants, professionals | yes | 0.25 | same | 0 / 0 / 0.04 / 0.04 | 1 |
| proprietors | yes | 0.05 | same | 1/6 | 1 |
| gentry | no (own houses: no rent, never slum) | 0.05 | same | 1/4 | 1 |

Jobless working-age people have mobility 1.0 whatever their profession. Under Movement = Tied to the land, cottagers and farmhands have m = 0 unless `nations.consent[n]` (Gentry's consent decree).

## 3. Interface with P4-labour (part A): what this spec reads and writes

Read only through `core/pop/inputs.js` (a rename touches one file). Per state × profession unless said. Units as stated.

| Read | Meaning | Fallback if absent |
|---|---|---|
| `wage[s,p]` | going wage per worker per month (cottagers: plot income per worker; proprietors, gentry: income per head) | P1 `wageWeek × 52/12` |
| `jobless[s,p]`, `seekers[s,p]` | working-age seekers without work / all seekers (thousands) | 0 / 0.75 × working-age |
| `openings[s,p]` | vacant jobs (thousand workers) | 0 |
| `fedWeek[s,p]` | this week's staple fed share (own plot, board and purchases ÷ ration) | `markets.hhFill` of the staple goods, mean |
| `lit[s,p]` | literacy 0..1 of people 15+ | professions.md start literacy (leader value) |
| `realSpend[s,p]` | consumption per head per month at base prices | spend ÷ CPI; CPI = Basic basket at prices ÷ at base |
| `realIncome[s,p]` | income per head per month ÷ CPI | `wage × workersPerHead ÷ CPI` |
| `ls[s,p]` | living standard 0-20 (before this spec's expectation term) | 7 |
| `level[s,p]` | basket level reached 0..4 (1 Subsistence ... 4 Prosperous) | 2 |
| `yeomanShare[s]`, `plotIncome[s]` | cottager share owning farm levels; plot income per worker on free land | 0; farmhand wage |
| `hhId(s,p)` | HOLDER.HOUSEHOLDS id of the group (cash per head = cash ÷ people) | `s` (one pool per state: same-state moves pay nothing) |
| `lowerJobs(ctx)` | list `{s, p, q, workers}` in a lower job 13+ weeks | none |

Written by this spec, read by part A and others: `pop.n` (people), `pop.city[s,p]` (city people who pay rent: part A sizes Lodging orders from it), `pop.famine[s,p]`, `pop.lsExpect[s,p]` (points added to living standard), `households.heads[g]` = Σ ages of the group (R3; P4-labour then derives `households.pop[s]`), `households.adults[s]` = Σ ages work + old (P5 reads it). Part A must derive jobless from `pop.n` each week (never store a jobless stock that moves would leave stale).

## 4. Timing (tick stages unchanged)

**Stage 5 households (weekly), after `afterMarket`: `popWeekly(ctx)`**
1. Famine counters per (s,p): see s.5.4.
2. Month accumulators: `fedSum[s,p] += fedWeek`; `lodgAcc[s] += services.sold[s, lodging]`; `trafficAcc[s] += Σ legs.used on legs touching s + legs.portUsed[s]`; `weeksAcc += 1`.

**Stage 8 population (monthly, `date.monthEnd`), `runPopulation(ctx)`, in this order**
1. `inputs.read` (+ pins). First month end only: freeze `pop.ref` (s.5.2, s.8.1).
2. `city.update`: city people, places, slums, cover, pressure, rent memory (s.6).
3. `disease.month`: region levels, seed/spark, spread, cholera and typhus deaths (s.6.5) (switch `epidemics`).
4. `vital.month`: births, deaths, ageing, net cap (s.5) (switch `vital`).
5. `professions.month` (s.7) (switch `professions`).
6. `migration.plan` (internal + between nations) and `abroad.planOut` (emigration) -> out-cap per state (s.8.2) -> `moveGroup` in dense order (state, profession, destination).
7. `abroad.inflow`: immigration, returns, remittances (s.8.4-8.5) (switch `overseas`).
8. `expect.month` (s.9).
9. Totals: `households.pop/adults`, `pop.month` report row, year ledger, reasons on change, zero accumulators.

Why: ageing and deaths use the month's fed share and housing measured first; moves use this month's prices and jobs (all of stages 1-7 ran); births land before moves so children move with families.

## 5. Ages, births, deaths

### 5.1 Shape
`pop.n[(s × nP + p) × 3 + a]`, a = 0 child (0-14), 1 work (15-59), 2 old (60+). Start: `states.pop[s] × share1836[p]` (states row `profShares` overrides) × the age mix of s.2.

### 5.2 Births (per group, per month)
```
B = 40 × fB(fed) × (1 − 0.25 × lit) × (1 − 0.15 × cityShare_s) × fI(r) × frontier × births×_p     [per thousand a year]
births = B/1000 × N_g × mf/12      -> children of p (servants -> hands)
```
- `fed` = month mean fed share (fedSum ÷ weeksAcc). `fB = clamp(fed, 0.7, 1)` (1.0 fed, 0.7 at fed ≤ 0.7).
- `cityShare_s` = city people ÷ people of state s (state-level, P).
- `r = realIncome[s,p] ÷ pop.ref.income` (ref = continent people-weighted mean real income per head, frozen at the first month end). `fI(r)`: r ≤ 1: min(1.05, 1 + 0.1(1 − r)); 1-2: 1 − 0.2(r − 1); 2-3: 0.8 − 0.1(r − 2); > 3: max(0.6, 0.7 − 0.05(r − 3)) (P; design gives 3 points only).
- Policy factors: frontier ×(1 + 0.10 × min(1, freeLand_s ÷ (0.1 × workers_s))) (pop s.2 "up to ×1.10"); others (Education law etc.) are later multipliers, 1 now.
- Check (1836, professions.md shares, lit 0.15, city 10%): weighted fI × births× = 0.981 -> 40 × 0.981 × 0.9625 × 0.985 = **37.2‰** (design "about 38": OK).

### 5.3 Deaths (per group, per month)
```
D = max(14, 32 × fD(fed) × health_n × fC_g)                    [per thousand a year]
fC_g = 1 for country groups; city groups: (1.25 − 0.25 × cov_s) × (1 + 0.2 × slumShare_g)   (Building codes: 0.1 instead of 0.2)
deaths_a = mAge_a × D/1000 × n_a × mf/12,   mAge = {child 1.5, work 0.4, old 3.1}
```
- `fD(fed)` piecewise linear: fed ≥ 1: 1.0; 0.85: 1.3; 0.70: 2.0; 0.55: 3.0; below 0.55 slope continues to a cap of 4.0 at 0.40.
- `health_n` = `nations.health[n]` (1.0; P6 techs multiply in: vaccination 0.93, medicine 0.92, hospitals up to 0.92).
- mAge weighted by the start mix = 0.37×1.5 + 0.56×0.4 + 0.07×3.1 = 0.996, so the crude rate is D (DE1).
- **Net cap** (per group): births − normal deaths ∈ [−0.04, +0.03] × N × mf/12. Over the floor: scale all normal deaths down (k = (births + 0.04 N mf/12) ÷ deaths). Over the ceiling: births cut. Cholera and typhus deaths are **outside** the cap (DE6).
- Deaths and births move no money (cash per head of the group changes).

### 5.4 Famine (weekly counters, `pop.famCnt` I16, `pop.famine` U8)
Not in famine: fedWeek < 0.60 -> cnt += 1, else cnt = 0; cnt reaches 12 -> famine = 1, cnt = 0, alert `famine` + reason. In famine: fedWeek > 0.75 -> cnt += 1, else cnt = 0; cnt reaches 4 -> famine = 0 (18 Dec 2026: was 0.80 / 8 and 0.90 / 8). Famine effects: emigration and migration push ×3 (s.8), typhus (s.6.5). Death and birth effects come from `fed` directly (s.5.2-5.3).

### 5.5 Ageing (monthly, after deaths)
`up_child = 0.049 × n_child × mf/12` -> work; `up_work = 0.013 × n_work × mf/12` -> old (same profession). Steady state at 1836 rates (B 38, D 32): child 0.368 / work 0.563 / old 0.069, so labour = 0.563 × 0.75 = **0.42** of people (design ~0.45) (DE1).

## 6. Cities, Lodging, health

### 6.1 City people
`Pc_g` = all ages of city professions; servants: `svCity[s] = (Σ beds of city employers) ÷ (Σ beds of all employers)` with beds = heads × s.2 column (gentry country). Live-in servants and gentry pay no rent and are never slum. `Pr_s` = rent-paying city people = Σ city groups except servants. `pop.city[s,p]` = rent-paying city people of p.

### 6.2 Places and slums (only where a `lodging` service exists; else Ps = 0, κ = 1)
- Lodging unit = **1 place-month per thousand people** (services table, base 0.3; tenements: timber rows 30, brick terraces 40, model dwellings 48 a level a month; Basic basket 0.5 place per head) (DE7).
- `H_s` (places, thousands) = Σ tenement buildings in s of capacity × lodging output a month (test model: × outPerJobWeek × 52/12).
- `housedMax = lodgAcc[s] ÷ (0.3 × weeksAcc × 12/52)` (people who got at least the Subsistence 0.3 place). `Ps = clamp(Pr − housedMax, 0, Pr)`.
- Slums are filled bottom-up by wage multiplier: hands, operatives, bookkeepers, merchants, mechanics, professionals, proprietors. `slumShare_g = slum_g ÷ Pc_g`.
- Slum dwellers: death factor s.5.3, double weight in pressure, −1.5 living standard (part A reads `pop.slum`). Their rent is whatever part A's buying gave them (P: no separate slum-bed good yet).
- Empty tenements decay by the existing P1 idle-decay rule (run follows sales), 0.4% a month of the idle share; nothing new.

### 6.3 Sanitation and pressure (0-100)
```
cov_s = min(1, 20 × Σ sanitation_works levels × run ÷ Pc_s)               (20 thousand city people a level)
κ_s   = 0.5 × (Pr + Ps) ÷ max(H_s, 0.05 × Pr)     (1.0 = everyone at Basic 0.5 place, no slums), cap 4
fb_s  = clamp((fedCity − 0.8) ÷ 0.2, 0, 1)        fedCity = Pc-weighted month fed of city groups
traffic_s = 10 × min(2, trafficAcc[s] ÷ mean over states of trafficAcc)
pressure_s = clamp(60 × κ × (1 − cov) × (1 − 0.5 × fb) + traffic, 0, 100)
```
Worked: Halsund-like port, Pr 280, H 154, fed 1, cov 0, traffic 15: κ 0.909 -> 27.3 + 15 = **42** (can receive cholera, no spark). Same city hungry (fb 0): 69.5. Scenario 6: Pr 400, housedMax 200, H 120 -> Ps 200, κ = 0.5 × 600/120 = 2.5 -> 60 × 2.5 × 0.5 = **75**.

### 6.4 Rent memory and Housing law
`rentAvg[s] += (price_lodging − rentAvg) × mf/60` (5-year memory; init = price). Housing law (`nations.housing`): 0 No housing rules; 1 Building codes (slum death 1.1 instead of 1.2); 2 Rent controls (`rentCap[s] = 1.2 × rentAvg`, services.js clamps); 3 Public housing. Tenement cost +25%, private building −50% under caps, and public tenements are investment / budget rules: **deferred to P5** (P5 spec owns projects).

### 6.5 Disease
**Region cholera level** `A_r` (0..1), start: Jade Coast 0.4, Southern Isles 0.3, Old Realms 0.2, Far Prairies 0.1 (test regions by profile, s.8.1). Monthly, stream `population`, regions in order: `A += 0.05 × (A0_r − A) + 0.03 × normal()`; then `chance(1/120)` -> A += 0.5 (a pandemic wave); clamp 0..1. Two draws per region per month, always.

**Seeding** (one `chance` per state per month, always drawn, dense order):
```
Ā = Σ_r A_r × tradeShare_r      tradeShare_r = region's share of last 4 weeks' overseas lots (wkSent + wkBought)
p_port  = port states only: min(0.5, 0.02 × Ā × min(2, portUsed_s ÷ mean portUsed of ports)) × (1 − 0.8 × quarantine_n)
p_spark = pressure > 80 ? 1 − (1 − 1/400)^weeks : 0         (4-week month 0.0100, 5-week 0.0125)
p = 1 − (1 − p_port)(1 − p_spark)     (no draw effect if the state is infected or immune)
```
Busy port, Ā 0.3: 0.6% a month = one outbreak in about 14 years; in a wave (Ā 0.8) 1.6% a month.

**Outbreak**: `cholera[s] = 13` weeks; `immune[s] = week + 104`. Each month end while active: `deaths_g = Pc_g × 0.04 × pressure/100 × 0.5 × min(weeks, left)/13` for city groups (by ages pro rata to people), `left −= weeks`. Total over a season = Pc × attack × 50% (≤ 2% of city people at pressure 100: the design's "1-2% of its people" means city people, DE10).
**Spread** (deterministic, P): at each month end an active state infects every neighbour t by a land leg, and every Aurelith port t with a live route (flow > 0) over a sea step, when pressure_t > 30, t not active and not immune. t starts at that month end (deaths from the next month). DE9.
**Typhus**: groups in famine: extra deaths = 10‰ a year × pressure/100 × (1 + slumShare_g) × N_g × mf/12 (P).

## 7. Profession moves (monthly per state; professions.md s.8, labour s.7)

`gap = min(2, w_to ÷ w_from − 1)`, move only if gap > 0. Servants' wage counts board: `w_sv = wage_sv + 0.3 × wage_farmhands`. Movers x are **working-age**; `moveGroup` takes the same fraction of children and 0.25 × that fraction of the old (families). Openings: a destination q's requests from all rules are scaled so Σ x × 0.75 ≤ openings_q (pro rata). Rates computed from start-of-step values (order-free).

| # | From -> to | Eligible working-age | Rate × mf | Condition |
|---|---|---|---|---|
| P1 | cottagers -> farmhands, hands (each) | all | 0.03 × gap | w_to > 1.2 × plot income; openings |
| P2 | cottagers, farmhands -> servants | all | 0.02 × gap (dest = w_sv) | openings |
| P3 | farmhands -> hands, operatives | all | 0.02 × gap | openings |
| P4 | servants -> hands, operatives | all | 0.03 × gap (source = w_sv) | openings |
| P5 | servants -> merchants | literate (lit × n) | 0.003 | cash/head ≥ 26 × weekly spending/head; openings |
| P6 | hands, operatives -> mechanics | literate | 0.01 × gap | openings |
| P7 | literate of cottagers, farmhands, servants, hands, operatives, mechanics -> bookkeepers, merchants | literate | 0.01 × gap | openings |
| P8 | literate -> professionals | university places | 0 until P6 adds places | — |
| P9 | merchants, mechanics -> proprietors | all | 0.002 | cash/head ≥ X = 10 × farmhand monthly wage (P) |
| P10 | gentry -> proprietors | all | 0.002 | cash/head ≥ X (DE13) |
| P11 | proprietors -> gentry | all | 0.001 | cash/head ≥ X; Land tenure = Estates |
| P12 | servants -> hands ("leave service at marriage") | all | 0.008 | none (pop open point 1a; DE14) |
| D1 | jobless of any wage profession -> cottagers | jobless | 0.05 | freeLand_s > 0; x × 0.75 ≤ freeLand; freeLand −= x × 0.75 |
| D2 | jobless servants -> cottagers (if free land) else hands | jobless | 0.10 | — |
| D3 | proprietors -> merchants (lit share) / bookkeepers | all | 0.02 | `poorMonths` ≥ 12 (level < 3 Comfortable) |
| D4 | gentry -> professionals (lit share) / bookkeepers | all | 0.01 | `poorMonths` ≥ 24 |
| D5 | lower job 13+ weeks -> that profession | `lowerJobs` workers | all | P4-labour hook |

Bonded tenancy: rules from cottagers × 0.25. Literate-only rules move people with literacy 1 (source literacy recomputed). Yeoman foreclosure and enclosure are part A / P3 firms (labour s.3).

## 8. Migration (monthly; one prospects rule)

### 8.1 Prospects (per working-age person per month, gold)
```
P(s,q) = par_n × max( (wage[s,q] + board_q) × (1 − jobless/seekers) − rent_q(s) + 0.02 × wage_farmhands(s) × ls[s,q],
                      landPath(s) )
board_q = servants ? 0.3 × wage_farmhands(s) : 0      (board comes with the job, so it carries the job chance; warm-up converge fix, was added in full)
rent_q(s) = rent-paying city profession ? price_lodging(s) × 0.5 ÷ 0.45 : 0         (Basic place per head ÷ workers per head)
landPath(s) = freeLand_s > 0 and Land tenure ∈ {none set, Common land, Settlers' grants} ? plotIncome[s] : 0
P_home floor: 0.1 × par × wage_farmhands(s)
```
Destination options for group (s,p): same profession q = p; for cottagers, farmhands, servants, hands, operatives and the jobless of any profession also q ∈ {hands, servants} and the land path. Best (destination, q) by net gap; ties -> lowest state index, then table order.

Region prospects `P_r(q) = wRef_r(year) × pop.ref.handWage × wageMult_q ÷ wageMult_hands + landBonus_r × pop.ref.handWage`. `pop.ref.handWage` = Hands-weighted mean Hands wage × par at the first month end. Profiles (`params.js`, by region id; test map: `test_west` = Old Realms, `test_east` = Far Prairies):

| Region | wRef 1836 -> 1900 (linear) | land bonus | k_in (immigrants a year per unit net gap × nation people) | push | sends (q shares) | lit |
|---|---|---|---|---|---|---|
| old_realms | 1.15 -> 1.70 | 0 | 0.010 | ×3 in a hungry spell: start year drawn at `initPop` uniform 1845-1848, length 2-4 years (`population` stream) | mechanics .40, merchants .15, hands .30, professionals .15 | 0.7 |
| far_prairies | 1.40 -> 1.90 | 0.5 to 1890, linear to 0 by 1900 | 0 (returns only) | — | — | — |
| southern_isles | 0.70 -> 0.95 | 0 | 0.003 | ×1 (sugar slump ×1.5: hook) | hands 1.0 | 0.1 |
| jade_coast | 0.45 -> 0.60 | 0 | 0.004; 0 before 1850 | ×3 1850-1864 | hands .90, merchants .10 | 0.1 |

### 8.2 Move cost, flow and caps
```
cost weeks c_w = passage × lawMult + border + exitFee + strange
   passage: land = legs.transitWeeks of the cheapest land path (road 1/leg, rail 0.25, river/canal 0.5; ≤ 8 legs)
            overseas = sail weeks from the port's sea zone (steam port ×0.5) + land weeks to that port (own nation's ports only)
   lawMult (internal and leaving): Movement law Tied ×4, Internal passports ×2, Free ×1
   border = 13 between Aurelith nations (P); strange = 39 overseas (P, DE5); exitFee = 8 if exit Taxed (paid, s.10), exit Banned -> no move
   chain: c_w × (1 − 0.5 × min(1, ties ÷ (0.05 × N_s)))      ties = ties[s,t] (states) or abroad[s,r] (regions)
gap_net = P_dest ÷ P_home − 1 − c_w/52
rate = 0.02 × gap_net × push × entry × mf  (≤ 1)       push = 3 if famine[s,p]; entry: Immigration law of the destination nation: Closed 0, Passports 0.5, Open 1, Assisted 1 (overland)
movers_work = rate × mobile, mobile = jobless + m_p × (work − jobless);  children same fraction of the group, old 0.25 × fraction
```
**Out-cap per state** (all internal, cross-border and overseas exits together): month total ≤ 0.01 × mf × N_s and Σ of the last 12 month ends (`outRing`) ≤ 0.06 × N_s; over -> every planned exit of s scaled by the same factor; reason `cap` on change. Entries are not capped except by berths (s.8.3).

Worked (scenario 3): Hands, home wage 1.0, destination 1.4, one road leg, free movement, no rent, jobless 0: gap 0.4 − 1/52 = 0.381 -> rate 0.762% × mf of the group -> **6.66** thousand in a 4-week month from 1,000; the 6% year cap binds in month 9.

### 8.3 Emigration (overseas, `abroad.planOut`)
Groups in states with an own-nation port within 8 land legs; best region by net gap (same formula, P_dest = P_r(q) for q = p, or hands for the jobless). Exit law applies; famine push ×3. Extra limits: **berths** per port: 10 (thousand people) a year per port level (test model level = capacity × outPerJobWeek ÷ 40), ×2 with a subsidised line (P5 decree), in + out together, `berths × mf/12` a month (DE4); **fare affordability**: movers ≤ group cash ÷ fare per head. Fare per head = `fareWeeks × wage_hands(port state) × 12/52` with fareWeeks = sail weeks (steam ×0.5).
Worked (scenario 4): hands P_home = 1.0 × 0.8 = 0.8, Prairies 1.4 + 0.5 = 1.9: gap 1.375 − 45/52 = 0.51 -> 1.02% × mf before famine; from the famine month ×3 -> the 1% a month cap binds, 6% by month 6.

### 8.4 Immigration (`abroad.inflow`)
Per nation n, region r (k_in > 0): landing port = the nation's port with the best Hands prospects. `net = P_n ÷ P_r(hands) − 1 − c_w/52` (c_w = sail weeks + 39, chain from `arrived[n,r]` ÷ (0.05 × N_n)).
`I = k_in × push_r × max(0, net) × lawIn × N_n × mf/12`, lawIn: Closed 0, Passports 0.5 (optional yearly quota P5), Open 1, Assisted 1.5. Limited by the port's berths left. Arrivals: professions by "sends", ages 0.20/0.75/0.05, literacy by profile, into the landing state; they then move under s.8.2. Check: frontier Hands 1.3, Jade 1850-64: net = 1.3/0.45 − 1 − 55/52 = 0.83 -> 0.004 × 3 × 0.83 = **1.0% a year** at peak (design 0.3-0.6% for Jade; P, DE6).

### 8.5 Returns and remittances (overseas open point 3: yes)
Memories per state × region: `abroad` (decay mf/240, chain), `abroad5` (decay mf/60), `abroad10` (decay mf/120); each += emigrants.
- Returns: `0.0025 × mf × abroad5` people a month (≈ 14% of a cohort within 5 years) back to hands (work age) of s; bring 12 × P_r(hands)/par × 0.45 per head (one year's income).
- Remittances: `0.05 × P_r(hands) × 0.45 × 12 × abroad10 × mf/12` a month to hands of s.

## 9. Expectations (5-year consumption memory; provisional)
`E[s,p] += (realSpend − E) × mf/60` (first month end: E = realSpend). `lsExpect = clamp(4 × (realSpend − E) ÷ E, −2, +2)` points (part A adds it). Neighbour pull (progress s.8, Press law): `E += lit × press_n × 0.1 × mf/12 × max(0, C_neigh − E)`, press_n = 0 until P5/P6. Movers mix E by head count in `moveGroup`.

## 10. Money (every flow; nothing else touches cash)

| When | Payer -> payee | Amount | Function |
|---|---|---|---|
| any move (s,p) -> (t,q), same nation | HOUSEHOLDS hhId(s,p) -> hhId(t,q) | movers × cash/head of (s,p) | pay (skip if same id) |
| move across nations | same | same | payAcross |
| exit tax (Taxed) | HOUSEHOLDS(s,p) -> TREASURY[n] | 8 weeks × wage[s,p] × 12/52 × movers_work | pay |
| emigrant fare | HOUSEHOLDS(s,p) -> port buildings of the port state, pro rata capacity | movers × fare per head; port without steam: `CARRIER_SHARE` (0.5) of it -> OVERSEAS[r] | pay / payAcross |
| emigrants' savings | HOUSEHOLDS(s,p) -> OVERSEAS[r] | movers × (cash/head − fare − exit tax per head), ≥ 0 | payAcross |
| immigrants' cash | OVERSEAS[r] -> HOUSEHOLDS(port, q) | min(purse, I × 4 weeks × P_r(q) × 12/52 ÷ par) | payAcross |
| assisted passage | TREASURY[n] -> OVERSEAS[r] | I × 0.4 × farmhand monthly wage (≈ £1 a head) | payAcross |
| returns | OVERSEAS[r] -> HOUSEHOLDS(s, hands) | min(purse, s.8.5) | payAcross |
| remittances | OVERSEAS[r] -> HOUSEHOLDS(s, hands) | min(purse, s.8.5) | payAcross |
| profession moves | HOUSEHOLDS(s,p) -> HOUSEHOLDS(s,q) | movers × cash/head | pay |
| rent | (part A's Lodging buying, P1 services settle) | — | existing |

Internal passage is a cost in the decision only, not paid (P, DE12). Births, deaths, ageing: no money. Purse limits are checked before paying; a short purse pays what it has.

## 11. World state added (plain data, saved)

`world.pop` (F64 unless said; S = nStates, P = nProfessions, R = regions, N = nations):
`n` S×P×3; `city`, `slum`, `E`, `lsExpect`, `fedSum`, `famCnt` (I16), `famine` (U8), `poorMonths` (I16) S×P; `places`, `cov`, `pressure`, `lodgAcc`, `trafficAcc`, `rentAvg`, `rentCap`, `freeLand` (from states row `freeLand`, thousand workers, default 0), `cholera` (I16 weeks left), `immune` (I32 week), `outRing` S×12, `outNoted` S; `weeksAcc` (number); `ties` S×S; `abroad`, `abroad5`, `abroad10` S×R; `arrived` N×R; `regionChol` R; `hungry` `{ [regionId]: {from, to} }`; `ref` `{ set, income, handWage }`; `month` S×9 last month (born, died, diedEpi, in, out, emig, immig, returned, slumShare) for screens; `year`, `lastYear` S×8; `switch` `{vital, professions, migration, overseas, epidemics}` (1/0, default 1); `pin` null or `{ <input>: {<s>|<s:p>: value} }` (scenario only).
`world.nations`: `movement` I8 (0 tied, 1 passports, 2 free; default 2), `exitRule` I8 (0 banned, 1 taxed, 2 free; default 2), `immigration` I8 (0 closed, 1 passports, 2 open, 3 assisted; default 2), `housing` I8 (default 0), `quarantine`, `consent` U8, `health` F64 (1). Map rows may give the law ids (`movement`, `immigration`, `housing`).
`world.flows.pop` S×8 (born, died, diedEpi, in, out, emig, immig, returned), zeroed by the tick.
Commands: `quarantine {on}`, `consent {on}` (`popLaw` dropped, R8: laws change through P5-politics).

**Ledger (`PHASE4_CHECKS` = `PHASE3_CHECKS` + )**: `people` per state: ΔΣn = born − died − diedEpi + in − out − emig + immig + returned; `people-moves`: Σ_s in = Σ_s out; `people-ok`: every cell finite and ≥ 0 (moves never take more than a cell holds). Money checks unchanged.

## 12. Reasons and alerts (codes; on change only)

| Module | When | Record |
|---|---|---|
| vital | famine on / off | `kind 'pop'`, actor `{type:'state', id}`, act `'famine'`/`'fed'`, target `{type:'profession', id}`, amount fed, because `fed_avg`, `weeks`; alert `famine` |
| disease | outbreak starts / ends | `kind 'disease'`, act `'cholera'`/`'cholera_end'`, amount deaths (end), because `source` (1 port, 2 spark, 3 spread), `region` or `from` state, `pressure`, `slum_share`, `cover`; alert `cholera` with the same fields |
| city | pressure crosses 70 with Ā > 0.5 | alert `disease-pressure` |
| migration / abroad | a (state, destination) flow starts, stops, or moves ≥ 25% since its last record | `kind 'migrate'`, actor state, act `'move'`/`'emigrate'`/`'immigrate'`/`'return'`, target state / region, amount people, because `gap`, `p_home`, `p_dest`, `cost_weeks`, `chain`, `land`, `famine` |
| migration | out-cap binds / frees | act `'cap'`, amount scale |
| professions | a rule's monthly flow starts, stops or moves ≥ 25% | `kind 'profession'`, act `'promote'`/`'demote'`, target `{type:'profession', id: to}`, amount, because `wage_gap`, `openings`, `rule` |

Births, deaths, ageing, remittances and returns are rules: no records (visible in `pop.month`, `pop.year`).

## 13. Light checks (one year, one seed, `node tools/scenario.js`; ledger `phase4`)

Common start: test5; the named group set by `set {"pop.n[<s>][<prof>][work]": ...}` etc. to 370 / 560 / 70 (1,000); other groups 0 unless said; switches off except the tested one; pins hold P4-labour inputs fixed. Expected values from a reference calculation of this spec (tolerance 0.5% unless said).

| Scenario | Set-up | Expect |
|---|---|---|
| `p4_vital` | t5_a2 farmhands only; pin fed 1, lit 0.15, r = 1, cityShare 0; switch vital only | births **38.62**, deaths **31.97**, N **1006.65**; child 372.61, work 563.70, old 70.34; `people` ledger holds |
| `p4_famine` | a0 and a1 farmhands; pin fed 0.70 (a0), 0.55 (a1) from week 0; vital only | alert `famine` at week 11 (a1 only; a0 at 0.70 is not in famine); sol pinned 25 (a0), 0 (a1): a0 born 31.06, died 26.20, N **1004.86**; a1 net cap binds every month: N **960.72** (−4%), died 69.71 |
| `p4_migrate` | hands 1,000 in t5_a1, 0 in t5_a2; pin wage 1.0 / 1.4, jobless 0, rent 0, ls equal; migration only | month 1 moved **6.66**; cap reason by month 9; year total **56.65**, a1 N 943.35; money: hhId(a1,hands) cash ÷ people unchanged; ledger holds |
| `p4_emigrate` | hands 1,000 in t5_a0; `buildings add` a sail `port` there (berths ≥ 200 a year); pin wage 1.0, jobless 0.2, fed 0.5 (famine week 11); test_east = Prairies; overseas only; cash 50 a head | month 1: 8.92; months 2-4 at the move-out limit 0.0023 × weeks × people (9.12, 11.29, 8.93); no yearly cap; none to test_west (net < 0); purse of test_east += 0.995 × carried savings; port buildings += fares × 0.5; money ledger holds |
| `p4_cholera` | hands 400 (city) + farmhands 600 in a0, a1, a2; pin pressure 75 / 50 / 20; set `pop.cholera[t5_a0] = 13` at start; epidemics only | a0 deaths **5.97** over weeks 0-12; a1 active from week 3 (month 1 end), deaths **3.99** by week 16; a2 never active (`always`); a0 not reinfected |
| `p4_city` | a1: hands 400 city, farmhands 600; pin `lodgAcc` = 0.3 × 200 × weeks × 12/52, places H 120, fed 1, cov 0, traffic 0; city + vital | slum **200** (hands 50%), κ 2.5, pressure **75.0**, no spark (≤ 80); hands D = 32 × 1.25 × 1.1 = **44.0‰** |

The integration check (no pins, all switches on, test5 one year): ledger only, no NaN, `households.pop` = Σ `pop.n`.

## 14. Design errors, ambiguities and choices (P = provisional)

| # | Found | Choice |
|---|---|---|
| DE1 | Ageing 1/15 and 1/45 a year with one death rate for all ages gives a steady mix of 36% / **40%** / 24% (checked by simulation), so labour = 0.30 of people, not the 0.45 the design and labour s.1 use. | Age death multipliers 1.5 / 0.4 / 3.1 (crude rate unchanged, weighted 0.996) and ageing 0.049 / 0.013 a year -> 37 / 56 / 7%, labour 0.42. P |
| DE2 | "Leaders 28 -> 18 deaths": with 32 × factors that are all ≥ 1 in 1836 nobody starts below 32; at 1900 32 × 0.65 × city ≈ 21. 1836 net natural ≈ 37.2 − 32.8 = **+0.44%**, under the design's 0.6-1.1%. | Formula kept as written; numbers flagged for tune in build. P |
| DE3 | Frontier "1.6% natural + 1% immigration ≈ 4×": 1.026^64 = 5.2×; 4× needs 2.2% a year. | Flag only. |
| DE4 | Berth cap "200 people a year per port level" with people in thousands caps a port at 0.02-0.06% of its state a year, contradicting "1-2% of its people a year". | 10 (thousand) a year per level, in + out. P |
| DE5 | "2% of the mobile per month per 100% gap" against Prairies 1.4 + 0.5 land: every 1836 port state would lose about 6% a year in normal years. | Overseas strangeness 39 weeks: normal laggard about 0.7% a year, famine hits the cap, high-wage leaders none. P |
| DE6 | The same symmetric rule makes Old Realms immigrants almost never come (1.15 + cost above most Aurelith wages), and no region gives a frontier 1-2% a year. | Pool-free inflow `k_in × push × net × N_n`; Jade peak ≈ 1%/yr, others small; tune in build. P |
| DE7 | Lodging: "one place = one person housed decently" vs the basket's 0.5 place per head at Basic and the tenement outputs (30 a level). | Unit = 1 place-month per thousand; slum = below the 0.3 Subsistence place; crowding normalised to the Basic 0.5. P |
| DE8 | Pressure formula has no scale (crowding ratio vs 0-100) and "fed share bonus" is undefined; traffic unscaled. | s.6.3 scale 60, fb, traffic ≤ 20. P |
| DE9 | Seeding chance, spread chance and immunity are not given. | Seeding 0.02 × Ā × ship factor a month; deterministic spread with a one-month lag; 104-week immunity. P |
| DE10 | "A slum port can lose 1-2% of its people": the formula gives ≤ 2% of **city** people. | Kept the formula (city people). |
| DE11 | Net natural cap vs epidemics: capping all deaths would cancel cholera. | Cap applies to births − normal deaths; epidemic deaths on top. P |
| DE12 | Internal move cost: paid or only a threshold? Overseas fare is clearly paid. | Internal passage not paid; overseas fare, exit tax, assisted passage paid. P |
| DE13 | Gentry -> Proprietors 0.2% a month with no condition drains gentry 2.4% a year. | Same savings bar X as Merchants. P |
| DE14 | "Servants leave service at marriage age" (pop open point 1a) has no rate. | 0.8% a month to hands (≈ 10 years in service). P |
| DE15 | Births "× (1 − 0.15 × city share)": group or state share? Income factor given at 3 points; who is the 1836 average? | State city share; piecewise fI with floor 0.6; ref = continent people-weighted mean real income per head at the first month end. P |
| DE16 | Test model has no professions, lodging, tenements or region migration fields; its `pop` counts workers, not people. | Needs P4-labour's test-model professions (or `maps/testmodel/professions.json` from data/tables rows); housing off where no `lodging` service; region profiles in `params.js` by id until md2json carries overseas.md s.7.1. |
| DE17 | "Sanitation: each level covers 20,000": levels of a public building whose budget run (P5 `runCap`) may be < 1. | Cover counts levels × run. |
| DE18 | Housing law effects on tenement cost, private building and public tenements sit in investment and budget code. | Deferred to P5; this spec stores the law and does slum factor and rent cap. |
