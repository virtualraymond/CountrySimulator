// Stage 1, production (weekly). The order of calls is part of the Phase 1 contract (core/market/CONTRACTS.md s.2).
// Output is NOT made here: it is realised inside clearing (production.postSells), so inputs cleared earlier in
// the same week limit it ("inputs before outputs"). This stage plans the run rates. Wages and idle decay moved to
// stage 2, labour (specs/P4-labour.md s.3): hiring cuts the run by staff fill before wages are paid and capacity wears.

import * as production from '../production.js';
import * as services from '../services.js';
import { harvestWeek } from '../events/harvest.js';

export function runProduction(ctx) {
  if (ctx.world.week === 0) services.initBases(ctx.world, ctx.tables); // null-base services (priced from wages)
  harvestWeek(ctx);            // 0. P8 events (Q7): April harvest draw (mods.output), August reveal
  production.beginWeek(ctx);   // 1. reset building accounts, scratch.carting
  production.plan(ctx);        // 2. run rate per building (glut cut; plots run 1); reasons
}
