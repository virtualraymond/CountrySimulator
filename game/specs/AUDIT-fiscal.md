# Audit: fiscal and finance cluster (mechanism by mechanism, no game runs)

> [Historical JavaScript reference](ARCHIVE.md). Check current design and Unity separately.

Scope: budget lines, taxes, the AI Treasury desk (deficit / surplus orders, works switch and worksHold), bonds (issue,
coupon, premium and its debt step), credit limit, default / reschedule, the unclaimed lands' revenue cap, banks and
central bank (confidence, panics), money conservation. Code: working tree on top of `ce7893c` (rounds 5-6 uncommitted).
Rules from `specs/P5-budget.md`, `specs/P7-ai.md`, `specs/P10-employment.md` (owner blocks), `design/drafts/v2/money.md`
s.8-12, `capital.md` s.3.4 / s.6, and `tools/warmup.js` OPEN_QUESTIONS (K answered (a): hard credit limit).

Method: each mechanism driven alone (direct calls, or one function looped with fixed inputs) in
`tests/audit-fiscal.test.js`: **18 pass, 9 `test.todo` = findings** (they run and print their failure; the suite stays
green). No warm-up, no game run. (The full `node --test` shows 1 non-todo failure, in another cluster's audit file, not
this one.)

**Status (fix pass, 16 Dec 2026, owner answers applied):** every BUG and model question below is FIXED or
ANSWERED in code; `tests/audit-fiscal.test.js` now has **34 tests, all pass, no todo** (every former todo is a real
test; one test per owner answer in section 5b). The owner block at the top of `specs/P10-employment.md` records the
answers as coded and the new model questions (fiscal N1-N3).

---

## 1. Taxes (head, land / profit, duties, income bands)

- **Rule as coded.** `fiscal/taxes.js:135-183` weekly: head `rate x Wf(s) / 28.8 x adults`, duties on the households'
  dutied spend, income lower band on `wageBase[s]`, upper band on `payoutBase[n]` (owners pay). `taxes.js:190-205`
  month end: land (farms) or profit tax on `max(0, profitMonth)`. Paid = `min(eff x due, payer cash)`;
  `eff = min(collect, ramp)` (`taxes.js:48-53`), collect = 0.60 + 0.35 x min(1, cap/need).
- **As designed.** P5-budget s.3.2-3.3: identical. Owner decision (a): plots owe no dues; their land tax is 0 (no
  revenue, so no profit). No difference found.
- **Equilibrium / stability.** Open-loop (no feedback inside the mechanism). Bounded: a payer never goes below 0 from a
  tax; the crisis step `rate += 0.25 (max - rate)` (`events.js:230-255`) converges geometrically to the law maximum and
  never passes it.
- **Interactions.** Labour (Wf sets the head tax, wageBase the lower band); production (profitMonth); politics
  (stateTaxMult, farmTaxMult, budget act); tax offices (collection capacity: an ADMIN line cut lowers `runCap` of tax
  offices, so collection falls toward 0.60, a positive feedback bounded by the 0.60 floor).
- **Tests.** head tax capped by cash; land tax only on profit and capped by cash; crisis step converges, never past max.

## 2. Budget lines and repayment

- **Rule as coded.** `budget.js:151-159` clamp: lines 0-8 <= law cap (1.00 / 1.25 / 1.50), forced budget lines 0-7
  <= 0.8 and works off. Spending: relief `f x k x Wf x J` weekly (`budget.js:284-290`), public buildings `runCap =
  min(1, f)`, bonus wages above 1, infrastructure decay below 1. Repayment `budget.js:316-342`: R = min(pace x debt,
  treasury - buffer), buffer = keep x the month's mean weekly spending.
- **As designed.** P5-budget s.5, s.5.3. Same.
- **Equilibrium / stability.** Levels are set points, bounded [0, cap]. Repayment never takes the treasury below its
  buffer (tested, auto and player paths), so it cannot create the deficit it repays. Debt falls geometrically at most
  `pace` a month.
- **Interactions.** AI desk sets levels / pace (s.4); unclaimed cap (s.3) scales levels; labour (relief need rises with
  jobless while revenue falls: the budget is counter-cyclical by design).
- **Tests.** clamp and forced cap; repayment never under the buffer and debt = sum of faces after it.

## 3. Unclaimed lands: spending capped at revenue

