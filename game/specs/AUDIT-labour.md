# Audit: labour cluster (building wages, hiring and lay-offs, job switching, living standard, baskets, family plots, migration, unemployment)

> [Historical JavaScript reference](ARCHIVE.md). Check current design and Unity separately.

> **STATUS 16 Dec 2026 (fix round, owner answers of 16 Dec 2026):** every BUG and every model question below is FIXED as
> recommended (owner: "every other audit recommendation is accepted as written"). `tests/audit-labour.test.js` has no
> todo test left: the six findings are plain tests named 'FIXED Ln', and each answer has its own property test (named
> per item below). Spec: owner block "labour audit" at the top of `specs/P10-employment.md`, s.9.1 / s.9.2 / s.9.5
> restated. New model questions from the fix: end of this file.

Mechanism-level audit, 16 Dec 2026. Each mechanism is checked on its own: rule as coded (file:line) against the design
(`specs/P10-employment.md`, its owner blocks first; `specs/P4-labour.md`, `specs/P4-population.md` with its Reconcile
block). No warm-up and no multi-year run were used. Tests: `tests/audit-labour.test.js`, 23 tests: **17 pass**, **6
findings** kept as `{ todo: 'FINDING Ln ...' }` (they run, fail for the stated reason, and are reported as TODO, so
`node --test` stays green). Where a test models a feedback loop (one building's wage against its margin, a lay-off at a
fixed price, a group's wealth level at a fixed income) it drives the real functions (`needs`, `decide`, `separate`,
`match`, `absorb`, `levelStep`, `basketAt`, `plan`, `setBudgets`, `migration.plan/run`) on the test5 map with every
other building's signals pinned to "hold".

