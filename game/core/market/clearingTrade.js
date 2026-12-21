import { HOLDER } from '../money.js';
import { Book, collectGood, clearUniform } from './clearing.js';
import * as traders from '../trade/traders.js';

// Offer quantities are price-qualified opening lots, before seller scaling.
export function protectOpeningLots(book, opening, available, eligible) {
  let sold = 0, bought = 0, exports = 0, used = 0;
  for (let i = 0; i < book.nBuy; i++) {
    bought += book.bGot[i];
    if (book.bType[i] === HOLDER.TRADER) exports += book.bGot[i];
  }
  for (let j = 0; j < book.nSell; j++) {
    sold += book.sGot[j];
    if (j < opening) used += eligible ? Math.min(eligible[j], book.sGot[j]) : book.sGot[j];
  }
  if (!(bought > 0)) return 0;
  const required = exports * (sold / bought);
  if ((eligible || opening < book.nSell) && required > used) {
    const assigned = Math.min(available, required), ratio = assigned / required;
    const local = Math.max(0, sold - required), imported = sold - used;
    bought = sold = book.shelfLeft = 0;
    for (let i = 0; i < book.nBuy; i++) {
      if (book.bType[i] === HOLDER.TRADER) book.bGot[i] *= ratio;
      bought += book.bGot[i];
    }
    for (let j = 0; j < book.nSell; j++) {
      if (eligible) {
        const prior = eligible[j] ?? 0, incoming = Math.max(0, book.sGot[j] - prior);
        book.sGot[j] = (available > 0 ? prior * assigned / available : 0) +
          (imported > 0 ? incoming * local / imported : 0);
      } else book.sGot[j] *= j < opening ? (used > 0 ? assigned / used : 0) : (imported > 0 ? local / imported : 0);
      sold += book.sGot[j];
      book.shelfLeft += book.sQty[j] - book.sGot[j];
    }
    book.rationed += exports * (1 - ratio);
    book.soldTotal = sold;
  }
  return bought > 0 ? sold / bought : 0;
}

// Paid waiting stock is independent of today's source auction.
const paid = r => r.src < 0 ? 0 : Math.max(0, (r.waiting ?? 0) - (r.unpaid ?? 0));

export function dependencies(cells, routes, bids, sequence, width) {
  const done = new Set(), path = new Map(), edges = [], order = [];
  function visit(i) {
    if (done.has(i)) return;
    path.set(i, edges.length);
    for (const k of cells[i].incoming) {
      if (!(bids[k] > 0)) continue;
      const r = routes[k], src = r.src * width + r.good;
      if (path.has(src)) {
        const cycle = edges.slice(path.get(src)).concat(k).filter(j => !(routes[j].guaranteed >= 0));
        if (!cycle.length) throw new Error('Dependent guaranteed freight cycle');
        cycle.sort((a, b) => routes[a].margin - routes[b].margin || (routes[a].key < routes[b].key ? -1 : 1));
        bids[cycle[0]] = 0;
        return true;
      }
      edges.push(k);
      if (visit(src)) return true;
      edges.pop();
    }
    path.delete(i);
    done.add(i);
    order.push(i);
  }
  while (sequence.some(visit)) {
    done.clear(); path.clear(); edges.length = order.length = 0;
  }
  return order;
}

export function calculate(ctx, cell, bids, confirmed, budget, index) {
  const { input: a, options, incoming } = cell;
  const b = cell.result ??= new Book(1);
  b.reset(a.state, a.item, false);
  b.cover = a.cover;
  const lots = new Map();
  for (const k of incoming) {
    if (!(confirmed[k] > 0)) continue;
    const n = ctx.world.trade.routes[k].nation;
    lots.set(n, (lots.get(n) ?? 0) + confirmed[k]);
  }
  const mixed = lots.size > 0;
  for (let j = 0; j < a.nSell; j++) {
    const n = a.sId[j], trader = a.sType[j] === HOLDER.TRADER;
    const extra = trader ? lots.get(n) ?? 0 : 0;
    b.addSellAt(a.sType[j], n, a.sQty[j] + extra, a.sTag[j], a.sF[j], a.sA[j], a.sT[j], a.sO[j]);
    if (trader) lots.delete(n);
  }
  for (const n of [...lots.keys()].sort((x, y) => x - y)) {
    const {nStates,nGoods} = ctx.world.dims;
    const sales = ctx.world.trade.soldAvg?.[n * nStates * nGoods + index];
    b.addSellAt(HOLDER.TRADER, n, lots.get(n), -3, Math.max(0, sales ?? 0));
  }
  for (let i = 0; i < a.nBuy; i++) {
    const type = a.bType[i], id = a.bId[i];
    let q = a.bQty[i], bid = a.bBid[i];
    if (type === HOLDER.TRADER) q = Math.min(q, bids[a.bTag[i]]);
    if (type === HOLDER.HOUSEHOLDS) {
      q = Math.min(q, budget[id] / ctx.world.markets.pe[index]);
      if (!(q > 0)) continue;
      bid = budget[id] / q;
    }
    b.addBuyAt(type, id, q, bid, a.bCls[i], a.bProf[i], a.bBuild[i], a.bTag[i],
      type === HOLDER.TRADER || type === HOLDER.HOUSEHOLDS ? q : a.bUse[i]);
  }
  cell.reasons = [];
  let offered = 0;
  const eligible = mixed ? new Float64Array(a.nSell) : null;
  const observe = { offers() {
    for (let j = 0; j < a.nSell; j++) {
      const q = Math.max(0,b.sGot[j] - (b.sQty[j] - a.sQty[j]));
      if (eligible) eligible[j] = q;
      offered += q;
    }
  } };
  clearUniform({ ...ctx, observe, reason: record => cell.reasons.push(record) }, b, mixed ? {...options, opening:a} : options);
  const scale = protectOpeningLots(b, a.nSell, offered, eligible);
  for (let j = 0; j < a.nSell; j++) offered -= eligible ? Math.min(eligible[j],b.sGot[j]) : b.sGot[j];
  cell.residual = Math.max(0, offered);
  for (let i = 0; i < b.nBuy; i++) if (b.bType[i] === HOLDER.TRADER && b.bGot[i] > 0) {
    if (!(b.pStar <= b.bBid[i])) throw new Error('Source award exceeds bid');
    confirmed[b.bTag[i]] += b.bGot[i] * scale;
  }
}