- **Rule as coded.** `budget.js:135-145` (called `fiscal/index.js:174`): month end, R = the month's tax ring, S = the
  month's spending, A = R + min(0, treasury); S > A scales lines 0-7 by max(0, A) / S. `bonds.js:361` issues them no
  deficit bond. Owner answer (16 Dec): same.
- **Equilibrium / stability.** With fixed revenue the monthly cut converges to S <= R (tested, 24 months, levels >= 0,
  the first month's overspend paid back). The cut is multiplicative and only the AI surplus order raises levels again
  (+10 points a quarter, after a tax cut: s.4), so after a revenue dip levels recover slowly; bounded either way.
- **Code vs design.** Matches the owner's words. Weakness of the rule (M5): S also holds lines the cut does not scale
  (interest, works, state works sites); then one month's cut is too small (scaled part = P x A / (P + Q) > A - Q) and
  if Q >= A the levels go to 0 and S stays above R. Harmless today (the unclaimed lands have no debt and no works), but
  answer K reuses this rule for defaulting nations, which do pay interest.
- **Interactions.** AI Treasury desk (surplus order cuts a tax before it restores a line); tax offices (ADMIN cut lowers
  collection).
- **Tests.** scaling ratio and no bond; convergence to S <= R.

## 4. AI Treasury desk: cash band, deficit and surplus orders, debt guard

- **Rule as coded.** `ai/treasury.js:70-105, 192-238`; band `ai/score.js:42-54`: lo = 13 S B, hi = 26 S B, surplus
  above 1.5 hi for 13 weeks, short below lo, freeze below 4 S with an unsold issue. Deficit order (short / freeze for
  `lag` weeks, one step a quarter): the open tax whose payers have the **least** clout +ceil(gap / base / 4) points
  (1..5), gap = 52 S - revenueYear. Surplus order: repay_now (cash - hi) if in debt, else cut the **most hated** tax 1
  point (`score.js:169`: only a tax some group dislikes, weight > 0), else raise the most underfunded line 10 points,
  else lend abroad. Debt guard: debt / output >= 0.7, +1 point a quarter.
- **As designed.** capital s.6 point 2 / P7 s.4.2-4.3: "Surplus: repay -> cut most hated tax -> raise most underfunded
  spending -> fund state works -> lend abroad -> subsidies. Deficit: the mirror." Pass check: no more than 15% of AI
  nations hold over a year's revenue in cash; under 10% above twice their band top, none for over a year.
- **Equilibrium / stability (closed loop on a fixed plant, tested).** Spending 1,000 a week, revenue = rate x base,
  bond-financed deficit:
  - Deficit side works: the gap is closed and cash refilled to the band within 5 years (pass).
  - **Integral wind-up:** the order keeps raising while cash < lo, i.e. until 13 weeks of spending have been saved, and
    the gap it reads is the lagging 52-week ring. Head tax alone, balance 0.30: it stops at 0.39 (30% over).
  - **Ratchet (F6, todo):** the deficit order picks the least-clout tax and the head tax has clout weight 0 (no group
    dislikes it, `politics/consts.js:77`), so the head tax is always the one raised; the surplus order may only cut a
    tax with weight > 0, so it cuts land instead, to 0. Head + land, balance head 0.30 at land 0.10: land 0.10 -> 0,
    head 0.25 -> 0.47, then with land at 0 and no line to raise the surplus is hoarded without bound (cash 2.9 x band
    top after 30 years and rising). A one-way ratchet and an unbounded hoard: the design's pass check fails by
    construction whenever lines are at need and the hated taxes are at their minimum.
- **Interactions.** Bonds (revenueYear excludes levies: F5; deficit issues keep cash ~0 so the band reads short for as
  long as there is a deficit); politics (clout weights pick the tax); unclaimed cap; works switch (frozen band).
- **Tests.** deficit side converges (pass); F6 two-sided band (FIXED, pass); answer M2 (pass).

## 5. Works switch, worksHold, works programme

- **Rule as coded.** AI nations `ai/treasury.js:114-143`: on after `lag` weeks of jobless > worksOn (0.07) with
  service / revenue < 0.2 and not frozen and not held; off after `lag` weeks of jobless < 0.055, or at once when
  service >= 0.3 or frozen; a freeze stop sets `worksHold`, lifted only when the band is IN or better (cash >= lo).
  Non-AI auto nations `fiscal/works.js:38-54` (avg3 > 0.07 on, < 0.055 off). Programme: `works.js:79-111`
  J* = level x 0.6 x max(0, u - 0.03) x L / crew, jobs += 0.25 (J* - jobs); funded monthly by 20-year bonds
  (`works.js:118-141`).
- **As designed.** P5-budget s.5.2, P7 s.4.3 (R21), capital s.6.2. Same; the affordability stop (0.2 / 0.3) and the
  hold are PROVISIONAL tuning.
- **Equilibrium / stability.** jobs converges to J* with no overshoot (factor 0.75 a month, tested). The switch cannot
  chatter: inputs flipping every week issue nothing (lag hysteresis, tested). **A state that is left only by cash:**
  a held programme stays off while the band is short, and a bond-financed deficit keeps cash ~0 < lo, so a nation in a
  slump with a deficit never restarts works until taxes create a 13-week surplus. Intended by the hold's comment, but
  it means the works programme is off exactly in long slumps of deficit nations.
- **Code vs design.** capital s.6.2 / money s.12: "no hard brake that switches works off mid-slump". The AI's
  affordability stop and answer K (hard credit limit) both are brakes: model question M1(c).
- **Interactions.** Labour (jobless input); investment (sites, crews); bonds (works bonds: no limit today, K).
- **Tests.** no chatter; jobs ramp.

## 6. Bonds: issue, buyers, coupons, redemption

- **Rule as coded.** `bonds.js:213-256`: rate = bank rate + premium; buyers home banks (room), owners' pool (15% of its
  cash **per issue**, `bonds.js:102, 231`), foreign banks (T-39); unsold part leaves the treasury short. `bonds.js:335-366`
  weekly: coupon rate/52 x face on every bond, redemption at term, then a 10-year deficit bond for any treasury below
  0 (not for `playable: false`).
