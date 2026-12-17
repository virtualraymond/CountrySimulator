// Small shared readers for the AI desks (specs/P7-ai.md). No DOM, no randomness, no money moves.

import { listServices } from '../state.js';
import { unemployment } from '../people.js';
import { techId } from '../pm.js';

export const nid = (tables, n) => tables.nations.rows[n]?.id ?? n;

/**
 * issue(ctx, n, kind, args) -> true when queued. The AI only issues the player's commands (ctx.issue -> sim.inbox,
 * applied at stage 0 next week, src 'ai'). A command whose handler does not exist yet (a later package's) is not
 * issued, so the AI never causes 'command-unknown' alerts.
 */
export function issue(ctx, n, kind, args) {
  if (!ctx.handlers?.[kind] || typeof ctx.issue !== 'function') return false;
  ctx.issue({ kind, nation: nid(ctx.tables, n), args, src: 'ai' });
  return true;
}

/**
 * joblessOf(world, n) -> unemployment share of n for the AI: scenario override (ai.override.q[n].jobless), else P4's
 * people.unemployment once P4-labour runs (world.labour), else null (before P4: callers use their stand-in).
 */
export function joblessOf(world, n) {
  const o = world.ai?.override?.q?.[n]?.jobless;
  if (typeof o === 'number') return o;
  return world.labour ? unemployment(world, n) : null;
}

/** serviceGoods(tables) -> Uint8Array nG, 1 for goods rows that are services (test model freight); cached per tables. */
const SVC = new WeakMap();
export function serviceGoods(tables) {
  let m = SVC.get(tables);
  if (!m) {
    m = new Uint8Array(tables.goods.rows.length);
    for (const s of listServices(tables)) if (s.good >= 0) m[s.good] = 1;
    SVC.set(tables, m);
  }
  return m;
}

/**
 * priceIndex(world, tables, n) -> mean price / base over n's state x good cells that are not services (the same as
 * the scenario tool's index.price[nation]; P4's CPI replaces it once it exists). 1 when n has no cells.
 */
export function priceIndex(world, tables, n) {
  const nG = world.dims.nGoods, svc = serviceGoods(tables), price = world.markets.price, rows = tables.goods.rows;
  let t = 0, k = 0;
  for (let s = 0; s < world.dims.nStates; s++) {
    if (world.states.nation[s] !== n) continue;
    for (let g = 0; g < nG; g++) {
      if (svc[g]) continue;
      t += price[s * nG + g] / (rows[g].basePrice ?? 1); k++;
    }
  }
  return k ? t / k : 1;
}

/** goldOf(world, n) -> vault + central-bank gold of n (G of s.5; 0 without finance). */
export const goldOf = (world, n) => (world.banks?.gold?.[n] ?? 0) + (world.central?.gold?.[n] ?? 0);

/** foodGoods(tables, world) -> Uint8Array nG: goods with category 'staple' (full tables), else the households' staple good. */
const FOOD = new WeakMap();
export function foodGoods(tables, world) {
  let m = FOOD.get(tables);
  if (!m) {
    const rows = tables.goods.rows;
    m = new Uint8Array(rows.length);
    let any = false;
    rows.forEach((r, g) => { if (r.category === 'staple') { m[g] = 1; any = true; } });
    if (!any) {
      const st = world.households?.staple;
      if (typeof st === 'number' && st >= 0) m[st] = 1;
      else { const g = tables.goods.index.get('grain'); if (g !== undefined) m[g] = 1; }
    }
    FOOD.set(tables, m);
  }
  return m;
}

/** stapleGood(tables, world) -> the households' staple good index (guarantees), else the first food good, else -1. */
export function stapleGood(tables, world) {
  const st = world.households?.staple;
  if (typeof st === 'number' && st >= 0) return st;
  const m = foodGoods(tables, world);
  return m.indexOf(1);
}

/** mainGood(tables, b) -> index of the main output good of building record b (test row `output`, else its method's first output), or -1. */
export function mainGood(tables, b) {
  const t = tables.buildings?.index?.get(b.type);
  const row = t === undefined ? null : tables.buildings.rows[t];
  let id = row?.output ?? null;
  if (!id && tables.methods) {
    const mi = typeof b.method === 'number' ? b.method : tables.methods.index?.get(techId(tables, b.method));
    id = tables.methods.rows[mi]?.outputs?.[0]?.good ?? null;
  }
  const g = id ? tables.goods.index.get(id) : undefined;
  return g === undefined ? -1 : g;
}

/** capitalState(world, tables, n) -> the nations row `capital` state when it is n's, else n's first state, else -1. */
export function capitalState(world, tables, n) {
  const cap = tables.nations.rows[n]?.capital;
  const s = cap ? tables.states.index.get(cap) : undefined;
  if (s !== undefined && world.states.nation[s] === n) return s;
  for (let k = 0; k < world.dims.nStates; k++) if (world.states.nation[k] === n) return k;
  return -1;
}

/** monthNo(date) -> index (year x 12 + month) of the last month whose month end has passed (a month-end week counts). */
export const monthNo = (date) => date.year * 12 + date.month - (date.monthEnd ? 0 : 1);
