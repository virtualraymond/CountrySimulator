# Phase 10 final check (round D)

Scope: the last pass over the uncommitted P10 work on `v2`. The diff is against c7a8d65 and covers the owner rules, decisions (a)-(c), warm-up, speed and screens. I ran the gates, fixed the joins, and played one Aurelith 1836 year as Yorsevholm in the built-in browser. Nothing is committed. Every new edit is marked `P10 final check`.

## Gates (actual output, after the fixes below)

```
node --test                      ℹ tests 353  ℹ pass 353  ℹ fail 0
npm run harness                  9 of 9 RESULT: PASS (skeleton_test5 "6 checks passed, 1 n/a")
node tools/scenario.js <each of scenarios/*.json, 99>   pass 98, fail 1
  p8_start_year  RESULT: FAIL (5 of 11)   (old start tables; the warm-up does not converge, so no new start was frozen)
    [FAIL] B2 unemployment at most 10%  -- false at week 0: 0.318 vs 0.100
    [FAIL] B3 bank confidence >= 45  -- 9.166 vs 45 (week 51)
    [FAIL] B3 no nation in Panic  -- 1 vs 0 (week 51)
    [FAIL] B4 capacity closed at most 1%  -- 0.603 vs 0.0100 (week 51)
    [FAIL] B5 treasury change >= -10% of yearly revenue  -- -4.542 vs -0.100 (week 51)
    [FAIL] B5 debt / output up by at most 0.05  -- 0.575 vs 0.0500 (week 51)
```

Before this pass: harness 0 of 9 (every golden differed, 3 grain-order checks failed); scenarios 96 of 99 (p2_gap, p7b-ai_tax_orders, p8_start_year). The c7a8d65 base gives the same harness failures.

## Fixes (joins)

1. **Harness** (`harness/scenarios/p1_ration_{market,mixed,traditional}.json`): the grain-order checks still had their pre-warm-up strings. They now match the scenario files, which already took the P10 change (Proprietors bid the ceiling): market and mixed `elite = households = stores`, traditional `elite = stores > households`. All 9 golden traces were re-recorded after the joins. W1 did the same. Determinism ("same seed same trace") passes.
2. **p2_gap** (timing only): the a0 haulage price now rises at week 37, not week 43, and the gap settles from week 31. The settle check now runs over weeks 31-36 (was 30-42). Last value 0.0634 against a tolerance of 0.147. PASS 6/6.
3. **p7b-ai_tax_orders**: an earlier edit expected the deficit step to raise the head tax 1 point (0.26 / 0.31), but the formula gives 5. Hand check, week 3: head tax 269.8 in 4 weeks is 3,507 a year, so the base is 14,030 at 0.25. Gap 7,613 gives ceil(100 × 7,613 / 14,030 / 4) = 14 points, capped at 5, so 0.30. Week 16: base 12,896, gap 19,554, 38 points, cap 5, so 0.35. The expectations now match the formula and the file's own `about`. PASS 11/11.
4. **Fed share left out plot food (core, spec join)** `core/households.js afterMarket`: `foodFill` was bought ÷ (ordered − eaten). A plot family that ate most of its staple but had no cash for the rest (no cash at all since rule 3) read 0% fed and went into famine. P4-population s.3 defines `fedWeek` as "own plot, board and purchases ÷ ration". It is now (eaten + bought) ÷ (eaten + ordered).
   - Browser, end of 1836: Halsund fed was 0.000002 and Ulsund 0.000000006, with famine alerts and "0.0% famine" on the top bar. With the fix they are 0.975 and 0.973. The worst state anywhere is 0.518.
   - The snapshot `fed` and explain `fed:s` now both show the heads-weighted `foodFill` (new `people.fedState`) instead of the market's `hhFill`. They agree with each other and with what famine reads.
   - 57 scenario outputs moved slightly (population and famine read it). All still pass, and none needed a new expected value. p8 B5 moved from -4.544 to -4.542.
5. **Explain `route:<key>`** (new entry, `worker/explain/trade.js`): the price ledger's Freight line and the tariff entry linked to `route:…`, which the drawer answered with "unknown entry kind route". This broke tutorial chapter 1 step 5. The entry shows flow, target, source price, freight a unit, tariff, buyer's price less landed cost, and landed cost, and links both prices.
6. **Display joins:**
   - The top bar showed the tech id ("studying S-AD2"); it now shows the name ("Factory inspection").
   - The family plot showed as "plots" with a missing icon on the State Buildings tab and the building page; it now shows "🌱 Family plots".
   - The trade toast read "Traders opened a Iron ore route"; it now uses "an".
7. **Line endings**: earlier agents had turned CRLF into LF in 6 files (ARCHITECTURE.md, bonds.js, investment.js, labour/market.js, production.js, tools/warmup.js), which made the diffs look like full rewrites. CRLF is restored, so the real diffs show (for example investment.js is 188 lines, not 1,916).

