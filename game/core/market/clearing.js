// State market clearing (Phase 1, markets.md s.1). Prices exist only per state x good (and state x service).
// Contract: core/market/CONTRACTS.md. Owner: package A (clearing and stocks).
//
// Per (state, good), in the clearing stage, in this order (clearGood):
//   1. book.reset
//   2. sells:  production.postSells  (realise this week's output into held stock, offer fresh + share of old held)
//   3. buys:   production.postBuys   (inputs, upkeep materials), households.postBuys (household groups),
//              stores.postBuys (treasury standing orders)
//              (Phase 2 traders, Phase 3 building sites and state stores post here too)
//   4. clearBook   (pro rata; rationing.allocate when the price is at the ceiling and buy > sell)
//   5. settleBook  (buyer pays seller at the posted price; goods leave held stock; buyers use them);
//      production.loseUnsold (reference oversupply rule: what a building offered and did not sell is lost)
//   6. recordMarket (supply, demand, fill, hhFill)
//   7. updatePrice (target from this week's buy / sell, half-way, snap to the band edge; band reasons)

import { pay, HOLDER } from '../money.js';
import { at } from '../state.js';
import * as production from '../production.js';
import * as stocks from './stocks.js';
import * as households from '../households.js';
import { HOOKS } from '../hooks.js';
import * as services from '../services.js';
import { allocate } from './rationing.js';
import * as stores from '../stores.js';
import * as traders from '../trade/traders.js';
import * as investment from '../finance/investment.js';
import { holderNation, payAcross, convert, FX_FEE } from '../trade/tariffs.js';

/** Decided price rule constants (markets.md s.1.1). SNAP is an implementation choice (PROVISIONAL). */
export const PRICE = Object.freeze({
  K: 0.75,        // target = base x (1 + K x (buy - sell) / min(buy, sell))
  FLOOR: 0.25,    // x base (freight services: services.floorMult, about 0.7)
  CEIL: 1.75,     // x base
  STEP: 0.5,      // move half-way to the target each week
  SNAP: 0.01,     // within 1% of base of a band edge, the price is set to the edge (so "at the ceiling" is exact)
});

/**
 * targetPrice(base, buy, sell, floorMult = PRICE.FLOOR, ceilMult = PRICE.CEIL, current = base) -> number
 * Both sides zero: no trade, target = base (owner answer of 16 Dec 2026 to the market audit's Q4, reference rule: an
 * empty market drifts half-way back to base each week, nextPrice's step; `current` is no longer read). One side zero:
 * floor (no buyers) or ceiling (no sellers).
 */
export function targetPrice(base, buy, sell, floorMult = PRICE.FLOOR, ceilMult = PRICE.CEIL, current = base) {
  if (buy <= 0 && sell <= 0) return base;
  if (buy <= 0) return base * floorMult;
  if (sell <= 0) return base * ceilMult;
  const t = base * (1 + PRICE.K * (buy - sell) / Math.min(buy, sell));
  return Math.min(base * ceilMult, Math.max(base * floorMult, t));
}

/**
 * nextPrice(price, target, base, floorMult, ceilMult) -> number
 * Half-way step, then snap to the floor / ceiling when within SNAP x base of it.
 */
export function nextPrice(price, target, base, floorMult = PRICE.FLOOR, ceilMult = PRICE.CEIL) {
  let p = price + PRICE.STEP * (target - price);
  const lo = base * floorMult, hi = base * ceilMult;
  if (p >= hi - PRICE.SNAP * base) p = hi;
  else if (p <= lo + PRICE.SNAP * base) p = lo;
  return p;
}

/**
 * Order book for one (state, item) at a time. Structure of arrays, reused across all books in a week
 * (no allocation per book). Not saved. Entries are in posting order; posting order is deterministic
 * (dense building order, then households, then owners), and every allocation rule is order-free
 * except where it says so (equal bids share equally).
 */
