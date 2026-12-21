# Wave 1 seam review (seam-1)

> [Historical JavaScript reference](specs/ARCHIVE.md). Check current design and Unity separately.

Scope: joining the wave 1 packages (P4-labour, P4-population, P5-budget, P5-politics, P6-research, P6-paths, P7a-ai, P8-map, P9 U0-U13). Every formula was left as its spec says; I changed only the joins and the expectations that assumed a package was not there. Nothing committed. Every edit is marked `seam-1` in a comment or in the scenario's `about`.

## Starting state (live worktree, before any fix)

- The two outside breaks the reports mention (`core/progress/triggers.js:94` and the duplicate `P` in `worker/snapshot.js`) were already fixed by their owners.
- `node --test`: tests 316, pass 314, fail 2:
  - p6-research "points: public RP knee": `10.181 vs 10.1`
  - saves "tables changed": `The save is damaged: flows.pop has the wrong length.`
- Scenarios: 64 of 74 PASS. Failing: building_setup, p2_gap, p3_lolr, p6_early, p6_licence, p6_rp_basic, p6_spread, rationing_market, rationing_mixed, rationing_planned.
- `npm run harness`: every scenario failed its golden trace. p1_ration_market, p1_ration_mixed and p1_ration_planned also failed "grain order". Ledger and determinism passed everywhere.

## Join fixes (code)

1. **Save remap, `saves/envelope.js`.** None of the wave 1 packages added their sections to `SECTION_AXES`, so a save made under one set of tables would not load under new tables. Changes:
   - `flows.pop` (state x column) was being read as state x goods; it is now remapped per state.
   - New general `remapArray`: axes are listed outer first, may repeat (`states x states`), and may include one free block `'*'`. If a block changes size, the new-game values are kept. A section that `createWorld` does not build keeps its saved block size.
   - Axes declared for the new sections `labour`, `pop`, `diplo`, `politics`, `lawFx`, `progress`, `verdict` (year-major) and `ai`, plus per-key exceptions: `households.avail` and `verdict.gp`/`made`/`pmed` follow goods; `diplo.*` is nation x nation; the per-event `events.hold`/`last`/`stage`/`endHold` arrays are kept as saved; `verdict.svcSold` and `ai.cache` restart.
   - The wave 0 behaviour of the old sections is unchanged.
2. **`core/research/research.js` refreshLiteracy** tested `world.pop`, but `createWorld` always builds that shape (with `on = 0` when population is off). As a result `research.lit` was overwritten every month, even with population off. It now tests `world.pop?.on`, as R6 says ("when P4-population runs").
3. **R10, AI crisis cards (P6-paths vs P7).** M03 and M04 opened cards for AI nations, and the AI's replay was then rejected (`card_played`). M03 and M04 now carry `humanOnly`. `fire()` (`core/progress/events.js`) still opens the situation and records the reason, but opens no card for a nation P7 runs (anyone other than `setup.player`, unless a scenario fixes `ai.nations`). `tests/p6-progress.test.js` now expects 1 M04 card, not 2.
4. **`worker/snapshot.js` (U1 field names):**
   - `studying`/`studyLeft` read `R.queue[n]`, but the queue is a flat nN x 4 array; they now read `R.queue[n*4]`.
   - `pJobless` was built from `households.labour`, which is per state; it is now `max(0, labour.supply - households.employed)` per state x profession, the shape Workforce and State expect.
