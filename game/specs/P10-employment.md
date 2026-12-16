# P10 spec: per-building wages and staff, reserves and dividends, gradual living standard, family plots, warm-up equilibrium

> Maths spec only (no code). Reviewed before coding (owner's light-validation rule). Sources: `specs/P10-RESEARCH.md`
> (owner decisions 1-4, 16 Dec 2026; reference behaviour), `specs/P4-labour.md` (s.4-6, replaced in part),
> `specs/P4-population.md` (s.3 interface), `specs/P8-map-start.md` (s.6, warm-up), `specs/INDEX.md` s.2 (tick order),
> code at commit `78acc87`: `core/labour/*.js`, `core/households.js`, `core/production.js`, `core/finance/firms.js`,
> `core/finance/investment.js`, `tools/warmup.js`; `REVIEW-P10.md` (the 1836 start does not converge: 43-48% jobless).
> **P** = provisional constant (tune in build). Only mechanics are taken from the reference game; every name, number and
> text here is our own. Open owner questions: s.14 (not resolved here; the build uses each recommendation provisionally
> only if Raymond says so).


> **OWNER RULES 16 Dec 2026, second set (reference rules; they answer the four open questions of the first warm-up report and override the body, s.11.3 and the block below where they differ):**
> - **Rule 1, expansion by the type's return in the nation.** A building type is judged by its return across the nation, not building by building.
>   - *Game* (`core/finance/investment.js` candidates): E per unit for every (state, type) candidate of nation n = expectedProfit(36-month ring of the **nation**), the ring weighted by capacity: ring_nt[m] = Σ_s K_st ring_st[m] ÷ Σ_s K_st (K = current capacity; mothballed counts 0 in run, not in K). A type the nation does not have yet (Σ K < PIPE_MIN_UNITS) keeps the new-line rule (NEW_LINE × 52 × marginWeek × confK). Placement in the nation's states (plan): a candidate is built only where the good **sells**: run_st ÷ K_st ≥ SELLS_RUN = 0.75 (planned run of the state's buildings of the type, the glut rule's run; = warm-up GROW_RUN), held 'unsold' otherwise; and where it **can be staffed**: size ≤ (free_sp − promised_sp) ÷ perCap_p for the main staff line p (largest perCap), free = jobless_p + on plots_p + jobless of p's donors − staff of live sites (site size × perCap), promised = staff of projects planned this month; under MIN_SIZE held 'no_staff'. Nothing in the game shrinks a building faster than idle decay (0.4% a month of the idle share): a losing building runs on reserves and owners (Q2), its glut cuts its run, and the idle share decays.
>   - *Warm-up* (`tools/warmup.js` capacityStep, monthly): ret_nt = Σ_b 52 × mean13(π_b) ÷ Σ_b K_b × cost(t, s_b) over the type's buildings in n; g = clamp(GROW_K × (ret_nt − h_A), 0, GROW_MAX); G = g × Σ K placed pro rata to capacity over the buildings whose month mean run ≥ GROW_RUN, with labour room > 0 and under their level limit: g_b = min(G ÷ K_elig, room_b), then the limit. **No negative step**: a building loses capacity only by the game's idle decay. Held-back growth is reported (run / room / limit).
> - **Rule 2, a new line only where the state imports.** A new line of a type (a state without it: game capacity 0 and no live site; warm-up under NEW_DEAD) opens only where the state **buys more of its main output than it makes**, last month: buys = Σ weekly markets.buyLocal (orders of the state's own buyers: households, buildings, sites, treasury; trader orders excluded), makes = Σ weekly flows.made minus family-plot output (plots are subsistence, rule 3); services: services.demand > services.supply. Held 'no_imports' otherwise. New-line return: the nation's ret_nt when the nation has the type (rule 1), else the new-line rule.
> - **Rule 3, family plots are subsistence.** Families eat what they grow; plot output never reaches the market. Weekly per plot (state s): eaten = Σ_groups min(made share, heads × staple of the group's basket at max(last week's level, Subsistence)); the rest **spoils** (flows.spoiled; goods conserved: made = eaten + spoiled); no sale, no revenue, so **no dues** (decision (a) below: land tax only). The group's income I counts the food eaten in kind: I = cash income + V_eat (V_eat = eaten × staple price), so plot families sit at low wealth levels and wage work raises their wealth and money demand sharply. Expected level for subsistence work (reference EXPECTED_SOL_FROM_LITERACY_SUBSISTENCE_MULT): expectedWl = base_p + 24.75 × literacy × (1 − 0.75 × sub), sub = the group's share on plots (Cottagers: those not on Cottager-owned levels). Plot income compared with wages (hiring, job switch +10%, quits to plots) = plotWage = Σ V_eat ÷ P (food eaten per plot worker, in kind); P = 0 → yield × price. Plots still absorb the jobless (PLOT_RATE 0.1, friction 0.03, cap 4 × P0) and plot workers are at work (Q1).
> - **Rule 4, budgets in the warm-up.** Stage A runs the real budgets (`tools/stagea.js`): core/fiscal initFiscal and fiscal.weekly at the finance stage (taxes, spending lines, poor relief; state-owned buildings the treasury's), banks, firms, investment, population, politics and AI off; the works programme off (the investment stage builds it). Population is off, so the head tax's adults are people.js's stand-in (all heads). Deficits: bonds by the real rules (decision (b) below; was: no bonds, the treasury ran below 0). Scenario key `init.stageA` runs the same set-up on a test map.
> - **Owner decisions (a)-(c), 16 Dec 2026 (answer the open questions of the second report; they override the rules above where they differ):**
>   - **(a) Family plots owe no dues; land tax only.** No land-tenure dues on plots in any law (`DUES` is no longer read by the game; `settlePlot` pays none), and the start wage floor `plotFloor` (labour init, the worker explain line) is the plot's whole yield at the local staple price: plotYield × yield × mods.output × price, nothing taken off.
>   - **(b) Stage A borrows with bonds (the real bond rules), not a negative treasury; 1836 may open with debt.** `tools/stagea.js`: bonds.init, then at the finance stage fiscal.weekly and bonds.weekly (the game's order): a treasury below 0 issues a 10-year deficit bond at bank rate + premium (no central bank: the continent rate), coupons weekly (INTEREST line), redemption at term, premium, tax-crisis and default test as in the game; the budgets follow their automatic rules (fiscal.auto 1: repayment in good years, taxes up in a tax crisis, reschedule on a failed default test); works programme off (WORKS line level 0). Stage A has no banks (rule 4), so no bank has room: the buyer is the nation's owners' pool, at most 15% of its cash an issue; an unsold part leaves the treasury short, as in the game. The money rescale (step 5) scales bond faces and debt with the money. Freeze: each nation's bonds become startNations `debt` (Σ face), `debtRate` (face-weighted coupon), `debtWeeks` (face-weighted weeks to redemption); `bonds.init` loads them as one owners-held 10-year bond redeemed debtWeeks after week 0 (no money moves: the start cash already holds what the sales paid).
>   - **(c) The AI's state building projects follow the private investment rules.** The works desk (`core/ai/works.js`) shortlists and scores only candidates that pass `investment.placeHold` (the type's return in the nation above the hurdle; its good sells where the state has the type, run ≥ SELLS_RUN; a new line only where the state imports the good, rule 2) and can be staffed for at least MIN_SIZE (`investment.staffCap`); `state_build` sizes are capped by the free workers (rule 1). Rail lines keep their own traffic-gap placement (P10-rail-lines). Private `plan` uses the same two functions. The investment nudges (subsidy / licence) still read every candidate. The works programme (unemployment relief, `fiscal/works.js target`) is not a state building project and is unchanged.

> **OWNER DECISION 16 Dec 2026 (Raymond: "use vic3 rule"). These override the body and s.14 recommendations:**
> - **Q1 plots:** plot work counts as work, as subsistence work does in the reference game: not unemployed. Show "on family plots" beside unemployment.
> - **Q2 losses:** reference rule: a building with no reserve left passes its loss to its owners as negative dividends (owners pay, pool may go down to its own limits); no special bail-out logic, no arrears/default path for buildings. State-owned: treasury.
> - **Q3 cut or lay off:** reference bands exactly: cut wages only when workers are at or above 1.2x their target wealth; lay off (5% steps) only at or below 0.66x; between them a losing building runs on reserves/owners and does neither. Raise wages for poor workers at or below 0.9x (with margin >= 20%).
> - **Q4 reserves and credit:** reference rule: the sum of building reserves adds to the nation's borrowing capacity (credit limit = a base + reserves + a share of yearly output); wire it into the P5 bond ceiling.
> - **Q5 quitting to plots:** reference rule: any worker changes job, plot included, only for >= 10% more income; employed workers may move to a plot if it pays 10% more.
> - **Q6 norm level:** reference rule: expected living standard is set by profession (its strata) plus literacy, not a drifting memory; buildings target 2/3 of it (wage target factor 0.67).
> - **Q7 warm-up aim:** the reference game has no warm-up; owner's own test applies: pass on investment direction (T1: profitable types expand, unprofitable ones do not) with T3-T7; returns are reported and should converge across types, but are not forced to equal the hurdle.
> - **Living-standard levels (16 Dec 2026, Raymond): 99 levels as in the reference game** (was 40, ten per basket). λ = wl ÷ 24.75 (`WL_PER` = 99/4), so the four table baskets sit at wl 24.75 / 49.5 / 74.25 / 99 and one level step changes a poor group's spending by about 4-6% (was 10-15%: the jumps moved grain demand in steps and broke p2_gap's grain route). Expected levels keep the same baskets: 24.75 / 49.5 / 74.25 + 24.75 × literacy. Old P10 saves (labour.p10 = 1, wl 0..40) are moved by the same λ: wl = floor(2.475 × old). CLIMB / HOLD / UP_K / DOWN_K / DEEP_K unchanged (s.7.3 note).
> - Other constants: use the reference values where s.2 diverged (wage step up to 10% a week with the cooldown and dead bands as the oscillation guard; reserve fill 26/52/78 weeks by return 25%/15%/5%; deposit 25-50% of profit; ride-out above 50% reserves). Keep our own numbers only where units force it, and say so in code comments.

## 0. What changes, in one table

| Today (78acc87) | After this spec | Section |
| --- | --- | --- |
| One going wage per state × profession, moved by openings vs workers, monthly drift to a 0.75 wage share, 1% sticky floor (`labour/market.js updateWages`) | **One wage per building** (`bd.wage`), changed by the building's own margin, reserves and workers' wealth, ±4% a step, 4-week cooldown. `labour.wage[s,p]` becomes a derived employment-weighted mean (read-only for every other package) | 3, 5 |
| Openings re-filled from scratch every week, pro rata (`openings`, `hire`) | **Employment is a stock per building staff line** (`bd.emp[]`); hiring 1-10% of full staff a week, adaptive; lay-offs 5% a step; job switching only for ≥ 10% more pay | 5 |
| Cash above 4 weeks of costs paid to owners every week; owners' pool covers every loss (`production.settle`, `firms.cover`) | **Per-building reserve** = the building's cash, cap 4 weeks of costs; 25-50% of net profit retained by margin, rest paid as dividends; losses drawn from the reserve, then overdraft, then arrears (owners no longer bail out, banking nations; s.14 Q2) | 6 |
| Level λ recomputed from this week's income every week, so spending jumps with income (`households.setBudgets`) | **Wealth level** `wl` 0..99 per group (λ = wl/24.75; owner decision 16 Dec 2026, was 0..40), climbs and falls a few levels a week with hysteresis; spending = basket of the level | 7 |
| Plots run by Cottagers only; jobless wage workers stay jobless (warm-up moved heads to Cottagers) | **Jobless in rural states work family plots** (stay in their profession), 10% of the excess a week, diminishing returns; leave for wage jobs paying ≥ 1.10 × plot income | 8 |
| Warm-up success = price index within 3% of base | **Building equilibrium**: returns per construction converge to the investors' hurdle, no wrong-way growth, unemployment 2-8%, then a 1-year verification run with banks and budgets on | 11 |

Kept unchanged: glut rule and run planning (`production.plan`), idle decay 0.4% a month, investment by expected return vs hurdle (`investment.js`), loan terms and bank rules, servants' market (s.5.9), Cottager tiers, need tables, saving rates.

## 1. Units and timing

- Week = one tick. All rates below are **per week** unless named "a month" (applied at month ends) or "a year".
- **su** (staff unit): full tables 1 su = 1,000 workers (R1, `HPS = 1`, heads in thousands); test model 1 su = 1 worker.
- **bw** (building wage) = money per **Farmhand-equivalent su per week** in the state's own currency. A worker of
  profession p in building b is paid `bw_b × LADDER[p]` (P4-labour s.1 ladder: Farmhands 1, Hands 1.15, Operatives 1.3,
  Mechanics 2.2, Bookkeepers 1.8, Merchants 2.0, Professionals 3.0; test model 1 for all, Servants 0.9). One number per
  building keeps a building's pay ladder fixed, as the anchor table intends.
- Money scale (P8 s.0: £1k of account): a full-table farm level at staffMult 3 has weekly revenue ≈ 23.5, costs ≈ 19,
  wages ≈ 17.3; the test-model farm job: revenue 9.23 at base, wage 6.923077. Every constant below is a share, a
  ratio or a count of weeks, so it holds at both scales.
- "Margin" m = (revenue − costs) ÷ revenue, costs = wages + inputs + upkeep (goods and staff) — the building's own
  operating account (`acct`), **before** loan service and taxes.

## 2. Constants (`core/labour/params.js`, all P)

| Name | Value | Reference game | Why ours |
| --- | --- | --- | --- |
| `MARGIN_EMA` | 0.25 a week | weekly profit | margins from one week's clearing are noisy (inputs short one week, sold the next); a 4-week EMA (68% weight on the last 4 weeks) matches the 4-week cooldown, so each decision sees most of the last step's effect |
| `M_RAISE`, `M_HIRE`, `M_CUT` | 0.20, 0.15, 0.10 | ~20%, ~15%, ~10% | kept: a 10-point dead band between cut and raise is wider than one wage step can move the margin (s.9.1) |
| `WAGE_STEP` | 0.04 | ≤ ~10% a week | our wage share of revenue is 0.5-0.9 (test 0.75), so a 10% step moves the margin up to 9 points, nearly the whole dead band; 4% moves it ≤ 3.6 points |
| `COOL` | 4 weeks | some weeks | one EMA time constant; shared by wage changes and loss lay-offs (one cost action a month at most) |
| `NEW_FREEZE` | 2 weeks | ~2 weeks | no wage change in a building's first 2 weeks |
| `NEW_AGE` | 13 weeks | "small buildings always hire" | our buildings are aggregates (a level is 9-30 su = 9,000-30,000 workers), so "under 10 workers" never applies; a new vintage instead hires regardless of margin for a quarter and is exempt from cuts while it staffs up |
| `RHO_POOR`, `RHO_CUT` | 0.90, 1.00 | raise ≤ 0.9; cut ≥ 1.2; lay off ≤ 0.66 | one split at 1.0 so a losing building always acts (s.14 Q3) |
| `BW_MIN` | 0.5 × start Farmhand wage of the state (`w0Fa[s]`) | absolute floor | a nominal floor that cannot be reached by 4% steps in under 17 steps (68 weeks) |
| `LAYOFF_STEP` | 0.05 of E | ~5% | kept |
| `NO_HIRE` | 4 weeks | ~4 weeks after lay-off / failed hire | kept |
| `EXCESS_BAND` | 0.05 | — | glut lay-offs only above 1.05 × need (hysteresis against hiring to need) |
| `HIRE_MIN`, `HIRE_MAX`, `HIRE_START`, `HIRE_ADAPT` | 0.01, 0.10, 0.05, 0.01 | 1-10%, ±1% | kept; start at the middle |
| `HIRE_OK`, `HIRE_FAIL` | 0.90, 0.50 | succeed / fail | request filled ≥ 90%: rate +1 pt; < 50%: rate −1 pt and wait |
| `RES_HIRE` | 0.75 (and E < 0.5 × full) | ~75% / 50% | kept |
| `JOB_SWITCH` | 1.10 | ≥ ~10% | kept (poaching and leaving a plot) |
| `POACH_MAX` | 0.02 of a donor line's E a week | — | caps how fast one building can empty another (wage war bound, s.9.5) |
| `RES_WEEKS` | 4 weeks of costs (EMA) | reserve cap | equals today's `BUFFER_WEEKS`, so the frozen start's cash is already a full reserve; at −10% margin, half a reserve lasts 22 weeks (rides out a 5-month dip) |
| `RES_RIDE` | 0.5 | ~50% | kept: above half a reserve a losing building does not cut |
| `DIV_KEEP(m)` | 0.25 + 0.25 × clamp((m − 0.05) ÷ 0.20, 0, 1) | 25-50% by return | retained share of net profit: 0.25 at m ≤ 5%, 0.50 at m ≥ 25%. Keyed to the margin (a signal every building has; book value is missing on test maps without finance). Fill times 0 → cap: 24 weeks at m 25%, 60 at 15%, 115 at 10%, 304 at 5% (s.9.3) — slower than the reference at low return because our margins are thin; a 5%-margin building sits in the cut zone anyway |
| `WL_MAX`, `WL_PER` | 99, 24.75 | 99 levels | **owner decision 16 Dec 2026** (was 40, λ = wl/10): λ = wl ÷ 24.75, so 24.75 levels between table baskets; one step ≈ 4-6% of a poor group's spending (Aurelith median: 3.8% at Subsistence, 5.4% at Basic; 10% at wl 10 below Subsistence) |
| `EXP_STRATA`, `EXP_LIT` | 24.75 / 49.5 / 74.25, 24.75 | strata 5/10/15 + 5 × lit | owner Q6: λ 1 / 2 / 3 + λ 1 × literacy (same baskets as at 40 levels: 10 / 20 / 30 + 10) |
| `WL_EMA` | 0.25 | — | spendable income smoothed over ~4 weeks before levels move |
| `CLIMB`, `HOLD` | 1.02, 0.98 | 1.02 / 0.98 | kept |
| `UP_K`, `DOWN_K`, `DEEP`, `DEEP_K` | 0.2, 0.1, 0.75, 0.5 | 0.2 / 0.1 / ×5 when deep | kept; "deep" = income below 75% of the basket |
| `NORM_WEEKS` | 260 | expected SoL | the norm level follows the actual level over 5 years (P4-pop s.9 memory); s.14 Q6 |
| `PLOT_RATE`, `PLOT_FRICTION` | 0.10 a week, 0.03 of W | — | half the excess jobless reach a plot in ~7 weeks; 3% stay jobless (search) |
| `PLOT_BASE`, `PLOT_CAP` | 0.10 of start wage workers, 4 × P0 | — | plot land per rural state; diminishing returns above P0, hard cap 4 × P0 |
| `RURAL_SHARE` | 0.5 | — | a state is rural when Cottagers + Farmhands are ≥ 50% of its start workforce heads |

## 3. World state

### 3.1 Building records (`makeBuilding`, `initFirm`, `openVintage`; saved with the record)

| Field | Type | Meaning | Start (createWorld) / new vintage |
| --- | --- | --- | --- |
| `wage` | number | bw, money per Farmhand-equivalent su per week | `startBuildings.wage`, else Σ_x perCap_x × wage[s,p_x] ÷ LADDER[p_x] ÷ Σ perCap (the start state wages) / new vintage: same rule at today's derived state wages |
| `emp` | number[] | employed su per staff line, production lines then upkeep lines (recipe order) | `startBuildings.emp`, else the start hiring pass (s.5.8) / new vintage: zeros |
| `hireRate` | number | 0.01-0.10 | `HIRE_START` |
| `hireWait`, `cool` | int weeks | weeks left before hiring may resume / before the next wage change or loss lay-off | 0 |
| `hireFail` | 0/1 | last request filled < 50% | 0 |
| `opened` | int week | week the building opened | start buildings −52 (old); vintages `world.week` |
| `revE`, `costE` | number | EMA of weekly revenue and costs | expected full-run values at start prices and wages (as `investment.marginWeek` × capacity, split into revenue and cost) |
| `firedMonth`, `excessMonth`, `poachedMonth`, `quitMonth` | number | su this month (monthly reasons) | 0 |
| `acct.dividend`, `acct.retained`, `acct.svc` | number | this week's dividend, retained net profit (negative = drawn), loan service set aside | reset by `beginWeek` |

`cash` keeps its meaning (the building's money) and **is** the reserve. Plots get `emp = []` and none of the decision fields.

### 3.2 Households (`world.households`, G = nStates × nProf)

| Field | Type | Meaning |
| --- | --- | --- |
| `wl` | U8 G | wealth level 0..99 (λ = wl/24.75) |
| `wlNorm` | F64 G | norm level (5-year memory of wl) |
| `incE` | F64 G | spendable income EMA (`WL_EMA`) |
| `rho` | F64 G | C(wl) ÷ C(wlNorm) at this week's prices (0..5) |
| `onPlot` | F64 G | su of a wage group working the state's plot (s.8) |
| `onPlotS`, `rural` | F64 nS, U8 nS | Σ onPlot per state; rural flag (start) |
| removed | `spendRef` | the jobless-spending term is gone (the level carries spending through a job loss) |

`employed[g]` = wage jobs only; jobless[g] = W − employed − onPlot; `households.jobless[s]` = Σ over wage professions (so plot workers are **not** counted as unemployed; s.14 Q1).

### 3.3 Labour (`world.labour`)

| Field | Change |
| --- | --- |
| `wage` | derived each week (s.5.9); servants keep their market rule |
| `wageMonth`, `noted` | servants only |
| `openUp`, `openProd` | now Σ of building needs (s.5.1) + crews + servants (read by UI and checks) |
| `hired`, `fillUp`, `fillProd`, `from`, `supply` | kept; `fill = Σ E ÷ Σ need` per profession |
| `plotP0`, `plotWage` | F64 nS: plot land size (su), last week's plot income per su |
| `va12`, `wb12`, `months` | kept as statistics (no drift reads them) |
| `p10` | 1 (shape marker for the load fill, s.12.4) |
| removed | the drift and GUARD logic (constants `SHARE`, `DRIFT_*`, `GUARD`, `STICKY` for wage professions) |

## 4. Tick order (INDEX s.2 rows 1, 2, 4, 5 replaced; other stages unchanged)

| # | Stage | Calls in order |
| --- | --- | --- |
| 1 | production | unchanged: `beginWeek` (acct incl. dividend / retained / svc = 0) → `plan` (runPlan = glut rule; plots run 1) |
| 2 | labour | (a) `ownersDraw` (unchanged); (b) **`labour.needs`**: need and full per line (s.5.1); (c) **`labour.decide`**: per building in dense order, one decision (s.5.3) from the signals of last week (s.5.2); (d) **`labour.separate`**: mothball / excess / loss lay-offs (s.5.5); (e) **`labour.match`**: per state, requests filled from own jobless → own plot workers → donors' jobless → poaching; then crews and servants from what is left; allocation `from`; run and fills (s.5.7); (f) **`plots.absorb`** (rural states, s.8.2); (g) **`labour.payWages`** (s.5.8); (h) `production.decay` (unchanged); (i) **`labour.derive`**: state wages, servants' wage step (s.5.9) |
| 3 | freight | unchanged |
| 4 | clearing | `households.setBudgets` (wealth-level step s.7.3, then X = C(wl); plot shares s.8.3) → postSells (plots s.8.3) → postBuys → clear → **`production.settle`** (EMA, month-end tax, reserve split, dividends, cover; s.6.1) |
| 5 | households | `afterMarket` (unchanged except the level reason) → `recordWeek` → month end `labourMonthEnd` (+ monthly reasons s.12.1) → `popWeekly` → `planServants` |
| 6 | finance | unchanged; `firms.cover` order changes (s.6.2); mothballing sets the staff lay-off flag for next stage 2 |
| 7 | investment | unchanged; `openVintage` initialises the s.3.1 fields; crews hired in stage 2(e) after buildings |

Timing rule: every decision in stage 2 of week t reads signals computed at the end of week t − 1 (margin EMA and R* after
settle t − 1, cash after stage 6 of t − 1, ρ from setBudgets t − 1). Its effect (new wage, new E) is paid in week t.

## 5. Part A: wages, hiring, lay-offs

### 5.1 Lines, need and full staff (stage 2b)

For building b (not plot, not closed) in state s with capacity `cap`, planned run `ru = bd.run` from stage 1:
```
production line x:  full_bx = perCap_x × cap          need_bx = full_bx × max(ru, KEEP)      (KEEP = 0.35, P4)
upkeep line u:      full_bu = perCap_u × cap          need_bu = full_bu × ru
mothballed: need = 0 (all lines)
```

### 5.2 Signals (computed by one function `signals(world, tables, b)`; the scenario pin replaces its result, s.12.3)

```
m_b   = revE > 0 ? (revE − costE) ÷ revE : −1                    (after last week's settle)
R*_b  = RES_WEEKS × costE                                         res_b = R*_b > 0 ? cash_b ÷ R*_b : 0   (cash after stage 6)
ρ_b   = Σ_lines E_bl × rho[s, p_l] ÷ Σ_lines E_bl                  (E all 0: rho of the line with the largest perCap)
age_b = world.week − opened_b
floor_b = max( BW_MIN[s], max over lines l of (max(relief_s, lawWageFloor(s, p_l)) ÷ LADDER[p_l]) )    (HOOKS as today)
```

### 5.3 Decision (stage 2c; one branch per building per week, first that applies; `cool`, `hireWait` −1 each week first, floor 0)

| # | When | Action |
| --- | --- | --- |
| 0 | bw < floor_b | bw = floor_b (reason `wage` act `floor`); continue with the table (no cooldown) |
| 1 | age < NEW_FREEZE | hire (row 5) only |
| 2 | m ≤ M_CUT and res < RES_RIDE and age ≥ NEW_AGE and cool = 0 | **cost cut**: if ρ_b ≥ RHO_CUT and bw × (1 − WAGE_STEP) ≥ floor_b: **wage cut** bw ×= 0.96; else **loss lay-off** every line E ×= 0.95, hireWait = NO_HIRE. Both: cool = COOL |
| 3 | m ≤ M_CUT and res ≥ RES_RIDE | **ride out**: nothing (reserve absorbs the loss) |
| 4 | m ≥ M_RAISE and cool = 0 and (ρ_b ≤ RHO_POOR or (hireFail = 1 and Σ E ÷ Σ need < 0.90)) | **raise** bw ×= 1.04, cool = COOL, hireWait = 0; then row 5 in the same week |
| 5 | hire allowed: (m ≥ M_HIRE or (res ≥ RES_HIRE and Σ E < 0.5 Σ full) or age < NEW_AGE) and hireWait = 0 | **request** per line: r_bl = min(need_bl − E_bl, hireRate × full_bl) when > 0 |
| — | otherwise | hold |

Notes. A loss lay-off with constant returns does not raise the margin at given prices (output and wages fall
together); it works through the market: the building sells less, its price recovers (the same channel as the glut rule).
A wage cut raises the margin directly. Public (TREASURY-owned) buildings skip rows 0-4: their bw = the derived private
mean wage of the state (s.5.9) every week and request `min(need − E, HIRE_MAX × full)` every week; other buildings may
poach from them, but they never poach. Cottager-owned levels (P4 s.6.2) follow the same
rows; their Farmhand line counts Cottager workers as its own profession.

### 5.4 Wage change

```
cut:   bw' = bw × (1 − WAGE_STEP)          only if bw' ≥ floor_b
raise: bw' = bw × (1 + WAGE_STEP)
```
No other wage rule exists for wage professions: no drift, no sticky floor, no plot floor (the plot is now the jobless'
outside option, s.8). `people.wageShock(world, s, mult)` (strikes, lockouts, R23) multiplies bw of every private building
in s, outside the cooldown.

### 5.5 Separations (stage 2d)

| Kind | When | Amount, per line | After |
| --- | --- | --- | --- |
| mothball / scrap / closed | firms set it (stage 6 last week) | E = 0 | reason `fire` act `mothball` |
| excess (glut, capacity decay) | E_bl > (1 + EXCESS_BAND) × need_bl and res < RES_RIDE | min(E_bl − need_bl, LAYOFF_STEP × E_bl) | `excessMonth` += amount (monthly reason) |
| loss lay-off | decision row 2 | 0.05 × E_bl | reason `fire` act `layoff`; hireWait 4 |
| forced (supply fell: P4-pop deaths, moves) | after separations, Σ stocks of profession p > what own + donor workers can fill | every line of p × the fillable share | `quitMonth` += amount |

Laid-off su become jobless of the line's profession this week (via the allocation, s.5.7 step 5). No money moves (no
severance).

### 5.6 Hiring adaptation (after matching, per building with a request)

```
filled share φ_b = Σ_l got_bl ÷ Σ_l r_bl
φ ≥ HIRE_OK:   hireRate = min(HIRE_MAX, hireRate + HIRE_ADAPT); hireFail = 0
φ < HIRE_FAIL: hireRate = max(HIRE_MIN, hireRate − HIRE_ADAPT); hireFail = 1; hireWait = NO_HIRE (cleared by a raise, row 4)
between:       unchanged
```

### 5.7 Matching, per state (stage 2e)

1. **Stocks.** D_p = Σ over all building lines of profession p of E (after separations). Allocate D_p over workers with
   the P4 s.4.2 order (own first, then donors in the donor table, professions in table order) on the state's workers
   W_q minus onPlot_q. If D_p cannot be filled, scale the stocks of p (forced, s.5.5). Result: jobless J_q.
2. **Requests.** R_p = Σ r_bl over lines of profession p. Fill in this order, each source pro rata over the requests
   still open (same share for every request of p):
   (a) J_p, own jobless;
   (b) onPlot_p of a rural state, only for requests with bw_b × LADDER[p] ≥ JOB_SWITCH × plotWage[s] (s.8.4);
   (c) donors' jobless J_q, q in the donor-table order (a donor's jobless are offered to opening professions in table order, as P4 s.4.2);
   (d) **poaching**: requesting lines in descending wage (ties: dense building order, then line order) take from lines of
       profession p in other buildings of s with wage × JOB_SWITCH ≤ their wage, lowest wage first (ties dense), each donor
       line giving at most POACH_MAX × its E at week start in total this week. E moves line to line; no money moves.
