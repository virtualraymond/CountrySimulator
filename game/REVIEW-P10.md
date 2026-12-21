# Phase 10 final check

> [Historical JavaScript reference](specs/ARCHIVE.md). Check current design and Unity separately.

Scope: the final pass after the Phase 10 tuning work. I ran the gates, played one year of the full Aurelith 1836 start in the browser, and fixed what broke with the smallest change. Nothing is committed. Every edit is marked `P10 final check`.

## Gates (actual output, after the fixes below)

```
node --test                      ℹ tests 339  ℹ pass 339  ℹ fail 0
npm run harness                  9 of 9 RESULT: PASS (skeleton_test5 "6 checks passed, 1 n/a")
node tools/scenario.js <each of scenarios/*.json>   pass 85, fail 1
  p8_start_year  RESULT: FAIL (3 of 7)
    [FAIL] unemployment within start + 3 points  -- false at week 0: 0.490 vs 0.396
    [FAIL] price level within 5% (high)  -- 1.541 vs 1.328 (week 51)
    [FAIL] alerts[bank-failure] == 0  -- 8 vs 0 (week 51)
    [FAIL] capacity closed under 1%  -- 0.555 vs 0.0100 (week 51)
  p6_verdict_year  RESULT: PASS (23 of 23)
```

Before I made any fix the counts were the same: 339/339, 9/9 and 85/86. The same 4 lines failed in p8_start_year, because the 1836 start does not converge (see the tune report).

## Browser run (tools/serve.js on port 8871, built-in browser)

I started a new game on Aurelith 1836 as the Free City of Yorsevholm, Standard difficulty, seed 1, and ran it at top speed.

- **Errors:** none. There were no console messages, and the worker sent no `error` messages over 112 weeks and the later reloads.
- **Pauses:** the game paused itself 6 times in year 1, at weeks 9, 12, 13, 18, 22 and 26. These are the famine and panic card pauses (`ui/screens/cards.js`), which is the intended behaviour. I resumed each time.
- **Ms per game month** (worker tick, `timing.msMonth`, months 1-12):

| run | mean | max | months |
| --- | --- | --- | --- |
| first game in a fresh page (cold JIT, checks on, autosave on) | 154.8 | 356.3 | 356 207 247 160 121 134 94 93 122 78 110 136 |
| second game, same page, checks off | 111.6 | 191.5 | 192 155 153 113 93 111 89 75 102 80 76 100 |
| third game, same page, checks on | 102.9 | 159.5 | 160 120 143 101 86 109 76 78 104 75 79 106 |

  Once the JIT is warm the mean is within 150, down from 307 at the end of Phase 9. The max is still over 150 in the first 1-3 months of every run, and the cold first game also has a mean of 154.8, over budget. **Still open** (see below).
- **Screens:** I opened map, state, building, market, trade (4 tabs), overseas, money (6 tabs), workforce, population, laws, interests, diplomacy, tech tree, verdict, paths, why, log, gazette and saves at week 73. Every screen had data, and none showed NaN, undefined, Infinity or `[object`.
- **Tech tree:** it renders with the 1836s-1888s columns, the P/T/S groups, RP a week (11-15) and the research in progress ("Studying Factory inspection").
- **Tutorial chapter 1:** all 5 steps run. Step 1 is the prices overlay with grain, step 2 hovers the Jorosum grain price, step 3 pins it, step 4 is owed (the build command, so it needs Next), and step 5 follows the Why? breadcrumb. It ends with "Chapter complete" and the learned list.
- **Save and reload:** I saved to slot 1 at week 73, reloaded the page and loaded slot 1. It came back at week 73 with the same treasuries `[-3551,-6761,0,0,-1,0,-3714,-8454,0,-165022]` and ran on to week 112 without errors. A new autosave (Joror, week 13), loaded from a fresh default (test5) page, opened on Aurelith and ran on.
- **Verdict:** at the week-104 scoring the screen read "rank 2 of 9", and the table lists the 9 real nations ranked 1-9.

## Fixes (smallest change each)

