// The shelf price curve (docs/ledger/STOCK-MARKET-BUILD.md s.3, design/markets-trade.md): normal cover, price flexibility, the
// Victoria 3 price range and a seller's ask for its shelf. The clearing (clearing.js) and the building page's forecast both read it.

import { pow } from '../dmath.js';
import { CEILING } from './shortage.js';

/** Weeks of the average a seller's normal output (and a market's normal sales) is measured over. */
export const OUTPUT_WINDOW = 13;
/** Price flexibility: a shelf at half its normal cover asks 2^(1/ETA) x the normal price. */
export const ETA = 4;
/** For nonstored goods and services the ask formula reads a shelf of at least SHELF_RATIO.MIN times the normal cover (the top ask). A fuller shelf always asks less,
 *  down to the range's floor: no upper clamp (Raymond, 18 Dec 2026, markets-trade.md). */
export const SHELF_RATIO = Object.freeze({ MIN: 0.05 });
/** Normal cover c* (weeks of normal sales a shelf holds): services and never-stored goods 0.2 (base price at 80% use); legacy Fast class 2;
 *  grain 13; everything else 6. A goods row can set `cover` (and `eta`). */
export const SERVICE_COVER = 0.2;   // review 18 Dec 2026: at 0.5 a carrier offered only half its capacity at base (haulage sat at 1.6x)
export const COVER = Object.freeze({ default: 6, fast: 2, grain: 13 });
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

// The tangent to x^-eta at join reaches zero exactly at the ceiling.
// Services and never-stored goods keep their existing capacity curve.
const tapers = new Map();
export function taperOf(eta, cover) {
  if (cover === SERVICE_COVER) return null;
  let t = tapers.get(eta);
  if (!t) {
    const join = PRICE.CEIL * eta / (eta + 1);
    const ratio = pow(join, -eta);
    t = Object.freeze({ join, ratio, slope: ratio / (PRICE.CEIL - join) });
    tapers.set(eta, t);
  }
  return t;
}

export function reserveRatio(x, eta, taper) {
  return taper && x >= taper.join ? Math.max(0, PRICE.CEIL - x) * taper.slope : pow(x, -eta);
}

/** Inverse of the kept shelf fraction, used for the first ask and traders' price estimates. */
export function shelfPrice(a, eta, shelf, F, cover, taper = taperOf(eta, cover)) {
  const norm = F * cover;
  const r = norm > 0 ? shelf / norm : (shelf > 0 ? Infinity : 0);
  const x = taper && r <= taper.ratio ? PRICE.CEIL - r / taper.slope
    : pow(taper ? r : Math.max(SHELF_RATIO.MIN, r), -1 / eta);
  return Math.min(a * PRICE.CEIL, Math.max(a * PRICE.FLOOR, a * x));
}

/**
 * priceAfter({ base, price, F, D, dS, dD, cover, eta }) -> the price the clearing's shelf curve asks once a change that adds dS to
 * the market's weekly sell orders and dD to its buy orders has run OUTPUT_WINDOW weeks (the sellers' sales average has taken it):
 * the shelf is today's kept shelf, cover x F x reserveRatio(price / base), plus the window's output not bought, OUTPUT_WINDOW x
 * (F + dS - D - dD) (at least 0); normal sales are what sells, min(F + dS, D + dD); the ask is shelfPrice(base, eta, shelf,
 * sales, cover), in the Victoria 3 range. Producers are held at F + dS (no output cut). F = sell orders (sellers' normal weekly
 * output), D = buy orders. null without a base; the base when neither side trades.
 */
export function priceAfter({ base, price, F, D, dS = 0, dD = 0, cover, eta }) {
  if (!(base > 0)) return null;
  const F1 = Math.max(0, F + dS), D1 = Math.max(0, D + dD);
  if (!(F1 > 0) && !(D1 > 0)) return base;
  const p0 = price > 0 ? price : base;
  const kept = cover * Math.max(0, F) * reserveRatio(p0 / base, eta, taperOf(eta, cover));
  return shelfPrice(base, eta, Math.max(0, kept + OUTPUT_WINDOW * (F1 - D1)), Math.min(F1, D1), cover);
}
