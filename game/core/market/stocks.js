// Stocks: glut to state stock (owned by the seller), offer-back, spoilage (markets.md s.1.3; goods.md classes).
// Contract: core/market/CONTRACTS.md. Owner: package A (clearing and stocks).
//
// Invariant (ledger check 'stock-owners'): stocks.qty[s,g] = sum of held[g] of buildings in s + stocks.store[s,g].
// Only the helpers below change stocks.qty, held or store, so the invariant and the goods check hold.

import { at, listServices } from '../state.js';

/**
 * offerShare(ratio) -> share of OLD held stock offered back this week; ratio = price / base.
 * 5% at the floor (0.25), 25% at base, 50% at 1.5x and above; linear between (markets.md s.1.3).
 */
export function offerShare(ratio) {
  if (ratio <= 0.25) return 0.05;
  if (ratio <= 1) return 0.05 + (ratio - 0.25) / 0.75 * 0.20;
  if (ratio < 1.5) return 0.25 + (ratio - 1) / 0.5 * 0.25;
  return 0.5;
}

/** offerQty(heldBefore, madeNow, ratio) -> units a building offers: all of this week's output + offerShare x older stock. */
export function offerQty(heldBefore, madeNow, ratio) {
  return madeNow + offerShare(ratio) * heldBefore;
}

/**
 * spoilRates(tables) -> Float64Array(nGoods): share of stock lost per week (cached per tables object).
 * Test model goods: row.spoilWeek. Full goods: spoil "Slow" 0.002, "Slow (0.4%/wk)" 0.004, "Fast" 0.03,
 * anything else 0. Services are never stored (0; they never reach stock). Tech P-43 halving: Phase 6.
 */
export const SPOIL_CLASS = Object.freeze({ 'Slow': 0.002, 'Slow (0.4%/wk)': 0.004, 'Fast': 0.03 });
const rateCache = new WeakMap();
export function spoilRates(tables) {
  let r = rateCache.get(tables);
  if (r) return r;
  const svc = new Uint8Array(tables.goods.rows.length);
  for (const sv of listServices(tables)) if (sv.good >= 0) svc[sv.good] = 1;
  r = Float64Array.from(tables.goods.rows, (row, g) => {
    if (svc[g]) return 0;
    if (typeof row.spoilWeek === 'number') return Math.min(1, Math.max(0, row.spoilWeek));
    return SPOIL_CLASS[row.spoil] ?? 0;
  });
  rateCache.set(tables, r);
  return r;
}

/** addHeld(world, tables, b, g, qty): building b now owns qty more of good g in its state's stock. */
export function addHeld(world, tables, b, g, qty) {
  if (!(qty > 0)) return;
  const id = tables.goods.rows[g].id;
  b.held[id] = (b.held[id] ?? 0) + qty;
  world.stocks.qty[at(world, b.state, g)] += qty;
}

/** takeHeld(world, tables, b, g, qty): remove qty (<= held) of good g from building b's stock. */
export function takeHeld(world, tables, b, g, qty) {
  if (!(qty > 0)) return;
  const id = tables.goods.rows[g].id;
  const left = (b.held[id] ?? 0) - qty;
  if (left < -1e-9) throw new Error(`stocks: building ${b.id} sells ${qty} ${id} but holds ${b.held[id] ?? 0}`);
  if (left <= 1e-12) delete b.held[id]; else b.held[id] = left;
  world.stocks.qty[at(world, b.state, g)] -= qty;
}

/** heldOf(tables, b, g) -> units of good g building b holds. */
export const heldOf = (tables, b, g) => b.held[tables.goods.rows[g].id] ?? 0;

/** addStore / takeStore(world, s, g, qty): the treasury's state stores in state s (part of stocks.qty). */
export function addStore(world, s, g, qty) {
  if (!(qty > 0)) return;
  const i = at(world, s, g);
  world.stocks.store[i] += qty; world.stocks.qty[i] += qty;
}
export function takeStore(world, s, g, qty) {
  if (!(qty > 0)) return;
  const i = at(world, s, g);
  world.stocks.store[i] -= qty; world.stocks.qty[i] -= qty;
}

/**
 * spoil(ctx): after all goods have cleared. For each building (dense order) and each held good (in goods
 * row order, never object-key order), and each store cell: loss = qty x rate; take it from the owner,
 * flows.used += loss, flows.spoiled += loss (the visible "spoiled" line). No reason records (a rule, not a choice).
 */
export function spoil(ctx) {
  const { world, tables } = ctx;
  const rates = spoilRates(tables);
  const rows = tables.goods.rows;
  const nG = rows.length;
  const { used, spoiled } = world.flows;
  for (const b of world.buildings) {
    for (let g = 0; g < nG; g++) {
      const rate = rates[g];
      if (!(rate > 0)) continue;
      const q = b.held[rows[g].id];
      if (!(q > 0)) continue;
      const loss = q * rate;
      takeHeld(world, tables, b, g, loss);
      const i = at(world, b.state, g);
      used[i] += loss; spoiled[i] += loss;
    }
  }
  const store = world.stocks.store;
  for (let i = 0; i < store.length; i++) {
    const rate = rates[i % nG];
    if (!(rate > 0) || !(store[i] > 0)) continue;
    const loss = store[i] * rate;
    takeStore(world, (i - (i % nG)) / nG, i % nG, loss);
    used[i] += loss; spoiled[i] += loss;
  }
}
