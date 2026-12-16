// Mineral reserves (specs/P8-map-start.md s.8.3, s.9). P8-map. Runs inside the output step of production
// (production.postSells calls dig()): a building whose type's limit says "reserve" digs out of its state's reserve
// of that good. No money moves (output just stops); the goods ledger is unchanged ("made" is what was dug).
//
// World state (only on maps whose states rows carry deposit reserves, so test maps keep their shape):
//   world.states.reserve   Float64Array(nStates x nGoods)  what is left
//   world.states.reserve0  Float64Array(nStates x nGoods)  the full reserve (a find adds to both)
//   world.states.reserveNote Uint8Array(nStates x nGoods)  bit 1 'depleting' noted, bit 2 'exhausted' noted
// createWorld (P8-start, wave 2) will call initReserves; until then dig() creates them on first use.

import { at } from '../state.js';

/** f = min(1, FULL_UNTIL x reserve / reserve0): full until half is dug, then falls; the tail under TAIL x reserve0 is
 *  dug out at once (else it never ends). */
export const RESERVE = Object.freeze({ FULL_UNTIL: 2, TAIL: 0.01 });
const NOTE_DEPLETING = 1, NOTE_EXHAUSTED = 2;

const mapCache = new WeakMap();
/** hasReserves(tables) -> true when some states row holds a deposit with reserve > 0 (cached per tables). */
export function hasReserves(tables) {
  let v = mapCache.get(tables);
  if (v === undefined) {
    v = tables.states.rows.some((r) => (r.deposits ?? []).some((d) => d.reserve > 0));
    mapCache.set(tables, v);
  }
  return v;
}

/** initReserves(world, tables): the three arrays from states rows deposits[].reserve (0 elsewhere). */
export function initReserves(world, tables) {
  const nS = world.dims.nStates, nG = world.dims.nGoods;
  const reserve0 = new Float64Array(nS * nG);
  tables.states.rows.forEach((r, s) => {
    for (const d of r.deposits ?? []) {
      const g = tables.goods.index.get(d.good);
      if (g !== undefined && d.reserve > 0) reserve0[s * nG + g] += d.reserve;
    }
  });
  world.states.reserve = Float64Array.from(reserve0);
  world.states.reserve0 = reserve0;
  world.states.reserveNote = new Uint8Array(nS * nG);
}

/** ensureReserves(world, tables) -> true when the world tracks reserves (creating them on a map that has some). */
export function ensureReserves(world, tables) {
  if (world.states.reserve0) return true;
  if (!hasReserves(tables)) return false;
  initReserves(world, tables);
  return true;
}

/**
 * addReserve(world, s, g, qty): a find (P6 survey, events) adds qty to reserve and reserve0 and clears the notes.
 * Creates the arrays on a map without them.
 */
export function addReserve(world, tables, s, g, qty) {
  if (!world.states.reserve0) initReserves(world, tables);
  const i = at(world, s, g);
  world.states.reserve[i] += qty;
  world.states.reserve0[i] += qty;
  world.states.reserveNote[i] = 0;
}

const typeCache = new WeakMap();
/** digsReserve(tables, typeIdx) -> the building type's limit says "reserve" (test model, no methods table: every
 *  producing type, so a scenario can give it a reserve). */
function digsReserve(tables, typeIdx) {
  let arr = typeCache.get(tables);
  if (!arr) {
    const testModel = !tables.methods;
    arr = (tables.buildings?.rows ?? []).map((r) => /reserve/i.test(String(r.limit ?? '')) || (testModel && typeof r.output === 'string'));
    typeCache.set(tables, arr);
  }
  return arr[typeIdx] === true;
}

/**
 * dig(ctx, b, s, g, planned) -> what building b actually makes of good g in state s this week (s.8.3):
 *   f = min(1, 2 x reserve / reserve0); made = min(planned x f, reserve);
 *   if reserve - made < 1% of reserve0: made = reserve; reserve -= made.
 * planned = the output step's made (inputs, mods and HOOKS.outMult applied). Cells with reserve0 = 0 (no tracked
 * reserve) and buildings whose type does not dig a reserve return planned unchanged. Reasons: 'produce' 'depleting'
 * (f < 1 the first time) and 'exhausted' (+ alert 'mine-exhausted').
 */
export function dig(ctx, b, s, g, planned) {
  const { world, tables } = ctx;
  if (!world.states.reserve0 && !ensureReserves(world, tables)) return planned;
  const i = at(world, s, g), R0 = world.states.reserve0[i];
  if (!(R0 > 0)) return planned;
  const bd = world.buildings[b];
  const typeIdx = tables.buildings?.index.get(bd.type);
  if (typeIdx === undefined || !digsReserve(tables, typeIdx)) return planned;
  const R = world.states.reserve[i];
  if (!(R > 0)) return 0;                              // exhausted: run 0
  if (!(planned > 0)) return planned;
  const f = Math.min(1, RESERVE.FULL_UNTIL * R / R0);
  let made = Math.min(planned * f, R);
  if (R - made < RESERVE.TAIL * R0) made = R;
  const note = world.states.reserveNote;
  const good = { type: 'good', id: tables.goods.rows[g].id };
  if (f < 1 && !(note[i] & NOTE_DEPLETING)) {
    note[i] |= NOTE_DEPLETING;
    ctx.reason({ kind: 'produce', actor: { type: 'building', id: bd.id }, act: 'depleting', target: good, amount: R,
      because: [{ factor: 'reserve_share', value: R / R0 }] });
  }
  const left = R - made;
  world.states.reserve[i] = left > 0 ? left : 0;
  if (!(left > 0) && !(note[i] & NOTE_EXHAUSTED)) {
    note[i] |= NOTE_EXHAUSTED;
    ctx.reason({ kind: 'produce', actor: { type: 'building', id: bd.id }, act: 'exhausted', target: good, amount: 0,
      because: [{ factor: 'reserve_share', value: 0 }] });
    ctx.alert({ kind: 'mine-exhausted', state: tables.states.rows[s].id, good: good.id });
  }
  return made;
}
