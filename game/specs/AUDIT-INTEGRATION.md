# Integration audit (16 Dec 2026): owner answers to the fix agents' questions, joins, joint property checks

> [Historical JavaScript reference](ARCHIVE.md). Check current design and Unity separately.

Base: commit `ce7893c` plus the uncommitted round 5-6 work of the five cluster fixes (labour, fiscal, market, firms,
investment). Nothing committed. Line endings kept per file (checked byte-wise). No `tools/warmup.js` run, no run longer
than one year except the harness's own fixed scenarios (`npm run harness`, which the method asks for).

## 0. State found

An earlier run of this step was interrupted. Its edits were checked and kept:

- `core/ai/trade.js`: the P7b desks bug was fixed. `review()` and `aims()` share one running count of the exceptions
  queued this week, plus the goods added, so between them they never queue past the cap (`over_cap`). This also fixes
  scenario p7b-ai_all_ai.
- `harness/lib/phase1.js`: the rationing-order text sorts tied fills by label, so a last-digit difference can no longer
  swap "households = elite" for "elite = households".
- `tools/warmup.js rescale`: scales the new money arrays (see section 1).
- Scenario re-expectations, each with its reason in the file (section 3).

The earlier run had coded none of the owner's answers to the new questions; they are coded here.

## 1. Owner answers (16 Dec 2026) to the fix agents' new questions: coded, one test each

