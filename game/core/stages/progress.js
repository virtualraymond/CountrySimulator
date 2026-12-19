// Progress (weekly, last call of stage 7: core/stages/investment.js; P6-paths spec s.2). Runs with finance off too.
// Order:
//   1 feeds.weekly                       copy P4 / P5 / P7 values into progress.feed (stand-ins when absent)
//   2 losses.scanDefaults                new credit.defaults entries: marks, creditors restless, Receivership
//   3 losses.regimeCheck, statesLost     regime falls (feed or HOOKS.onRegimeFall), regime-danger alert, lost states
//   4 public.outputs                     service outputs from public buildings (R11: P5-budget owns run and money)
//   5 losses.commission                  debt commission: 0.5 x tariff revenue redeemed pro rata (R13)
//   6 events.run + paths.weekly          card store (timers, answers, overdue), triggers, situations; fork alert
//                                        (a week in which the game ended fires no cards)
//   7 verdict.accumulate
//   8 week 51: losses.markYear -> paths.yearEnd -> verdict.closeYear (year 1900: final)
//   9 progress.over set and not yet scored: verdict.score(early), freeze
// Hooks registered here (R13, R16): onRegimeFall, mark, startCommission.

import { registerHooks } from '../hooks.js';
import { initProgress as initState } from '../progress/init.js';
import * as feeds from '../progress/feeds.js';
import * as losses from '../progress/losses.js';
import * as publicSvc from '../progress/public.js';
import { adminOf } from '../politics/bureaucracy.js';
import * as events from '../progress/events.js';
import * as paths from '../progress/paths.js';
import * as verdict from '../progress/verdict.js';
import { REGISTRY_IDS } from '../progress/triggers.js';
import { COMMANDS as PROGRESS_COMMANDS } from '../progress/commands.js';

export const COMMANDS = { ...PROGRESS_COMMANDS };

registerHooks({
  onRegimeFall: (ctx, n, how) => losses.onRegimeFall(ctx, n, how),
  mark: (ctx, n, kind) => losses.mark(ctx, n, kind),
  startCommission: (ctx, n, until, creditor) => losses.startCommission(ctx, n, until, creditor),
});

/** initProgress(world, tables): createSim after pop.init (specs/INDEX.md s.2). */
export function initProgress(world, tables) {
  initState(world, tables, REGISTRY_IDS);
  // staffed Government offices counted once now (public.js outputs recounts weekly), so a new game shows its real Bureaucracy
  const adm = world.progress?.svc?.adminCap;
  if (adm) for (let n = 0; n < adm.length; n++) adm[n] = adminOf(world, tables, n);
}

/** runProgress(ctx): s.2 steps 1-9. */
export function runProgress(ctx) {
  const { world, date } = ctx, P = world.progress;
  if (!P) { events.run(ctx, { fire: false }); return; }
  const over0 = P.over;
  feeds.weekly(ctx);                                   // 1
  losses.scanDefaults(ctx);                            // 2
  losses.regimeCheck(ctx);                             // 3
  losses.statesLost(ctx);
  publicSvc.outputs(ctx);                              // 4
  losses.commission(ctx);                              // 5
  const endedNow = !over0 && !!P.over;
  events.run(ctx, { fire: !endedNow });                // 6
  paths.weekly(ctx);
  verdict.accumulate(ctx);                             // 7
  if (date.weekOfYear === 51) {                        // 8
    losses.markYear(ctx);
    paths.yearEnd(ctx);
    verdict.closeYear(ctx);
  }
  if (P.over && !P.scored) {                           // 9
    verdict.score(ctx, { early: true });
    P.scored = 1;
  }
}