- **As designed.** money s.12, capital s.6.4, P5 s.6. Differences: (F7) capital s.3.4 / money s.6: a pool commits up to
  15% of its cash **a month**; the deficit issue runs weekly, so four short weeks take 1 - 0.85^4 = 48% (tested).
  (F3) works bonds (`works.js:131`) and named bonds (`fiscal/index.js:161-163`) are sold at 6.3b and pay a full coupon
  at 6.4 the same week (tested); the INTEREST line, booked before they are sold (`fiscal/index.js:144-145`), misses it.
- **Equilibrium / stability.** Money moves only between holders (tested with all finance ledger checks through issue,
  coupons, early redemption, reschedule, partial default, maturity). nations.debt = sum of faces holds (tested), but no
  ledger check watches it.
- **Runaway path.** None inside issue itself; the runaway is the premium / limit loop (s.7).
- **Interactions.** Investment (owners' cash crowded out: F7 makes it ~3x the designed share); banks (BOND_BUY creates
  deposits, a default is a bank loss -> confidence -> panic).
- **Tests.** debt = faces + ledgers; owners' 15% and unsold; F3, F7 (FIXED, pass).

## 7. Risk premium, debt step and credit limit

- **Rule as coded.** `bonds.js:72-84, 167-176`: premium = 0.5% + 3% x weighted defaults in 30 years + 2% (conf < 30) +
  standard (+1.5 paper / -0.5 gold) + debt step + politics; with the budget on the debt-to-revenue term is 0 (INDEX
  Q3). Debt step `bonds.js:48-51`: +1 point per 0.1 x output above creditLimit = 0 + building reserves + 0.5 x output.
- **As designed / decided.** Q4 (reserves in the credit limit): coded. **K answered (a): the credit limit is hard: no
  deficit bond past it, the unpaid part puts the nation in default and its spending is cut to its revenue, as for the
  unclaimed lands, in stage A and the game. Not coded** (K1 todo: an issue of 2,000 against a limit of 500 sells all).