3. **Crews** (live sites, `crewWk × CREW` Hands su) and **servants** (Σ svcWant) are hired after buildings, from the
   jobless left (crews: Hands, then operatives, mechanics; servants: own only), every week afresh (not stocks). So
   building stocks have priority and crews never hold workers against them.
4. **Allocation `from[s][p][q]`** is recomputed with D_p = Σ stocks + crews_p + servants_p (own first, then donors), so
   wages (s.5.8) reach the right groups; `hired`, `fillProd = min(1, Σ E_prod ÷ Σ need_prod)`, `fillUp` likewise;
   `employed[g]`, `jobless`, `households.labour/jobless` (s.3.2).
5. **Run and fills** per building:
```
run_b        = min(runPlan_b, Σ_x perCap_x × E_bx ÷ Σ_x perCap_x × cap_b)        (production lines; staff-weighted, as P4)
staffFill_b  = Σ_x perCap_x × min(1, E_bx ÷ need_bx) ÷ Σ_x perCap_x
upkeepFill_b = Σ_u perCap_u × min(1, E_bu ÷ need_bu) ÷ Σ_u perCap_u     (1 with no upkeep line or need 0)
```
   With E = need this is P4's formula (`run = min(ru, staffFill × max(ru, KEEP))`). Reason `hire` `short`/`staffed` on
   staffFill crossing 0.95 (unchanged).

