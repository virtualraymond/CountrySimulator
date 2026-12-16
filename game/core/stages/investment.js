// Stage 7, investment and construction (weekly). The order of calls is part of the Phase 3 contract
// (core/finance/CONTRACTS.md s.2): profits recorded -> sites progress -> month-end plan -> pipeline ("being built").
// Site material buys are posted inside clearing (investment.postSiteBuys, 2.iv(c)). Returns at once until finance is on.

import * as investment from '../finance/investment.js';

export function runInvestmentStage(ctx) {
  if (!ctx.world.fin) return;
  investment.recordProfits(ctx);                     // 1. (state, type) profit month cells and rings
  investment.progress(ctx);                          // 2. sites: top-ups, draws, crews, materials, finish / abandon
  if (ctx.date.monthEnd) investment.plan(ctx);       // 3. owners' pools rank and start projects
  investment.updatePipeline(ctx);                    // 4. being built per state x good
  if (ctx.date.monthEnd && ctx.date.month === 11) investment.compactSites(ctx);
}