export class Book {
  constructor(cap = 64) { this._alloc(cap, cap); this.reset(-1, -1, false); }
  _alloc(nb, ns) {
    const grow = (Old, n, old) => { const a = new Old(n); if (old) a.set(old.subarray(0, Math.min(old.length, n))); return a; };
    this.bType = grow(Int8Array, nb, this.bType);      // HOLDER type of the buyer
    this.bId = grow(Int32Array, nb, this.bId);         // holder id (building index, state, nation)
    this.bQty = grow(Float64Array, nb, this.bQty);     // units ordered
    this.bBid = grow(Float64Array, nb, this.bBid);     // money per unit the buyer would pay (Market / Mixed rationing)
    this.bCls = grow(Int8Array, nb, this.bCls);        // rationing.CLS buyer class (Traditional / Planned)
    this.bProf = grow(Int16Array, nb, this.bProf);     // profession index or -1
    this.bBuild = grow(Int16Array, nb, this.bBuild);   // buildings-table index of the buyer's type or -1 (decrees)
    this.bTag = grow(Int32Array, nb, this.bTag);       // poster's own tag (e.g. recipe input slot; -1 upkeep; -2 carting)
    this.bGot = grow(Float64Array, nb, this.bGot);     // units received (set by clearBook)
    this.sType = grow(Int8Array, ns, this.sType);
    this.sId = grow(Int32Array, ns, this.sId);
    this.sQty = grow(Float64Array, ns, this.sQty);     // units offered
    this.sTag = grow(Int32Array, ns, this.sTag);
    this.sGot = grow(Float64Array, ns, this.sGot);     // units sold (set by clearBook)
  }
  /** reset(state, item, isService): empties the book for a new (state, good) or (state, service). */
  reset(state, item, isService) {
    this.state = state; this.item = item; this.isService = isService;
    this.nBuy = 0; this.nSell = 0; this.buyTotal = 0; this.sellTotal = 0;
  }
  /** addBuy({ type, id, qty, bid, cls, prof = -1, build = -1, tag = -1 }) -> entry index. qty <= 0 is ignored (-1). */
  addBuy({ type, id, qty, bid, cls, prof = -1, build = -1, tag = -1 }) {
    return this.addBuyAt(type, id, qty, bid, cls, prof, build, tag);
  }
  /** addBuyAt(type, id, qty, bid, cls, prof, build, tag): addBuy with plain arguments (P10 speed-cold: the hot posters
   *  make no entry object; every argument given, -1 where addBuy's default applies). */
  addBuyAt(type, id, qty, bid, cls, prof, build, tag) {
    if (!(qty > 0)) return -1;
    if (this.nBuy === this.bQty.length) this._alloc(this.nBuy * 2, this.sQty.length);
    const i = this.nBuy++;
    this.bType[i] = type; this.bId[i] = id; this.bQty[i] = qty; this.bBid[i] = bid; this.bCls[i] = cls;
    this.bProf[i] = prof; this.bBuild[i] = build; this.bTag[i] = tag; this.bGot[i] = 0;
    this.buyTotal += qty;
    return i;
  }
  /** addSell({ type, id, qty, tag = -1 }) -> entry index. qty <= 0 is ignored (-1). */
  addSell({ type, id, qty, tag = -1 }) {
    return this.addSellAt(type, id, qty, tag);
  }
  /** addSellAt(type, id, qty, tag): addSell with plain arguments (P10 speed-cold; tag -1 where addSell's default applies). */
  addSellAt(type, id, qty, tag) {
    if (!(qty > 0)) return -1;
    if (this.nSell === this.sQty.length) this._alloc(this.bQty.length, this.nSell * 2);
    const j = this.nSell++;
    this.sType[j] = type; this.sId[j] = id; this.sQty[j] = qty; this.sTag[j] = tag; this.sGot[j] = 0;
    this.sellTotal += qty;
    return j;
  }
}

/**
 * goodEdges(tables) -> Array<number[]>: for each good, the goods indices used as inputs by any recipe that
 * makes it. Full tables: every row of `methods` (all methods, so the order does not change when a method is
 * switched); test model: buildings rows `output` + `inputsPerUnit`. Upkeep materials are not edges (they are
 * bought at their own good's turn; a shortfall has no effect in Phase 1). Inputs that are not goods (services)
 * are skipped. Edge lists keep table order and drop duplicates.
 */
