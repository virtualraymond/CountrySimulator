// Rationing at the price ceiling by the Economic system law (markets.md s.2, decided).
// Contract: core/market/CONTRACTS.md. Owner: package C (rationing).
// Called only by clearing.clearBook when price >= ceiling and buyTotal > sellTotal. Pure allocation:
// sets book.bGot for every buy entry so that sum(bGot) = min(sellTotal, eligible orders) and 0 <= bGot <= bQty.
// Eligible = every order except Traditional-order decree matches (those get 0 and the units stay unsold).
// No money, no goods. One reason record per call.

import { ECON, listServices } from '../state.js';
import { HOLDER } from '../money.js';

export { ECON };

/** Buyer classes carried in book.bCls (stable small ints). */
export const CLS = Object.freeze({
  STORE: 0,      // crown and army stores (TREASURY buyer)
  ELITE: 1,      // Gentry and Proprietors' households, owners' pool
  HH: 2,         // all other households
  BUILDING: 3,   // building inputs and running goods
  TRADER: 4,     // Phase 2
  SITE: 5,       // Phase 3 building sites
});

/**
 * Planned economy default priority list (markets.md s.2). Tokens, ranked; each rank filled in full before the next:
 *   'hh_staple' households' staple food and fuel (equal per head), 'state' stores and state works,
 *   'industry' buildings in plan order, 'other' everything else.
 * The player may reorder it: world.nations.planOrder[n] = array of these tokens (null = default).
 */
export const PLAN_DEFAULT = Object.freeze(['hh_staple', 'state', 'industry', 'other']);

/** Needs rows whose goods count as staple food or fuel (needs.json ids). */
const STAPLE_NEEDS = ['staple_food', 'heat_and_light'];
const stapleCache = new WeakMap();

/**
 * isStapleOrFuel(tables) -> Uint8Array(nGoods): 1 for goods households need as staple food or fuel
 * (needs rows 'staple_food' and 'heat_and_light'; test model without a needs table: grain). Cached per tables.
 */
export function isStapleOrFuel(tables) {
  let out = stapleCache.get(tables);
  if (out) return out;
  const rows = tables.goods.rows;
  out = new Uint8Array(rows.length);
  const mark = (id) => { for (let g = 0; g < rows.length; g++) if (rows[g].id === id) out[g] = 1; };
  if (tables.needs) {
    for (const need of tables.needs.rows) {
      if (!STAPLE_NEEDS.includes(need.id)) continue;
      for (const e of need.goods ?? []) mark(e.good);
    }
  } else {
    mark('grain');
  }
  stapleCache.set(tables, out);
  return out;
}

/** planToken(book, i, staple) -> the PLAN_DEFAULT token buy entry i belongs to. */
function planToken(book, i, staple) {
  const cls = book.bCls[i], type = book.bType[i];
  if ((cls === CLS.HH || cls === CLS.ELITE) && (type === HOLDER.HOUSEHOLDS || type === HOLDER.OWNERS)
    && !book.isService && staple[book.item] === 1) return 'hh_staple';
  if (cls === CLS.STORE || type === HOLDER.TREASURY) return 'state';
  if (cls === CLS.BUILDING) return 'industry';
  return 'other';
}

/**
 * planRank(order, book, i, staple) -> rank index of buy entry i in the token list `order`.
 * Entry classes: 'hh_staple' = households or owners' pool buying a staple/fuel good; 'state' = STORE class or
 * treasury buyer; 'industry' = BUILDING class; 'other' = the rest (non-staple household buys, traders, sites).
 * A class whose token is missing from `order` falls to the 'other' rank, or after every listed rank.
 */
export function planRank(order, book, i, staple) {
  const k = order.indexOf(planToken(book, i, staple));
  if (k >= 0) return k;
  const o = order.indexOf('other');
  return o >= 0 ? o : order.length;
}

/** decreeBlocked(ctx, book, nation) -> Uint8Array(nBuy) (null when no decree applies): 1 = barred by decree. */
function decreeBlocked(ctx, book, nation) {
  const { world, tables } = ctx;
  const decrees = world.nations.decrees;
  if (!decrees || decrees.length === 0) return null;
  const nationId = tables.nations.rows[nation]?.id;
  const itemId = book.isService ? listServices(tables)[book.item]?.id : tables.goods.rows[book.item]?.id;
  let out = null;
  for (const d of decrees) {
    if (d.nation !== nationId || d.good !== itemId) continue;
    const b = tables.buildings?.index?.get(d.buildingType);
    if (b === undefined) continue;
    for (let i = 0; i < book.nBuy; i++) {
      if (book.bCls[i] === CLS.BUILDING && book.bBuild[i] === b) { out ??= new Uint8Array(book.nBuy); out[i] = 1; }
    }
  }
  return out;
}

/**
 * fillByKey(book, idx, key, supply) -> units handed out.
 * idx: eligible buy entries; key[i]: lower is served first. Groups of equal key are filled in full while
 * supply lasts; the group where supply runs out shares pro rata to order (the last entry takes the rounding
 * remainder, clamped to its order). Later groups get 0. Deterministic: stable sort on (key, entry index).
 */
