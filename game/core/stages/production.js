// Stage 1, production (weekly). The order of calls is part of the Phase 1 contract (core/market/CONTRACTS.md s.2).
// Output is NOT made here: it is realised inside clearing (production.postSells), so inputs cleared earlier in
// the same week limit it ("inputs before outputs"). This stage plans, pays wages and upkeep staff, and decays idle capacity.

import * as production from '../production.js';
import * as services from '../services.js';

export function runProduction(ctx) {
  if (ctx.world.week === 0) services.initBases(ctx.world, ctx.tables); // null-base services (priced from wages)
  production.beginWeek(ctx);   // 1. reset building accounts, scratch.carting
  production.plan(ctx);        // 2. run rate per building (glut cut); reasons
  production.payWages(ctx);    // 3. production staff + upkeep staff wages: building -> households (fixed wages)
  production.decay(ctx);       // 4. idle capacity decays (0.4% a month; works 0.25%)
}
