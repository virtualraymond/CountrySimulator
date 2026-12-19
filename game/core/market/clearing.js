// State market clearing (stock-based prices, 18 Dec 2026). Prices exist only per state x good (and state x service).
// Contract: core/market/CONTRACTS.md (the older price rule there is replaced; spec docs/ledger/STOCK-MARKET-BUILD.md s.2).
//
// Every building keeps what it made and did not sell on its own shelf (building.held); its ask for the next unit rises as
// the shelf runs down; buyers take the cheapest units first, so each state x good clears at ONE price p* (the law of one
// price, emergent): the lowest price at which every shelf's offer covers what buyers want, kept inside Victoria 3's price range
// (PRICE.FLOOR to PRICE.CEIL x the local base; 00_defines.txt PRICE_RANGE = 0.75).
// Shortage = every shelf is empty and buyers still want more: rationed by the Economic system law (rationing.allocate).
//
// Per (state, good), in the clearing stage, in this order (clearGood):
//   1. book.reset
//   2. sells:  production.postSells (output goes onto the building's shelf; the whole shelf is posted), traders.postSells
//   3. buys:   production.postBuys (input stocks, public buildings' running goods), households.postBuys, stores, traders, sites
//   4. clearUniform (p*, who buys and sells how much; rationing by law when every shelf is empty)
//   5. settleBook  (money and goods at p*; inputs go into the buyer's input stock)
//   6. recordMarket, updatePrice (price = p*, expected price moves half way to it, band)

import { pay, HOLDER } from '../money.js';
import { at } from '../state.js';
import { pow } from '../dmath.js';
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

import { CEILING } from './shortage.js';

// ---- parameters (docs/ledger/STOCK-MARKET-BUILD.md s.3) ----

/** Look-ahead Td (weeks): a seller prices from where its shelf will be in Td weeks at the current pace. 0 = off (the
 *  prototype made it worse: a two-week flicker and fewer cases settling); the code path is here to be switched on. */
export const LOOKAHEAD_WEEKS = 0;
/** Slow normal price: a seller's normal price (anchor) drifts toward the market price by this share a week. 0 = off
 *  (the prototype settled in fewer cases with it); every seller's anchor then stays at the state's local base. */
export const NORMAL_PRICE_DRIFT = 0;
/** Smoothing of a seller's weekly shelf change (the trend the look-ahead reads). */
export const TREND_SMOOTH = 0.3;
/** Weeks of the average a seller's normal output (and a market's normal sales) is measured over. */
export const OUTPUT_WINDOW = 13;
/** Expected price: pe += PE_SPEED x (p* - pe) each week. Every decision reads pe. */
export const PE_SPEED = 0.5;
/** Price flexibility: a shelf at half its normal cover asks 2^(1/ETA) x the normal price. */
export const ETA = 4;
/** The ask formula reads a shelf of at least SHELF_RATIO.MIN times the normal cover (the top ask). A fuller shelf always asks less,
 *  down to the range's floor: no upper clamp (Raymond, 18 Dec 2026, markets-trade.md). */
export const SHELF_RATIO = Object.freeze({ MIN: 0.05 });
/** Normal cover c* (weeks of normal sales a shelf holds): services and never-stored goods 0.2 (base price at 80% use); Fast spoilage 2;
 *  grain 13; everything else 6. A goods row can set `cover` (and `eta`). */
export const SERVICE_COVER = 0.2;   // review 18 Dec 2026: at 0.5 a carrier offered only half its capacity at base (haulage sat at 1.6x)
export const COVER = Object.freeze({ default: 6, fast: 2, grain: 13 });
/** Bisection steps on log p. */
const BISECT = 60;

/** Victoria 3's price range (common/defines/00_defines.txt PRICE_RANGE = 0.75): every state price and every ask lies between
 *  base x (1 - 0.75) and base x (1 + 0.75). Over the ceiling the wants beyond the offers are rationed; at the floor sellers keep
 *  the unsold stock on the shelf. A service's own floor (carrier running cost) applies when higher. */
export const PRICE = Object.freeze({ FLOOR: 0.25, CEIL: CEILING });