function goodEdges(tables) {
  const nG = tables.goods.rows.length;
  const idx = tables.goods.index;
  const edges = Array.from({ length: nG }, () => []);
  const add = (outId, inId) => {
    const o = idx.get(outId), i = idx.get(inId);
    if (o === undefined || i === undefined) return;
    if (!edges[o].includes(i)) edges[o].push(i);
  };
  if (tables.methods) {
    for (const m of tables.methods.rows) {
      for (const out of m.outputs ?? []) for (const inp of m.inputs ?? []) add(out.good, inp.good);
    }
  } else if (tables.buildings) {
    for (const b of tables.buildings.rows) {
      if (typeof b.output !== 'string') continue;
      for (const inId of Object.keys(b.inputsPerUnit ?? {})) add(b.output, inId); // ids only: order-free
    }
  }
  for (const e of edges) e.sort((a, b) => a - b); // row order, never object-key order
  return edges;
}

const orderCache = new WeakMap();
/**
 * clearingOrder(tables) -> Int32Array of goods indices, inputs before outputs (cached per tables object).
 * Rule: depth(g) = 0 if no recipe making g has inputs, else 1 + max depth of its inputs; cycles broken by
 * ignoring the back edge met first in a DFS over goods in table row order; ties keep table row order.
 * Goods that are services (services.isServiceGood) are left out: services clear after all goods.
 */
export function clearingOrder(tables) {
  let cached = orderCache.get(tables);
  if (cached) return cached;
  const svc = services.isServiceGood(tables);
  const edges = goodEdges(tables);
  const nG = edges.length;
  const depth = new Int32Array(nG);
  const mark = new Int8Array(nG); // 0 new, 1 on the DFS stack, 2 done
  // Iterative DFS (no recursion limit on long chains). A frame is [good, next edge position].
  for (let root = 0; root < nG; root++) {
    if (mark[root]) continue;
    const stack = [[root, 0]];
    mark[root] = 1;
    while (stack.length) {
      const top = stack[stack.length - 1];
      const [g, k] = top;
      if (k < edges[g].length) {
        top[1] = k + 1;
        const i = edges[g][k];
        if (mark[i] === 0) { mark[i] = 1; stack.push([i, 0]); }
        // mark 1: back edge (a cycle) -> ignored; mark 2: depth already known
      } else {
        let d = 0;
        for (const i of edges[g]) if (mark[i] === 2 && svc[i] === 0) d = Math.max(d, depth[i] + 1);
        depth[g] = d;
        mark[g] = 2;
        stack.pop();
      }
    }
  }
  const out = [];
  for (let g = 0; g < nG; g++) if (!svc[g]) out.push(g);
  out.sort((a, b) => depth[a] - depth[b] || a - b);
  cached = Int32Array.from(out);
  orderCache.set(tables, cached);
  return cached;
}

/**
 * clearBook(ctx, book, { price, base, ceilMult }) -> void; sets book.bGot and book.sGot.
 * - buy <= sell: every buyer gets its order; each seller sells sold = buy x (its offer / sell) (pro rata).
 * - buy > sell, price below the ceiling: every seller sells all; each buyer gets qty x sell / buy.
 * - buy > sell, price at the ceiling (price >= base x ceilMult): rationing.allocate(ctx, book, nation) decides bGot;
 *   sellers then sell sum(bGot) pro rata to offer (= all of it when rationing is exact).
 * Nothing offered (sell = 0): every buyer gets 0 and rationing is not called (nothing to ration, no record).
 */
