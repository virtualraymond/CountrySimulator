// Stage 7, investment and construction (weekly). The order of calls is part of the Phase 3 contract
// (core/finance/CONTRACTS.md s.2): profits recorded -> sites progress -> month-end plan -> pipeline ("being built").
// Site material buys are posted inside clearing (investment.postSiteBuys, 2.iv(c)). The P3 body runs only when
// finance is on; runProgress (P6-paths: feeds, services, paths, verdict, losses, event cards) runs last every week.

import * as investment from '../finance/investment.js';
import { startQueued } from '../fiscal/statebuild.js';
import { runProgress } from './progress.js';
import { fillGovernment } from '../ai/works.js';
import { weeklyInnovation } from '../research/research.js';
import { notePoolIn } from '../ai/gaps.js';

export function runInvestmentStage(ctx) {
  for (const _ of investmentDays(ctx)) { /* synchronous tick */ }
}

export function* investmentDays(ctx) {
  if (ctx.world.fin) {
    investment.recordProfits(ctx);                     // 1. (state, type) profit month cells and rings
    notePoolIn(ctx.world);                             //    owners' pool income for investment (AI construction sector)
    investment.progress(ctx);                          // 2. sites: top-ups, draws, crews, materials, finish / abandon
    // Admit the next orders against remaining work after this week's points land.
    if (ctx.world.fiscal?.queue?.length) {
      for (let n = 0; n < ctx.world.dims.nNations; n++) startQueued(ctx, n);
    }
    if (ctx.date.monthEnd) yield* investment.planDays(ctx);       // 3. owners' pools rank and start projects
    const player = ctx.world.setup?.player;
    if (ctx.world.ai?.autoBuild?.[player]) fillGovernment(ctx, player);
    investment.updatePipeline(ctx);                    // 4. being built per state x good
    if (ctx.date.monthEnd && ctx.date.month === 11) investment.compactSites(ctx);
  }
  if (!ctx.world.fin && ctx.date.monthEnd) { yield 'early investment'; yield 'investment'; }
  runProgress(ctx);
  weeklyInnovation(ctx); // month-end credit stays after the trade book roll
}