function fillByKey(book, idx, key, supply, exportLimit) {
  idx.sort((a, b) => (key[a] - key[b]) || (a - b));
  let left = supply, given = 0;
  for (let p = 0; p < idx.length;) {
    let q = p, total = 0;
    while (q < idx.length && key[idx[q]] === key[idx[p]]) total += book.bQty[idx[q++]];
    if (Number.isFinite(exportLimit) && left > 0 && total > 0) {
      let exports = 0;
      for (let r = p; r < q; r++) if (book.bType[idx[r]] === HOLDER.TRADER) exports += book.bQty[idx[r]];
      const fraction = Math.min(1, left / total);
      const exportShare = exports > 0 ? Math.min(fraction, exportLimit / exports) : 0;
      const localShare = total > exports ? Math.min(1, Math.max(0, left - exports * exportShare) / (total - exports)) : 0;
      for (let r = p; r < q; r++) {
        const i = idx[r], trader = book.bType[i] === HOLDER.TRADER;
        const fill = book.bGot[i] = book.bQty[i] * (trader ? exportShare : localShare);
        if (trader) exportLimit = Math.max(0, exportLimit - fill);
        given += fill;
      }
      left = Math.max(0, supply - given);
    } else if (left <= 0) { for (let r = p; r < q; r++) book.bGot[idx[r]] = 0; }
    else if (total <= left) {
      for (let r = p; r < q; r++) book.bGot[idx[r]] = book.bQty[idx[r]];
      left -= total; given += total;
    } else {
      const share = left / total;
      let acc = 0;
      for (let r = p; r < q; r++) {
        const i = idx[r];
        const got = r === q - 1 ? Math.min(book.bQty[i], Math.max(0, left - acc)) : book.bQty[i] * share;
        book.bGot[i] = got; acc += got;
      }
      given += acc; left = 0;
    }
    p = q;
  }
  return given;
}

/**
 * allocate(ctx, book, nation) -> { law, sold, served: [{ cls, ordered, got }] } (summary for the reason record;
 * served is indexed by CLS). law = world.nations.econ[nation]:
 *  - TRADITIONAL: STORE first (in full), then ELITE (in full), then all others share equally (pro rata to order);
 *    building entries matching a standing decree in world.nations.decrees ({ nation, good, buildingType } ids)
 *    get 0 and do not share.
 *  - MARKET, MIXED: by book.bBid, highest first; equal bids share pro rata. (Mixed's guaranteed supply is a
 *    Phase 2 override and is applied before this, as a STORE-class order.) A non-finite bid ranks last.
 *  - PLANNED: by planRank over planOrder[nation] ?? PLAN_DEFAULT; each rank in full before the next,
 *    pro rata within a rank ('hh_staple' is equal per head: households posted per state, so pro rata to order).
 * sold = sum of bGot = min(sellTotal, eligible orders). Emits exactly one reason record (CONTRACTS.md s.6).
 */
export function allocate(ctx, book, nation, exportLimit = Infinity) {
  const { world, tables } = ctx;
  const law = world.nations.econ[nation];
  const n = book.nBuy;
  const key = new Float64Array(n);
  const idx = [];
  const blocked = law === ECON.TRADITIONAL ? decreeBlocked(ctx, book, nation) : null;

  for (let i = 0; i < n; i++) {
    book.bGot[i] = 0;
    if (blocked && blocked[i]) continue;
    idx.push(i);
    if (law === ECON.TRADITIONAL) {
      const c = book.bCls[i];
      key[i] = c === CLS.STORE ? 0 : c === CLS.ELITE ? 1 : 2;
    } else if (law === ECON.PLANNED) {
      const order = world.nations.planOrder?.[nation] ?? PLAN_DEFAULT;
      key[i] = planRank(order, book, i, isStapleOrFuel(tables));
    } else {
      const bid = book.bBid[i];
      key[i] = Number.isFinite(bid) ? -bid : Infinity;   // MARKET, MIXED (and any unknown step): by bid
    }
  }
  const sold = fillByKey(book, idx, key, Math.max(0, book.sellTotal), exportLimit);

  // Summary and the one reason record.
  const served = [];
  for (const c of Object.values(CLS)) served[c] = { cls: c, ordered: 0, got: 0 };
  let fillMin = 1, fillMax = 0;
  for (let i = 0; i < n; i++) {
    const s = served[book.bCls[i]] ?? (served[book.bCls[i]] = { cls: book.bCls[i], ordered: 0, got: 0 });
    s.ordered += book.bQty[i]; s.got += book.bGot[i];
    const f = book.bQty[i] > 0 ? book.bGot[i] / book.bQty[i] : 1;
    if (f < fillMin) fillMin = f;
    if (f > fillMax) fillMax = f;
  }
  if (n === 0) fillMin = fillMax = 1;
  const state = book.state;
  const itemId = book.isService ? listServices(tables)[book.item]?.id : tables.goods.rows[book.item]?.id;
  ctx.reason?.({
    kind: 'ration',
    actor: { type: 'state', id: tables.states?.rows?.[state]?.id ?? state },
    act: 'ration',
    target: { type: book.isService ? 'service' : 'good', id: itemId ?? book.item },
    amount: book.buyTotal - book.sellTotal,
    because: [{ factor: 'law', value: law }, { factor: 'fill_min', value: fillMin }, { factor: 'fill_max', value: fillMax }],
  });
  return { law, sold, served };
}