export function clearBook(ctx, book, { price, base, ceilMult = PRICE.CEIL }) {
  const nB = book.nBuy, nS = book.nSell, buy = book.buyTotal, sell = book.sellTotal;
  const { bQty, bGot, sQty, sGot } = book;
  if (buy <= sell) {
    for (let i = 0; i < nB; i++) bGot[i] = bQty[i];
    const r = sell > 0 ? buy / sell : 0;
    for (let j = 0; j < nS; j++) sGot[j] = Math.min(sQty[j], sQty[j] * r);
    return;
  }
  if (!(sell > 0)) {
    for (let i = 0; i < nB; i++) bGot[i] = 0;
    for (let j = 0; j < nS; j++) sGot[j] = 0;
    return;
  }
  if (price >= base * ceilMult) {
    allocate(ctx, book, ctx.world.states.nation[book.state]);
    ctx.observe?.ration?.(ctx, book, ctx.world.states.nation[book.state]);
    let got = 0;
    for (let i = 0; i < nB; i++) {
      const v = bGot[i];
      if (!(v >= 0) || v > bQty[i] * (1 + 1e-9) + 1e-12) {
        throw new Error(`clearing: rationing gave buyer ${i} ${v} of ${bQty[i]} (state ${book.state}, item ${book.item})`);
      }
      got += v;
    }
    if (got > sell * (1 + 1e-9) + 1e-12) throw new Error(`clearing: rationing gave ${got} but only ${sell} offered`);
    const r = Math.min(1, got / sell);
    for (let j = 0; j < nS; j++) sGot[j] = r === 1 ? sQty[j] : sQty[j] * r;
    return;
  }
  const r = sell / buy;
  for (let i = 0; i < nB; i++) bGot[i] = bQty[i] * r;
  for (let j = 0; j < nS; j++) sGot[j] = sQty[j];
}

/**
 * settleBook(ctx, book, price) -> void
 * For each buy entry with bGot > 0: buyer pays bGot x price, split over sellers in proportion to sGot
 * (money.pay; buyer -> seller). Goods: stocks.takeHeld from each selling building (sGot); for goods books,
 * flows.used += units bought by users (buildings, households, owners), or stocks.addStore for TREASURY buyers.
 * Calls production.noteBuy / production.noteSale / households.noteBuy for the per-holder records.
 * Building arguments `b` of noteBuy / noteSale are indices into world.buildings.
 * Services books move no goods (services.js records sold).
 * Goods conservation: the units leaving sellers (sum sGot) are exactly the units arriving at buyers; buyers'
 * units are scaled by sum sGot / sum bGot (1 up to rounding) so the goods ledger holds to the last bit we can.
 */
export function settleBook(ctx, book, price) {
  const { world, tables } = ctx;
  const nB = book.nBuy, nS = book.nSell;
  const { bType, bId, bQty, bGot, bTag, sType, sId, sGot } = book;
  let sold = 0, bought = 0;
  for (let j = 0; j < nS; j++) sold += sGot[j];
  for (let i = 0; i < nB; i++) bought += bGot[i];
  if (!(sold > 0) || !(bought > 0)) return;
  const s = book.state, g = book.item;
  const sN = world.states.nation[s];

  // Money: buyer -> each seller, pro rata to the seller's sales. Buyer and seller of different nations (a foreign
  // trade sector buying goods or freight here) pay through tariffs.payAcross: the buyer converts, pays the 0.5% fee
  // on top, and the seller receives exactly the local price (Phase 2, CONTRACTS.md s.3).
  for (let i = 0; i < nB; i++) {
    const got = bGot[i];
    if (!(got > 0)) continue;
    let cost = got * price;
    const bN = holderNation(world, bType[i], bId[i]);
    for (let j = 0; j < nS; j++) {
      if (!(sGot[j] > 0)) continue;
      const part = cost * (sGot[j] / sold);
      const qN = holderNation(world, sType[j], sId[j]);
      if (bN === qN) pay(world, bType[i], bId[i], sType[j], sId[j], part);
      // Phase 10 join fix: `part` is in the book state's money. A buyer of the book state's nation (a household
      // buying landed goods from a foreign trade sector) pays exactly the local price and the seller converts it
      // (the fee comes off what it gets); before, the buyer paid convert(part, seller -> buyer) / (1 - fee), which
      // read the local price as the seller's money and could overdraw a group's budget (p8_harvest week 43).
      else if (bN === sN) payAcross(ctx, bType[i], bId[i], sType[j], sId[j], part);
      else payAcross(ctx, bType[i], bId[i], sType[j], sId[j], convert(world, part, sN, bN) / (1 - FX_FEE));
    }
    if (bN !== sN) cost /= 1 - FX_FEE;                     // what the buyer really paid, in the book state's money
    if (bType[i] === HOLDER.BUILDING) production.noteBuy(ctx, bId[i], bTag[i], bQty[i], got, cost);
    else if (bType[i] === HOLDER.HOUSEHOLDS) households.noteBuy(ctx, bId[i], g, bQty[i], got, cost);
    else if (bType[i] === HOLDER.TRADER && book.isService) traders.noteBuy(ctx, bId[i], bTag[i], bQty[i], got, cost, true, s);
  }
  for (let j = 0; j < nS; j++) {
    if (!(sGot[j] > 0)) continue;
    if (sType[j] === HOLDER.BUILDING) production.noteSale(ctx, sId[j], g, book.isService, sGot[j], sGot[j] * (bought / sold) * price);
  }
  if (book.isService) return;

  // Goods: out of the sellers' held stock (buildings, or trade sectors selling landed goods), into use, into the
  // treasury's stores, or (trade sectors buying for a route) kept in the source stock as route.waiting (no `used`).
  for (let j = 0; j < nS; j++) {
    if (!(sGot[j] > 0)) continue;
    if (sType[j] === HOLDER.BUILDING) stocks.takeHeld(world, tables, world.buildings[sId[j]], g, sGot[j]);
    else if (sType[j] === HOLDER.TRADER) traders.takeTraderHeld(world, sId[j], s, g, sGot[j]);
    else throw new Error(`clearing: seller type ${sType[j]} holds no stock`);
  }
  const k = sold / bought;
  const cell = at(world, s, g);
  for (let i = 0; i < nB; i++) {
    if (!(bGot[i] > 0)) continue;
    const units = bGot[i] * k;
    if (bType[i] === HOLDER.TREASURY) stocks.addStore(world, s, g, units);
    else if (bType[i] === HOLDER.SITE) {             // Phase 3: building materials are used on site (no site stock)
      world.flows.used[cell] += units;
      investment.noteSiteBuy(ctx, bId[i], g, units);
    } else if (bType[i] === HOLDER.TRADER) {
      const cost = units * price / (holderNation(world, HOLDER.TRADER, bId[i]) === sN ? 1 : 1 - FX_FEE);
      traders.noteBuy(ctx, bId[i], bTag[i], bQty[i], units, cost, false);
    } else world.flows.used[cell] += units;
  }
}