| Answer | Code | Test |
| --- | --- | --- |
| Labour N1 (b): a building's ρ divides by an employed worker's own expected level (plot share 0) | `households.setBudgets`: `wlE = expectedWl(p, lit, 0)` (the group's `rho` statistic keeps the plot share) | audit-labour `ANSWER N1 (b) ...` |
| Labour N2: keep KEEP x need | no change | audit-labour `M2 and ANSWER N2 ...` |
| Fiscal N1: partial default in a spell when interest + works + sites exceed revenue | `budget.spellPartial`, called at month end before `capToRevenue`. It judges only a month spent wholly inside the spell and gives at most one partial default (50%) per spell | audit-fiscal `ANSWER N1: in a spell ...` |
| Fiscal N2 (b): cut the highest-rate tax only after raising an underfunded line | `ai/treasury.js orders`. Order: repay, most hated tax, line, highest rate, loans abroad | audit-fiscal `ANSWER N2 (b) ...` |
| Fiscal N3 (b): a spell opens only at the credit limit | `bonds.atLimit`. Below the limit an unsold week is carried to the next issue | audit-fiscal `ANSWER N3 (b) ...`; re-expected `K3 ...` (its no-buyer nation now has limit 0) and p3-centralbank-bonds (spell 0: no buyer, under the limit) |
| Market Q1 (a): unsold goods are lost the same week | no change (`production.loseUnsold`) | audit-market `reference oversupply rule and ANSWER Q1 (a) ...` |
| Market Q2 (b): keep an existing route unless the flow rule says it loses money | `traders.searchRoutes` post-pass. A live (flow > 0), unblocked route of the slice is kept unless destination price < its cost (`stepFlows`' own `losing` test) | audit-market `ANSWER Q2 (b) ...` (fails without the post-pass) |
| Investment N1 (b): a new line also needs the state's own estimate >= hurdle | `investment.placeHold` (`state_return` for new lines too); warm-up `newLines` likewise (own >= h_A + NEW_GAP) | audit-investment `ANSWER N1 (b) ...`; re-expected `FIXED M4 ...` (cloth 1.5 x base in the importing state, else its own mill loses) |
| Investment N2 (a): AI state works sites keep their own 2-site pool | no change | audit-investment `ANSWER N2 (a) ...` |
| Warm-up rescale of the new money fields | `tools/warmup.js rescale`: resRing/resSum, ownBondBase/ownBondBought, lineMonth/siteMonth, ai.taxBaseE/otherE. payC/basicCost are rebuilt from prices weekly; taxSeen is a snapshot of the unscaled revTotal, so it is left alone | audit-fiscal `warm-up rescale scales ...` |

Docs: a new owner block at the top of `specs/P10-employment.md`, the earlier "new model questions" lines marked
answered, and AUDIT-labour / -fiscal / -market / -investment updated with the test names.

## 2. Gates

- `node --test`: **526 tests, 526 pass, 0 fail, 0 todo**.
- `npm run harness`: before re-recording, only the golden traces differed; every ledger, determinism and timing check
  passed. The goldens were re-recorded (`--record`) because the owner's answers change the traces. After that the
  harness is 9/9 PASS.
- Every `scenarios/*.json` (one year, one seed): **100 of 101 pass**. Only p8_start_year fails (6 of 11 checks): the 1836
  start tables were frozen under the old rules, so this waits for the warm-up step (as agreed).

## 3. The 15 scenarios that were failing: cause and action

Each re-expectation carries a one-line reason in its file.

| Scenario | Cause | Action |
| --- | --- | --- |
| p7b-ai_all_ai | **Code bug**: Trade desk `review` + `aims` queued past the exception cap (`over_cap`) | fixed (`ai/trade.js`) |
| p6_early, p6_rp_basic | Agreed rule F4: with pop off no tax is collected, so the weekly deficit bonds fail the service test with no revenue, t5_a defaults and the forced budget cuts universities (RP 30.181 -> 28.181) | re-expected: treasuries start at 100,000, so research is measured clear of the budget |
| p6_services | Agreed rules (Q5 plot moves, reference oversupply, trade): t5_a0 has no jobless and its plot pays more than 1.10 x the public wage, so the public jobs never fill (fill about 0.5) | re-expected: start fully staffed, spec numbers read at week 30 |
| p6_events_panic | M06 now fires once, for t5_a at week 38 at 7.7% unemployment (the new labour equilibrium) | re-expected: <= fires@15 + 1 |
| p10_emp_plots | Exact values: grain in t5_a0 falls more slowly under the market answers, so plot income stays >= 3.85 until week 10 | re-expected exact values (hand-checked: linear and sqrt plot branches) |
| p9_bond_ledger | Hard limit K: output is about 465,000 (was 350,000) and t5_a leaves gold after the reschedule at the limit | re-expected gauge, standard line and debt-step max(0, ...) |
| p10_lend_abroad | t5_b now runs a surplus all year (round-6 economy) | re-expected: an event empties its treasury and stops head and land taxes at week 13 |
| p10_rule_fiscal_warmup | Fewer jobless (9% vs 26%), so relief is about 24,700 a year | re-expected debt > 5,000 |
| p3_bond_ceiling | Hard limit K: the week-13/17 issues sell only up to the limit | re-expected: debt <= limit; the spell's reschedule raises the premium |
| p3_gold_zero | `money.created` now counts banks' bond buys; Q2 (b) keeps settled import routes from the west, so the purse ends flat (135,259) instead of falling to 132,777 | re-expected: reads the mines (`flows.metalMade`); the purse stays under half its normal size |
| p5_crisis_default | Hard limit K: a week-10 bond cannot sell past the limit, and output rises to about 515,000 | re-expected: 600,000 bond in the start block, checks at week 3 |
| p7b-ai_hegemon | Reference oversupply rule: m12_a's mills sell cloth below the cost of cotton, its value added falls, and m12_b leads from week 12 | re-expected: hegemon m12_b; aimed exceptions dropped when the lead ends |
| p7b-ai_tax_orders | Answer M2: the gap is read at current rates, so the steps are gap-sized (4 points) and stop once the gap closes | re-expected ranges and band |
| p8_start_year | Start tables frozen under the old rules | stays failing until the warm-up step |

## 4. Joint property checks (test5 and mid12, one year, seed 1, no setup unless stated)

The script read candidates, rings, holds, sites, unemployment, debt vs `bonds.limitOf` and every building's wage each
week. Results:

1. **A profitable type grows and stops near the hurdle: holds.**
   - Types above the hurdle at the start start sites in the first month. All of them are sized by the return; only
     unconstrained states get them. Holds seen: `staff` (no free workers, e.g. t5_b3 plantation +0.17), `no_imports`
     (ports) and `state_return` (t5_b4 wagons: nation +0.09, own -1.12).
   - No new private site starts once a type's return is under the hurdle.
   - Wagons in test5 hover at ret - h of +-0.04 and take MIN_SIZE (0.5) sites only.
   - Within a year the return falls through the hurdle because start prices fall to equilibrium. Sites take 69-104
     weeks, so capacity growth cannot pull the return down inside a year.
2. **An over-built type sees its price and margin fall and stops growing: holds.**
   - Mills on both maps (cloth below the cotton cost under the reference rule): ret - h -0.13 to -0.37 all year, no mill
     site, levels mothballed.
   - Setup `t5_a1:farm x3` (200 -> 600): its margin falls from 24% to -7%, the wage is cut 7.6 -> 5.0, the margin
     recovers to +11%, and t5_a starts no farm site (base run: one).
3. **A losing building lays off, then mothballs one level; it reopens only when its state earns.**
   - t5_a1 ironworks (iron 6x over-supplied on test5, price at the floor): wage cut to the floor, one level mothballed
     after 26 loss weeks (week 28), excess staff let go (90 -> 81). The owners could not cover, so it went bankrupt at
     about week 42 (10% closed). Lay-offs come only with poor workers (M2); here the wage cut came first.
   - No mothballed level reopened in either year: every mothballed type stayed under the hurdle in its own state, so
     the reopen gate held. Reopening itself is covered by the isolated tests (`ANSWER reopen ...`, `FIXED M6 ...`).
4. **Unemployment is absorbed: holds.**
   - test5 t5_a: 3.9% -> 7.6% when the mills mothball (week 29), back to 5.6% by week 51.
   - mid12 m12_a: 36.4% at week 42 -> 19.7% at week 51 (plots and migration; see question I3 for the cause).
5. **No nation's debt passes its credit limit: holds.** Worst debt / limit is 0.036 (test5) and 0.305 (mid12, m12_a, week 32).
6. **Wages do not oscillate: mostly holds.**
   - test5: 15 of 19 buildings moved their wage, none reversed twice.
   - mid12: 3 of 37 reversed twice or more (m12_a3 farm: 3 flips in 8 moves). Steps stay 10%, at least 4 weeks
     apart, with no runaway. The cause is the M1 pay level: ρ follows the workers' basket cost, and grain in m12_a3
     swings 4.1-6.8 month to month (ρ 0.81-1.97 at the same wage).

Observation, no question: the P5 works programme builds wagon yards whatever their return (9 live works sites in t5_a
at the year end). Wagons sit at the hurdle on test5, so there is no conflict there today.

## 5. New model questions: ANSWERED 16 Dec 2026 (I3 (b), I1 (b), I2 (a)), coded with one test each

| Answer | Code | Test |
| --- | --- | --- |
| I3 (b): an uncovered loss forces at most one mothballed level per building per 4 weeks | `firms.cover`: `FIRM.COVER_MOTH_WEEKS` 4, `bd.coverMothWk` (set only when it happens) | audit-firms `ANSWER I3 (b) ...` (FIXED; was a level every week) |
| I1 (b): below the limit, a carried unsold overdraft caps spending at revenue until paid | `bonds.weekly` sets `nations.carry` after the deficit issue (`bonds.carrying`); `budget.capped` adds it, so the month end runs `capToRevenue` | audit-fiscal `ANSWER I1 (b) ...` |
| I2 (a): one partial default per spell | no change (`budget.spellPartial`) | audit-fiscal `ANSWER I2 (a) ...` |

Gates after them: `node --test` 529/529 (0 todo); every scenario one year, one seed: 100 of 101 pass (p8_start_year
waits for the warm-up); `npm run harness` 9/9 PASS, goldens unchanged.

The questions as asked:

- **I1 (from fiscal N3) An overdraft below the limit with no buyer is carried with no interest and no end.**
  - Example: banks frozen and the owners' pool capped at 15% a month.
  - Options:
    - (a) accept (it sells once a buyer has room);
    - (b) apply the revenue cap (`capToRevenue`) while the treasury is carried below 0 (spending cut to revenue, no
      default);
    - (c) open a spell after N weeks carried.
  - **Recommend (b).**
- **I2 (from fiscal N1) One partial default per spell (built), or another one each month the spell still overspends?**
  - Options:
    - (a) one per spell;
    - (b) one a year in the spell;
    - (c) every month it exceeds.
  - **Recommend (a)**: the 50% cut halves the interest, which is usually what sank the treasury.
- **I3 (joint: firms Q4 (b) x owners' pool) The cover rule mothballs a level every week once the owners' pool is empty.**
  - m12_a's pool fell 450,000 -> 0 by week 38: covering the mills' losses from week 1, building sites, and a 63,000
    gold bond.
  - After that every losing building mothballed one level a week: mill open capacity 1,711 -> 584 in about 10 weeks,
    unemployment 4.3% -> 36.4% in 8 weeks.
  - Options:
    - (a) as coded;
    - (b) at most one cover mothball per building per 4 weeks (the labour cooldown);
    - (c) an uncovered loss first goes to the building's bank loan / arrears (the missed-months path) and mothballs
      only at the monthly test.
  - **Recommend (b).** The cascade is real under the rule as written; mid12's unwarmed start (mills losing from week 1)
    makes it show.

## 6. Files changed in this step

- Code:
  - `core/households.js` (N1)
  - `core/fiscal/budget.js` and `core/fiscal/index.js` (fiscal N1)
  - `core/ai/treasury.js` (fiscal N2)
  - `core/finance/bonds.js` (fiscal N3)
  - `core/trade/traders.js` (Q2)
  - `core/finance/investment.js` and `tools/warmup.js` (investment N1)
- Tests:
  - `tests/audit-{labour,fiscal,market,investment}.test.js`
  - `tests/p3-centralbank-bonds.test.js`
- Data, specs and goldens:
  - `scenarios/p3_gold_zero.json`
  - `harness/golden/*.json` (re-recorded)
  - `specs/P10-employment.md` and the AUDIT-*.md files

From the earlier interrupted run (kept): `core/ai/trade.js`, `harness/lib/phase1.js`, the warm-up rescale, and the
scenario files in section 3.

## 7. Warm-up confirmation run (after the I1-I3 answers): not converged

One run of `node tools/warmup.js`: stage A was **not passed** after 60 years (exit 1, nothing written, no stage B). It
fails T1, T4 (12.0%, 18 states over 12%), T6 and T7. `data/aurelith` was not frozen, and `scenarios/p8_start_year`
still fails. No rule was patched and nothing tuned. The mechanism behind it is money draining into two sinks no rule
spends (details and numbers in `WARMUP-REPORT.md`, last section):

- **W1**: the unclaimed lands have no Proprietor or Gentry heads, so `households.ownersDraw` never spends their owners'
  pool. It grew from 14,800 to 195,263.
- **W2**: tariffs (a law, unchanged in stage A) keep the treasuries in surplus once taxes are at their minimum and lines
  0-7 at their cap. The desk has no lever left (works and loans abroad are off in stage A). The treasuries grew from
  about 11,500 to 252,000 in total.
- **Effect**: the other owners' pools fell from about 271,000 to 44,000, and seven of ten are at 0. Uncovered losses
  then force mothballs (Q4 (b), I3 (b)): 21.8% of capacity is mothballed, capacity shrinks, and unemployment rises
  from 3.6% to 12%.
- **Tests**: `tests/warmup-confirm.test.js` `W1 ...` and `W2 ...` (passing, describing the behaviour).
- **Not code bugs** against an agreed rule. They are model questions W1 and W2, with options and a recommendation in
  the report: W1 (c) give the unclaimed lands a few Proprietors; W2 (a) the desk's last surplus step lowers the tariff
  law.

**ANSWERED 16 Dec 2026: W1 (c), W2 (a); coded, one test each (`tests/warmup-confirm.test.js` `ANSWER W1 (c) ...`,
`ANSWER W2 (a) ...`; details in the P10-employment owner block):**

- **W1 (c)**: each unclaimed state has Proprietors 1.27% and Gentry 1.33% of its people (Yorsevholm's rural share; taken
  from the Hands / Cottagers), in `states.json` (warm-up seed), `startHouseholds.json` and the converter, so
  `households.ownersDraw` draws their pool and they spend it like owners elsewhere.
- **W2 (a)**: the Treasury desk's surplus step 3c (`treasury.tariffStep`): every tax at its minimum and lines 0-7 full,
  the tariff law goes down one level (`setTariff`, works with politics off), in stage A and the game; the law left by
  stage A is frozen into startNations `tariff` (reload check; `createWorld` / `initLaws` load it).
