// State stores (crown and army stores, markets.md s.2): standing weekly buy orders by a nation's treasury.
// Phase 1 posts them only when a command (or a scenario act) sets one; Phase 5 adds the budget and Mixed economy's
// guaranteed supply. Bought units go into stocks.store (owned by the treasury) and spoil like any stock.
// The treasury bids above everyone (Market / Mixed rationing serves it first) and may go below 0 in Phase 1
// (no taxes or credit yet): alert 'treasury-overdrawn' once a month per nation, like the owners' covers.

import { HOLDER } from './money.js';
import { CLS } from './market/rationing.js';

/** Treasury bid per unit in the order book (CONTRACTS.md s.7: the treasury bids high). */
export const STORE_BID = 1e300;

/**
 * postBuys(ctx, book, s, g): one TREASURY buy entry per standing order for (state s, good g), in the order
 * the orders were set (world.nations.storeOrders: [{ nation, state, good, qtyWeek }], ids).
 */
export function postBuys(ctx, book, s, g) {
  const orders = ctx.world.nations.storeOrders;
  if (!orders || !orders.length) return;
  const { tables } = ctx;
  const sid = tables.states.rows[s].id, gid = tables.goods.rows[g].id;
  for (const o of orders) {
    if (o.state !== sid || o.good !== gid) continue;
    const n = tables.nations.index.get(o.nation);
    if (n === undefined) continue;
    book.addBuy({ type: HOLDER.TREASURY, id: n, qty: o.qtyWeek, bid: STORE_BID, cls: CLS.STORE });
  }
}

/** monthEnd(ctx): alert 'treasury-overdrawn' for each nation whose treasury is below 0 at month end. */
export function monthEnd(ctx) {
  if (!ctx.date?.monthEnd) return;
  const t = ctx.world.nations.treasury;
  for (let n = 0; n < t.length; n++) {
    if (t[n] < 0) ctx.alert({ kind: 'treasury-overdrawn', nation: ctx.tables.nations.rows[n].id, amount: t[n] });
  }
}
