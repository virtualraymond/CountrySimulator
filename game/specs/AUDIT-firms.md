# Audit: firms cluster (reserves, owners' cover, dividends, mothballing and reopening, idle decay, glut rule, freight asks)

> [Historical JavaScript reference](ARCHIVE.md). Check current design and Unity separately.

Mechanism audit, done without the 30-year warm-up or any multi-year run (owner direction). Each mechanism was read
against its rule and driven on its own through the real functions on a test5 world: `tests/audit-firms.test.js`
(23 tests: 17 pass, 6 `todo` = findings below; `node --test` stays green: 472 tests, 0 fail). Code: commit ce7893c
plus the uncommitted rounds 5-6 tree. Rules: `specs/P10-employment.md` (owner blocks E, F, I, J, Q2, Q3, Q8; s.6),
capital.md s.2.3-2.4, money.md s.6-7, plus the owner decisions given with this audit (mothballed levels **out** of K of a
type's return, replacing answer I; hard credit limit — not this cluster).

Notation: R* = RES_WEEKS (4) x costE; res = cash / R*; svc = the week's loan service due; π = revenue - costs;
π_net = π - svc - tax; F = a building's full weekly output; D = weekly demand it meets.

## OWNER ANSWERS AND FIXES (16 Dec 2026)

Owner answers of 16 Dec 2026, coded the same day in this cluster (`tests/audit-firms.test.js`: 23 tests, 21 pass, 2 todo
left for the investment fix: B3 and Q2 live in `core/finance/investment.js`):

- **Oversupply = the reference rule** (market audit; replaces the glut rule, answer F and Q1): run 1 for goods and
  services, unsold output lost, the price falls instead. Q1 and section 9's J (c) are moot (`svcRun`, `svcUnder`,
  `planRun` removed). Tests: "reference rule (goods): every private building plans run 1 ...", "reference rule
  (services, was Q1): carriers plan run 1 every week ...".
- **Mothballed levels out of K** (replaces answer I; B3) and **reopen only where the state's own return >= hurdle**
  (Q2 (a)): investment cluster (`investment.js`), not coded here; their tests stay `todo` in this file.
- **Q3 (a)** FIXED: a loss week is a week with the margin EMA below 0 (`revE < costE`). Tests "mothball: exactly 26 loss
  weeks in a row ...", "mothball: a building losing on average ... is eventually mothballed".
- **Q4 (b)** FIXED: owners' pool floored at 0 (`firms.cover` pays min(loss, owners' cash)); short -> a level mothballs at
  once (`firms.mothballLevel`, because `owners_cash`); the unpaid part stays a hole in the building's cash, so its loan
  service falls into arrears and the default path (B4 kept as live code). Test "cover: a building with no reserve left
  passes its loss to its owners up to their cash ...".
- **Q5 (a)** FIXED: `firms.levelOf`: a buildings row's `levelSize`, else test model 10% of built, full tables one unit;
  used for mothball and reopen. Test "mothball level size (levelOf) ...".
- **Q6 (a)** FIXED: `production.settle` notes the UPPER income-tax base once per nation per week: dividends less covers,
  floor 0. Test "income-tax base: per nation once a week ...".
- B1, B2, B4: FIXED (table below).

---

## 1. Building reserves (fill, cap, ride-out)

**Rule as coded** (`core/production.js` settle 650-717; `core/labour/params.js` 74-79, 117-130): building cash *is* the
reserve. After the week's accounts: avail = cash - svc. If avail >= 0, the share k = depositShare(R*, π_net, roi) of a
positive π_net is kept, k = R* / (fillWeeks(roi) x π_net) clamped to 25-50% (fillWeeks 26 / 52 / 78 at roi = profit /
costs of 25 / 15 / 5%, linear between); dividend = clamp(max((1 - k) π_net, avail - R*), 0, avail) (production.js:697-698).
Ride-out (`labour/market.js:390-391`): margin <= 10% and res >= 0.5 → no wage cut, no lay-off.
**As designed**: P10 s.6.1 + owner Q2/Q4 reference rule. Matches.

**Equilibrium**: constant π > 0 → cash rises by k π a week to R* (in fillWeeks weeks when k is inside the clamp), then
dividend = π_net every week and cash = R* + svc. Tested: R 130 / C 100 fills in 27 weeks (k clamped to 50%), then the
whole profit is paid; money conserved.

