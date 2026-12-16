// Stage A of the warm-up (tools/warmup.js; specs/P10-employment.md s.11.3): which game stages run, and the budgets.
// Shared by tools/warmup.js and tools/scenario.js (scenario key init.stageA), so a 1-year scenario can check the
// stage A rules on a test map.
//
// Owner rule 4 (16 Dec 2026): stage A runs the real budgets (fiscal on: taxes and spending, fiscal.weekly at the
// finance stage); banks, firms, investment, population, politics and AI stay off. The works programme stays off: it is
// built by the investment stage, which stage A does not run.
// Owner decision (b) of 16 Dec 2026: nations borrow with bonds by the real bond rules (core/finance/bonds.js weekly
// after fiscal.weekly: a treasury below 0 issues a 10-year deficit bond; coupons, redemption, premium, tax crisis and the
// default test as in the game) instead of running a negative treasury, so 1836 may open with some debt (written by the
// warm-up freeze as startNations debt; bonds.init loads it). Stage A has no banks, so the buyers are the real rule's
// with no bank room: the nation's owners' pool, at most 15% of its cash an issue; an unsold part leaves the treasury
// short, as in the game.

import { STAGES } from '../core/tick.js';
import { initFiscal, fiscalWeekly } from '../core/fiscal/index.js';
import * as bonds from '../core/finance/bonds.js';
import { LINE, N_LINE } from '../core/fiscal/consts.js';

export const STAGE_A = Object.freeze({
  NO_STAGES: Object.freeze(['investment', 'population', 'politics', 'ai']),
  FISCAL_ONLY: 'finance',
});

/**
 * stageAFiscal(world, tables): world.fiscal as in a game (core/fiscal initFiscal: taxes on, spending lines, poor
 * relief; state-owned buildings are the treasury's, their losses booked on their line) and the bond book
 * (bonds.init: nations.debt, revenue and output rings, credit.bonds). The governments follow the budget's own automatic
 * rules (fiscal.auto 1, as P5-budget's rule-run nations: repayment in good years, taxes up in a tax crisis, reschedule
 * on a failed default test); the works programme is off (WORKS line level 0: no works jobs, sites or works bonds).
 */
export function stageAFiscal(world, tables) {
  syncAdults(world);
  bonds.init(world, tables);
  initFiscal(world, tables);
  const F = world.fiscal;
  F.auto.fill(1);
  F.works.fill(0);
  for (let n = 0; n < world.dims.nNations; n++) F.level[n * N_LINE + LINE.WORKS] = 0;
}

/**
 * syncAdults(world): population is off in stage A, so households.adults (P4-population's, created at 0 by createWorld)
 * is never filled; the head tax reads it. Stage A uses core/people.js's stand-in: the adults of s = all heads of s
 * (households.pop[s]), kept in step with the tool's monthly people moves.
 */
export function syncAdults(world) {
  const H = world.households;
  if (H.adults && H.adults.length === H.pop.length) H.adults.set(H.pop);
}

/**
 * stageAStages() -> the stage list of stage A: STAGE_A.NO_STAGES off; the finance stage runs fiscal.weekly then
 * bonds.weekly (the game's order, stages/finance.js 3b and 4) and nothing else (no banks, currencies or firms).
 */
export function stageAStages() {
  const finance = (ctx) => { syncAdults(ctx.world); fiscalWeekly(ctx); bonds.weekly(ctx); };
  return STAGES.map((s) => (s.id === STAGE_A.FISCAL_ONLY ? { ...s, run: finance }
    : STAGE_A.NO_STAGES.includes(s.id) ? { ...s, run() {} } : s));
}