/**
 * recordMarket(world, book, s, g): markets.supply = sellTotal, demand = buyTotal, fill = bought / buyTotal
 * (1 when nothing was ordered), hhFill = households' got / ordered (1 when households ordered nothing), buyLocal =
 * units ordered by every buyer but the trade sectors (owner rule 2 of 16 Dec 2026: what the state itself wants).
 */
export function recordMarket(world, book, s, g) {
  const i = at(world, s, g);
  let got = 0, hhQ = 0, hhGot = 0, local = 0;
  for (let b = 0; b < book.nBuy; b++) {
    got += book.bGot[b];
    if (book.bType[b] === HOLDER.HOUSEHOLDS) { hhQ += book.bQty[b]; hhGot += book.bGot[b]; }
    if (book.bType[b] !== HOLDER.TRADER) local += book.bQty[b];
  }
  const m = world.markets;
  m.supply[i] = book.sellTotal;
  m.demand[i] = book.buyTotal;
  if (m.buyLocal) m.buyLocal[i] = local;
  m.fill[i] = book.buyTotal > 0 ? Math.min(1, got / book.buyTotal) : 1;
  m.hhFill[i] = hhQ > 0 ? Math.min(1, hhGot / hhQ) : 1;
}

const BAND_ACT = { '-1': 'floor', 0: 'normal', 1: 'ceiling' };

/**
 * bandOf(price, base, floorMult, ceilMult) -> -1 at (or below) the floor, +1 at (or above) the ceiling, else 0.
 * Exact comparisons: nextPrice snaps to the edges.
 */
export function bandOf(price, base, floorMult = PRICE.FLOOR, ceilMult = PRICE.CEIL) {
  if (price >= base * ceilMult) return 1;
  if (price <= base * floorMult) return -1;
  return 0;
}