**Stability / bounds**: after every settle with avail >= 0, svc <= cash <= R* + svc (tested each week). R* follows
costE (EMA 0.25), so a cost fall pays the excess out at once (tested). No feedback loop of its own: the reserve only
switches the labour rule (ride-out), and crossing res 0.5 down needs losses, crossing up needs profits (P10 s.9.3), so
no chatter. A whole-mothballed building's costE decays to 0, so R* → 0 and its cash drains to the owners (tested): no
money is stranded in idle plant.

**Code vs design**: none.

## 2. Losses passed to owners; the owners' pool

**Rule as coded** (`production.js:689-694`, `core/finance/firms.js:190-198`): avail < 0 → `firms.cover(-avail)`: the
owners' pool (OWNERS[n]) pays the building in full, or the treasury for a state-owned building (booked on its budget
line). This tops the building up to exactly svc, so stage 6.3 always finds the loan service. Month end: alert
`owners-overdrawn` for every pool below 0 (`production.js:729`).
**As designed**: owner Q2 ("a building with no reserve left passes its loss to its owners as negative dividends; the
pool may go down to its own limits; no arrears/default path"). The code has **no** limit: "its own limits" is read as
"the alert".

**Can the pool go negative? Yes, without bound** (tested: pool 10, loss 50 → pool -40, alert). Consumers are safe:
owners' draw, investment budget (15%), bond purchases, bankruptcy buyer, income tax and levies all read max(0, pool).
Money is conserved (the negative balance is offset by the other holders' cash), so the pool below 0 is an interest-free,
unlimited overdraft against the other depositors.

**Bound today**: Σ over losing buildings of weekly loss x weeks until mothballed. Full tables: one level is about the
whole building (Aurelith start levels: median 0.73, max 4.6), so ≤ 26 loss weeks per building per cycle — but see Q2
(cycles) and B1 (no bound at run 0). Test model: a level is one job (test5 buildings hold 25-620), so a 620-job mill
needs 620 x 26 weeks to mothball: no practical bound on test maps (Q5).

**Runaway paths**: B1 (run-0 building with KEEP staff loses for ever), Q2 (mothball/reopen cycle), Q3 (one profitable
week resets the count), loan service of a whole-mothballed building (owners pay it until scrap, about 19 years).

## 3. Dividends

**Rule as coded**: positive dividends BUILDING → owner (production.js:700-703), noted as UPPER income (income-tax base);
negative dividends = covers (s.2), *not* netted from that base (production.js:702).
**Equilibrium**: full reserve → dividend = π_net. Bounded by avail (never below svc). Tested (s.1).
**Code vs design**: matches s.6.1. Model point Q6 (tax base counts gross dividends).

## 4. Mothballing (26 loss weeks, one level)

**Rule as coded** (`firms.js:230-261`, run weekly in the finance stage and alone in stage A): skip plots, public rows,
closed, whole-mothballed, **run 0** and capacity 0 (loss count reset to 0); else lossWeeks = acct.profit < 0 ? +1 : 0; at 26
→ moth += min(1, open), count reset; last level → mothballed whole, run 0. Mothballed levels: run 0 (production.js:384),
no staff (labour/market.js:265), idle wear (production.js:416).
**As designed**: owner E (per level) and Q8 ("losing buildings are mothballed after the loss weeks"). Matches except
the run-0 gate (B1).

**Equilibrium / stability**: a level leaves per 26 loss weeks; nothing moves the other way except reopen (s.5).
Tested: exactly 26 consecutive loss weeks mothball one level; a profit-0 week resets; plots and public rows never count.

**Findings**:
- **B1** (tested, todo): a glutted building planned at run 0 still needs KEEP (35%) of its full staff
  (labour/market.js:268), pays them, and loses money — but firms.js:240 resets its loss count every week because run
  is 0. It never mothballs; the owners pay its wage bill until idle decay scraps it (~19 years). planRun returns 0
  whenever held stock >= 6 weeks of sales (no buyers left): a reachable state.
- **Q3** (tested, todo): the count is consecutive weekly losses of the raw weekly profit. A building with 25 loss
  weeks and 1 small profit week in every 26 (mean -4.8 a week in the test) is never mothballed.

## 5. Reopening

**Rule as coded** (`firms.js:271-285`, `investment.js:868-879`, called first in `plan` at month end, line 773): per
building with a mothballed level, its (state, type)'s best candidate: ret >= hurdle (the **nation's** ring, rule 1)
and `place.sells` (planned run of the open levels >= 0.75; a state with no open level passes) → one level reopens.
**As designed**: owner E. Matches.

**Findings**:
- **B2** (tested, todo): while a building is mothballed whole, settle runs its revE and costE EMAs toward 0 at the same
  rate, so their ratio — the margin — stays frozen at its pre-mothball (losing) value. After reopenLevel, `decide`
  sees margin <= 10% and either res < 0.5 (cut branch) or res >= 0.5 (ride-out): neither branch hires
  (labour/market.js:381-398). The reopened building never gets staff, so it runs 0 and makes nothing: reopening a
  whole-mothballed building is a no-op in the game (and it sits open until scrapped). Partly-mothballed losing
  buildings likewise never staff a reopened level while their margin is <= 10%.
- **Q2** (tested, todo): the gate reads the nation's return, not the building's. A building losing in its own state
  (high local wages, low local price) in a nation where the type pays cycles: 26 loss weeks → mothballed → reopened at
  the next month end → 26 loss weeks... In the test: 5 mothballs and 5 reopens in 3 years; the owners paid 146 loss
  weeks of 156. Today B2 hides this in the game (the reopened building never staffs); fixing B2 exposes it.
- **B3** (decided, not coded; tested, todo): the owner's latest decision puts mothballed levels **out** of K of a type's
  return. Code still divides by all capacity (answer I): `investment.js:419-426` (rings) and `:578/:588` (allST in the
  nation's ring); warm-up `tools/warmup.js:400` and the T1/T2 tables likewise. `tests/p10-round5-answers.test.js`
  "I: ..." asserts the old rule and must be flipped with the fix.

## 6. Idle decay and scrap

**Rule as coded** (`production.js:406-430`, `firms.js:55, 305-308`): lost = K x (1 - run x upkeepFill) x decayWeek
(0.4% a month: 0.000924 a week); moth shrinks by moth x decayWeek; month end: run <= 0 and K < 40% of built → scrap
(closed, loans written off). **As designed**: capital.md s.2.3, P4-labour s.4.3. Matches.

**Bounds** (tested over 300 random weeks): capacity never rises; 0 <= moth <= capacity; open >= 0 (proof: K' - M' =
(K - M) - d (K(1 - run uf) - M), and run <= open/K makes the bracket lie in [0, K - M]). A fully idle building crosses
the 40% line in about 990 weeks (19 years; tested). Scrap needs run exactly 0, so a building at run 0.001 is never
scrapped — harmless (it then decays only on its idle share).

## 7. Glut rule, goods

**Rule as coded** (`production.js:287-296, 367-374`; sales EMA 663): run = clamp((S + (2S - held)/4) / F), ramping to 1
as held falls below S (half the 2-week target). **As designed**: P1 glut rule (markets.md s.1.3). Matches.

**Equilibrium / stability**: at fixed D: S → D, held → 2D, run → D/F; with S = D the stock gap closes by a quarter a
week (h' - 2D = 0.75 (h - 2D)), a stable first-order loop. Tested from three starts (overstocked, empty, short): the run
converges to D/F to 1e-6, held to 2.000 weeks of sales, at most one sign change of run - D/F after week 40. Bounded:
run in [0, 1]. Note: run reaches exactly 0 at held >= 6S (feeds B1).

## 8. Glut rule, services (svcRun, svcSales, staff floor)

**Rule as coded** (`production.js:307-310, 375-381`; svcSales 664-671): run = clamp(svcSales / F); svcSales = EMA 0.25
of wk, where wk = F when the building's whole offer sold (got >= offer x (1 - 1e-9)), else wk = got. KEEP staff floor:
need = full x max(run, 0.35) on the open levels (labour/market.js:268; tested). Before the first week (no svcSales)
run 1; public rows keep their line's run.
**As designed**: owner F ("a week whose whole offer sold counts as full output sold"). Code matches the rule.

**Finding Q1 (the rule is a bang-bang controller; tested, todo)**: the only fixed point S = D sits on the edge of the
"all sold" region, so the loop never rests:
- offer = F x run (input factor 1, fully staffed): S falls toward D from above; once S - D < 1e-9 S the week counts as
  all sold and S jumps a quarter of the way to F. Test: D = 0.4 F, the run jumps 0.40 → 0.55 every ~68 weeks.
- offer cut by inputs or staff (factor f < 1): the offer S f falls under D before S reaches D, so the jump comes every
  ~6 weeks. Test, f = 0.9: the run cycles 0.44 ↔ 0.58 for ever.
Each jump raises staff need (hiring ≤ 10% of full a week, lay-offs 5%), so carriers churn staff. A whole-mothballed
service offers 0, which also counts as "all sold": its svcSales climbs to F while idle (it reopens at run 1; harmless,
but frozen start svcSales of mothballed rows would read F).

## 9. Freight asks to the traders (answer J (c))

**Rule as coded** (`production.js:320-343`; `core/trade/traders.js:1318, 1379-1392, 1404-1408`): svcUnder(s, k) = 1
when the private carriers of k in s plan Σ runPlan x K < Σ open K (planned run: a staff shortage does not count;
tested); `dispatch` then sets carry = null on every route buying k's freight in s, instead of nextCarry (short:
basis x minFill, at least 5; full at the cap: x 1.25; else null; tested).
**As designed**: owner J (c). Matches.

**Stability / bounds**: carry is either null or ≥ CARRY_MIN, and a full freight market grows it 25% a week until it no
longer binds (tested: no downward ratchet). The ratchet J (c) guards against (low carry → low freight demand → carriers
cut) cannot form under F anyway: a carrier whose offer is all bought counts as short and raises its run. Interaction
with Q1: carriers run under 1 almost always at D < F (and the sawtooth keeps runPlan < 1), so svcUnder is on most of
the time and the carry cap is in practice off for routes leaving states with carriers.

## 10. Arrears, default and bankruptcy (kept code, dead path)

`firms.js:288-304` still counts missed months from arrears or cash < 0 and calls `bankrupt` at 3. Under Q2 settle covers
every building to cash = svc before stage 6.3, so `banks.service` finds the cash and sets no arrears (tested: cash after
settle = serviceDue). The path is reachable only if stage 6.3 charges more than settle's `serviceDue` set aside (a
repayment call starting between stage 4 and 6.3 — not seen in the code). Sites keep their missed-month count and the
52-stalled-weeks abandon rule. Consequence: banks never lose on building loans; the owners' pool carries every loss.

---

## Interactions with other clusters (what could break this one)

- **Labour**: ride-out and hiring read res and the margin EMAs (B2); the KEEP floor creates the run-0 losses of B1;
  staff shortages cut the service offer, which drives Q1's fast cycle.
- **Banks**: covers pre-pay loan service, so no building defaults (s.10); a call doubling instalments after settle
  would revive arrears.
- **Fiscal**: month-end building tax is taken before the dividend split; state-owned losses land on the treasury line;
  the income-tax base counts gross dividends (Q6).
- **Investment**: reopen gate (Q2) and K of the return (B3); a negative pool stops all private building (budget 15% of
  max(0, pool)) but not reopening.
- **Households / politics**: a pool below 0 gives Proprietors and Gentry no draw (max(0, pool)), with no other signal.
- **Traders**: svcUnder flips with Q1's sawtooth; carry cap mostly off.
- **Warm-up**: stage A runs mothballStep (so B1 and Q3 apply there too) and its own reopenStep on month run (not the
  game's gate); B3 also applies to capacityStep.

---

## BUGS (code differs from an agreed rule)

| # | Where | What | Fix (one line) | Status (16 Dec 2026) |
| --- | --- | --- | --- | --- |
| B1 | `core/finance/firms.js:240` | A building planned at run 0 that still pays its KEEP staff (or upkeep, loans) never counts loss weeks, so Q8's "losing buildings are mothballed" never applies; owners pay for ever. | Drop `!(bd.run > 0)` from the reset gate: count a loss week for any open, non-public building with capacity > 0. | **FIXED: the reset gate no longer reads run. Test "mothball: a building at run 0 still paying its KEEP staff counts loss weeks and mothballs"** |
| B2 | `core/finance/firms.js:271-285` with `core/labour/market.js:381-398` | A reopened building keeps its frozen pre-mothball margin (both EMAs decay together) and never hires: reopening does nothing. | In `reopenLevel`, reset revE / costE to the expected full-run week (`expectedWeek`, as for a new vintage) and set `opened = world.week`, so it hires for a quarter like a new vintage. | **FIXED: `reopenLevel` sets revE / costE to `expectedWeek` x open share, `opened = week`, lossWeeks 0. Test "reopen: a reopened building hires its open levels ..."** |
| B3 | `core/finance/investment.js:419-426, 578, 588`; `tools/warmup.js:400` (+ T1/T2 tables) | Owner decision after answer I: mothballed levels **out** of K of a type's return. Code still uses all capacity. | Use `openCap(b)` for K in recordProfits' cap, in allST's ring weights and in capacityStep's ret_nt; flip the round-5 test "I". | **FIXED by the investment fix (16 Dec 2026): open capacity in recordProfits, the nation's ring and capacityStep; test `FIXED B3 (investment fix) K of the type return: ...`; round-5 test I flipped** |
| B4 (low) | `core/finance/firms.js:288-304` | The arrears → 3 missed months → bankrupt path for buildings remains though Q2 removed it (unreachable in normal flow). | Skip buildings in monthStep's default loop (keep scrap and the sites' count), or leave it as a guard and say so in its comment. | **FIXED (kept as live code): with the pool floored at 0 (Q4 (b)) the path is reachable again; `monthStep` comment says so** |

## MODEL QUESTIONS (the rule itself is unsound or undecided)

**Q1. (MOOT 16 Dec 2026: reference oversupply rule.) The service glut rule oscillates (answer F).** "A week whose whole offer sold counts as full output" has no
resting point: at a steady demand the run jumps up every ~70 weeks, and every ~6 weeks when inputs or staff cut the
offer (0.44 ↔ 0.58 in the test). Options: (a) measure demand, not "all sold": wk = what it sold + its share of the
service demand left unmet in its state that week (so S → D smoothly, and a short carrier still climbs); (b) count "all
sold" only when buyers were left short (still cycles when inputs cut the offer); (c) keep F. **Recommend (a).**

**Q2. (ANSWERED 16 Dec 2026: (a); FIXED by the investment fix: reopen needs the state's own return >= hurdle, test `FIXED Q2 mothball/reopen: ...`.) Reopening on the nation's return makes a local loser cycle.** A building that loses in its own state, in a
nation where the type pays, is mothballed after 26 weeks and reopened a month later, for ever (owners paid 146 of 156
weeks in the test; hidden today by B2). Options: (a) also require the building's own state to pay: the (state, type)
return at today's prices and wages (the new-line estimate) at or above the hurdle; (b) a cooling-off: a level mothballed
less than a year ago may not reopen; (c) keep. **Recommend (a)** (it is the reference idea: owners reopen what would pay
where it stands).

**Q3. (ANSWERED (a); FIXED 16 Dec 2026.) What counts as "26 loss weeks".** Raw weekly profit, consecutive: one profitable week restarts the count, so a
building losing on average can run for ever. Options: (a) 26 weeks in a row with the margin EMA below 0 (revE < costE,
the same signal the wage rules use); (b) 26 loss weeks out of the last 30; (c) 26 weeks in a row of owners' covers
(reserve empty). **Recommend (a).**

**Q4. (ANSWERED (b); FIXED 16 Dec 2026.) The owners' pool has no floor.** Q2 says "down to its own limits", but none is defined: the pool is an
interest-free, unlimited overdraft on the other depositors, it carries every building loss and every loan service of
a dead building (so banks never lose on firms), and B1/Q2/Q3 make the drain unbounded. Options: (a) keep, alert only;
(b) floor at 0: when the pool cannot pay a cover, that building mothballs a level at once (a fast exit instead of 26
weeks), and an unpaid loan service goes to arrears and the old default path (B4 then stays); (c) the overdraft becomes
a bank loan to the owners with interest, inside bank room. **Recommend (b)**: owners cannot spend money they do not
have, losses stop at once, and banks share the risk of their loans again.

**Q5. (ANSWERED (a); FIXED 16 Dec 2026.) Size of a mothball level in the test model.** One capacity unit is a level in the full tables (about a whole
building) but one job in the test model (test5 buildings hold 25-620), so on test maps mothballing removes 0.2-4% of a
building per half-year: test scenarios cannot show the rule. Options: (a) test-model rows get a `levelSize` (e.g. 10%
of built); (b) keep. **Recommend (a).**

**Q6. (ANSWERED (a); FIXED 16 Dec 2026.) Income tax on gross dividends.** The UPPER income-tax base adds every positive dividend but subtracts no owners'
cover, so owners pay income tax on payouts they are paying back to losing buildings. Options: (a) net covers off the
base (per nation per week, floor 0); (b) keep. **Recommend (a).**