1. **The verdict ranked the Unorganised territory** as a nation ("rank 3 of 10", with "Unorganised territory" 8th). P8 s.4.1 says `unclaimed` is `playable: false`. In `core/progress/verdict.js` `score()`, only playable nations are ranked, and an unplayable nation gets rank 0. In `ui/screens/verdict.js`, "of N" counts ranked nations and the table leaves unranked ones out. Test maps have no unplayable nation, so the tests and scenarios are unchanged (p6_verdict_year 23/23).
2. **The alert bar kept the previous game's alerts** after New game, a load or a tutorial in the same page. For example, tutorial chapter 1 (Cascoren, week 0) showed "Free City of Yorsevholm is on a forced budget". In `ui/screens/alerts.js` the feed, dismissals and snoozes now reset when the store gets a new READY. Checked: 7 old alerts before, and only the chapter's own 2 after.
3. **The prices overlay showed "no market" in every state at week 0** (a new game or a tutorial before the first week). Tutorial chapter 1 step 1 asks the player to read exactly that overlay. In `worker/overlays.js`, until any market has cleared, a state with a price counts as a market. After week 0 the old test (supply + demand > 0) applies.
4. **Credit levers opened the wrong tab.** The alert levers "Credit", "Bank rate" and "Crisis cards", and the top-bar dial, ask for money tab `credit`, but the tab's id is `central`, so they opened the last tab used (Debt). `ui/screens/money/index.js` maps `credit` to `central`.
5. **Autosaves did not record their map**, so the slot list showed "🗺?". Loaded from a fresh page, the autosave opened against the default test5 tables and failed with "The tables changed and the finance sections (banks, credit, sites) cannot be moved to the new tables yet." I reproduced this with an old autosave. `worker/host.js` now passes the map folder id from the INIT sources (`mapOf`), and `saves/storage.js` `autosave`/`saveToSlot` store it in the meta. Autosaves written before this fix still have no map.

Files: `core/progress/verdict.js`, `ui/screens/verdict.js`, `ui/screens/alerts.js` (CRLF kept), `ui/screens/money/index.js`, `worker/overlays.js`, `worker/host.js` (CRLF kept), `saves/storage.js`, `REVIEW-P10.md` (new).

## Still open

1. **The 1836 start does not converge.** This is the tune report's main finding: p8_start_year still fails 4 lines, and in-game joblessness is 43-48% from month 1. The owner must decide between plot sizes and the PI test. The trade sector is cash-starved.
2. **Speed:** the warm mean is 103-112 ms a month, but months 1-3 run 143-192 ms warm and 207-356 ms cold. The first cold game has a mean of 154.8. The next step is pruning route candidates in `findRoutes`, before `makeRoute`/`routeCosts` (REVIEW-W2 item 2), or staggering the route search over the first weeks.
3. **The AI runs the unclaimed pseudo-nation.** P8 s.0 says "P7 skips `playable: false`", but `core/ai/index.js` `syncSetup` makes every non-player nation an AI. In the tune report `unclaimed` goes from 0 to -96,466 with 101,669 of spending, and in the browser game its treasury was -165,022 by week 73. I did not change this, because it moves the AI and start numbers. It is a one-line change in `syncSetup` when the owner wants it.
4. **Every nation is in deficit in year 1** with the AI on (the player's too, with nothing done). This comes from the start, not the UI (tune report s.3).
5. **The tutorial worlds were built from older tables.** Chapter 1 loads with the blue alerts "tables changed" and "save filled" (16 fiscal paths filled with new-game values). They work, but `node tools/make-tutorials.js` should be run once the core settles. I did not run it now, because other agents are editing core files.
6. **Smaller items:**
   - The tooltip of Jorosum grain at week 0 still has a "rounding +£0.01" line, although ch1.js says the old rounding line is now shown as real lines.
   - The Knowledge measure prints "9.98 of 100", while the others are whole numbers.
   - Tutorial step 4 (build two farms) is still owed, because no player `build` command exists.
7. Carried from REVIEW-W2 and still open: item 4 (p6_receivership rule) and item 8 (`answer`/`gap` explain entries, routes seeded from `startFlows`, `p8_seed_year`, and the open items from REVIEW-W1).