### 5.8 Payments (stage 2g; payer → payee)

| Payer → payee | Amount (week) |
| --- | --- |
| BUILDING b → HOUSEHOLDS[s, q] (each donor q of p, share from[s][p][q] ÷ hired_p), production line x | E_bx × bw_b × LADDER[p_x] → acct.wages |
| BUILDING b → HOUSEHOLDS[s, q], upkeep line u | E_bu × bw_b × LADDER[p_u] × HOOKS.upkeepFund(b) → acct.upkeep, acct.upkeepWages |
| SITE i → HOUSEHOLDS[s, q] (crews) | unchanged: work × CREW × wage[s, hands] (derived mean) |
| HOUSEHOLDS[s, e] → HOUSEHOLDS[s, sv] (servants) | unchanged |

Every payment into a group uses `payToGroup` (incomeAcc, `HOOKS.noteIncome` LOWER), as today. Idle staff (E above what
the run uses, kept by `KEEP` or by a ride-out) are paid: that is the cost a building weighs when it lays off.

Start (`initPeople`): the P4 planning hire pass (openings at run 1) gives E_bl = need_bl × fill of its profession;
bw as s.3.1. Start tables override both.

### 5.9 Derived wages (stage 2i)

```
wage[s, p] = Σ_{private lines l of p in s} E_l × bw_b(l) × LADDER[p] ÷ Σ E_l          (Σ E = 0: unchanged)
```
Readers (crews, investment `marginWeek`, servants' board cost, P5 relief k × Farmhand wage, P5 head tax, P7, legs, UI,
P4-pop `inputs.wage`) keep reading `labour.wage` and now see the state average. **Servants** (no building) keep the P4
s.4.4 weekly step toward t(D, L), the 0.99 monthly sticky floor and the 1.5 × Hands cap, unchanged.