/**
 * capCeil(base, cap) -> the ceiling multiple under a price cap: min(CEIL, cap ÷ base) (cap Infinity = CEIL).
 * Market audit B10 (16 Dec 2026): a P5 price cap is the market's ceiling while it lasts, for the band (badge and
 * reasons) and for clearBook's rationing by the Economic system law.
 */
export const capCeil = (base, cap) => (cap < base * PRICE.CEIL ? cap / base : PRICE.CEIL);

/**
 * stepPrice(ctx, arrays, i, base, buy, sell, floorMult, target, actorState, cap = Infinity) -> void
 * Shared by goods (updatePrice) and services (services.js may call it with world.services and
 * target { type: 'service', id }). arrays = { price, lastPrice, band }. cap: the P5 price cap (HOOKS.priceCap): the
 * new price is at most cap, and the band reads the capped ceiling (capCeil), so a capped market shows 'ceiling'.
 */
export function stepPrice(ctx, arrays, i, base, buy, sell, floorMult, target, actorState, cap = Infinity) {
  const p = arrays.price[i];
  arrays.lastPrice[i] = p;
  let next = nextPrice(p, targetPrice(base, buy, sell, floorMult, PRICE.CEIL, p), base, floorMult, PRICE.CEIL);
  if (next > cap) next = cap;
  arrays.price[i] = next;
  const band = bandOf(next, base, floorMult, capCeil(base, cap));
  if (band !== arrays.band[i]) {
    arrays.band[i] = band;
    ctx.reason({
      kind: 'price',
      actor: { type: 'state', id: ctx.tables.states.rows[actorState].id },
      act: BAND_ACT[band],
      target,
      amount: next,
      because: buy >= sell
        ? [{ factor: 'buy', value: buy }, { factor: 'sell', value: sell }]
        : [{ factor: 'sell', value: sell }, { factor: 'buy', value: buy }],
    });
  }
}

/**
 * updatePrice(ctx, s, g): lastPrice = price; price = nextPrice(price, targetPrice(base, demand, supply, ...)), at most
 * HOOKS.priceCap(world, s, g) (P5-politics price ceilings; Infinity = none), applied before the band (market audit B10).
 * Sets markets.band (-1 floor, +1 ceiling or at the cap, 0) and emits a reason when the band changes (CONTRACTS.md s.6).
 */
export function updatePrice(ctx, s, g) {
  const { world, tables } = ctx;
  const i = at(world, s, g);
  const row = tables.goods.rows[g];
  const m = world.markets;
  // P8-start s.8.4: the local base (goods base ÷ par0 of the state's nation) for target, clamp and floor
  stepPrice(ctx, m, i, m.base ? m.base[i] : (row.basePrice ?? 1), m.demand[i], m.supply[i], PRICE.FLOOR, { type: 'good', id: row.id }, s,
    HOOKS.priceCap(world, s, g));
}

/** clearGood(ctx, book, s, g): one state x good, steps 1-7 above. The order of calls is fixed here. */
export function clearGood(ctx, book, s, g) {
  const { world } = ctx;
  const i = at(world, s, g);
  book.reset(s, g, false);
  production.postSells(ctx, book, s, g);
  traders.postSells(ctx, book, s, g);          // 2.ii(b) landed goods, offered in full (Phase 2)
  production.postBuys(ctx, book, s, g, false);
  households.postBuys(ctx, book, s, g);
  stores.postBuys(ctx, book, s, g);
  traders.postBuys(ctx, book, s, g);           // 2.iv(b) route orders at their source state (Phase 2)
  if (world.fin) investment.postSiteBuys(ctx, book, s, g); // 2.iv(c) building sites' materials (Phase 3)
  const base = world.markets.base ? world.markets.base[i] : (ctx.tables.goods.rows[g].basePrice ?? 1); // P8 s.8.4 local base
  // market audit B10: under a P5 price cap the cap is the ceiling, so a capped shortage is rationed by the law
  clearBook(ctx, book, { price: world.markets.price[i], base, ceilMult: capCeil(base, HOOKS.priceCap(world, s, g)) });
  settleBook(ctx, book, world.markets.price[i]);
  production.loseUnsold(ctx, book);            // reference oversupply rule: goods offered and not sold are lost
  recordMarket(world, book, s, g);
  updatePrice(ctx, s, g);
}