const coverCache = new WeakMap();
/** coverOf(tables) -> Float64Array(nGoods): normal cover c* in weeks per good (cached per tables object); coverOf(tables, g) -> one good's. */
export function coverOf(tables, g) {
  let c = coverCache.get(tables);
  if (c) return g === undefined ? c : c[g];
  c = Float64Array.from(tables.goods.rows, (row) => {
    if (typeof row.cover === 'number' && row.cover > 0) return row.cover;
    if (row.spoil === 'Never stored') return SERVICE_COVER;
    if (COVER[row.id] !== undefined && row.id !== 'default' && row.id !== 'fast') return COVER[row.id];
    if (row.spoil === 'Fast' || (typeof row.spoilWeek === 'number' && row.spoilWeek >= 0.03)) return COVER.fast;
    return COVER.default;
  });
  coverCache.set(tables, c);
  return g === undefined ? c : c[g];
}
const etaCache = new WeakMap();
/** etaOf(tables) -> Float64Array(nGoods): price flexibility per good (default ETA); etaOf(tables, g) -> one good's. */
export function etaOf(tables, g) {
  let e = etaCache.get(tables);
  if (e) return g === undefined ? e : e[g];
  e = Float64Array.from(tables.goods.rows, (row) => (typeof row.eta === 'number' && row.eta > 0 ? row.eta : ETA));
  etaCache.set(tables, e);
  return g === undefined ? e : e[g];
}

/**
 * shelfPrice(a, eta, shelf, F, cover) -> the ask for the next unit of a seller with `shelf` units left, normal output F a
 * week and normal cover `cover`: a x (shelf / (F x cover))^(-1/eta), the ratio at least SHELF_RATIO.MIN and the ask in
 * [PRICE.FLOOR, PRICE.CEIL] x a. Also a
 * trader's estimate of a market's price from its total shelf and normal sales.
 */
export function shelfPrice(a, eta, shelf, F, cover) {
  const norm = F * cover;
  const r = norm > 0 ? Math.max(SHELF_RATIO.MIN, shelf / norm) : (shelf > 0 ? Infinity : SHELF_RATIO.MIN);
  return Math.min(a * PRICE.CEIL, Math.max(a * PRICE.FLOOR, a * pow(r, -1 / eta)));
}

/**
 * Order book for one (state, item) at a time. Structure of arrays, reused across all books in a week
 * (no allocation per book). Not saved. Entries are in posting order; posting order is deterministic
 * (dense building order, then households, then owners), and every allocation rule is order-free
 * except where it says so (equal bids share equally).
 * A sell entry is a SHELF: sQty = the units on it, sF = the seller's normal weekly output (-1 = not known: the shelf is
 * taken as its normal cover), sA = its normal price (0 = the state's local base), sT = its shelf trend (weeks of output).
 */