I read the polish-round diffs against c7a8d65 file by file and kept them; I found nothing to revert apart from the line endings above.

## Browser: Aurelith 1836, Yorsevholm, Standard, seed 1, one year at top speed

- Served by `node tools/serve.js 8871` (stopped afterwards). Famine pauses the game by design (cards.js), so the run was resumed 6 times.
- **ms per month, months 1-12:** 207.6 / 167.7 / 171.8 / 133.4 / 145.2 / 135.8 / 106.5 / 108.7 / 128.3 / 87.8 / 94.1 / 111.0. **Mean 133.2 (target 150), max 207.6 (target 250).** Max week 70.6 ms. Months 1-3 are still above 150, as the speed agent reported.
- These timings were taken with the Browser pane hidden. A hidden pane runs as a background page, so the times may be off. The first run (before the fed fix) gave a mean of 142.7 and a max of 290.5 in month 1.
- **Console / worker errors: none** from my loads. One old entry is logged "from an earlier page load": `init: The tables changed and the finance sections … cannot be moved`. It comes from loading the save in manual slot 1 (wk 1 Jun 1837, written 7:57 AM, from an older table hash), so it is an old save and not a fault.
- **Screens:** I opened all 17 screens (map, state with all 6 tabs, market, trade, overseas, money, workforce, population, laws, interests, diplomacy, techtree, verdict, paths, log, gazette, saves) plus the building page for a farm and for the family plot. All show data, with no NaN/undefined/Infinity in the text. I checked for missing icons on the building page only, and found none.
- **Tech tree:** 124 nodes and 441 links. Studying Factory inspection at 16 RP a week.
- **Verdict:** total 48 of 100 "Faltering", rank 2 of 9. Scores show as whole numbers.
- **Building equilibrium:** Money → Investment shows "Returns against the hurdle, by building type", with each type's return, the 14% hurdle, the gap, the best place, and "builds: N states" or the hold reason ("new line: the state makes as much as it buys", "its goods do not sell (run under 75%)"). The building page shows Staff and pay (wage, margin, reserve, employed / needed, hiring chip).
- **Save and reload:** saved to slot 2 at week 60, reloaded the page and loaded it. Week, treasury, price and confidence were identical, and the next week ran with no error.
- **Tutorial chapter 1:** all 5 steps worked and "Chapter complete" appeared:
  - steps 1-3 (Prices overlay, tooltip ledger 2.30 − 1.10 − 0.05 + 0.44 = 1.59, pin) ticked;
  - step 4 shows "not yet: build command" and Next;
  - step 5 (the freight link) works now that the route entry exists.

## Open (not fixed here)

- **Start tables:** p8_start_year still fails (above). The tutorial worlds also need rebuilding once a start is frozen.
- **Tutorial ch1 text:** it opens with "Bread is dear in Jorosum", but after one week Jorosum exports grain to Zanaror and reads "normal". Rewrite the card or pick the state once the start is frozen.
- **Plots on screens:** plot capacity is the plot's workers and `built` is the start figure, so the state Buildings tab and the building page call the difference "worn" (Elelard plot: 83 of 127, "−35% worn"). It should say "workers on the plot" instead. Display only.
- **"new to us" chip:** it appears on every Yorsevholm type, including types it already has (timber camp 0.62, fishing harbour 2.24), because each is under PIPE_MIN_UNITS = 5. That is the game's new-line rule; the label could say "under 5 units (new-line rule)".
- **Player state:** by the end of 1836 Yorsevholm's treasury is £0.00 and bank confidence is 49 → 6.0% bank rate. This is the budget deficit already reported (warm-up Q7).
- **Owner model questions (nothing picked):**
  - Q1-Q8 from WARMUP-REPORT.md and Q9 from the screens round (unclaimed pseudo-nation's budget) still stand.
  - **New Q10:** `shortageCut` (P3 R4: return × (1 − 0.5 × signal)) halves a *negative* return too, so scarce materials make a losing type look less bad (farm −32% shows as −16%). Decisions do not change, because a negative return never passes the hurdle, but the Investment table and AI ranking show it. Options:
    - (a) apply the cut only to positive returns;
    - (b) for negative returns multiply by (1 + 0.5 × signal);
    - (c) keep.
    Recommend (a).

## Files changed in this pass

- `core/households.js`, `core/people.js`
- `worker/snapshot.js`, `worker/explain/people.js`, `worker/explain/trade.js`
- `ui/screens/topbar.js`, `ui/screens/state.js`, `ui/screens/building.js`, `ui/kit/reasons.js`
- `scenarios/p2_gap.json`, `scenarios/p7b-ai_tax_orders.json`
- `harness/scenarios/p1_ration_{market,mixed,traditional}.json`, `harness/golden/*.json` (9)
- CRLF restored in the 6 files listed under fix 7.
