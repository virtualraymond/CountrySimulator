# Audit: investment cluster (mechanism by mechanism)

> [Historical JavaScript reference](ARCHIVE.md). Check current design and Unity separately.

> **STATUS 16 Dec 2026 (owner answers; fix-investment, not committed).** Every BUG and MODEL item below is FIXED as
> answered (owner: mothballed levels OUT of K; the nation's return decides whether a type is built, the state's own
> return >= hurdle decides where it grows or reopens; reopen before new levels; every other recommendation accepted as
> written). `tests/audit-investment.test.js`: 27 tests, 27 pass, 0 todo (each finding a `FIXED ...` test, plus one
> `ANSWER ...` test per answer). Code: `core/finance/investment.js` (candidates, recordProfits/freshRings, placeHold,
> sizeOf, levelLimit/limitRoom, sitesNow vacancies, reopen, progress, queuedCheck), `core/fiscal/statebuild.js` +
> `core/fiscal/index.js` (AI items tagged and re-checked), `core/ai/gaps.js` (AI size by the return), `core/ai/works.js`
> (comments), `tools/warmup.js` (capacityStep, reopenStep, limitOf = core levelLimit, T1/T2 K and gates). Under the
> reference oversupply rule (market audit) every building plans run 1, so the sells gate (SELLS_RUN on the planned run)
> is replaced by the state's own return (hold `state_return`); new holds `limit` and `mothballed`.

