// Stage 5, households (weekly). Household orders are posted inside clearing (buy orders in each state's book,
// markets.md s.1.1); this stage closes the week for households (specs/P4-labour.md s.3, INDEX s.2):
// afterMarket (fills, level, realSpend, avail; month end mix and owners' surplus) -> recordWeek (value added, wage
// bill; month end EMA roll) -> popWeekly (P4-population) -> planServants (servants wanted next week).

import { afterMarket, planServants } from '../households.js';
import { recordWeek, monthEnd as labourMonthEnd } from '../labour/market.js';
import { popWeekly } from './population.js';

export function runHouseholds(ctx) {
  afterMarket(ctx);                                // P4-labour s.5
  recordWeek(ctx);                                 // P4-labour s.4.4
  if (ctx.date.monthEnd) labourMonthEnd(ctx);
  popWeekly(ctx);                                  // P4-population weekly step
  planServants(ctx);                               // P4-labour s.8
}
