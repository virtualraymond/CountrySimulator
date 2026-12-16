// Stage 2, labour (weekly; specs/P10-employment.md s.4, INDEX s.2). Order: (a) month start wageMonth = wage (servants'
// sticky floor); owners' draw; (b) needs; (c) one decision per building (wage, lay-off, hiring request); (d)
// separations (idle, excess, lay-offs, quits to a plot); (e) matching (stocks, requests incl. poaching and plot
// rehiring, crews, servants, allocation); (f) the jobless left go to rural family plots, then the group sums; (g) wage
// payments (buildings, then servants); (h) idle decay (P1 rule extended by the upkeep fill); (i) derived state wages
// and the servants' wage step. initShape (= initPeople, core/labour/init.js): createWorld after initTrade.

import * as market from '../labour/market.js';
import { ownersDraw } from '../households.js';
import { decay } from '../production.js';
import { initPeople } from '../labour/init.js';

export const COMMANDS = {};

/** runLabour(ctx): stage 2. */
export function runLabour(ctx) {
  if (ctx.date.weekOfMonth === 0) market.monthStart(ctx);   // (a)
  ownersDraw(ctx);
  market.needs(ctx);                                        // (b)
  market.decide(ctx);                                       // (c)
  market.separate(ctx);                                     // (d)
  market.match(ctx);                                        // (e)
  market.plotsStep(ctx);                                    // (f)
  market.settleGroups(ctx);
  market.payWages(ctx);                                     // (g)
  decay(ctx);                                               // (h)
  market.derive(ctx);                                       // (i)
}

/** initShape(world, tables) = initPeople (P4-labour s.9, P10 s.5.8). */
export function initShape(world, tables) { initPeople(world, tables); }
