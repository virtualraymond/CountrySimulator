// Stage 2, labour (weekly; specs/P4-labour.md s.3, INDEX s.2). Order: (a) month start wageMonth = wage; (b) owners'
// draw; (c) openings; (d) hiring; (e) wage payments (buildings, then servants); (f) idle decay (moved here from the
// production stage, P1 rule extended by the upkeep fill); (g) going wage (weekly step; month end drift after it).
// initShape (= initPeople, core/labour/init.js): createWorld after initTrade.

import * as market from '../labour/market.js';
import { ownersDraw } from '../households.js';
import { decay } from '../production.js';
import { initPeople } from '../labour/init.js';

export const COMMANDS = {};

/** runLabour(ctx): stage 2. */
export function runLabour(ctx) {
  if (ctx.date.weekOfMonth === 0) market.monthStart(ctx);   // (a)
  ownersDraw(ctx);                                          // (b)
  market.openings(ctx);                                     // (c)
  market.hire(ctx);                                         // (d)
  market.payWages(ctx);                                     // (e)
  decay(ctx);                                               // (f)
  market.updateWages(ctx);                                  // (g)
}

/** initShape(world, tables) = initPeople (P4-labour s.9). */
export function initShape(world, tables) { initPeople(world, tables); }