export class Book {
  constructor(cap = 64) { this._alloc(cap, cap); this.reset(-1, -1, false); }
  _alloc(nb, ns) {
    const grow = (Old, n, old) => { const a = new Old(n); if (old) a.set(old.subarray(0, Math.min(old.length, n))); return a; };
    this.bType = grow(Int8Array, nb, this.bType);      // HOLDER type of the buyer
    this.bId = grow(Int32Array, nb, this.bId);         // holder id (building index, state, nation)
    this.bQty = grow(Float64Array, nb, this.bQty);     // units ordered
    this.bBid = grow(Float64Array, nb, this.bBid);     // money per unit the buyer would pay (households: budget / units)
    this.bCls = grow(Int8Array, nb, this.bCls);        // rationing.CLS buyer class (Traditional / Planned)
    this.bProf = grow(Int16Array, nb, this.bProf);     // profession index or -1
    this.bBuild = grow(Int16Array, nb, this.bBuild);   // buildings-table index of the buyer's type or -1 (decrees)
    this.bTag = grow(Int32Array, nb, this.bTag);       // poster's own tag (e.g. recipe input slot; -1 running goods; -2 carting)
    this.bGot = grow(Float64Array, nb, this.bGot);     // units received (set by clearing)
    this.sType = grow(Int8Array, ns, this.sType);
    this.sId = grow(Int32Array, ns, this.sId);
    this.sQty = grow(Float64Array, ns, this.sQty);     // units on the shelf
    this.sTag = grow(Int32Array, ns, this.sTag);
    this.sGot = grow(Float64Array, ns, this.sGot);     // units sold (set by clearing)
    this.sF = grow(Float64Array, ns, this.sF);         // normal weekly SALES the ask reads (-1 = unknown)
    this.sO = grow(Float64Array, ns, this.sO);         // normal weekly output (sell orders; -1 = as sF)
    this.sA = grow(Float64Array, ns, this.sA);         // normal price (0 = the local base)
    this.sT = grow(Float64Array, ns, this.sT);         // shelf trend, weeks of output (look-ahead)
  }
  /** reset(state, item, isService): empties the book for a new (state, good) or (state, service). */
  reset(state, item, isService) {
    this.state = state; this.item = item; this.isService = isService;
    this.nBuy = 0; this.nSell = 0; this.buyTotal = 0; this.sellTotal = 0;
    this.pStar = 0; this.rationed = 0; this.soldTotal = 0; this.shelfLeft = 0; this.normalTotal = 0;
    this.offerAtP = undefined;   // set only by clearUniform; a pro-rata book (construction points) reports sellTotal, never the last book's offer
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
  /** addSell({ type, id, qty, tag = -1, F = -1, a = 0, trend = 0 }) -> entry index. qty <= 0 is ignored (-1). */
  addSell({ type, id, qty, tag = -1, F = -1, a = 0, trend = 0 }) {
    return this.addSellAt(type, id, qty, tag, F, a, trend);
  }
  /** addSellAt(type, id, qty, tag, F, a, trend, out): addSell with plain arguments (qty = the shelf; F = its normal weekly
   *  sales, which its ask reads; out = its normal weekly output, its sell orders, default F; F, a, trend, out optional). */
  addSellAt(type, id, qty, tag, F = -1, a = 0, trend = 0, out = F) {
    if (!(qty > 0)) return -1;
    if (this.nSell === this.sQty.length) this._alloc(this.bQty.length, this.nSell * 2);
    const j = this.nSell++;
    this.sType[j] = type; this.sId[j] = id; this.sQty[j] = qty; this.sTag[j] = tag; this.sGot[j] = 0;
    this.sF[j] = F; this.sA[j] = a; this.sT[j] = trend; this.sO[j] = out;
    this.sellTotal += qty;
    return j;
  }
}

/**
 * goodEdges(tables) -> Array<number[]>: for each good, the goods indices used as inputs by any recipe that
 * makes it. Full tables: every row of `methods` (all methods, so the order does not change when a method is
 * switched); test model: buildings rows `output` + `inputsPerUnit`. Running goods are not edges (they are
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
 * clearUniform(ctx, book, { base, cap = Infinity, floor = 0, cover, eta }) -> p*; sets book.bGot and book.sGot.
 * Seller j (a shelf of H = sQty units, normal output F = sF, normal price a = sA or base) sells at price p
 *   offer_j(p) = H                                   if p >= a x min(CEIL, SHELF_RATIO.MIN^(-1/eta))
 *              = max(0, H - keep_j(p))               otherwise,   keep_j(p) = F x (cover x (p/a)^(-eta) - Td x trend)
 * (the shelf it wants to keep at that price: its ask for the next unit is the inverse). A buyer wants its whole order when p
 * is at or under its bid, nothing above; households spend a budget: min(qty, qty x bid / p). p* = the lowest p at which
 * the offers cover the wants (60 bisection steps on log p), at least the lowest ask on the shelves and at least `floor`;
 * when that price lies just above a buyer's bid (its whole order drops out there), p* is that bid and the buyers are rationed;
 * at most `cap` (a P5 price cap). Every trade is at p*; sellers sell in proportion to their offers at p*. If every shelf is
 * empty and buyers still want more (or a cap binds and wants exceed offers), p* is the top ask (or the cap) and the buyers
 * are rationed by the Economic system law; book.rationed = the units wanted and not given.
 * No sellers and no buyers: the base price, as Victoria 3 (its price moves only with the gap between buy and sell orders).
 * Also records book.soldTotal, book.shelfLeft (shelves after the sale) and book.normalTotal (their normal weekly output).
 */
export function clearUniform(ctx, book, { base, cap = Infinity, floor = 0, cover, eta }) {
  const nB = book.nBuy, nS = book.nSell;
  // Victoria 3's price range: p* lies in [FLOOR, CEIL] x base (a service's own higher floor and a law's lower cap still apply)
  floor = Math.max(floor, base * PRICE.FLOOR); cap = Math.min(cap, base * PRICE.CEIL);
  const { bType, bQty, bBid, bGot, sQty, sGot, sF, sA, sT, sO } = book;
  const inv = -1 / eta, td = LOOKAHEAD_WEEKS, tmin = Math.min(PRICE.CEIL, pow(SHELF_RATIO.MIN, inv));   // the top ask, in normal prices: the range's ceiling
  let total = 0, normal = 0;
  for (let j = 0; j < nS; j++) { total += sQty[j]; }
  // per-seller constants: normal price, normal output, the price above which the whole shelf is offered
  let aMin = Infinity, top = 0, lowAsk = Infinity;
  if (!book._A || book._A.length < nS) { book._A = new Float64Array(Math.max(nS, 16) * 2); book._Fj = new Float64Array(book._A.length); }
  const A = book._A, Fj = book._Fj;
  for (let j = 0; j < nS; j++) {
    const a = sA[j] > 0 ? sA[j] : base;
    const F = sF[j] >= 0 ? sF[j] : sQty[j] / cover;
    A[j] = a; Fj[j] = F; normal += sO[j] >= 0 ? sO[j] : F;   // sell orders: normal output, not sales (a new good must not read 0)
    if (a < aMin) aMin = a;
    const t = a * tmin;
    if (t > top) top = t;
    if (sQty[j] > 0) { const ask = shelfPrice(a, eta, sQty[j], F, cover); if (ask < lowAsk) lowAsk = ask; }
  }
  book.normalTotal = normal;
  const offer = (j, p) => {
    const H = sQty[j];
    if (!(H > 0)) return 0;
    if (p >= A[j] * tmin) return H;
    const keep = Fj[j] * (cover * pow(p / A[j], -eta) - td * sT[j]);
    return keep > 0 ? Math.max(0, H - keep) : H;
  };
  const want = (i, p) => {
    const q = bQty[i], b = bBid[i];
    if (bType[i] === HOLDER.HOUSEHOLDS) return p <= b ? q : q * b / p;
    return p <= b ? q : 0;
  };
  // speed (19 Dec 2026): most shelves share a normal price (the local base), so (p / a)^(-eta) is worked out once per
  // run of equal a, not once per shelf; the same numbers as offer(j, p)
  const supply = (p) => {
    let t = 0, lastA = NaN, lastPow = 0;
    for (let j = 0; j < nS; j++) {
      const H = sQty[j];
      if (!(H > 0)) continue;
      const aj = A[j];
      if (p >= aj * tmin) { t += H; continue; }
      if (aj !== lastA) { lastA = aj; lastPow = pow(p / aj, -eta); }
      const keep = Fj[j] * (cover * lastPow - td * sT[j]);
      t += keep > 0 ? Math.max(0, H - keep) : H;
    }
    return t;
  };
  const demand = (p) => { let t = 0; for (let i = 0; i < nB; i++) t += want(i, p); return t; };

  const sv = ctx.world.services;
  const cur = book.isService
    ? sv?.price?.[book.state * (sv.band.length / ctx.world.dims.nStates) + book.item]
    : ctx.world.markets?.price?.[at(ctx.world, book.state, book.item)];
  if (!(top > 0)) top = base * tmin;       // no seller: the top ask of the local base
  if (!(aMin < Infinity)) aMin = base;
  let p, rationing = false;
  if (nB === 0 && !(total > 0)) p = base;      // nothing on either side: base, as Victoria 3 (price moves only with the buy-sell gap, 00_defines PRICE_RANGE)
  else if (!(total > 0)) {
    // every shelf empty: shortage at what the most eager buyer offers, at most the top ask (review 18 Dec 2026: a market with
    // nothing to sell showed the top ask even when nobody bid that high, and pe and route plans chased a price no one paid)
    let maxBid = 0; for (let i = 0; i < nB; i++) if (book.bQty[i] > 0 && book.bBid[i] > maxBid) maxBid = book.bBid[i];
    p = maxBid > 0 ? Math.min(top, maxBid) : (cur > 0 ? cur : base); rationing = nB > 0;
  }
  else if (demand(top) > total * (1 + 1e-12) + 1e-12) { p = top; rationing = nB > 0; }   // shelves too short even at the top ask
  else {
    let lo = Math.max(floor, aMin * 1e-3), hi = top;
    if (!(lo < hi)) p = hi;
    else if (supply(lo) >= demand(lo)) p = lo;
    else {
      for (let k = 0; k < BISECT; k++) { const mid = Math.sqrt(lo * hi); if (supply(mid) >= demand(mid)) hi = mid; else lo = mid; }
      p = hi;
      // Shortage at a bid (19 Dec 2026, markets-trade.md): when the offers cover the wants only because a buyer's bid falls
      // inside the last step (its whole order leaves the market), the market is short at that bid: the price is the bid
      // and the Economic system law shares the offers below (as Victoria 3 shares a shortage over every buy order). It
      // was: that buyer got nothing while the offers it would have paid for went unsold.
      let b = -1;
      for (let i = 0; i < nB; i++) {
        const x = bBid[i];
        if (bType[i] !== HOLDER.HOUSEHOLDS && bQty[i] > 0 && x >= lo && x < hi && x > b) b = x;
      }
      if (b > 0 && demand(b) > supply(b) * (1 + 1e-12) + 1e-12) p = b;
    }
    if (lowAsk < Infinity && p < lowAsk) p = lowAsk;
  }
  if (p < floor) p = floor;
  if (p > cap) { p = cap; }
  book.pStar = p;

  // trades at p*
  let So = 0, Dw = 0;
  for (let j = 0; j < nS; j++) { const o = offer(j, p); sGot[j] = o; So += o; }
  book.offerAtP = So;   // what sellers would sell at p* this week (markets.supply: a weekly flow, not the whole shelf)
  for (let i = 0; i < nB; i++) { const w = want(i, p); bGot[i] = w; Dw += w; }
  let sold = Dw;
  if (Dw > So * (1 + 1e-12) + 1e-12) {
    // wants exceed every offer: the Economic system law decides who gets the units (allocate reads bQty, bBid, sellTotal)
    const nation = ctx.world.states.nation[book.state];
    const q0 = bQty.slice(0, nB), sell0 = book.sellTotal, buy0 = book.buyTotal;
    for (let i = 0; i < nB; i++) bQty[i] = bGot[i];
    book.sellTotal = So; book.buyTotal = Dw;
    allocate(ctx, book, nation);
    ctx.observe?.ration?.(ctx, book, nation);
    let got = 0;
    for (let i = 0; i < nB; i++) {
      const v = bGot[i];
      if (!(v >= 0) || v > bQty[i] * (1 + 1e-9) + 1e-12) {
        throw new Error(`clearing: rationing gave buyer ${i} ${v} of ${bQty[i]} (state ${book.state}, item ${book.item})`);
      }
      got += v;
    }
    if (got > So * (1 + 1e-9) + 1e-12) throw new Error(`clearing: rationing gave ${got} but only ${So} offered`);
    for (let i = 0; i < nB; i++) bQty[i] = q0[i];
    book.sellTotal = sell0; book.buyTotal = buy0;
    book.rationed = Dw - got; sold = got;
  } else book.rationed = 0;
  if (sold > So) sold = So;
  const r = So > 0 ? sold / So : 0;
  let left = 0;
  for (let j = 0; j < nS; j++) { sGot[j] = r === 1 ? sGot[j] : sGot[j] * r; left += sQty[j] - sGot[j]; }
  book.soldTotal = sold; book.shelfLeft = left;
  return p;
}

/**
 * clearBook(ctx, book, { price }) -> void; sets book.bGot and book.sGot at a FIXED price (construction points, which have
 * no price: they are paid at their cost; the sites are served in queue order afterwards).
 * - buy <= sell: every buyer gets its order; each seller sells sold = buy x (its offer / sell) (pro rata).
 * - buy > sell: every seller sells all; each buyer gets qty x sell / buy.
 */
export function clearBook(ctx, book) {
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
  const r = sell / buy;
  for (let i = 0; i < nB; i++) bGot[i] = bQty[i] * r;
  for (let j = 0; j < nS; j++) sGot[j] = sQty[j];
}

/**
 * settleBook(ctx, book, price) -> void
 * For each buy entry with bGot > 0: buyer pays bGot x price, split over sellers in proportion to sGot
 * (money.pay; buyer -> seller). Goods: stocks.takeHeld from each selling building (sGot); for goods books,
 * a building buying a recipe input puts it into its INPUT STOCK (stocks.addIn: no `used` until production takes it),
 * flows.used += units bought by other users (running goods, households, owners), or stocks.addStore for TREASURY buyers.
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
    if (bType[i] === HOLDER.SITE) investment.noteSitePay(ctx, bId[i], cost, book.isService ? -1 : g);   // what the site paid (points and materials)
    if (bType[i] === HOLDER.SITE && book.isService) investment.noteSiteService(ctx, bId[i], got);   // construction points bought by a site
  }
  for (let j = 0; j < nS; j++) {
    if (!(sGot[j] > 0)) continue;
    if (sType[j] === HOLDER.BUILDING) production.noteSale(ctx, sId[j], g, book.isService, sGot[j], sGot[j] * (bought / sold) * price);
  }
  if (book.isService) return;

  // Goods: out of the sellers' held stock (buildings, or trade sectors selling landed goods), into a building's input
  // stock, into use, into the treasury's stores, or (trade sectors buying for a route) kept in the source stock as
  // route.waiting (no `used`).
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
    } else if (bType[i] === HOLDER.BUILDING && bTag[i] >= 0) {   // a recipe input: into the building's input stock
      stocks.addIn(world, tables, world.buildings[bId[i]], g, units);
    } else world.flows.used[cell] += units;
  }
}

/**
 * recordMarket(world, book, s, g): markets.supply = sellTotal (the units on the shelves), demand = buyTotal, fill = bought /
 * buyTotal (1 when nothing was ordered), hhFill = households' got / ordered (1 when households ordered nothing), buyLocal =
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
  m.supply[i] = book.offerAtP ?? book.sellTotal;
  // sell orders (Victoria 3's term): the sellers' normal weekly output, whether or not it sold; needs split by its share
  (m.sellOrd ??= new Float64Array(m.supply.length))[i] = book.normalTotal ?? 0;
  // building orders left unfilled this week (what a first maker of the good could sell at once)
  let wait = 0;
  for (let b = 0; b < book.nBuy; b++) if (book.bType[b] === HOLDER.BUILDING) wait += Math.max(0, book.bQty[b] - book.bGot[b]);
  (m.bldWait ??= new Float64Array(m.supply.length))[i] = wait;
  m.demand[i] = book.buyTotal;
  if (m.buyLocal) m.buyLocal[i] = local;
  m.fill[i] = book.buyTotal > 0 ? Math.min(1, got / book.buyTotal) : 1;
  m.hhFill[i] = hhQ > 0 ? Math.min(1, hhGot / hhQ) : 1;
}

const BAND_ACT = { '-1': 'floor', 0: 'normal', 1: 'ceiling' };

/**
 * bandOf(book, cover) -> +1 when the book was rationed (every shelf empty: shortage), -1 when the shelves left exceed
 * 2 x cover x their normal output (glut), else 0.
 */
export function bandOf(book, cover) {
  if (book.rationed > 1e-12) return 1;
  if (book.shelfLeft > 1e-9 && book.shelfLeft > 2 * cover * book.normalTotal) return -1;
  return 0;
}

/**
 * stepPrice(ctx, arrays, i, band, target, actorState, because) -> void
 * Shared by goods (updatePrice) and services: lastPrice = price; price = book.pStar; pe += PE_SPEED x (p* - pe); the band
 * and, when it changes, one 'price' reason (CONTRACTS.md s.6, never every week).
 */
export function stepPrice(ctx, arrays, i, p, band, target, actorState, buy, sell) {
  arrays.lastPrice[i] = arrays.price[i];
  arrays.price[i] = p;
  arrays.pe[i] += PE_SPEED * (p - arrays.pe[i]);
  if (band !== arrays.band[i]) {
    arrays.band[i] = band;
    ctx.reason({
      kind: 'price',
      actor: { type: 'state', id: ctx.tables.states.rows[actorState].id },
      act: BAND_ACT[band],
      target,
      amount: p,
      because: buy >= sell
        ? [{ factor: 'buy', value: buy }, { factor: 'sell', value: sell }]
        : [{ factor: 'sell', value: sell }, { factor: 'buy', value: buy }],
    });
  }
}

/**
 * updatePrice(ctx, s, g, book): after clearUniform: lastPrice = price; price = p*; pe moves half way to p*;
 * markets.band (+1 shortage, -1 glut, 0) and a reason when it changes; markets.flowAvg (the state's normal sales, a
 * 13-week average of units sold plus units wanted and not given).
 */
export function updatePrice(ctx, s, g, book) {
  const { world, tables } = ctx;
  const i = at(world, s, g);
  const row = tables.goods.rows[g];
  const m = world.markets;
  stepPrice(ctx, m, i, book.pStar, bandOf(book, book.cover ?? coverOf(tables)[g]), { type: 'good', id: row.id }, s, m.demand[i], m.supply[i]);
  if (m.flowAvg) m.flowAvg[i] += (book.soldTotal + book.rationed - m.flowAvg[i]) / OUTPUT_WINDOW;
}

/**
 * sellerUpdates(ctx, book, p): the slow parts of a seller's price, off at the settings in this file. Look-ahead: the shelf's
 * weekly change (weeks of output) is smoothed into building.trend[good]; normal price drift: building.anchor[good] moves
 * NORMAL_PRICE_DRIFT of the way to p*. Buildings only (a trader's normal price stays the local base).
 */
function sellerUpdates(ctx, book, p) {
  if (LOOKAHEAD_WEEKS === 0 && NORMAL_PRICE_DRIFT === 0) return;
  const { world, tables } = ctx;
  const id = tables.goods.rows[book.item].id;
  for (let j = 0; j < book.nSell; j++) {
    if (book.sType[j] !== HOLDER.BUILDING) continue;
    const bd = world.buildings[book.sId[j]];
    if (LOOKAHEAD_WEEKS !== 0) {
      const F = Math.max(book.sF[j] >= 0 ? book.sF[j] : 0, 1e-9), end = book.sQty[j] - book.sGot[j];
      const prev = bd.prevShelf?.[id] ?? end;
      const d = (end - prev) / F, t = bd.trend?.[id] ?? 0;
      (bd.trend ??= {})[id] = t + TREND_SMOOTH * (d - t);
      (bd.prevShelf ??= {})[id] = end;
    }
    if (NORMAL_PRICE_DRIFT !== 0) {
      const a = bd.anchor?.[id] ?? world.markets.base[at(world, bd.state, book.item)];
      (bd.anchor ??= {})[id] = a + NORMAL_PRICE_DRIFT * (p - a);
    }
  }
}

/**
 * noteSales(ctx, book): every seller's normal sales (the 13-week average its ask reads, markets-trade.md: a seller's normal
 * cover is weeks of its own sales) takes this week's units sold, sold-out or not: buildings in building.soldAvg[good],
 * traders in trade.soldAvg. A seller with no shelf posts no entry and keeps its average.
 */
function noteSales(ctx, book) {
  const { world, tables } = ctx;
  const g = book.item, id = tables.goods.rows[g].id;
  for (let j = 0; j < book.nSell; j++) {
    if (book.sType[j] === HOLDER.BUILDING) production.noteSold(world.buildings[book.sId[j]], id, book.sGot[j]);
    else if (book.sType[j] === HOLDER.TRADER) traders.noteTraderSold(world, book.sId[j], book.state, g, book.sGot[j]);
  }
}

/** clearGood(ctx, book, s, g): one state x good, steps 1-6 above. The order of calls is fixed here. */
export function clearGood(ctx, book, s, g) {
  const { world, tables } = ctx;
  const i = at(world, s, g);
  book.reset(s, g, false);
  production.postSells(ctx, book, s, g);
  traders.postSells(ctx, book, s, g);          // landed goods are shelves with their own normal inflow (Phase 2)
  production.postBuys(ctx, book, s, g, false);
  households.postBuys(ctx, book, s, g);
  stores.postBuys(ctx, book, s, g);
  traders.postBuys(ctx, book, s, g);           // route orders at their source state (Phase 2)
  if (world.fin) investment.postSiteBuys(ctx, book, s, g); // building sites' materials (Phase 3)
  const base = world.markets.base ? world.markets.base[i] : (tables.goods.rows[g].basePrice ?? 1); // P8 s.8.4 local base
  const cover = coverOf(tables)[g];
  book.cover = cover;
  // a P5 price cap caps p*: wants over the offers at the cap are rationed by the law
  clearUniform(ctx, book, { base, cap: HOOKS.priceCap(world, s, g), cover, eta: etaOf(tables)[g] });
  settleBook(ctx, book, book.pStar);
  noteSales(ctx, book);
  sellerUpdates(ctx, book, book.pStar);
  recordMarket(world, book, s, g);
  ctx.observe?.book?.(ctx, book);               // harness hook (read-only; null in the game)
  updatePrice(ctx, s, g, book);
}