Scope: type return per nation (ret_nt, K), hurdle, growth gates (sells, labour room, level limit), capacity step size,
new lines (rule 2), reopening mothballed levels (investment side), construction, AI state works under the private
rules, and building equilibrium in small worlds. Code at ce7893c plus the uncommitted rounds 5-6 tree; no core file
edited. Each mechanism was checked by reading the code and by isolated tests in `tests/audit-investment.test.js`
(hand-built 3-state world on the test-model tables, test5, or the full map loaded but not run; no warm-up, no
multi-year run). Result: 24 tests, 13 pass, 11 todo (each todo is a finding below and fails on today's code).

Sources: `specs/P10-employment.md` owner blocks (rules 1-2, decision (c), answers E and I), capital.md s.2.4, s.3, s.5,
money.md s.6-7, buildings.md (Limit per type), and the owner decisions this audit was given: **mothballed levels are
LEFT OUT of a type's return K** (this reverses answer I in the P10 owner block; coded 16 Dec 2026, see STATUS) and the hard credit limit (bonds cluster, not this one).

Units note (needed for several findings): in the test model 1 capacity unit is 1 job and `pop` is people. On the full
map 1 unit is 1 **level** (a farm level employs about 28.5 su, about 28,500 workers), `pop` is in thousands, and the
start (state, type) capacities are small: median 0.73 levels, 0.52 to 4.6.

---

## 1. Type return per nation: ret_nt and K

**Rule as coded.** Month end, `recordProfits` (investment.js:380-449) puts the month's profit of each (state, type)
divided by its capacity into a 36-month ring (:415-428; capacity 0 repeats the last month). `candidates`
(:556-656) builds the nation's ring ring_nt[m] = Σ_s K_st ring_st[m] ÷ Σ_s K_st with K = all capacity,
mothballed levels included (allST, :572-595), and when Σ K ≥ `PIPE_MIN_UNITS` 5 (:613) takes
exp = 12 × (recent12 + 0.5 (recent12 − older24)) × (0.7 + 0.6 conf/100) (:59-61). Under 5 units it uses the new-line
rule exp = 0.7 × 52 × marginWeek × confK (today's prices, full run; :618). Then the pipeline cut
exp −= coming × 52 × q1 × price (:627-637), cost per unit = (crews + materials at the 12-month mean price ÷
max(0.2, fill)) × 1.1 (:639-645), ret = exp ÷ cost cut by the scarcest material's shortage signal (:647-648). Start
rings: today's per-unit margin at full run (:311-330).

**As designed.** Rule 1 (P10 owner block): the type is judged by its return across the nation, ring weighted by
capacity; a type the nation "does not have yet" keeps the new-line rule. Owner decision given to this audit:
mothballed levels left out of K.

**Inputs / outputs.** In: weekly `acct.profit` (revenue − wages − inputs − upkeep; no interest, no profit tax),
capacity, confidence, prices. Out: per-candidate `perUnit.{exp, cost, ret}`.

**Steady state.** Constant per-unit profit π a month gives exp = 12 π confK, ret = 12 π confK ÷ cost. The ring forgets
in 36 months; the trend term is a derivative gain of 0.5 on the 12-vs-24-month difference (intended: investors
extrapolate, booms overbuild).

**Stability and bounds.** The ring is a moving average, bounded by the profits put in; no division by zero
(capacity 0 repeats). The trend term amplifies a rise or fall by up to 50% of the change; it is damped only by the
pipeline cut and by the build lag ending. Two defects make the signal wrong, not just slow:
- **New (state, type) cells start at zero (B2).** A cell with no start ring holds 36 zeros. When a line opens there
  its K weights those zeros into the nation's ring: in the test a nation where every unit earned 30 a month reads
  expected 270 instead of 382 (−29%). Twelve months later recent12 is full and older24 is still zeros, so the trend
  term reads a phantom rise: that cell's expected is up to 1.5× its true profit for the next two years. Net effect:
  under-investment the first year after a new line, then over-investment (a positive-feedback path: new lines raise
  the nation's return, which opens more growth and more new lines).
- **PIPE_MIN_UNITS is in test-model jobs (B5).** On the full map 5 units = 5 levels. 88 of 104 start (nation, type)
  pairs have under 5 levels, so for them rule 1's ring is never read: their return is today's full-run margin × 0.7,
  whatever they earned (test: timbercamp, 2.58 levels in nation 0, return identical with ring 0 or 1000).
- **K includes mothballed levels (B1)** against the newer owner decision.

**Code vs design.** B1, B2, B5 (bugs). Rule text itself is followed otherwise (capacity weighting, nation only, the
start ring).

**Interactions.** Firms: per-level mothballing changes K (B1). Labour: a new vintage hires 1-10% a week, so its first
months are losses that enter the ring (real, but stacked on B2's zeros). Prices: a glut lowers π, so the ring falls
(owner principle: fine). Banks: conf scales exp by 0.7-1.3.

**Tests.** pass: ring weighted over the nation's states only, another nation does not leak; steady/falling
extrapolation; capacity 0 repeats the last month. todo: B1 (per open unit 10, code 5), B2 (270 vs 382), B5.

## 2. Hurdle

**Rule as coded.** need = loanRate(cheapest bank with access, conf) + 4% Proprietors + `HOOKS.hurdleAdd`
(investment.js:563-564, 72-74, 481-491). Gate: ret > need (`placeHold`, :734-740); reopen at ret ≥ need (:876).

**As designed.** money.md s.6: lending rate + 4% (Proprietors). Match.

**Steady state / stability.** A threshold, no state of its own. Return and hurdle use matching definitions (operating
profit vs cost of capital, unlevered), so financing is not counted twice. Moves with bank rate and confidence only.

**Tests.** pass: plan starts nothing at ret = h − 5 points or just below h, and starts a site at h + 15 points.

## 3. Capacity step size

**Rule as coded.** size = scale × 0.02 × min(5, (ret − h) ÷ 0.05) (:106-109), at most 10% of scale;
scale = max(open capacity, `NEW_LINE_MIN` 5, `NEW_LINE_POP` 0.03 × pop) (:139-140, 649). Then capped by staff
(staffCap), the start limit (materials owed ≤ 12 months of supply), owners' cash (15% a month, shrinkToCash), and
skipped under `MIN_SIZE` 0.5 (:797-812). At most `MAX_SITES` 2 live owners' sites per state at once, all types
(:776-779, 796).

**As designed.** capital.md s.3.2-3.4 and the test model: same formula; 2 projects per state per pool; "under half a
level it waits". The 5-unit and 3%-of-population minima are test-model numbers (job units).

**Steady state.** Growth stops when ret − h < 1.25 ÷ scale (size < MIN_SIZE): not at the hurdle but anywhere in a
**dead band** [h, h + 1.25/scale]. On the full map the band is 2.8 to 25 points wide (median 5.5) because scale is
in levels (M1).

**Stability and bounds.** Size is bounded (10% of scale, staff, cash, materials) and the number of live sites per state
is bounded (2), so overshoot per build cycle is bounded by 2 × 10% × scale per state. But on the full map scale is
always the population term or the 5-level floor (every one of the 265 start (state, type) pairs): one project can add
1.6-6.9× the type's existing levels in that state (test: furniture in state 0, 0.69 levels, scale 44, largest
project 4.4 levels; M2). The labour-room cap is what keeps it smaller in practice (a farm candidate's free workers
were 29 su = 1.07 levels). With a 12-24 month build lag, steps of this size are the main oscillation risk: over-build,
glut, run < 0.75, losses, one level mothballed per building per 26 weeks. Capacity only falls by idle decay (0.4% a
month of the idle share) and mothball wear (owner: no negative step), so an over-build is a slow ratchet that takes
years to unwind.

**Code vs design.** Formula as designed; the unit mismatch is a model question (M1, M2).

**Tests.** pass: size monotone in (ret − h), 0 at or below h, ≤ 10% of scale. todo: M1 (2 points above h, scale 30:
no site), M2 (full-map ratio 8.9 against max(MIN_SIZE, 10% of capacity)).

## 4. Growth gates: sells, labour room, level limit

**Sells (coded).** sells = (Σ capacity × runPlan, whole-mothballed buildings 0) ÷ open capacity ≥ `SELLS_RUN` 0.75,
true for a new line or a state whose levels are all mothballed (:572-580, 625). runPlan is the glut rule's planned run
before the staff limit (labour/market.js:256). **Design:** rule 1 "planned run of the state's buildings ≥ 0.75";
answer E "month run of the open levels" for reopening. The code reads one week's runPlan, not a month's (B4, minor).
Steady state: the glut rule gives run → sales ÷ full output, so the gate means "at least 75% of full output sells at
today's price". With oversupply the price falls and the run falls; growth stops (owner principle).

**Labour room (coded).** staffRoom (:530-544): main staff line p (largest perCap); free = jobless_p + on plots_p +
jobless of p's donors − full staff of live sites; size ≤ (free − promised this month) ÷ perCap; hold 'no_staff'
under MIN_SIZE (:800-804). **Design:** rule 1, same text. Defects of the rule (M3): vacancies of existing buildings
are not subtracted, so a finished vintage or a reopened level (which hire 1-10% of full staff a week) leaves its
unfilled jobs counted as free for months and the same jobless are promised again (test: 20 unfilled farm jobs, free
unchanged at 65); only the main line is checked; donors' jobless are counted for each profession separately.

**Level limit.** **Not coded in the game (B3).** buildings.md gives a Limit per type (arable, forest, pasture and fish
slots, deposit levels, harbour, 1 brickworks per 100k people); the warm-up enforces it (tools/warmup.js limitOf
:145-158, capacityStep :425-441), the game's candidates, placeHold, reopen and state works do not. Runaway path:
farms, mines, timber camps can grow without bound past their land and deposits. Test: the full map's farm at its
arable limit, profitable and selling, has placeHold = null.

**Tests.** pass: sells threshold and open-level run; free falls by a live site's staff; staffCap with promised.
todo: M3, B3.

## 5. New lines only where the state imports (rule 2)

**Rule as coded.** noteTrade (:354-377), weekly: buys += markets.buyLocal (own buyers' orders, traders excluded),
makes += flows.made − plot output; services demand vs supply; households' unmet staple need added to buys of a staple
good nobody in the state could order (households.unmetStaple :604-625). Month end these become buyLast / makeLast
(:409-410). newLine = no capacity (mothballed counted) and no live site; held 'no_imports' unless buys > makes
(:622-624, 737). New-line return = the nation's ret_nt when Σ K ≥ 5, else the new-line rule.

**As designed.** Rule 2 and Q6. Match (note: unmetStaple adds the whole shortfall to every unordered staple good, which
only matters for the boolean and is harmless).

**Steady state / stability.** A one-month boolean: a new line opens where imports exist, and its own output then
removes the condition (no further new line; growth then goes through the sells gate). Bounded. The gap is not used
for sizing: a state importing 1 unit a month can get a line of 10% of its population scale (test: gap 1 cloth a
month, line of 3 units making 6 a month; M4), which then gluts and mothballs.

**Tests.** pass: month sums of buyLocal and made − plots; imports only with buys > makes; 'no_imports'. todo: M4.

## 6. Reopening mothballed levels (investment side)

**Rule as coded.** plan → reopen (:768-773, 868-879) at month end before the owners' projects: each building with a
mothballed level reopens one level (firms.reopenLevel, firms.js:271-288) when its (state, type) candidate has
ret ≥ h and sells. No staff check. Then plan may start new sites of the same type in the same state.

**As designed.** Answer E: same gates, "before the owners' plans". Match, with two model gaps:
- **Build while idle levels stand (M5).** After reopening one level, plan can start a new site in the same (state,
  type) (test: 29 mothballed levels left, a new mill site started). New levels cost money; idle ones are free.
- **Mothball / reopen cycle (M6).** ret is the nation's, sells the state's. A building that loses in its own state
  while the nation's type return clears the hurdle is mothballed after 26 loss weeks and reopened at the next month
  end (test documents it), then loses again: a limit cycle of about 7 months that never settles. The same nation-wide
  return also places new growth in the losing state (it ranks states only by build cost and pipeline).

**Interaction (firms).** `MOTHBALL_LEVEL` 1 unit is more than the whole capacity of most full-map buildings (median
(state, type) 0.73 levels), so "one level" is in practice the whole building.

**Tests.** pass: one level per building per month at ret ≥ h and sells. todo: M5. pass (documents): M6.

## 7. Construction

**Rule as coded.** startSite (:887-921): owners' equity paid in, loan as a credit line drawn weekly; build weeks =
clamp(12 + 0.2 (crew-weeks − 15), 12, 24) months. progress (:975-1042): owners top up an overrun when their cash
> 10× the shortfall; materials share = got this week ÷ wanted; crews paid for work × local crew fill; stall = cash +
credit cannot pay the week's crews; 52 stalled weeks → abandoned (firms.abandonSite); done when work and materials
≥ 99% and age ≥ weeks → firms.openVintage (a new building record, loan → 520-week term loan).

**As designed.** capital.md s.5, money.md s.6. Match.

**Bounds.** Equity ≤ 15% of owners' positive cash a month; draws ≤ the credit line (draw takes min(amount, credit));
top-ups only from 10× cover; site cash never below 0 by construction. **Runaway / stuck state (M7):** only a money stall
counts toward the 52 weeks. A site whose materials never arrive (no maker, no import) or whose crews are never hired
does no work, is never "stalled", never ends, and keeps one of its state's 2 site slots for ever (test: 6 years, iron
0 of 20, still live). Two such sites block all private investment in the state.

**Tests.** pass: unpaid crews → abandoned at 52 weeks; with cash and materials it finishes in exactly buildWeeks and
opens a building of its size; draws bounded. todo: M7.

## 8. AI state works follow the private rules (decision (c))

**Rule as coded.** works.run (ai/works.js:47-48) shortlists only candidates with placeHold = null and staffCap ≥
MIN_SIZE; worksStateBuild (ai/gaps.js:37-60) sizes by projectSize(scale, R × h, h) with R the benefit ratio, at least
0.5, capped by staffCap; the item is queued (one at a time per nation). fiscal/statebuild.js startQueued (:120-147)
starts it at a later month end when the STATE_WORKS line is on and the treasury covers the first month; it re-checks
owner, tech gate and law only.

**As designed.** Decision (c): shortlist and size by the private rules. Followed at queue time. Gaps (M8): no
re-check of placeHold / staffCap when the item finally starts (test: a mill held now still starts from the queue);
state sites skip the start limit and the 2-sites-per-state cap; the size uses the benefit ratio, not the return
(PROVISIONAL).

**Tests.** todo: M8. (The shortlist filter itself is covered by tests/p10-owner-rules.test.js, decision (c).)

## 9. Building equilibrium in small worlds (summary)

- **Profitable types expand, unprofitable ones do not:** holds at the gate (below or at h never builds; tested), but
  "profitable" only means ret > h + 1.25/scale (M1), on the full map ret is today's margin for most types (B5), and
  new lines distort the nation's return for 3 years (B2).
- **Steady state:** a band, not a point; reached from below in lumps that on the full map are large against the
  existing capacity (M2) and are not sized to demand for new lines (M4).
- **Runaway paths named:** no level limit (B3); stuck sites (M7); phantom trend after a new line (B2); mothball/reopen
  cycle (M6); slow downward ratchet after an over-build (by design: no negative step).
- **Bounded:** money (equity share of cash, credit lines, top-up cover), sites per state, size per project.

## Interactions with other clusters (one line each)

- Firms: per-level mothballing at 1 unit = whole building on the full map; mothball/reopen cycle (M6).
- Labour: slow hiring of new vintages keeps their jobs "free" in staffRoom (M3) and their early losses in the ring.
- Production: the sells gate is the glut rule's runPlan of one week (B4); services use svcRun.
- Market: low prices from oversupply cut the ring and the run; growth stops (as intended).
- Banks: hurdle and confidence; frozen or full banks make owners pay all or skip ('no_credit').
- Fiscal/bonds: state works need treasury room; the hard credit limit (not yet coded) will starve the works queue in
  indebted nations, which is fine, but queued items then start late without a re-check (M8).
- Trade: rule 2 counts the state's own orders, so a state fed by imports opens a line only while it orders more than
  it makes.
- Households: unmetStaple opens first staple lines.
- Warm-up: capacityStep grows continuously with a level limit and labour room; the game grows in lumps with no level
  limit and other unit scales, so the 1836 start is balanced by a different rule than the game then plays (B3, M2,
  B5).

---

## BUGS (code differs from an agreed rule)

- **B1 FIXED** (test `FIXED B1 ret_nt K: ...`; round-5 test I and firms `FIXED B3` flipped): rings and the nation's weights use open capacity; warm-up capacityStep and T1/T2 too. Was: investment.js:311-316, 415-426, 572-595 (and tools/warmup.js:400-412): K of ret_nt includes mothballed
  levels; owner decision: left out. Fix: use openCap for `cap` / `allST` / `Kall` in the ring division and the nation
  weights (and update the P10 owner block I, which still says "in K").
- **B2 FIXED** (test `FIXED B2 ret_nt: a new line ...`): `freshRings` at the month end gives a cell whose open capacity rose from 0 the nation's ring of the type (else today's margin, the start-ring rule) for its 35 older months, keeping its own month. Was: investment.js:421-427 with :584-595: a (state, type) cell that had no capacity before carries 36 zero months
  into the nation's ring when the type opens there. Fix: when a cell goes from 0 to > 0 capacity, fill its ring with
  the nation's ring for the type (or with its first month's value).
- **B3 FIXED** (test `FIXED B3 level limit: ...`): `investment.levelLimit` (warm-up `limitOf` re-exports it), `limitRoom` = limit − built levels − live sites (shared slots pooled); hold `limit`, size capped. Test-model rows are unlimited. Was: investment.js:556-656, 734-740, 868-879; ai/gaps.js:37-60: no level limit in the game (buildings.md Limit).
  Fix: move tools/warmup.js limitOf into core, hold 'limit' at the limit, and cap size at limit − capacity − live
  sites.
- **B4 FIXED (replaced)** (test `FIXED B4 (replaced): ...`): the sells gate is gone; under the reference oversupply rule the run is always 1, and the owner's growth answer puts the state's own return in its place. Was: investment.js:579, 625: the sells gate reads one week's runPlan; answer E says the month's run. Fix: average
  runPlan over the month in recordProfits and use that.
- **B5 FIXED** (test `FIXED B5 ret_nt (full map units): ...`): the nation's ring is read once it has open capacity of the type (Σ K > 0); pipelineShare's floor is per unit system (`pipeMin`: 5 jobs test model, MIN_SIZE levels full tables). Was: investment.js:31, 93, 613: PIPE_MIN_UNITS 5 is test-model jobs; on the full map it is 5 levels, so 88 of 104
  (nation, type) pairs never use their own profits (rule 1) and the own-state pipeline share is understated up to 7× (b ÷ 5 instead of b ÷ 0.7). Fix:
  state it per unit system (e.g. MIN_SIZE 0.5 level on the full map, 5 jobs in the test model) or test Σ K > 0.

## MODEL QUESTIONS (the rule itself is unsound or undecided)

- **M1 FIXED (a)** (test `FIXED M1 equilibrium: ...`): `sizeOf` builds at least MIN_SIZE above the hurdle (staff, start limit and cash caps still apply). **M1 Dead band above the hurdle.** A profitable type grows only when its return beats the hurdle by 1.25 ÷ scale
  (full map: 2.8 to 25 points, median 5.5), because a project under half a level waits. Options: (a) when the return
  beats the hurdle and staff, cash and materials allow, build at least half a level; (b) keep it. Recommend (a): then
  growth stops at the hurdle, which is what T1 tests.
- **M2 FIXED (a)** (test `FIXED M2 step size ...`): a present line's scale is its own open capacity (≤ 10% a project, at least MIN_SIZE); new lines keep the scale rule, capped by M4. **M2 Project size on the full map.** scale takes 3% of the population and a 5-unit floor, both made for the test
  model's jobs; on the full map one project can add up to 7× a type's levels in a state. Options: (a) an existing
  line grows at most 10% of its own levels a project (at least half a level); (b) convert the population term to
  levels (0.03 × pop × 1,000 ÷ workers per level); (c) keep. Recommend (a) for existing lines plus M4 for new ones.
- **M3 FIXED (a)** (test `FIXED M3 labour room ...`): `sitesNow` adds each open building's unfilled jobs (perCap × capacity × planned run − employed, per line) to the staff taken. **M3 Labour room ignores unfilled jobs.** Free workers do not subtract the empty jobs of buildings that are still
  hiring (new vintages, reopened levels). Options: (a) free = jobless + on plots − (full staff of open levels −
  staff employed) − live sites; (b) keep. Recommend (a).
- **M4 FIXED (a)** (test `FIXED M4 rule 2: ...`): a new line is at most max(MIN_SIZE, (buys − makes) ÷ a unit's month output) (`place.gapUnits`). **M4 New-line size.** Rule 2 says where, not how much. Options: (a) cap a new line at the import gap (buys − makes
  a month ÷ output a unit a month), at least half a level; (b) keep the scale rule. Recommend (a).
- **M5 FIXED (a)** (tests `FIXED M5 reopen first: ...`, `ANSWER reopen: ...`): hold `mothballed` while the state has mothballed levels of the type; warm-up capacityStep holds them (`dec.moth`). **M5 Reopen before building.** Should owners start new levels of a type in a state that still has mothballed levels
  of it? Options: (a) no: reopen first, build only when none is left; (b) yes, as now. Recommend (a).
- **M6 FIXED (a)** (tests `FIXED M6: ...`, `ANSWER growth: ...`, firms `FIXED Q2 ...`): candidates carry the state's own return (`place.own`: its own ring while it has open levels, else today's margin there); growth needs it ≥ hurdle (hold `state_return`), and so does reopening; a new line stays on rule 2 + the nation's return (see N1). Warm-up: capacityStep places growth only where ret_st ≥ h_A, reopenStep needs it too. **M6 Nation's return in a losing state.** Rule 1 judges a type by the nation's return, so a building losing money in
  its own state is reopened (and new growth placed there) whenever the nation's return clears the hurdle: a 7-month
  mothball/reopen cycle. Options: (a) keep the nation's return for whether to build, but reopen or place growth only
  where the state's own return is at least the hurdle (or at least not negative); (b) rank states by their own
  return; (c) keep. Recommend (a); as far as I know the reference game judges a construction by the building's
  expected profit where it stands.