## 6. Part B: reserves, dividends, finance

### 6.1 Settle (stage 4, per non-plot building, dense order; replaces the 4-week buffer payout)

```
costs = acct.wages + acct.inputs + acct.upkeep;   π = acct.revenue − costs  (= acct.profit, unchanged)
revE += MARGIN_EMA × (revenue − revE);  costE += MARGIN_EMA × (costs − costE);   m = (revE − costE) ÷ revE (−1 if revE ≤ 0)
R* = RES_WEEKS × costE
month end and world.fiscal: buildingTax (BUILDING → TREASURY, P5 unchanged), tax_b = amount paid
svc = Σ over b's loans of (rate ÷ 52 × (principal + arrears) + this week's instalment)     (banks.serviceDue, the same formula
      stage 6.3 will charge; 0 without finance)
π_net = π − svc − tax_b
cash < 0:  cover (6.2); dividend 0
cash ≥ 0:  avail = cash − svc
           div = π_net > 0 ? (1 − DIV_KEEP(m)) × π_net : 0
           div = max(div, avail − R*)                    (anything above the cap is paid out)
           div = clamp(div, 0, max(0, avail))
           BUILDING b → owner (OWNERS[n], or TREASURY[n] when ownerType = TREASURY): div;  OWNERS: HOOKS.noteIncome UPPER
acct.dividend = div;  acct.retained = π_net − div;  acct.svc = svc
```
So after settle `cash ≤ R* + svc` whenever cash ≥ 0, and the reserve grows only by DIV_KEEP × π_net. A losing week draws
the reserve by |π_net| (no payment: the cash is simply lower). Ledger: every move is one `pay`; nothing is minted.

Without finance (stage A of the warm-up, test scenarios with `"finance": false`): svc = 0, cover = owners (Phase 1 path).

### 6.2 Cover when cash < 0 (`firms.cover`, new order)

| Owner / law | Order |
| --- | --- |
| TREASURY-owned (P5) | TREASURY[n] → BUILDING, booked on its line (unchanged) |
| nation with No banking | OWNERS[n] → BUILDING (may go below 0, Phase 1 rule; there is no other lender) |
| otherwise | (1) overdraft: `bankOp LEND` up to `overdraftLimit(costs, conf)` less overdrafts out, bank room and freeze as today; (2) the rest stays negative: `arrearsWeek = week` (3 months of arrears → default → `bankrupt`, P3 unchanged). **The owners' pool is not tapped** (s.14 Q2) |

### 6.3 Loans, owners, investment, credit

- Loan service (stage 6.3) is unchanged; s.6.1 sets `svc` aside before dividends, so dividends never starve a loan.
- The owners' pool receives dividends (instead of buffer payouts) and keeps every other role: owners' draw for
  Proprietors and Gentry (6% of its cash a month), investment budget (15% of its cash a month, `investment.plan`),
  bankruptcy buyer, bond buyer (15%). In steady state (reserve full) dividends = π_net, as today's payout; while reserves
  fill, owners receive 50-75% of it, so year-1 owners' income and investment budgets are lower when start reserves are low.
- Reserves never fund construction directly (one channel: dividends → owners → investment).
- **Credit limit:** our nations have no credit limit besides bank lending room and bond buyers. Building cash is already a
  bank deposit (HOLDER.BUILDING holds deposits; `bankOp` books it), so reserves already sit on the banks' balance sheets.
  No extra link is added (s.14 Q4).
- Mothballing (`firms.weekly`, 26 loss weeks) still applies; it sets E = 0 the next stage 2 (s.5.5).