- **Stability (tested, bonds.weekly alone, fixed economy: output 15,600 a year, revenue 2% of output, a deficit of
  1,000 a year, the budget's automatic reschedule).** The soft limit has no top, every yearly reschedule adds 3 points
  for 30 years (a ratchet), and the debt step grows linearly with debt, so interest grows with debt squared: debt /
  output 0.24 (year 5), 0.46 (10), 1.1 (15), 7.9 (20), then debt and treasury overflow to Infinity / NaN at about year
  22 (K2 todo). The nation defaults every year from year 2: a yearly 20% haircut is the only brake, and it stops
  working once the coupon passes 20%. With no buyer at all (K3 todo) the treasury stays below 0 for ever at no cost:
  an unsold deficit is an interest-free, unlimited overdraft.
- **Bounds.** Premium, coupon, debt and treasury: **unbounded** today. Building reserves make the limit pro-cyclical:
  in a slump losses drain reserves (Q2), so the limit falls when deficits rise.
- **Interactions.** Production / prices (output = value added; oversupply lowers prices, output and the limit);
  investment / firms (reserves); AI desk and cabinet (M09 answers: reschedule unless frozen).
- **Tests.** debt step continuous, no top, reserves lift it (pass); K1, K2, K3, answers K and M6 (FIXED, pass).

## 8. Tax crisis, default test, reschedule

- **Rule as coded.** Month end `bonds.js:367-385`: tax crisis above 0.8 x output (`events.js:297-310`: auto raises
  every tax once a quarter; else the M09 card, AI answers 'raise'); default test (`bonds.js:96-97`, cooldown 52 weeks):
  interest / revenue > 40% or an unpaid week. Auto: reschedule at once; else forced budget and the M09 card (4 weeks);
  AI (`ai/cabinet.js:103-112`): reschedule, partial or full only when over 0.8 x output and the band is frozen.
  `defaultOn` (`bonds.js:395-415`): holders lose 20 / 50 / 100%, memory weight 1 / 2 / 2 (x 3 points), full: no
  foreign buyer 15 years.
- **As designed.** money s.12, P5 s.6. Same, except F4: with revenueYear = 0 the service test can never fire
  (`revenueYear > 0 &&`), though any service exceeds 40% of nothing (tested). Note the two limits disagree for
  low-tax nations: revenue 2% of output fails the 40%-of-revenue test at debt ~0.15 x output, far under the 0.5 x
  output credit limit, so the default test, not the limit, bites first and then repeats yearly.
- **Stability.** Reschedule does not change the deficit, the coupon or the treasury; with a structural deficit it is
  a yearly event whose premium memory accumulates (s.7). Only 'full' clears the debt, and the AI picks it only with a
  frozen band after a partial default.
- **Tests.** reschedule 20% and +3 points for 30 years; full clears and bans (pass); F4 (FIXED, pass).

## 9. Banks and central bank: confidence, panic, failure, rate, LOLR

- **Rule as coded.** `banks.js:118-140, 664-737`: target = 60 + 100 x surprise - 300 x loss12 / normal capital (+
  hooks), clamped 2..95; conf moves 5% up / 15% down of the gap a month; floor 20 outside a Panic. Panic enters at
  loss12 > 1/3 normal capital (conf <= 10, contagion abroad), leaves below 1/6; failure at capital < 0 (once per 104
  weeks) cuts deposits, recapitalises, ends the panic. Central bank `centralbank.js:41-44, 233-294`: rate 2-10%, 0.5
  point per 4 weeks; LOLR to solvent banks in Panic or conf < 30, repaid 5% a month above 40.
- **As designed.** money s.8-11. Same, except: `centralbank.js:243` passes `unemployment: null` to `climate`, so the
  built-in rate / lending-limit / building-loan-limit rule never sees jobless (money s.10 uses unemployment < 6% for
  hot and > 8% for cold); a Phase 3 stand-in that P4 made obsolete. AI nations use their own desk (`ai/central.js`,
  with jobless), so it matters for a player who leaves the tools on automatic.
- **Equilibrium / stability.** Confidence is a first-order lag (gain 0.05 / 0.15 < 1): converges monotonically to its
  target, never overshoots, bounded [2, 95] (tested over every start / target pair). Panic has hysteresis (1/3 in, 1/6
  out) and the 12-month loss ring guarantees exit once losses stop (tested: out after 12 month ends, floor 20 back, no
  echo). Possible self-sustaining loop: Panic -> conf <= 10 -> repayments doubled under 30 -> more building defaults
  -> losses -> no exit; its only guaranteed way out is a failure (capital < 0). Rate bounded and rate-limited (tested).
- **Interactions.** Bonds (a default is a bank loss; conf < 30 adds 2 premium points); firms (defaults feed losses);
  politics (confAdd, confSpeed); investment (loan rate, lending room).
- **Tests.** confidence convergence and bounds; panic hysteresis and exit; rate bounds (all pass).

## 10. Money conservation and ledger checks

- **Rule as coded.** Every payment through `money.pay` (`money.js:75-81`); bank ops create / destroy deposits with
  signs `OP_MONEY`; checks `finance/checks.js` (money-banks, deposits, bank-balance, loan-book, bullion, hoard) in the
  game, `trade/checks.js:39-56` money-nation in stage A.
- **Findings.** Bond flows conserve money (tested with all six finance checks). But the money-banks and money-nation
  tolerance is 1e-9 x the nation's **net** cash (`checks.js:15`, `trade/checks.js:50`): K's treasury of -3.8e13
  against owners of +3.8e13 nets to the ordinary stock, while every payment into either cell rounds at up to 0.004.
  F2 (todo) reproduces the false break with 800 exact transfers. With the hard limit these balances cannot arise, but
  the tolerance should still scale with gross cash. No check watches nations.debt = sum of bond faces (holds today,
  tested): worth adding to FINANCE_CHECKS.
- **Tests.** bond ops conserve money (pass); F2 (FIXED, pass).

---

## BUGS (code differs from an agreed rule)

1. **FIXED** (tests `K1 credit limit is hard...`, `K2 a structural deficit stays bounded...`, `K3 an unsold deficit is not free credit...`, `answer K: the first unsold week at the limit reschedules ONCE...`, `answer K: the spell ends at a month end...`, `answer K: in a spell the works programme is paid first...`). **K1-K3: hard credit limit not coded** (owner answer K (a)). `bonds.js:213-256, 357-366`, `works.js:131`,
   `fiscal/index.js:161-163`. Fix: every issue sells at most max(0, creditLimit - debt); an unsold deficit at the limit
   = default (one record) + spending cut to revenue (`capToRevenue`, with M5's formula) until debt and treasury recover.
2. **FIXED** (test `F7 owners commit at most 15% of their cash a MONTH...`). **F7: owners' 15% bond cap is per weekly issue, not per month** (capital s.3.4). `bonds.js:102, 229-237`. Fix:
   track the pool's bond buys this month; cap at 0.15 x its cash at the month's start.
3. **FIXED** (test `F3 a bond sold this week pays its first coupon next week...`). **F3: bonds sold at 6.3b (works, named) pay a coupon the same week; the INTEREST line misses it.** `bonds.js:343-347`.
   Fix: skip coupons on bonds with `start === week`.
4. **FIXED** (test `F2 ledger tolerance: offsetting treasury / owners balances of 4e13...`; `trade/checks.js` nationCashGross). **F2: ledger tolerance scales with net, not gross, nation cash** (the K stage A break). `finance/checks.js:15`,
   `trade/checks.js:50`. Fix: scale = max(1, sum of |holder cash| of the nation).
5. **FIXED** (test `F5 the bonds' revenue (default test, AI gap) counts stamp duties...`). **F5: bonds' revenue omits stamp duties and licence fees** (the budget's tax ring counts them). `bonds.js:315-320`.
   Fix: add `flows.levyWeek[n]` to `rev`.
6. **FIXED** (test `F4 default test: debt service with no revenue fails the test...`; applied with the budget on only: a fiscal-off Phase-3 world has no taxes). **F4: default service test never fires with zero revenue.** `bonds.js:96-97`. Fix:
   `revenueYear > 0 ? serviceYear / revenueYear > 0.40 : serviceYear > 0`.
7. **FIXED** (test `BUG 7 central bank: the AI rate rule reads the nation's jobless share...`). **Central bank climate ignores unemployment** (money s.10). `centralbank.js:243`. Fix: pass the nation's jobless
   share (as `ai/central.js` does) instead of `null`.

## MODEL QUESTIONS (rule unsound or undecided; for Raymond)

- **ANSWERED and CODED (16 Dec 2026, recommendation taken; tests `answer K: ...` x3, `K1`-`K3`).** **M1. How exactly does the hard credit limit work?** (K (a) is decided; its details are not.)
  (a) Which bonds stop at the limit: deficit only, or also works and named bonds? (b) What "default" does: one
  reschedule (20% haircut, +3 points) on reaching the limit, or a "bankrupt" status with its own penalties? (c) The
  design says "no hard brake switches works off mid-slump" (capital s.6.2, money s.12); the limit is such a brake.
  (d) When does the nation leave default? **Recommendation:** all bonds stop at the limit (reference rule); on the
  first unsold week at the limit, one reschedule and a forced budget (lines 0-7 cut to revenue, works paid first
  inside what revenue allows); leave when debt <= 0.9 x limit and treasury >= 0. Accept that works stop at the limit:
  a nation at its limit cannot borrow for anything.
- **ANSWERED and CODED (surplus: most hated tax, else the highest rate; deficit stops once the current-rate gap is closed; no extra AI works rule; tests `F6 Treasury desk is two-sided...`, `answer M2: ...`).** **M2. The Treasury desk ratchets the head tax up and can hoard without limit (F6).** The deficit order raises the
  least-disliked tax, and no group dislikes the head tax; the surplus order may cut only disliked taxes. Options:
  (a) surplus cuts the most hated tax, and when none is left above its minimum, the tax with the highest rate;
  (b) the surplus order mirrors the deficit order (cut the tax it last raised); (c) leave it and let loans abroad
  absorb the hoard. **Recommendation (a)**, and stop the deficit order once the current-rate gap is closed (rate x
  base vs spending) instead of waiting for 13 weeks of cash, to remove the 30% overshoot.
- **ANSWERED and CODED (one default per spell; tests `K2 ...`, `answer K: the first unsold week ...`).** **M3. A nation with a structural deficit settles into a default every year.** Each yearly reschedule adds +3
  points for 30 years and leaves the deficit untouched. Under M1 this becomes one default and a revenue-capped
  budget. **Recommendation:** with the hard limit, count a default once per spell (no new record while the nation is
  still in default).
- **ANSWERED (a): both debt tests kept; the service test runs outside a spell (test `F4 ...`).** **M4. Two debt limits disagree for low-tax nations.** The default test is 40% of revenue in interest; the credit
  limit is 0.5 x output + reserves. At revenue 2% of output the first bites at debt ~0.15 x output. Options: (a) keep
  both (the service test is the "cannot pay" test); (b) make the credit limit revenue-based too, e.g. min(0.5 x
  output + reserves, k x revenue); (c) raise the start taxes of such nations. **Recommendation (a)** once M1/M3 are in
  (a single default spell then a capped budget), and report it.
- **ANSWERED and CODED (test `answer M5: the revenue cap scales lines 0-7 by (A - Q) / P...`).** **M5. Revenue cap formula when some spending cannot be scaled.** `capToRevenue` scales lines 0-7 by A / S, but S
  includes interest and works; reused for defaulting nations (M1) it under-cuts, and cannot balance when interest
  alone exceeds revenue. **Recommendation:** scale lines 0-7 by max(0, A - Q) / P (Q = interest + works + sites, P =
  lines 0-7); if Q > A, that is the default of M1.
- **ANSWERED and CODED (52-week mean; test `answer M6: the credit limit reads building reserves as their 52-week mean...`).** **M6. Should building reserves stay in the credit limit?** (Q4, reference rule.) They fall in slumps (losses drain
  them), so the limit tightens just as deficits rise. **Recommendation:** keep (reference rule), but read reserves as
  their 52-week mean so one bad quarter does not push a nation into default.

## NEW MODEL QUESTIONS from the fix (fiscal N1-N3) - ANSWERED by the owner 16 Dec 2026 (integration round)

- **N1 ANSWERED and CODED: partial default in a spell** (test `ANSWER N1: in a spell ...`). `budget.spellPartial` at a
  month end, before `capToRevenue`: a month spent wholly inside the spell whose interest + works + sites exceed its
  revenue gives ONE partial default (holders lose 50%), at most one per spell.
- **N2 ANSWERED (b) and CODED** (test `ANSWER N2 (b) ...`): the surplus order cuts the highest-rate tax only after it
  has raised an underfunded line (repay, most hated tax, line, highest rate, loans abroad).
- **N3 ANSWERED (b) and CODED** (tests `ANSWER N3 (b) ...`, `K3 ...` re-expected, p3-centralbank-bonds re-expected):
  only an unsold week AT the credit limit opens a spell (`bonds.atLimit`); below it the short treasury is carried to the
  next week's issue.
- **Warm-up rescale gap CLOSED** (test `warm-up rescale scales ...`): `tools/warmup.js rescale` scales resRing / resSum,
  ownBondBase / ownBondBought, lineMonth / siteMonth, ai.taxBaseE / otherE.