Short answer: the pieces that act on prices and quantities directly are sound (hiring converges to need without
overshoot, glut lay-offs stop at need, wage cuts and raises are monotone with the cooldown, wealth levels settle to one
fixed point with no cycles, plots absorb the jobless geometrically and hold their cap, migration flows fall as the
destination's jobless share rises and both out-caps hold). The trouble is in the **signals** the wage and lay-off
decisions read: rho is the whole group's wealth (the jobless included), lay-offs at constant returns never change the
margin, the lagging margin lets a 10% raise land in the cut zone, and a building with no staff has no margin signal at
all. Together they make a one-way path: unemployment -> poorer group -> more lay-offs -> more unemployment.

---

## 1. Wage decision per building (`labour.decide`)

**Rule (coded).** `core/labour/market.js:353-404`, signals `:292-314`, floor `:317-327`, constants
`core/labour/params.js:52-95`. Per private active building, weekly, `cool` and `hireWait` count down first:
0 wage < floor -> floor (no cooldown, `:378`); 1 age < 2 weeks: hire only (`:380`); 2 margin EMA m <= 10%, reserve < 0.5,
age >= 13, no cooldown (`:381-389`): rho >= 1.2 -> wage x 0.90 (if still >= floor), else rho <= 0.66 -> lay off 5%
(hireWait 4), else nothing; both actions set cool 4; 3 m <= 10% and reserve >= 0.5: ride out (`:390`); 4 m >= 20%, no
cooldown, and (rho <= 0.9 or a failed hire with employment < 50% of full): wage x 1.10, cool 4, hireWait 0 (`:394-397`);
5 hire allowed when m >= 15%, or reserve >= 0.75 with employment < 50% (only reached when m > 10%), or age < 13 (`:398-399`).
Public buildings: wage = the state's derived private mean, request min(need - E, 10% of full) weekly (`:365-372`).
m = (revE - costE) / revE, EMAs 0.25 a week (`production.js:672-673`); reserve = cash / (4 x costE);
rho_b = staff-weighted `households.rho` of its lines' groups, `households.rho = wl / (0.67 x expectedWl)` (`households.js:421-425`).

**Design.** P10 s.5.3 with owner Q3 (reference bands 1.2 / 0.66 / 0.9, raise needs margin >= 20%), Q6 (target 0.67 of the
expected level), the reference 10% step (owner constants line), cooldown 4 weeks kept. Code matches the agreed rule.

**Equilibrium.** At fixed prices: a building with poor workers (rho <= 0.9) raises 10% each 4 weeks while its margin EMA is
>= 20%, then holds; a losing building with rich workers (rho >= 1.2) cuts 10% each 4 weeks until its margin EMA is above
10%, then holds (both tested: monotone, steps exactly 10%, >= 4 weeks apart, no cooldown breaks, converged in < 40 weeks).
Wages are bounded above by the margin gate (a raise needs m >= 20%) and below by the floor (0.5 x start Farmhand wage,
relief k x mean Farmhand wage with k <= 0.6, the law floor). The relief floor cannot ratchet: k < 1 of a mean the floored
building is part of.

**Stability.** Raise needs rho <= 0.9, cut needs rho >= 1.2: the raise/cut pair cannot flip without the group's level
moving by a third, so no wage limit cycle at fixed prices. But s.9.1's "no step crosses the dead band" was argued for 4%
steps. With 10% and the 4-week EMA lag, a raise decided at EMA m = 0.20 can leave the true margin at 8.3% (**finding L3**,
swept over revenues 700-2,500: worst 0.0832): the building then sits in the cut zone, where, with poor workers, it starts
loss lay-offs (section 2). s.9.5's "poaching needs a 10% gap = 3 raises" is also stale: one 10% raise now equals
JOB_SWITCH, so a single raise lets a building poach its equal-wage neighbours (2% a week each).

**The rho signal (finding L1).** rho is per state x profession group, and the group's level is set by its total income
over all its heads, jobless and plot workers included. Same wage, 70% of the group jobless: rho 0.74 instead of 3.02
(test). So unemployment lowers rho for every building that hires the group: profitable buildings raise wages (rho <= 0.9)
and losing ones lay off instead of cutting (rho <= 0.66). In the reference game a building judges the pops it employs; an
unemployed pop is not its worker. On test5 the start rho is ~3, so the raise row never fires there at all; on the full
map (lower strata, literacy 0.3) the bands sit at wl 19.4 (raise), 14.2 (lay off), 25.9 (cut), i.e. around the
Subsistence basket (24.75).

**Wage Boards floor (finding L5).** `HOOKS.lawWageFloor` (`core/stages/politics.js:264-269`) returns 1.2 x
`households.basicCost[s]`; nothing writes `basicCost`, so the floor is always 0.

**Tests.** wage raise; wage cut; wage floor; L3 (todo); L5 (todo); L1 (todo).

## 2. Lay-offs and separations (`labour.separate`)

**Rule (coded).** `market.js:424-473`. Inactive (mothballed, closed, no capacity): staff 0 (`:443-450`). Staff above full
-> full. Excess: E > 1.05 x need and reserve < 0.5 -> min(E - need, 5% E) a week (`:456-459`). Loss lay-off decided in
`decide`: 5% of every line (`:461`). Quits to a plot (owner Q5): wage x LADDER x 1.10 <= plotWage -> at most 2% of the line
a week, within the plot room 4 x P0 and the group's workers off the plot (`:462-471`). Forced cuts in `match` step 1
(`:529-538`) and `fitStaff` (`:639-687`) when stocks outnumber workers.

**Design.** P10 s.5.5, owner Q3 and Q5. Matches. (Glut lay-offs ignore the rho bands: they are the spec's own excess rule,
not a cost lay-off; owner Q3 speaks of cost lay-offs.)

**Equilibrium / stability.** Excess lay-offs converge to (need, 1.05 need] in ~14 weeks at run 0.5, never below need; with
the reserve above half the idle staff are kept and paid (tested). Loss lay-offs: once per 4 weeks, 5% (tested).

**Runaway (finding L2).** At constant returns a lay-off cuts revenue and wages in the same proportion, so the margin does
not move (spec s.5.3 note: it works only through the market price). Where the building cannot move its price (many
producers, imports, a trader-set price), the rule repeats every 4 weeks without end: tested at a fixed price and a
**positive** 8% margin, staff 90 -> 46 in a year (0.95^13). Nothing stops it (no loss weeks, so no mothball; hiring needs
m >= 15%). The cut zone is m <= 10%, so profitable buildings are caught too. With L1 each lay-off lowers the group's rho
further: the path only goes one way.

**Tests.** loss lay-off cadence and the between-bands hold; excess lay-offs; L2 (todo).

## 3. Hiring, matching and job switching (`labour.decide` row 5, `labour.match`)

**Rule (coded).** Request per line r = min(need - E, hireRate x full) (`market.js:400-402`). `match` per state (`:504-631`):
1 stocks allocated over workers off the plots, own then donors; unfillable stocks cut (forced); 2 per profession **in table
order**: (a) own jobless, (b) own plot workers for pay >= 1.10 x plotWage, (c) donors' jobless in donor order, (d)
poaching from same-profession lines paid <= pay / 1.10, lowest paid first, a donor line giving at most 2% of its
week-start staff (`:541-584`); 3 crews and servants from what is left; 4 allocation with all demand. Adaptation
(`:611-628`): filled >= 90% -> rate + 1 point (max 10%), < 50% -> rate - 1 point (min 1%), hireFail, hireWait 4.

**Design.** P10 s.5.6-5.7; s.5.7 (c) says donors' jobless are offered "as P4 s.4.2", whose step 1 fills **own** for every
profession before any substitute.

**Equilibrium / stability.** E rises monotonically to need, never above it, at most hireRate x full a week; from E = 0 a farm
of 300 is staffed by week 12, rate reaching 10% (tested). Failed requests pause 4 weeks; the rate floors at 1% (tested).
Poaching only at >= 10% more pay, <= 2% of a donor line a week, staff conserved (tested); a 2% fill counts as a failed
request, so the poacher pauses 4 weeks (bounded wage war: a raise needs m >= 20% and costs <= 8 margin points).

**Bug (finding L4).** Step 2 runs (a) -> (c) per profession in table order, so an earlier profession's openings take a
later profession's jobless as donors before that profession's own openings are served: Farmhand openings (row 1) took the
9 jobless Hands that the ironworks (Hands) asked for; the ironworks got 0 and went into a failed-hire pause (tested).

**Absorbing state (finding L6).** Hiring needs m >= 15% (or age < 13; the reserve row is only reached when m > 10%). A
building with no staff has no revenue, so its margin EMA is -1 or frozen at its last losing value (settle decays revE and
costE alike), and it never asks for workers again. `firms.reopenLevel` (`firms.js:271-285`) does not reset `opened`,
`revE`, `costE`, so a reopened level (owner answer E) is never staffed and loses again (tested: 52 weeks, no request).

**Tests.** hiring; failed hiring; poaching; L4 (todo); L6 (todo).

## 4. Derived state wages (`labour.derive`) and payments

**Rule (coded).** `market.js:835-870`: wage[s,p] = staff-weighted mean of private lines' bw x LADDER; unchanged when nobody
is employed (stale value kept); servants keep the P4 market step, 1.5 x Hands cap, 0.99 monthly sticky floor. Payments
`:780-828`: E x bw x LADDER to the donor groups by `from`; idle staff paid. Matches s.5.8-5.9. Bounded by the building
wages. Readers: crews, relief, head tax, investment `marginWeek`, migration prospects.

## 5. Wealth level (99 levels), baskets, spending

**Rule (coded).** `households.js:248-253` basketAt (λ = L / 24.75; λ < 1: λ x C0; else linear between table baskets);
`:280-296` levelStep (climb when incE >= 1.02 x C(wl + 1) by max(1, rnd(0.2 x gap)); fall when incE < 0.98 x C(wl) by
max(1, rnd(0.1 or 0.5 deep x gap)); incE = EMA 0.25 of I - S (`:406`); spending X = min(C(wl) (+ half the excess at 99),
cash + plot food eaten + servant wages paid) (`:410-414`); orders from `plan` (`:176-199`).

**Design.** P10 s.7 with the owner's 99 levels and Q6 (no drifting norm). Matches.

**Equilibrium / stability.** For increasing table baskets C(L) is continuous and increasing on 0..99, and `plan(C(L))`
returns λ = L / 24.75 exactly (200 random tables, tested). At a fixed income and prices, from any start level, wl moves one
way only, never overshoots (a step is at most the gap), and stops at a level with 0.98 C(wl) <= incE < 1.02 C(wl + 1);
<= 60 weeks, no cycles, integer in 0..99 (400 random cases, tested). Spending is capped by cash, so cash never goes below
0. Note: at the fixed point spending can sit up to 2% above income (cash drains slowly to the cap) or up to ~6% below
(savings); bounded either way.

**Tests.** baskets; wealth level step.

## 6. Expected living standard and rho

**Rule (coded).** `params.js:108-112`: expectedWl = strata base (lower 24.75, middle 49.5, upper 74.25) + 24.75 x literacy x
(1 - 0.75 x plot share), cap 99; rho = wl / (0.67 x expected) (`households.js:421-425`). Matches owner Q6 and rule 3.
Bounded (tested). Its use as a building signal is finding L1 (section 1).

**Tests.** expected level.

## 7. Family plots (absorb, output, plot wage, leaving and quitting)

**Rule (coded).** `plots.js:17-45` rural flag and land P0; `:87-113` absorb: move = 0.10 x max(0, J - 0.03 W) a week,
scaled to the room under 4 x P0, alert `plots-full` once; output `households.js:85-90` y x effLand(P, P0)
(`plots.js:81`: P up to P0, then P0 sqrt(P / P0)); eaten = min(share, the group's staple at max(level, Subsistence)), the
rest spoils (`households.js:355-361`); plotWage = food eaten per plot worker (`:464-467`; empty plot: y x price). Leaving
for a job: match (b), pay >= 1.10 x plotWage; quitting a job: separate, plotWage >= 1.10 x pay, <= 2% a line a week.

**Design.** P10 s.8 with owner rule 3 (subsistence), Q1 (plot work counts as work), Q5 (10% both ways), decision (a) (no
dues). Matches.

**Equilibrium / stability.** The jobless excess over 3% of workers falls by exactly 10% a week; nobody is lost; the cap
4 x P0 binds exactly, alert once; non-rural states take nobody (tested). Output per worker is y up to P0, y sqrt(P0 / P)
above, at most 2 y P0 in all (tested). The 1.10 bar both ways leaves a band (plotWage / 1.1, 1.1 plotWage) in which nobody
moves; above it plot workers take the job, below it workers quit at 2% a line (tested). No cycling inside a week (absorb
after match). Note: an empty plot advertises its full yield value; at the test5 start (7.75 vs 1.1 x 6.92) Farmhands of
t5_a0 quit to the plot in week 0.

**Tests.** plots absorb; plot output; plot moves.

## 8. Unemployment

**Rule (coded).** `market.js:735-737` jobless[s] = Σ_wage professions max(0, W - employed - onPlot); `:110-115`
unemployment(n) = Σ jobless / Σ labour; plot workers at work (owner Q1); bounded in [0, 1] (tested).

**Tests.** unemployment.

## 9. Migration (internal and cross-border)

**Rule (coded).** `core/pop/migration.js:67-79` prospects = par x max((wage + board)(1 - u) - rent + 0.02 wfh ls, land);
`:117-178` plan: best (state, profession / land) by gap = P_dest / P_home - 1 - chain cost / 52; rate = min(1, 0.02 x gap x
famine push x entry x mf) of the mobile; `:213-265` run: out-caps 1% x mf of N a month and 6% a year per state.
`inputs.js:84-90`: u = (W - wage jobs) / W, so plot workers count as job-seekers (P10 s.8.4). Entry factors 0.1 / 0.6 / 1 / 1
(Reconcile R8 overrides the body's 0 / 0.5).

**Equilibrium / stability.** Flow is linear in the gap and falls monotonically as the destination's jobless share rises,
reaching 0 at u = 1 - (1 + c/52) / 1.4 for a 40% wage gap (tested); no flow both ways between one pair (tested). Arrivals
raise u where they land (or join the plots, which also count in u), the closing negative feedback; ties (chain) can at
most halve the cost. Cross-border: border 13 weeks and the destination's Passports factor 0.6 (tested). Both caps hold
exactly (tested). Wages do not fall with arrivals (only losing buildings with rich workers cut), so the equilibrium is
reached through u alone.

**Model note.** Home prospects of a wage profession ignore plot income: a Farmhand on a plot counts as earning nothing at
home, so rural states with many on plots push people out harder than their real income says (question M4).

**Tests.** migration (internal); migration (cross-border).

## 10. Interactions with other clusters

- Finance (firms): mothball needs 26 loss weeks; an L2 lay-off spiral at m in (0, 10%] has no loss weeks, so it never mothballs; a reopened level cannot hire (L6).
- Finance (reserves/dividends): `res` = cash / 4 costE; costE decaying towards 0 makes res huge, so a staff-less building rides out forever (L6).
- Market: the margin EMA is the only channel by which a lay-off helps (price recovery); a price set by imports or traders breaks it (L2).
- Market (glut rule): need follows the planned run (KEEP 0.35 floor); excess lay-offs follow need with a 5% band, so a weekly run swing below 5% does not churn staff.
- Investment: `staffCap` counts jobless + plot workers as free; L4 lets one type's sites/openings starve another profession's.
- Fiscal: relief floor k x mean Farmhand wage (k <= 0.6) is safe; P5 relief pays the jobless only (plot workers excluded, Q1).
- Population: deaths and migration cut stocks through forced cuts (`fitStaff`), counted as quits; rho (L1) and migration u both rise with unemployment.
- Politics: `wageShock` multiplies every private bw outside the cooldown (one-off, bounded); Wage boards floor dead (L5).

---

## BUGS (code differs from an agreed rule)

1. **L4** `core/labour/market.js:541-562` (match step 2): own jobless are offered per profession, after earlier professions
   took them as donors; P4 s.4.2 (cited by P10 s.5.7) fills own for every profession first. Fix: run (a) for all
   professions, then (b), then (c) in table order, then (d). **FIXED** (`match` step 2 runs each step over every
   profession; test 'FIXED L4: requests take own-profession jobless before any donor').
2. **L5** `core/stages/politics.js:264-269`: the Wage boards floor reads `households.basicCost`, never written, so it is 0.
   Fix: write `households.basicCost[s]` (Basic basket per worker at this week's prices) in `setBudgets`. **FIXED**
   (basicCost[s] = Σ C1 ÷ Σ workers over the state's wage professions, new world field made by `initPeople`; test
   'FIXED L5: households.basicCost = the Basic basket per worker ...', which also checks the Wage boards floor binds).
3. **L6 (reopen part)** `core/finance/firms.js:271-285` reopenLevel keeps the dead building's margin EMA and age, so the
   reopened level never hires (owner answer E). Fix: on reopen set `opened = world.week` and revE / costE to
   `expectedWeek` at today's prices (as a new vintage). **FIXED from the labour side by M5** (an emptied or reopened
   building under 50% of need steers by `expectedWeek`; test 'FIXED L6 (owner M5) ...'); the `firms.reopenLevel` reset
   itself is the firms audit's B2 (`core/finance/firms.js`, owned by the firms fix), not changed here.
4. **Doc** `specs/P10-employment.md` s.9.1 and s.9.5: the stability arguments assume 4% steps; at the owner's 10% a single
   raise can cross the dead band (L3) and equals the 10% poaching gap. Fix: restate them for 10% (or adopt M3).
   **FIXED** (M3 adopted; s.9.1, s.9.2 and s.9.5 restated for 10% steps).

## MODEL QUESTIONS (the rule itself is unsound or undecided)

- **M1 (L1) Whose wealth does a building look at?** Today: the whole state x profession group, so jobless members drag rho
  down: unemployment makes profitable buildings raise wages and losing ones lay off instead of cutting. Options: (a) the
  building's own pay: rho_b = the wealth level one worker family can afford at bw x LADDER ÷ (0.67 x expected); (b) the
  group's employed members only; (c) keep. **Recommend (a)**: it is the reference behaviour (a building judges the pops it
  employs) and needs no new state. **FIXED (a)**: `labour.payLevel / payRho`; per group `households.payC` (4 table
  baskets per worker), `payS` / `payB` (saving rule per worker), `wlE` (expected level), written by `setBudgets` (new
  world fields after all: they carry the group's baskets at last week's prices to next week's decision). Tests 'FIXED
  L1 (owner M1) ...' (the jobless do not move it; monotone in pay) and 'M1: at full employment on one wage the group's
  level settles within 2 levels of payLevel(wage)'.
- **M2 (L2) When may a building lay off for losses?** Today: margin <= 10%, reserve < half, rho <= 0.66, 5% every 4 weeks,
  with no end, even at a profit, because at constant returns a lay-off does not change the margin. Options: (a) only at a
  real loss (m < 0) and never below KEEP x need; (b) only while its good does not sell (glut), else cut wages; (c) keep.
  **Recommend (a)**: the shrink stops at a floor, and a losing building still sheds staff until it mothballs.
  **FIXED (a)**: `P10.M_LAYOFF` 0, `layoffRoom` / `separate` cap each line at KEEP x need. Tests 'FIXED L2 (owner M2)
  ...' (8% margin keeps its staff), 'M2: at a fixed price and a real loss, lay-offs ... stop at KEEP x need' and the
  updated 'loss lay-off cadence' (margin 0: no lay-off).
- **M3 (L3) Raise overshoot at 10% steps.** A raise decided on the lagging EMA can leave the true margin at ~8%, inside the
  cut zone. Options: (a) raise only if the margin after the raise, m - 0.10 x wages / revenue, stays >= 15%; (b) 4% steps
  (the spec's own number); (c) keep. **Recommend (a)**: keeps the reference 10% step and restores the dead band. **FIXED (a)**: wage share = this
  week's wage bill Σ E x bw x LADDER ÷ revE (full-run week under 50% of need). Tests 'FIXED L3 (owner M3) ...' (sweep R
  700-2,500: the true margin never falls to 10%) and 'M3: the raise test is m - 10% x wage bill ÷ revenue >= 15% ...'.
- **M4 Migration from plots.** Plot workers count as job-seekers with no income in home prospects. Options: (a) home
  prospects = wage x employed share + plotWage x plot share; (b) keep (plots are only a stopgap). **Recommend (a)**.
  **FIXED (a)**: `migration.plotHome` (plotWage x 52/12 x onPlot ÷ workers) added to the home income term
  (`homeProspects`, also used by overseas emigration). Test 'M4: home prospects = wage x employed share + plot income x
  plot share ...'.
- **M5 (L6, design part) A building with no staff has no margin to judge by.** Options: (a) while staff < 50% of need,
  decide hiring on the full-run margin at today's prices (`expectedWeek`), not the EMA; (b) put the reserve-hire row
  (reserve >= 75%, employment < 50%) before ride-out and cost cuts; (c) keep (such buildings mothball and are replaced).
  **Recommend (a)**: it also covers buildings emptied by migration or forced cuts. **FIXED (a)**: `labour.decisionMargin`
  (`P10.UNDER_STAFF` 0.5; a pinned margin is kept), also used by the explain outlook. Tests 'FIXED L6 (owner M5) ...' and
  'M5: under 50% of need the decision margin is the full-run week ...; a building whose full run loses does not hire'.

## NEW MODEL QUESTIONS (from the fix round, 16 Dec 2026; ANSWERED by the owner the same day, integration round)

- **ANSWERED (b) and CODED (test `ANSWER N1 (b) ...`): `households.wlE` is now an employed worker's level (sub 0).** **N1 Whose expected level divides a building's ρ (M1)?** Was built: the group's expected level (`households.wlE`: strata +
  literacy, the literacy term cut to 25% by the group's plot share). A worker the building employs is not on a plot.
  Options: (a) keep the group's level; (b) the employed worker's own level, expectedWl(p, literacy, sub = 0). **Recommend
  (b)**: the building judges its own workers (the point of M1); in plot-heavy rural groups (a) makes the same pay look
  richer, so those buildings raise less. Small effect (the literacy term only).
- **ANSWERED (a), kept (test `M2 and ANSWER N2 ...`).** **N2 M2's floor: KEEP x need or KEEP x full?** Built as written: a loss lay-off never takes a line below KEEP x need
  (need already has the KEEP 0.35 floor, so a glutted line can shrink to 0.12 x full). Options: (a) keep; (b) KEEP x full
  (the glut rule's staff floor). **Recommend (a)** now: under the owner's oversupply answer buildings run at 1, so
  need = full and the two agree; revisit only if a run < 1 comes back.
- **N3 M5 switch at 50% of need.** A losing building that lays off below 50% of need steers by its full-run margin at
  today's prices; at constant returns that equals the EMA margin up to the EMA lag, so after a price recovery it hires
  again (pause 4 weeks, rate 1-10% a week) before its EMA shows the recovery. Bounded, no runaway; noted, no change
  proposed. Wage boards (L5) on the full map at the start: 1.2 x basicCost = 1.27 x the Farmhand wage (median of 60
  states; 0.05-1.63), on test5 0.82-0.91: the law binds where Basic costs more than wages pay.