5. **`ui/app.js` (U0):**
   - `ctx.send` now uses `ctx.meId`, so a new game as another nation sends commands as that nation (U13's report).
   - Draws are now scheduled by `requestAnimationFrame` plus a 250 ms timer, whichever fires first, because a background pane never fires rAF (U4-U6's report).

## Expectations changed (each spec's own arithmetic, now with the other packages in)

| file | was | now | why |
| --- | --- | --- | --- |
| `tests/p6-research.test.js` | 10.1 / 8.0 / 30.1 | 10.181 / 8.06 / 30.181 | P4-labour s.9 adds Proprietors (1% of nation pop) in each capital: A has L = 2,727k x 0.30 so public RP is 8.181; B's is 6.06 |
| `p6_rp_basic` | 30.1, 8.0, 1414.7, 65.2, 416 | 30.181, 8.06, 1418.507 (47 wk x 30.181), 69.412 (52 x 30.181 - 1500), 419.12 (52 x 8.06) | same Proprietors; `init.pop false` so the rate stays constant (R6 knob) |
| `p6_early` | 58.1, 2730.7, 271.2 | 58.181, 2734.507, 275.412 | same, + 0.081 a week |
| `p6_spread` | - | `init.pop false` | with population on, `research.lit` is refreshed from people.literacy (R6), so the scenario knob only works with population off |
| `p6_licence` | - | `init.fiscal false` | P5-budget relief and spending empty the 5,000 treasury before the month-end licence |
| `building_setup` | wage 6.923 x cap x 0.5; cloth at the 1.75 ceiling | `labour.wage@3 x fillProd@3 x cap@2 x 0.5`; half-way step to `min(1.75, 1 + 0.75 (D-S)/S)` | wages are now paid by P4 labour (P4-labour s.5) and the Operatives wage fell 1% in month 1; P4 needs give cloth D 161 / S 100, so the price target is 1.458 (60 -> 59.163) |
| `rationing_market`, `_mixed` (+ harness p1_ration_*) | "stores > households" | "households = stores" | P4 households now bid the ceiling like the stores; equal bids share pro rata; `violations == 0` still holds |
| `rationing_planned` (+ harness) | "households > stores" | "elite = households > stores" | P4 Proprietors in t5_b4 count as hh_staple, so they share first place |
| `p3_lolr` | - | `init.pop false`, unrest fixed at 0 in t5_b3/t5_b4 | P5 strikes (outMult) and famine cut the mill, which went bankrupt at weeks 29-51 for reasons outside money.md s.10 |
| `p2_gap` | - | `init.pop false`, `ai.nations []`, unrest 0 in all states | strikes cut the haulage that caps the flow (route.carry), and AI grain bans/guarantees and migration move the gap: it settled at 45-57%, not freight + 3% |

The harness golden traces (all 9 harness scenarios) were re-recorded with `node harness/run.js --all --record` after the joins, because the world now carries the wave 1 sections and economy. Ledger and determinism passed before and after the re-record.

## Final actual output

```
node --test
ℹ tests 316
ℹ pass 316
ℹ fail 0

npm run harness       9 of 9 RESULT: PASS (skeleton_test5: "6 checks passed, 1 n/a", the unemployment band)
node tools/scenario.js <each of scenarios/*.json>    74 of 74 RESULT: PASS, the ledger held in each
p7a-ai_all_ai         no command-rejected alerts any more (the M03/M04 card_played rejection is gone)
```

Browser (`node tools/serve.js 8871`, built-in browser):
- `index.html?map=mid12`, with the ledger checks on: the page booted in the worker and I stepped 14 weeks to "wk 2 Apr 1836". Toasts were only game news (bond issues, new trade routes). There was no ledger-break or error toast, no NaN/undefined text on the page, and no console errors.
- `debug.html`: Step 1 week four times reached week 4 (test5, Web Worker). The worst tick was 13.1 ms against a 40 ms budget; there were no console errors.

## Open (not seam fixes; for the lead or the owners)

- The servant wage runs away (P4-labour report item 8): a spec question, untouched.
- Cottager-owned levels (P4-labour s.6.2) are not built.
- The harness unemployment band is `n/a` on skeleton_test5 because its measure does not read P4's `labour.unemp` yet.
- `verdict.acc` and the other nested accumulator objects are kept as saved when the tables change. `acc.stateP` (state x goods) is stale for the rest of that year if the goods change.
- Scenario names: P4-pop, P5-politics and P7 used `<package>_*`, while INDEX s.4 uses `p4_`/`p5_`/`p7_`. I left them as they are.
- Per the package reports: `investment.buildable` and `gates.bestMethod` (P6-research handover), createWorld calling `initReserves` (P8, wave 2), the snapshot fields still owed to U4-U9, and the `ig-*`/`pf-*`/`g-*` icons.