- **M7 FIXED (a)** (test `FIXED M7 construction: ...`): a week with no work and no materials arrived while something is missing counts toward STUCK_WEEKS (reason `abandon` because `no_progress`). **M7 Sites that never progress.** Only a money stall leads to abandonment. Options: (a) any week with no work done
  counts toward the 52 weeks; (b) a site that did no work for 13 weeks stops counting toward the 2-site cap;
  (c) keep. Recommend (a).
- **M8 FIXED (a)** (test `FIXED M8 AI works: ...`; p10-scope-gaps sizing test re-expected): AI items are tagged (`cmd.src === 'ai'` → `item.ai`) and `investment.queuedCheck` re-checks them at start (drop when held / no staff; wait for the 2-site cap and the start limit; size re-capped); player items unchanged; AI items sized by `sizeOf` (the return), rail lines as before. **M8 Queued state works.** Re-check the private rules (return above the hurdle, sells, imports, staff) when an AI
  item starts, and apply the start limit and the 2-sites cap to state sites? Options: (a) yes for AI items, player
  items unchanged; (b) keep. Recommend (a); also size AI items by the return (projectSize(scale, ret, h)) instead of
  the benefit ratio.

## New model questions from the fix (ANSWERED by the owner 16 Dec 2026, integration round)

- **ANSWERED (b) and CODED (tests `ANSWER N1 (b) ...`, `FIXED M4 ...` re-expected; `placeHold` holds a new line `state_return` when its own estimate is under the hurdle; warm-up `newLines` likewise).** **N1 New lines and the state's own return.** The owner's growth answer is coded for states that have open levels of
  the type (own ring) and for reopening (a state with only mothballed levels reads today's full-run margin there). A new
  line (no levels in the state) is still placed by rule 2 and the nation's return, as approved. Options: (a) as coded;
  (b) a new line also needs the new-line estimate in that state (0.7 × 52 × today's margin ÷ cost) ≥ hurdle. Recommend
  (b): it stops lines that lose where they stand (e.g. dear local inputs) before they are built.
- **ANSWERED (a), kept (test `ANSWER N2 (a) ...`).** **N2 State works sites and the owners' 2-site cap.** M8 caps an AI nation's live state sites per state at MAX_SITES
  (2), counted apart from the owners' 2. Options: (a) as coded (separate pools); (b) one cap of 2 for owners and state
  together. Recommend (a) (capital.md "per (state, pool)").
