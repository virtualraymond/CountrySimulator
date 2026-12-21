// Stage 4, clearing (weekly). The order of calls is part of the Phase 1 contract (core/market/CONTRACTS.md s.2).

import { Book, clearingOrder, clearGood } from '../market/clearing.js';
import { planGoods } from '../market/clearingTrade.js';
import { startQueued } from '../fiscal/statebuild.js';
import { bookTransport, clearServices, applyFreightEvidence } from '../services.js';
import { setBudgets } from '../households.js';
import { settle } from '../production.js';
import * as stores from '../stores.js';
import * as traders from '../trade/traders.js';

export function runClearing(ctx) {
  for (const _ of clearingDays(ctx)) { /* synchronous tick */ }
}

export function* clearingDays(ctx) {
  const { world, tables } = ctx;
  // Admit front orders before this week's materials and points are allocated.
  if (world.fin && world.fiscal?.queue?.some(q => q.front)) {
    for (let n = 0; n < world.dims.nNations; n++) startQueued(ctx, n, { frontOnly: true });
  }
  const book = (ctx.scratch.book ??= new Book());
  setBudgets(ctx);                                   // 1. households' weekly budgets (after wages)
  bookTransport(ctx, book);
  const order = clearingOrder(tables);               // 2. goods, inputs before outputs; states in dense order
  ctx.scratch.traderSellers = traders.indexSellers(ctx);
  const plan = planGoods(ctx, order);
  if (!order.length && !ctx.date?.monthEnd) yield 'first markets';
  for (let o = 0; o < order.length; o++) {
    if (!ctx.date?.monthEnd && o === Math.floor(order.length / 2)) yield 'first markets';
    for (let s = 0; s < world.dims.nStates; s++) clearGood(ctx, book, s, order[o], plan?.cells[s * world.dims.nGoods + order[o]]);
  }
  ctx.scratch.traderSellers = null;
  yield 'goods';
  clearServices(ctx, book);                          // 4. services (carting demand from this week's sales known)
  if (plan) {
    traders.diagnoseFreight(ctx, plan.residual);
    applyFreightEvidence(ctx);
  }
  traders.dispatch(ctx);                             // 4b. waiting goods ship by the worst freight fill; lots (Phase 2)
  ctx.scratch.bookings = null;
  ctx.scratch.carrierOffers = null;
  settle(ctx);                                       // 5. building accounts: payouts to owners, covers
  traders.settle(ctx);                               // 5b. trade cash over 8 weeks of purchases to owners (Phase 2)
  stores.monthEnd(ctx);                              // 6. treasury overdrawn alert (month end)
}