## 7. Part C: gradual standard of living

### 7.1 Basket by level

Level L ∈ 0..99, λ = L ÷ 24.75 (owner decision 16 Dec 2026; was 0..40, λ = L ÷ 10). Per head per week, need n (P4 s.5.1
quantities q[p][n][k], k = 0..3):
```
λ ≥ 1:   k = min(3, floor(λ)) − 1 (k = 2 for L = 99 → φ = 1),  φ = λ − (k+1)
         q_n(L) = q_n[k] + φ × (q_n[k+1] − q_n[k]);  DS(L) likewise          (L = 99: Prosperous)
λ < 1:   money λ × C_0 bought in need order at Subsistence (P4 s.5.3 first row)
C_g(L) = heads × (Σ_n q_n(L) × P_n + DS(L) ÷ HPS × Psv)    at this week's prices (P4 s.5.2)
```
This is P4's interpolation evaluated at fixed points, so the need tables do not change and one level step changes the
basket by 1/24.75 of the gap between two table levels (test model: Basic → Comfortable +4.6% at Basic, +2.2% near
Comfortable; Aurelith start prices, median group: Subsistence → Basic +3.8%, Basic → Comfortable +5.4% per level at the
lower basket; below Subsistence a step is 1/L of spending, 10% at wl 10). At 40 levels these were 2.5 × larger.

### 7.2 Spendable income

```
I = incomeAcc (+ plot share V_g, s.8.3; Proprietors / Gentry: their draw share ownI)
S = rate × fear × max(0, I − Bline)            (P4 s.5.3 unchanged)
Y = I − S (+ dissave, warm-up stage A only);   incE += WL_EMA × (Y − incE)
```

### 7.3 Level step (setBudgets, before orders; groups with heads > 0)

```
if wl < 99 and incE ≥ CLIMB × C(wl + 1):
    Lup = max { L ≤ 99 : C(L) ≤ incE ÷ CLIMB };       wl += max(1, rnd(UP_K × (Lup − wl)))
else if wl > 0 and incE < HOLD × C(wl):
    Ldn = max { L ≥ 0 : C(L) ≤ incE ÷ HOLD } (0 if none);  deep = incE < DEEP × C(wl)
    wl −= max(1, rnd((deep ? DEEP_K : DOWN_K) × (wl − Ldn)))
rnd(x) = floor(x + 0.5);   wlNorm += (wl − wlNorm) ÷ NORM_WEEKS;   rho = clamp(C(wl) ÷ C(wlNorm), 0, 5)   (C(wlNorm) at
the fractional level by the same interpolation; C(wlNorm) = 0 → rho = 1)
```

On 99 levels (owner decision 16 Dec 2026) the constants are unchanged: the band 0.98 C(wl) .. 1.02 C(wl+1) is still one
(now smaller) level plus 4%, so ±3% income noise moves no level; UP_K / DOWN_K are shares of the gap, so large moves take
about as many weeks in λ as before, and the at-least-one-level tail is 2.5× finer (test model, income set to the new
basket: λ 2 → 3 in 12 weeks, 3 → 2 deep in 8, 2 → 1.5 in 11 one-level steps of ~2%). A pinned 50-level fall (λ 2) is
still 5 levels short after 20 weeks (scenario p10_emp_wealth).

### 7.4 Spending

