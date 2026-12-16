// Stage 4, clearing (weekly). The order of calls is part of the Phase 1 contract (core/market/CONTRACTS.md s.2).

import { Book, clearingOrder, clearGood } from '../market/clearing.js';
import { spoil } from '../market/stocks.js';
import { clearServices } from '../services.js';
import { setBudgets } from '../households_stub.js';
import { settle } from '../production.js';
import * as stores from '../stores.js';

export function runClearing(ctx) {
  const { world, tables } = ctx;
  const book = (ctx.scratch.book ??= new Book());
  setBudgets(ctx);                                   // 1. households' weekly budgets (after wages)
  const order = clearingOrder(tables);               // 2. goods, inputs before outputs; states in dense order
  for (let o = 0; o < order.length; o++) {
    for (let s = 0; s < world.dims.nStates; s++) clearGood(ctx, book, s, order[o]);
  }
  spoil(ctx);                                        // 3. spoilage of held stock and stores
  clearServices(ctx, book);                          // 4. services (carting demand from this week's sales known)
  settle(ctx);                                       // 5. building accounts: payouts to owners, covers
  stores.monthEnd(ctx);                              // 6. treasury overdrawn alert (month end)
}
