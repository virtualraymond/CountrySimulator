// GDP growth (ai-and-ui.md): each nation's output a year and its price level, recorded at every quarter's first week in a
// five-quarter ring saved with the world, so growth a year reads the same after a load. Real growth takes the price level
// out, so inflation from gold or paper money is not shown as growth.
import { listServices } from '../state.js';

export const Q_WEEKS = 13, Q_SLOTS = 5;

/** serviceGoods(tables) -> Set of good indices that are services (left out of the price level). */
export const serviceGoods = (tables) => (tables?.services || tables?.goods ? new Set(listServices(tables).map((r) => r.good).filter((g) => g >= 0)) : new Set());

/**
 * priceLevel(world, tables, n, svc?) -> the capital's prices over base prices, weighted by the nation's demand, goods only
 * (services and freight out); 1 = normal 1836 prices; NaN when unknown. The one rule for the national price level.
 */
export function priceLevel(world, tables, n, svc = serviceGoods(tables)) {
  const M = world.markets, nG = world.dims.nGoods, cs = tables?.states?.index?.get(tables?.nations?.rows?.[n]?.capital);
  if (cs === undefined || !M?.base) return NaN;
  const want = new Float64Array(nG);
  for (let s = 0; s < world.dims.nStates; s++) if (world.states.nation[s] === n) for (let g = 0; g < nG; g++) want[g] += M.demand[s * nG + g];
  let a = 0, b = 0;
  for (let g = 0; g < nG; g++) {
    if (svc.has(g) || !(want[g] > 0)) continue;
    const i = cs * nG + g, base = M.base[i];
    if (!(base > 0) || !(M.price[i] > 0)) continue;
    a += M.price[i] * want[g]; b += base * want[g];
  }
  return b > 0 ? a / b : NaN;
}

function ensure(world) {
  const nat = world.nations, len = world.dims.nNations * Q_SLOTS;
  if (nat.gdpQ?.length !== len) { nat.gdpQ = new Float64Array(len); nat.pxQ = new Float64Array(len); nat.wkQ = new Int32Array(len).fill(-1); }
  return nat;
}

/** recordGdp(ctx): at a quarter's first week (and the first week a world has no record, as an old save), store output a year and price level. */
export function recordGdp(ctx) {
  const { world, tables } = ctx, nat = ensure(world), nN = world.dims.nNations, w = world.week;
  const slot = Math.floor(w / Q_WEEKS) % Q_SLOTS, empty = nat.wkQ.every((x) => x < 0);
  if (w % Q_WEEKS !== 0 && !empty) return;
  const svc = serviceGoods(tables);
  for (let n = 0; n < nN; n++) {
    const i = n * Q_SLOTS + slot;
    nat.gdpQ[i] = nat.outputYear?.[n] ?? 0; const px = priceLevel(world, tables, n, svc); nat.pxQ[i] = Number.isFinite(px) ? px : 0; nat.wkQ[i] = w;   // price 0 = unknown: saved arrays stay finite
  }
}

/**
 * gdpGrowth(world, n, px) -> { nominal, real, weeks } at a year's pace, measured from the oldest record at most 52 weeks
 * back (at least one quarter), or null before a quarter has passed. px: today's price level (real is null without it).
 */
export function gdpGrowth(world, n, px) {
  const nat = world.nations, w = world.week, out = nat.outputYear?.[n] ?? 0;
  if (!nat.wkQ || !(out > 0)) return null;
  let j = -1, age = 0;
  for (let k = 0; k < Q_SLOTS; k++) {
    const i = n * Q_SLOTS + k, a = w - nat.wkQ[i];
    if (nat.wkQ[i] >= 0 && a >= Q_WEEKS && a <= 52 && a > age && nat.gdpQ[i] > 0) { j = i; age = a; }
  }
  if (j < 0) return null;
  const e = 52 / age, r = out / nat.gdpQ[j], pr = nat.pxQ[j] > 0 ? px / nat.pxQ[j] : NaN;
  return { nominal: r ** e - 1, real: Number.isFinite(pr) && pr > 0 ? (r / pr) ** e - 1 : null, prices: Number.isFinite(pr) && pr > 0 ? pr ** e - 1 : null, weeks: age };
}