export function planGoods(ctx, order) {
  const { world, scratch } = ctx;
  if (!scratch.bookings) return null;
  const routes = world.trade.routes, { nGoods: width, nStates } = world.dims;
  const active = routes.map((_, i) => i).filter(i => routes[i].order > 0 || paid(routes[i]) > 0);
  if (!active.length) return null;
  active.sort((i, j) => routes[i].key < routes[j].key ? -1 : 1);
  const connected = new Set();
  for (const k of active) {
    const r = routes[k];
    if (r.src >= 0) connected.add(r.src);
    if (r.dst >= 0) connected.add(r.dst);
  }
  const cells = new Array(nStates * width), sequence = [];
  const commitments = new Float64Array(world.sites?.length ?? 0);
  for (const g of order) for (let s = 0; s < nStates; s++) if (connected.has(s)) {
    const input = new Book(1), i = s * width + g;
    const options = collectGood(ctx, input, s, g, commitments);
    cells[i] = { input, options, incoming: [], outgoing: [], budgets: [] };
    sequence.push(i);
  }
  for (const k of active) {
    const r = routes[k];
    if (r.src >= 0) cells[r.src * width + r.good].outgoing.push(k);
    if (r.dst >= 0) cells[r.dst * width + r.good].incoming.push(k);
  }
  const residual = new Float64Array(cells.length);
  function preview(previous) {
    const bids = new Float64Array(routes.length), confirmed = new Float64Array(routes.length);
    for (const k of active) {
      const q = scratch.bookings.cargo[k], r = routes[k];
      confirmed[k] = r.src < 0 ? q : Math.min(q, paid(r));
      bids[k] = q - confirmed[k];
    }
    const budget = world.households.budget.slice();
    for (const i of dependencies(cells, routes, bids, sequence, width)) {
      const cell = cells[i], a = cell.input;
      let dirty = !previous || cell.outgoing.some(k => previous.bids[k] !== bids[k]) ||
        cell.incoming.some(k => previous.confirmed[k] !== confirmed[k]);
      for (let j = 0; j < a.nBuy; j++) if (a.bType[j] === HOLDER.HOUSEHOLDS) {
        if (cell.budgets[j] !== budget[a.bId[j]]) dirty = true;
        cell.budgets[j] = budget[a.bId[j]];
      }
      if (dirty) calculate(ctx, cell, bids, confirmed, budget, i);
      else for (const k of cell.outgoing) if (bids[k] > 0) confirmed[k] = previous.confirmed[k];
      const b = cell.result;
      for (let j = 0; j < b.nBuy; j++) if (b.bType[j] === HOLDER.HOUSEHOLDS) budget[b.bId[j]] -= b.bGot[j] * b.pStar;
      residual[i] = cell.residual;
    }
    return { bids, confirmed };
  }
  const first = preview(null);
  const caps = Float64Array.from(routes, (r, k) => {
    const q = scratch.bookings.cargo[k], got = first.confirmed[k];
    return q - got > 1e-12 + 1e-9 * q ? got : (r.order ?? 0) + paid(r);
  });
  traders.redistributeFreight(ctx, caps);
  const { confirmed } = preview(first);
  for (const k of active) {
    const q = confirmed[k], limit = scratch.bookings.cargo[k];
    if (!(Number.isFinite(q) && q >= 0 && q <= limit * (1 + 1e-9) + 1e-12)) throw new Error('Invalid freight award');
  }
  scratch.bookings.confirmed = confirmed;
  // Post balances in the same canonical route-table order as NativeDispatch.
  for (let k = 0; k < routes.length; k++)
    if (routes[k].dst >= 0 && confirmed[k] > 0) traders.precreditDelivery(ctx, k, confirmed[k],
      routes[k].src < 0 ? undefined : cells[routes[k].src * width + routes[k].good].result.pStar);
  return { cells, residual };
}
