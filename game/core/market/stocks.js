// Stocks: every building keeps its unsold output on its own shelf (held), its inputs in an input stock (inStock). Stock-based market, 18 Dec 2026.
// Contract: core/market/CONTRACTS.md. Owner: package A (clearing and stocks).
//
// Invariant (ledger check 'stock-owners'): stocks.qty[s,g] = sum of held[g] of buildings in s + stocks.store[s,g] (+ traders' goods);
// stocks.inQty[s,g] = sum of inStock[g] of buildings in s. The goods check counts qty + inQty + inTransit.
// Only the helpers below change stocks.qty, held or store, so the invariant and the goods check hold.

import { at } from '../state.js';

const rateCache = new WeakMap();
const neverCache = new WeakMap();
/** neverStored(tables) -> Uint8Array(nGoods): 1 for goods that cannot be kept (spoil "Never stored": electricity). */
export function neverStored(tables) {
  let m = neverCache.get(tables);
  if (!m) { m = Uint8Array.from(tables.goods.rows, (row) => (row.spoil === 'Never stored' ? 1 : 0)); neverCache.set(tables, m); }
  return m;
}
export function spoilRates(tables) {
  let rates = rateCache.get(tables);
  if (!rates) rateCache.set(tables, rates = new Float64Array(tables.goods.rows.length));
  return rates;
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

/** addIn(world, tables, b, g, qty): building b's INPUT stock of good g grows by qty (world.stocks.inQty; no flows). */
export function addIn(world, tables, b, g, qty) {
  if (!(qty > 0)) return;
  const id = tables.goods.rows[g].id;
  (b.inStock ??= {})[id] = (b.inStock[id] ?? 0) + qty;
  world.stocks.inQty[at(world, b.state, g)] += qty;
}

/** takeIn(world, tables, b, g, qty): remove qty (<= its input stock) of good g from building b's input stock. */
export function takeIn(world, tables, b, g, qty) {
  if (!(qty > 0)) return;
  const id = tables.goods.rows[g].id;
  const have = b.inStock?.[id] ?? 0;
  if (qty > have + 1e-9 * Math.max(1, qty)) throw new Error(`stocks: building ${b.id} takes ${qty} ${id} from an input stock of ${have}`);
  const take = Math.min(qty, have), left = have - take;
  if (left <= 1e-12) delete b.inStock[id]; else b.inStock[id] = left;
  world.stocks.inQty[at(world, b.state, g)] -= left <= 1e-12 ? have : take;
}

/** inOf(tables, b, g) -> units of good g in building b's input stock. */
export const inOf = (tables, b, g) => b.inStock?.[tables.goods.rows[g].id] ?? 0;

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

// Legacy parity packets are identity operations, including for old goods tables.
export function spoil() {}