```
X = min( C(wl) + (wl = 99 ? f × max(0, incE − C(99)) : 0),  max(0, cash) + V_eat + svcPaid )      f = 0.5; P/G 1 (P4)
```
Orders, budgets, eaten plot food, servants: P4 `plan(LP, Q, Pn, C, heads, X, f)` unchanged (with X = C(wl) it returns
λ = wl/24.75 exactly). The P4 term `u × heads × spendRef` is removed: a group whose members lose jobs keeps its basket from
its cash while its level falls 10% of the gap a week. `households.level` = λ of the week's actual spending (unchanged,
P9 and P5 read it); `realSpend` unchanged. Reason `needs` (act `up`/`down`) when floor(wl/24.75) changes (once per table
level crossed, as today's floor(λ)).

Start: `wl = floor(24.75 × λ0)` of the P4 start planning pass, `wlNorm = wl`, `incE = Y0` (start tables override).

## 8. Part D: family plots absorb the jobless

### 8.1 Land (init; `startStates` overrides)

```
rural[s] = (heads_co + heads_fa) ≥ RURAL_SHARE × (heads_co + Σ_{p∈WP} heads_p)       (states row `rural` overrides)
P0[s]    = rural ? max(W_co, PLOT_BASE × Σ_{p∈WP} W_p) : W_co                          (su; start heads)
```
Test5: t5_a0 (Farmhands 0.827 of heads) and t5_b3 rural, P0 = 100; t5_a1 (0.214), t5_a2 (0.476), t5_b4 not rural.

### 8.2 Who moves and how fast (stage 2f, rural states, after matching)

```
J_q (after buildings, crews, servants) for q ∈ WP;  move_q = PLOT_RATE × max(0, J_q − PLOT_FRICTION × W_q)
P = max(0, W_co − coOwn) + Σ_q onPlot_q;  if P + Σ move > PLOT_CAP × P0: every move_q × (PLOT_CAP × P0 − P) ÷ Σ move
onPlot_q += move_q       (heads stay in profession q; no money moves)
```
Leaving: s.5.7 2(b) (a wage job paying ≥ 1.10 × last week's plot income per su). Employed workers never quit to a plot
(s.14 Q5). Non-rural states: jobless stay jobless (relief P5, migration P4-pop).

### 8.3 Output, income, food (stage 4)

```
y_s   = plotYield[s] × fertility(s) × mods.output[s, staple]           (grain per su per week, P4 s.6.1)
made  = y_s × (P ≤ P0 ? P : P0 × sqrt(P ÷ P0))
share_q = onPlot_q ÷ P;  share_co = max(0, W_co − coOwn) ÷ P
V_g   = share_g × made × price[s, staple] × (1 − dues)                 (added to the group's I in setBudgets)
eaten_g = min(share_g × made, heads_g × Qh_staple(X_g))   per group (P4 eaten rule per group; staple orders cut by it)
plotWage[s] = made × price × (1 − dues) ÷ P      (per su per week; read next week by hiring 2(b) and P4-pop)
```
Plot building: `plotSell` realises made into held stock, takes Σ eaten_g (`takeHeld`, `flows.used`), offers the rest;
`settlePlot`: dues BUILDING(plot) → OWNERS[n] (unchanged); the rest of its cash → HOUSEHOLDS[s, g] by share_g (plain
`pay`, not income: V counted it). Goods and money are conserved (Σ shares = 1). Diminishing returns: a worker's plot
income y × sqrt(P0 ÷ P) falls as the plot crowds, so wage work becomes relatively better without any new rule.

### 8.4 How it counts

`jobless` and `unemployment()` exclude plot workers (subsistence work); `households.onPlotS[s]` and the UI show them
separately ("on family plots"). P5 relief pays jobless only. P4-pop seekers = jobless + onPlot (they still look for work).

## 9. Stability argument per feedback loop

**9.1 Wage ↔ margin.** One step changes the margin by Δm ≈ WAGE_STEP × W/R. In the cut zone (m ≤ 0.10) W/R ≤ 0.9 for a
labour-only building, so Δm ≤ 0.036; in the raise zone (m ≥ 0.20) W/R ≤ 0.8, Δm ≤ 0.032. The dead band is 0.10 wide, so
no single step can carry a building from the cut zone to the raise zone or back (no limit cycle). The EMA has absorbed
68% of a step after the 4-week cooldown (1 − 0.75⁴), so the next decision overshoots by at most 0.32 × 0.036 = 0.012 —
still inside the band. At most one wage change per 4 weeks: ≤ 4% a month, ≤ 60% a year.

**9.2 Hiring ↔ lay-offs.** Loss lay-offs need m ≤ 0.10 and res < 0.5; hiring needs m ≥ 0.15 or res ≥ 0.75 (disjoint
from res < 0.5) or age < 13 (exempt from cuts). After a loss lay-off no hiring for 4 weeks. Glut lay-offs start only at
E > 1.05 × need and hiring stops at need: a 5% band. Hiring ≤ 10% of full staff a week, falling to 1% after failures, so
a building cannot over-hire faster than the glut rule's 4-week closing.

**9.3 Reserves.** Ride-out (res ≥ 0.5) only removes cost cuts; the reserve then falls only by losses and rises only by
DIV_KEEP × π_net > 0. Crossing 0.5 upward needs profit, at which point no cut is wanted; crossing downward starts cuts
that raise the margin. Each crossing is one-directional for the state that triggered it, so no chatter. Fill time 0 →
cap = RES_WEEKS × (1 − m) ÷ (m × DIV_KEEP(m)): 24 / 37 / 60 / 115 / 304 weeks at m = 25 / 20 / 15 / 10 / 5%.

**9.4 Living standard ↔ prices.** Climb needs incE ≥ 1.02 × C(wl+1), fall needs incE < 0.98 × C(wl): the band is one level
plus 4% wide, so a group cannot flip between two levels on noise; incE is a 4-week EMA; steps are ≤ 20% of the gap up,
10% down (50% only below 75% of the basket). Spending follows the level, so demand moves ≤ one-fifth of a gap a week.

**9.5 Wage competition.** A raise needs m ≥ 0.20; poaching needs a 10% gap = 3 steps = ≥ 8 weeks after two cooldowns; a
donor line loses ≤ 2% of its E a week. Each raise costs ≤ 3.2 margin points, so a bidding war ends within ≤ 3 raises per
building, when one side drops below 0.20.

**9.6 Plots.** Absorption takes only jobless left after hiring; leaving needs a request (hiring gate) and a 10% wage
premium over plot income, which falls as the plot crowds (sqrt). A worker cannot cycle in the same week (absorb after
match), and the premium band (1.10) separates "stay" from "leave".

**9.7 Glut rule interaction.** runPlan is the P1 glut rule (closes the stock gap over 4 weeks, sales EMA 0.25). Need
follows runPlan (KEEP floor 0.35); E follows need at ≤ 5% (down) / ≤ 10% (up) of full a week, and the output limit
min(runPlan, E/full) never asks for more than the plan.

## 10. Worked example: one building, 12 weeks of a price drop

Test-model farm (t5_a2 type): 300 su Farmhands, 0.923077 grain per su a week, no inputs or upkeep, bw = 6.923077, E =
300 (full, run 1, everything sold). Start: revE = 2769.23, costE = 2076.92 (m = 0.25), R* = 8307.69, cash 4,250
(res 0.512). Grain falls 10 → 9 → 8 → 7.5 → 7 and stays (price given; in the game the building's own cuts feed back
into it). ρ of its Farmhands 1.05 until week 7, then 0.95. Signals in "m in", "res in" are the previous week's.

| wk | price | ρ | m in | res in | action | bw | E | wages | revenue | π | revE | costE | m out | R* | dividend | cash end |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | 9 | 1.05 | 0.2500 | 0.5116 | full, no hire | 6.9231 | 300 | 2076.92 | 2492.31 | 415.38 | 2700.00 | 2076.92 | 0.2308 | 8307.69 | 217.68 | 4447.71 |
| 2 | 8 | 1.05 | 0.2308 | 0.5354 | full, no hire | 6.9231 | 300 | 2076.92 | 2215.38 | 138.46 | 2578.85 | 2076.92 | 0.1946 | 8307.69 | 78.81 | 4507.35 |
| 3 | 7.5 | 1.05 | 0.1946 | 0.5426 | full, no hire | 6.9231 | 300 | 2076.92 | 2076.92 | 0.00 | 2453.37 | 2076.92 | 0.1534 | 8307.69 | 0.00 | 4507.35 |
| 4 | 7 | 1.05 | 0.1534 | 0.5426 | full, no hire | 6.9231 | 300 | 2076.92 | 1938.46 | −138.46 | 2324.64 | 2076.92 | 0.1066 | 8307.69 | 0.00 | 4368.89 |
| 5 | 7 | 1.05 | 0.1066 | 0.5259 | hold (band) | 6.9231 | 300 | 2076.92 | 1938.46 | −138.46 | 2228.09 | 2076.92 | 0.0678 | 8307.69 | 0.00 | 4230.43 |
| 6 | 7 | 1.05 | 0.0678 | 0.5092 | ride out | 6.9231 | 300 | 2076.92 | 1938.46 | −138.46 | 2155.69 | 2076.92 | 0.0365 | 8307.69 | 0.00 | 4091.97 |
| 7 | 7 | 1.05 | 0.0365 | 0.4926 | **wage −4%** | 6.6462 | 300 | 1993.85 | 1938.46 | −55.38 | 2101.38 | 2056.15 | 0.0215 | 8224.62 | 0.00 | 4036.59 |
| 8 | 7 | 0.95 | 0.0215 | 0.4908 | cooldown | 6.6462 | 300 | 1993.85 | 1938.46 | −55.38 | 2060.65 | 2040.58 | 0.0097 | 8162.31 | 0.00 | 3981.20 |
| 9 | 7 | 0.95 | 0.0097 | 0.4878 | cooldown | 6.6462 | 300 | 1993.85 | 1938.46 | −55.38 | 2030.10 | 2028.89 | 0.0006 | 8115.58 | 0.00 | 3925.82 |
| 10 | 7 | 0.95 | 0.0006 | 0.4837 | cooldown | 6.6462 | 300 | 1993.85 | 1938.46 | −55.38 | 2007.19 | 2020.13 | −0.0064 | 8080.53 | 0.00 | 3870.43 |
| 11 | 7 | 0.95 | −0.0064 | 0.4790 | **lay off 5%** | 6.6462 | 285 | 1894.15 | 1841.54 | −52.62 | 1965.78 | 1988.64 | −0.0116 | 7954.55 | 0.00 | 3817.82 |
| 12 | 7 | 0.95 | −0.0116 | 0.4800 | cooldown | 6.6462 | 285 | 1894.15 | 1841.54 | −52.62 | 1934.72 | 1965.02 | −0.0157 | 7860.07 | 0.00 | 3765.20 |

Read: week 1 retains DIV_KEEP(0.2308) = 0.476 of π (197.70) and pays 217.68. Week 4 the EMA margin is still 0.15 because
the drop is 3 weeks old; it enters the cut zone in week 6 but rides out (res ≥ 0.5); the reserve falls under half in
week 7 → one 4% wage cut (workers comfortable, ρ ≥ 1); cooldown 4 weeks; in week 11 workers are poorer (ρ < 1) → lay-off
of 15 su (13.8 grain a week less supply, which in the game raises the price). Wages moved 4% in 12 weeks, staff 5%, the
reserve 11%; no week flips direction. (Generated with the s.5-6 rules; script in the build's test as a unit case.)

## 11. Part E: the warm-up success test and what the tool does

### 11.1 Measures (yearly, from week-level sums the tool keeps)

```
cost_t,s  = investment.projectCost(ctx, t, s, 1)  (crew wages + materials at 12-month mean price ÷ max(0.2, fill), × 1.1)
ret_b     = 52 × mean_{52w}(π_b) ÷ (cap_b × cost_{t(b),s(b)})          per building
ret_t     = Σ_{b∈t} 52 × mean_{52w}(π_b) ÷ Σ_{b∈t} cap_b × cost_{t,s(b)}   per type (continent)
h_A       = hurdle(loanRate(rate0, 60)) ÷ (0.7 + 0.6 × 0.60)            illustrative: (0.086 + 0.04) ÷ 1.06 = 0.1189
            (0.086 = an assumed cheapest start loan rate; the build takes it from banks.js)
            (the investors' return at confidence 60 is ret × 1.06 (investment.expectedProfit), so ret_t = h_A is
             exactly the game investors' indifference point; computed from the functions, not typed)
unconstrained type t: Σ cap_t < 0.98 × Σ limit_t (slots / deposits / harbour)  and  cap share ≥ 0.5% of private capacity
```

### 11.2 Stage A pass test (each year end from year 10; freeze after 2 passes in a row; fail at 60 years)

| Test | Pass when |
| --- | --- |
| T1 no wrong-way growth | 0 unconstrained types with (ret_t ≥ h_A + 0.02 and Δcap_t ÷ cap_t < −0.01) or (ret_t ≤ h_A − 0.02 and Δcap_t ÷ cap_t > +0.005) over the year |
| T2 returns converge | over unconstrained types with ret_t ≥ h_A − 0.02: capacity-weighted mean \|ret_t − h_A\| ≤ 0.02 and max (ret_t − h_A) ≤ 0.04 (types below the hurdle may shrink by decay) |
| T3 stationary | Σ_b \|Δcap_b\| ≤ 0.02 × Σ cap; every traded (state, good): \|mean_y − mean_{y−1}\| ≤ 0.03 × local base. The price level is **reported, not tested** (owner decision 1) |
| T4 jobs | continent jobless ÷ labour (wage professions, plot workers excluded) ∈ [0.02, 0.08]; every state ≤ 0.12; every rural state Σ onPlot ≤ 0.25 × labour |
| T5 wages settled | ≤ 10% of private buildings changed bw in the year's last 13 weeks; capacity-weighted mean \|ln(bw_end ÷ bw_start)\| ≤ 0.03 |
| T6 levels settled | head-weighted mean \|wl_end − wl_start\| ≤ 1.0 (40-level units; on 99 levels ≤ 2.475, i.e. λ ≤ 0.1) |
| T7 reserves | ≤ 10% of private capacity ends the year with res < 0.5 |

### 11.3 What the tool does to reach it (stage A changes to `tools/warmup.js`)

1. **Game rules on**: per-building wages, reserves, wealth levels, plots run as in a game (finance off: cover = owners).
2. **Capacity step** (monthly, private buildings except railways; replaces s.6.2's profit ÷ wages rule):
   `g_b = clamp(0.2 × (ret_b13 − h_A), −0.02, +0.02)` with ret_b13 from the last 13 weeks; if g_b > 0: g_b = min(g_b,
   room_b) (labour room, as today) and 0 when the month's mean run < 0.75; cap_b ×= 1 + g_b, ≤ limit. Fixed point:
   ret_b = h_A for every growing building — the equal-return shape the owner asked for (wood below base, steel above
   are allowed outcomes). 0.2: 5 points of excess return → +1% a month.
3. **New lines** (monthly, per state, at most one): a start-method type absent from the state with new-line return
   (investment rule: 0.7 × 52 × marginWeek ÷ cost, at the month's mean prices) ≥ h_A + 0.02 and labour room > 0 opens
   0.25 levels (replaces the price ≥ 1.2 × base and profit ≥ 0.25 × wages test).
4. **People moves** between wage professions: kept (`movePeople`); the TO_PLOT move to Cottagers is **removed** (plots are a
   game rule now).
5. **Money rescale**: only when the year's PI is outside [0.5, 1.5] (a sanity guard against a runaway nominal level),
   damped to ±10%, cash and every bw × k (was: PI outside 0.97-1.03).
6. **Freeze** (after 2 passes): as P8 s.6.4 plus the new fields (s.12.4): `startBuildings.wage, emp, hireRate`,
   `startHouseholds.wl, wlNorm, incE, onPlot`, new table `startStates {id, rural, plotP0}`. Loan rebase unchanged.
7. **Stage B verification** (new; after the freeze): reload the written tables through `createWorld` and run the real
   game 52 weeks (seed 1; finance, fiscal, pop, investment and AI on; harvest off; default ledger every week):

| Test | Pass when |
| --- | --- |
| B1 investment direction | started site size for types with ret_t ≤ h − 0.02 (in-game ret, game hurdle) = 0; every unconstrained type with ret_t ≥ h + 0.04 and cap share ≥ 1% starts sites ≥ 1% of its capacity |
| B2 jobs | continent unemployment ≤ start + 0.03 every month and within [0.02, 0.10] |
| B3 banks | `alerts[bank-failure]` = 0; every nation conf ≥ 45 and not in Panic at week 51 |
| B4 firms | capacity mothballed + bankrupt (10% closed) + scrapped ≤ 1% of private capacity |
| B5 budgets | every playable nation: treasury_51 − treasury_0 ≥ −0.10 × yearly revenue; Δ(bond debt ÷ yearly output) ≤ +0.05 |
| B6 calm | no building moved bw more than 4% in a week; capacity-weighted mean \|Δln bw\| ≤ 0.05; head-weighted \|Δwl\| ≤ 2 (40-level units; ≤ 4.95 on 99 levels, λ ≤ 0.2) |

Stage B failing writes the tables with `startMeta.verified = false`, lists the failing nations / types / states in
`WARMUP-REPORT.md` and exits 1. The tool does not tune laws or budgets to pass B (that would hide a game-rule problem);
B5 failures go to the owner with the report.

`scenarios/p8_start_year.json` gets B2-B5 as its expectations (pseudo paths s.12.3) instead of the PI band.

## 12. Part F: records, saves, keys, files, tests

### 12.1 Reason records and alerts (reasons on change only; monthly sums where events are weekly)

| kind | actor | act | amount | because | when |
| --- | --- | --- | --- | --- | --- |
| `wage` | building | `rise` / `fall` / `floor` | new bw | `margin`, `reserve_share`, `rho`, `fill`, `hire_failed` | each change (≤ 1 per 4 weeks) |
| `fire` | building | `layoff` | su | `margin`, `reserve_share`, `rho` | each loss lay-off |
| `fire` | building | `excess` / `quit` / `mothball` | su this month | `need`, `employed` | month end if > 0 / at mothball |
| `hire` | building | `short` / `staffed` (kept), `fail` | staffFill / su asked | `openings`, `jobseekers`, `hire_rate` | crossing 0.95 / hireFail 0 → 1 |
| `poach` | building | `poach` | su this month | `wage`, `from_wage` (lowest donor) | month end if > 0 |
| `finance` | building | `reserve_low` / `reserve_full` | res | `margin`, `costs_week` | res crossing 0.5 downward / 1.0 upward |
| `finance` | owners | `cover` | kept for TREASURY / No banking only | | |
| `needs` | group | `up` / `down` | λ = wl/24.75 | `income` incE, `basket_cost` C(wl) | floor(wl/24.75) changes |
| `plots` | state | `absorb` / `leave` | su this month | `jobless`, `plot_wage` | month end if > 0 |

Removed: state-level `wage` reasons for wage professions (servants keep theirs). Alerts: `unemployment` unchanged;
new `plots-full` (a rural state reaches PLOT_CAP × P0) once per crossing. Explain modules (`worker/explain/people.js`)
learn the building `wage` / `fire` / `poach` records.

### 12.2 Money and goods (complete list of moves this spec adds or changes)

Wages BUILDING → HOUSEHOLDS (s.5.8); dividends BUILDING → OWNERS / TREASURY (s.6.1); cover: bank `LEND` / TREASURY /
OWNERS → BUILDING (s.6.2); plot shares BUILDING(plot) → HOUSEHOLDS[s, g] and dues → OWNERS (s.8.3); goods: plot eaten
per group via `takeHeld` + `flows.used` (s.8.3). Lay-offs, poaching, plot moves and level steps move no money or goods.
The warm-up rescale stays a tool injection (booked as `injected`).

### 12.3 Checks and scenario keys

New ledger check **`employment`** (added to "all"): every E_bl ≥ 0 and ≤ full_bl + 1e-9; Σ stocks of p ≤ own + donor
workers; onPlot_g ≥ 0; employed_g + onPlot_g ≤ W_g + 1e-9; plot shares sum to 1 (±1e-9); acct.dividend ≥ 0; after
settle, every private building with age ≥ 1 and cash ≥ 0 has cash ≤ R* + svc + 1e-9; bw ≥ floor_b − 1e-12; wl ∈ 0..99.

Plug-in `tools/scenario-keys/p10.js`:
- key `p10pin`: list of `{ building, margin?, rho?, reserve?, from?, weeks? }` (replaces the s.5.2 signals of that
  building; money untouched) and `{ group: "state:prof", target, deep?, from?, weeks? }` (replaces Lup / Ldn of s.7.3 by
  `target`, and `deep`).
- key `p10wealth`: `{ "state:prof": { wl, norm?, incE? } }`; key `p10plot`: `{ state: { prof: su } }` (from jobless);
  key `p10staff`: `{ building: { wage?, emp?: [..], hireRate? } }`.
- pseudo paths: `buildings[id].empTotal`, `households.wl[state][prof]`, `households.onPlot[state][prof]`,
  `p10.overCap` (buildings above cap after settle), `p10.maxWageStep` (largest |bw'/bw − 1| this week),
  `p10.coolBreaks` (changes within 4 weeks of the last), `p10.splitErr` (max |div − expected div| this week),
  `continent.ret[type]`, `continent.wrongWay`, `continent.retGap`, `continent.onPlot`.
- `p4labour` key `heads`: after setting heads, scales stocks of a profession whose workers fell below Σ E (forced rule).

### 12.4 Saves

No SAVE_VERSION / STATE_SHAPE_VERSION bump (R19: no released v2 saves). New `households` / `labour` fields are filled by
`fillMissing`; building records are not (records are never merged), so `saves/envelope.js` calls
**`labour.upgradeP10(world, tables)`** after `fillMissing` when `world.labour.p10 !== 1`: bw from the save's state wages
(s.3.1 rule), emp = need × the save's staffFill (and fillUp), hireRate 0.05, cool/hireWait 0, opened = −52 (vintages:
their `vintage`), revE/costE from the last week's acct (else expected), wl = floor(24.75 × households.level), wlNorm = wl,
incE = incomeLast − saving, onPlot 0, rural / plotP0 from heads (s.8.1); then `labour.p10 = 2`. A P10 save on the old 40-level scale (`labour.p10 === 1`) gets **`labour.upgradeWl99(world)`**
instead: wl = floor(24.75 × old ÷ 10) (same λ), lvlNote = floor(wl ÷ 24.75), `labour.p10 = 2`. Start tables with `wl`
values from a 40-level warm-up convert the same way. The old saves load and play on with the new rules; nothing in them is lost.

### 12.5 Files

| File | Change |
| --- | --- |
| `core/labour/params.js` | s.2 constants; drop SHARE / DRIFT / GUARD use for wage professions |
| `core/labour/market.js` | `needs`, `decide`, `separate`, `match` (poaching, plot rehire, crews, servants), `payWages`, `derive`, `signals`, `upgradeP10`; servants' step kept |
| `core/labour/plots.js` (new) | rural, P0, absorb, shares, plotWage |
| `core/labour/init.js`, `core/labour/checks.js` | start stocks and levels; `employment` check |
| `core/households.js` | s.7 level step and spending; per-group plot shares and eaten |
| `core/production.js` | `beginWeek` acct fields; `settle` s.6.1; `plotSell` / `settlePlot` s.8.3 |
| `core/finance/firms.js`, `banks.js`, `investment.js` | cover order; `serviceDue` export; `openVintage` fields; mothball → E = 0 |
| `core/people.js` | `wageShock` per building; `onPlot(world, s)`; seekers = jobless + onPlot |
| `core/stages/labour.js` | s.4 order |
| `core/state.js`, `tables/schemas/*` | makeBuilding fields; start tables `startBuildings.wage/emp/hireRate`, `startHouseholds.wl/wlNorm/incE/onPlot`, `startStates` |
| `tools/warmup.js` | s.11 |
| `tools/scenario-keys/p10.js` (new), `p4labour.js` | s.12.3 |
| `saves/envelope.js` | `upgradeP10` call |
| `worker/explain/people.js`, `ui/screens/building*` (P9 owner) | new records; building wage / reserve / staff lines shown |

### 12.6 Tests and scenarios that need new expected numbers

| Item | Why it moves |
| --- | --- |
| `scenarios/p4_sticky.json`, `p4_rise.json` | rules removed: **retire** (replaced by p10_wage_cut, p10_hire_ramp) |
| `p4_short.json` | run 0.5 and acct.wages 2146.154 stay; wage@0 becomes **6.923077** (no market raise; the mill's start margin is below 0.20) |
| `p4_basket.json` | X = C(wl) at wl = 26 instead of income-based X; level@0 = 2.6 |
| `p4_cottagers.json`, `p4_servants.json`, `p4_year.json` | per-group plot shares (same totals with no plot joiners); servants unchanged at week 0; year re-run |
| `p4-population_*` | jobless excludes plot workers; seekers include them |
| `p5_head_tax`, `p5_profit_ramp`, `p5_works*`, `p5_crisis_default`, `p5_repay` | wages per building, dividends replace payouts, owners no longer cover |
| `p3_boom`, `p3_panic_fail`, `p3_shortage*`, `p3_ledger`, `building_setup.json` | cover order and dividends (more defaults, lower year-1 owners' cash) |
| `p6_verdict_year`, `p6_services`, `p6_collapse`, `p7a-*`, `p7b-*` | everything reading wages, unemployment, owners' cash |
| `p8_start_year` | new expectations (s.11.3 B2-B5) after a new warm-up |
| `p1_year`, `p2_year`, `rationing_*`, harness goldens (`harness/lib/phase1.js`) | test model has professions: wages and payouts change; re-record |
| `tests/p4-labour.test.js` | updateWages / levelOf / plan cases replaced by decide / match / level-step cases (incl. s.10 as a unit case) |
| `tests/p1-production.test.js`, `p3-firms.test.js`, `p3-investment.test.js` | settle buffer → reserve split; cover order; vintage fields; crews after buildings |
| `tests/p8-start.test.js`, `saves.test.js`, `scenario-tool.test.js`, `p9-explain-p4p7.test.js` | warm-up tests; upgradeP10; p10 keys; new records |

## 13. Scenarios (test5, 1 year, seed 1, `"init": {"fiscal": false, "pop": false}`, finance on, ledger "all")

Start facts used (test5 default heads, P4 s.9 test rule): t5_a1 Hands 122.9947 (jobs 115: ironworks 90, wagons 25),
Operatives 663.10 (mill 620); t5_a0 jobs farm 300 + plantation 560 (Farmhands), mill 40, wagons 140; every start wage
6.923077 (test LADDER 1). Start buildings are old (opened −52). Ironworks earns ~60% margin at base, so firms' 26-week
mothball cannot hit it; pins fix the decision signals only (money is real).

| File | Set-up | Expect (hand-computed) |
| --- | --- | --- |
| `p10_wage_cut.json` | `p10pin` t5_a1:ironworks margin 0.05, rho 1.10, reserve 0.2 (52 wk); run pinned 1 | cut zone, ρ ≥ 1: bw × 0.96 at weeks 0, 4, …, 48. `buildings[t5_a1:ironworks].wage@0` = **6.646154**, `@3` = 6.646154, `@4` = **6.380308**, `@8` = 6.125095, `@51` = **4.072163** (6.923077 × 0.96¹³; floor 3.461538 not reached); `empTotal@51` = **90**; `acct.wages@51` = **366.4947**; `p10.coolBreaks == 0 always` |
| `p10_layoff.json` | same pins with rho **0.80**; run pinned 1 | lay-off 5% at weeks 0, 4, …, 48, no hiring: `empTotal@0` = **85.5**, `@3` = 85.5, `@4` = **81.225**, `@8` = 77.16375, `@51` = **46.200787** (90 × 0.95¹³); `wage@51` = **6.923077**; `acct.wages@51` = **319.8516** |
| `p10_ride_out.json` | pins margin **−0.05**, rho 0.80, reserve **0.6**; run pinned 1 | rides out all year: `wage@51` = **6.923077**, `empTotal@51` = **90**; `reasons[fire]` and `reasons[wage]` for t5_a1:ironworks == 0 |
| `p10_hire_ramp.json` | `heads` t5_a1 hands **222.9947** (+100 jobless); week 0: `buildings add` t5_a1:ironworks2 type ironworks capacity 100; `p10pin` margin 0.30, rho 1.0, reserve 0 (52 wk); run pinned 1 | new building: bw = state Hands mean **6.923077**, rate 5% → +1 pt per full fill to 10%: `empTotal` @0 **5**, @1 11, @2 18, @3 26, @4 **35**, @5 45, … @10 95, @11 **100**, @51 100; `hireRate@11` = **0.10**; `wage@51` = **6.923077** (ρ 1.0 > 0.9 and every request filled: no raise) |
| `p10_plots.json` | `heads` t5_a0 farmhands **1000**, hands 140, operatives 40; `p10pin` margin 0.12 (dead band: no hire, no cut) on t5_a0 farm, plantation, mill, wagons; runs pinned 1 | J0 = 1000 − 860 = 140; rural, P0 = 100; excess 110, 10% a week: `households.onPlot[t5_a0][farmhands]@w` = 110 × (1 − 0.9^(w+1)): @0 **11.0**, @1 20.9, @10 75.480834, @21 99.167520, @22 100.250768, @51 **109.540799**; `buildings[t5_a0:plots].acct.made` (y = 0.8 × 6.923077 ÷ 10 × 1.4 = 0.775385): @0 **8.529231**, @21 **76.892969** (linear), @22 **77.635622** (= 77.5385 × √1.0025077, sqrt branch); `households.jobless[t5_a0]@51` = **30.459201** (only farmhands are jobless in a0) |
| `p10_emp_wealth.json` | (99 levels) `p10wealth` t5_a2:hands wl 64, norm 64; `p10pin` group t5_a2:hands target 89 (weeks 0-19), 39 (20-39), 14 deep (40-51) | `households.wl[t5_a2][hands]`: @0 **69**, @1 73, @2 76, @6 84, @7 85, @11 **89**, @19 89, @20 **84**, @21 79, @22 75, @23 71, @33 50, @34 49, @39 44, @40 **29**, @41 21, @42 17, @43 15, @44 **14**, @51 14; `needs` reasons for that group: 1 up (week 2), 3 down (weeks 23, 34, 41). (40 levels: 26 → 36 / 16 / 6) |
| `p10_year.json` | plain year (replaces `p4_year` as the integration check) | `ledger.breaks == 0`; `p10.overCap == 0 always`; `p10.maxWageStep <= 0.04 + 1e-9 always`; `p10.coolBreaks == 0 always`; `p10.splitErr < 1e-9 always`; `money.total` changes only by bank ops; printed monthly: unemployment[t5_a], continent.onPlot, continent.ret[farm / mill / ironworks / wagons / plantation], buildings[t5_a1:mill].wage |

Why these hold: in the pinned scenarios the decision rows are fixed by the pins; the only real-market inputs left are
supply of workers (set by `heads`, with no competing requests: every other line in the state is full at start) and
the run (pinned 1). In `p10_plots` jobless operatives or hands cannot appear before week 25 (no mothball before 26 loss
weeks), so `made` is checked up to week 22 only.

## 14. Questions for Raymond (economic model; not resolved here)

| Q | Question | Recommendation |
| --- | --- | --- |
| Q1 | Do people working family plots count as **unemployed**? (Affects the unemployment figure, relief, politics, the warm-up band.) | **No**: count them as subsistence work, show "on family plots" beside unemployment, pay relief to the jobless only. Otherwise rural states read 30-40% unemployed while their people are fed. |
| Q2 | Once a building's reserve and its overdraft are used up, should the **owners' pool still bail it out** (today's rule), or should it fall into arrears and default? | **No bail-out** in nations with banks (reserve → overdraft → arrears → default after 3 months); keep owners' cover only under No banking (no other lender) and the treasury for state-owned plants. Bail-outs let money-losing buildings live for ever, which is exactly the "unprofitable buildings persist" problem. Cost: more defaults in slumps (B4 watches it). |
| Q3 | When a losing building must cut, **wage cut or lay-off**? The reference uses two thresholds (cut wages only when workers are well off, lay off only when they are poor, nothing in between). | **One split at ρ = 1.0** (comfortable → cut wages; poorer than their norm → lay off), so a losing building with no reserve always acts. |
| Q4 | Should building reserves add to a nation's **borrowing capacity**? Our nations have no credit limit; reserves are already bank deposits. | **No extra link** (it would count the same money twice). If you want state borrowing tied to private wealth later, it belongs in the bond rules (P5). |
| Q5 | Should **employed** workers quit to the family plot when their wage falls below plot income? | **No**: only the jobless move to plots; plot income is the bar a wage job must beat (×1.10) to hire them back. Quitting would make rural wages snap to plot income, which is the old plot floor in disguise. |
| Q6 | What is a group's **norm** level (the "expected" living standard that decides wage cuts vs lay-offs and raises for poor workers): fixed per profession, the start level, or a slow memory? | **Start level, drifting over 5 years** toward the actual level (same memory as P4-pop's expectation). Fixed norms would push wages up for ever in a growing economy; no memory would make every group "at norm". |
| Q7 | The warm-up target: returns per construction **equal to the investors' hurdle**, or merely equal across types at whatever level they settle? | **Equal to the hurdle** (about 12% with an assumed 8.6% start loan rate): then the game's own investors start indifferent: profitable types expand, others do not, from week 0. Equal-but-above-hurdle would trigger a building boom in year 1; below would freeze investment. |
