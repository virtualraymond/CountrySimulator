// Railway lines on legs (specs/P10-rail-lines.md; design bible, Markets 3.6, approved by Raymond 16 Dec 2026).
//
// A railway level is built on one leg and owned by the railway of one end state. world.legs.railOwn holds the track
// levels per (leg, end). Leg capacity and the sellers of rail freight on a leg are worked out from the owning states'
// railway buildings (their capacity x railfreight output), so bankruptcy, downsizing and closure shrink the lines with
// no extra bookkeeping. A leg with no owned levels but map railLevels > 0 is a legacy leg (old rules).

import { legGraph, legTerrain, MODE_FACTOR, CAPACITY } from './legs.js';
import { recipeOf } from '../production.js';
import { serviceIndex } from '../services.js';
import { openCap } from '../state.js';
import { fx as principleFx } from '../politics/principles.js';

export const RAIL_TYPE = 'railway';
export const RAIL_SERVICE = 'railfreight';
/** Weekly weight of the leg traffic average (want). */
export const WANT_EMA = 0.25;

const isLive = (site) => !site.done && !site.abandoned;

/** linesOn(world, tables) -> railways are built as lines on legs (the railway recipe sells railfreight and the world has
 *  legs). Test-model maps whose railway makes a freight good keep the old per-state railway. */
export const linesOn = (world, tables) => !!world.legs && bulkPerLevel(tables) > 0;

/** legIndex(tables, x) -> dense leg index from an index or a legs row id, or -1. */
export function legIndex(tables, x) {
  const n = legGraph(tables).n;
  if (typeof x === 'number') return Number.isInteger(x) && x >= 0 && x < n ? x : -1;
  return tables.legs?.index?.get(x) ?? -1;
}

/** legSize(world, tables, l) -> length x rail terrain factor (a built pass counts); 0 where no rail is allowed. */
export function legSize(world, tables, l) {
  const G = legGraph(tables);
  const r = legTerrain(world, G, l)[1];
  return r == null || !(r > 0) ? 0 : G.length[l] * r;
}

/** railOut(tables, b) -> railfreight a week per unit of capacity of building record b's recipe (0 if none).
 *  Phase 10 (speed; same value): recipeOf reads only the tables, b.type and b.method, so the answer is kept per
 *  (tables, type, method). */
const railOutCache = new WeakMap();
function railOut(tables, b) {
  let m = railOutCache.get(tables);
  if (!m) railOutCache.set(tables, m = new Map());
  const key = `${b.type}\u0000${typeof b.method}\u0000${b.method}`;   // (typeof: a number method is not its string)
  let v = m.get(key);
  if (v === undefined) {
    const k = serviceIndex(tables, RAIL_SERVICE);
    const o = k < 0 ? null : recipeOf(tables, b).outputs.find((x) => x.item.kind === 'service' && x.item.idx === k);
    m.set(key, v = o ? o.perCap : 0);
  }
  return v;
}

/** bulkPerLevel(tables) -> bulk-units a week one new level carries (start method output / rail mode factor). */
export function bulkPerLevel(tables) {
  return railOut(tables, { type: RAIL_TYPE }) / MODE_FACTOR.rail;
}

/**
 * initRail(world, tables): adds railOwn, want, railBulk, railVer to world.legs (missing only) and gives each map line
 * (railLevels > 0, nothing owned yet) to the end whose state has a railway building (from end first). Lines with no
 * railway at either end stay legacy.
 */
export function initRail(world, tables) {
  const L = world.legs, G = legGraph(tables);
  if (!L.railOwn || L.railOwn.length !== 2 * G.n) L.railOwn = new Float64Array(2 * G.n);
  if (!L.want || L.want.length !== G.n) L.want = new Float64Array(G.n);
  if (!L.railBulk || L.railBulk.length !== G.n) L.railBulk = new Float64Array(G.n);
  if (typeof L.railVer !== 'number') L.railVer = 0;
  const has = new Uint8Array(world.dims.nStates);
  for (const b of world.buildings ?? []) if (b.type === RAIL_TYPE && !b.closed && b.capacity > 0) has[b.state] = 1;
  for (let l = 0; l < G.n; l++) {
    const lv = L.railLevels[l];
    if (!(lv > 0) || L.railOwn[2 * l] + L.railOwn[2 * l + 1] > 0) continue;
    if (has[G.from[l]]) L.railOwn[2 * l] = lv;
    else if (has[G.to[l]]) L.railOwn[2 * l + 1] = lv;
  }
  L.railVer += 1;
}

/** addLevels(world, tables, l, end, levels): track levels laid on leg l by its end (0 from, 1 to). */
export function addLevels(world, tables, l, end, levels) {
  const L = world.legs;
  if (!L.railOwn) initRail(world, tables);
  if (!(levels > 0)) return;
  L.railOwn[2 * l + (end ? 1 : 0)] += levels;
  L.railVer += 1;
}

/** sameVals(a, b) -> same length and values (null / undefined match each other). */
function sameVals(a, b) {
  if (!a || !b) return !a && !b;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

const netCache = new WeakMap();
/**
 * railNet(world, tables) -> { cap: Float64Array(nLegs) bulk-units a week (legacy legs: 100 x railLevels goods),
 * w: Float64Array(2 nLegs) seller weight per end (legacy: 0), levels: Float64Array(nLegs) owned + legacy levels,
 * legacy: Uint8Array(nLegs), out: Float64Array(nStates) railfreight a week at full capacity }.
 * Kept while the railway buildings' capacity, method and state and railOwn are unchanged.
 */
export function railNet(world, tables) {
  const L = world.legs, B = world.buildings;
  let c = netCache.get(world);
  if (c && c.pinned && c.res && L.railOwn) return c.res;   // pinRail (traders.runFreight): nothing there changes it
  const G = legGraph(tables), nS = world.dims.nStates;
  if (!L.railOwn) initRail(world, tables);
  if (!c || c.list !== B || c.n !== B.length || c.last !== B[B.length - 1]) {
    const idx = [];
    for (let i = 0; i < B.length; i++) if (B[i].type === RAIL_TYPE) idx.push(i);
    c = { list: B, n: B.length, last: B[B.length - 1], idx, res: null, pinned: false, scratch: null };
    netCache.set(world, c);
  }
  // (Phase 10, speed: the check sums into a kept scratch array; a fresh one is made only when the answer changes)
  const out = c.scratch && c.scratch.length === nS ? c.scratch.fill(0) : (c.scratch = new Float64Array(nS));
  for (const i of c.idx) {
    const b = B[i];
    if (b.type !== RAIL_TYPE) { netCache.delete(world); return railNet(world, tables); }
    // market audit T8 (16 Dec 2026): mothballed levels (and a railway mothballed whole) carry nothing
    const open = b.closed ? 0 : openCap(b);
    if (!(open > 0)) continue;
    out[b.state] += open * railOut(tables, b) * (1 + principleFx(world, world.states.nation[b.state], 'infra'));   // Power Bloc principles: infrastructure (consts.js PRINCIPLES)
  }
  if (c.res && c.ver === L.railVer && c.own === L.railOwn && sameVals(c.lv, L.railLevels) && sameVals(c.pass, L.passBuilt)
    && sameVals(c.res.out, out)) return c.res;
  c.scratch = null;   // `out` becomes the answer's own array
  const own = L.railOwn, size = new Float64Array(G.n), T = new Float64Array(nS);
  for (let l = 0; l < G.n; l++) {
    size[l] = legSize(world, tables, l);
    T[G.from[l]] += own[2 * l] * size[l];
    T[G.to[l]] += own[2 * l + 1] * size[l];
  }
  const cap = new Float64Array(G.n), w = new Float64Array(2 * G.n), levels = new Float64Array(G.n), legacy = new Uint8Array(G.n);
  for (let l = 0; l < G.n; l++) {
    const o0 = own[2 * l], o1 = own[2 * l + 1];
    if (!(o0 + o1 > 0)) {
      if (L.railLevels[l] > 0) { legacy[l] = 1; levels[l] = L.railLevels[l]; cap[l] = CAPACITY.railPerLevel * L.railLevels[l]; }
      continue;
    }
    levels[l] = o0 + o1;
    const a = G.from[l], b = G.to[l];
    const c0 = o0 > 0 && T[a] > 0 ? out[a] * o0 / (T[a] * MODE_FACTOR.rail) : 0;
    const c1 = o1 > 0 && T[b] > 0 ? out[b] * o1 / (T[b] * MODE_FACTOR.rail) : 0;
    cap[l] = c0 + c1;
    if (cap[l] > 0) { w[2 * l] = c0 / cap[l]; w[2 * l + 1] = c1 / cap[l]; }
  }
  c.res = { cap, w, levels, legacy, out, size, sellers: new Map() };   // sellers: sellers()' answers for this answer
  c.ver = L.railVer; c.own = L.railOwn; c.lv = Float64Array.from(L.railLevels); c.pass = L.passBuilt ? Uint8Array.from(L.passBuilt) : null;
  return c.res;
}

/** pinRail(world, tables, on) (speed, as legs.pinPorts): while on, railNet returns its last answer without re-checking
 *  the railway records, railOwn, railLevels or passes. traders.runFreight pins it for the freight stage only (that stage
 *  never changes buildings, track or passes). Returns whether it was pinned before (to restore it). */
export function pinRail(world, tables, on) {
  const was = !!netCache.get(world)?.pinned;
  if (on) railNet(world, tables);
  const c = netCache.get(world);
  if (c) c.pinned = !!on;
  return was;
}

/** railCap(world, tables, l) -> rail capacity of leg l (bulk-units a week; legacy legs goods). */
export const railCap = (world, tables, l) => railNet(world, tables).cap[l];

/** railLevelsOn(world, tables, l) -> track levels on leg l (owned, or legacy map levels). */
export const railLevelsOn = (world, tables, l) => railNet(world, tables).levels[l];

/**
 * sellers(world, tables, l, fromState) -> [[state, weight], ...]: who sells rail freight for leg l, main seller first
 * (the larger weight; ties: the from end). Legacy legs: [[fromState, 1]].
 * Phase 10 (speed): the answer is kept with railNet's answer it comes from (the same list until railNet changes), so the
 * list is shared: callers read it and never change it.
 */
export function sellers(world, tables, l, fromState) {
  const N = railNet(world, tables), key = l * world.dims.nStates + fromState;
  let a = N.sellers?.get(key);
  if (a) return a;
  a = sellersOf(N, tables, l, fromState);
  N.sellers?.set(key, a);
  return a;
}
function sellersOf(N, tables, l, fromState) {
  if (N.legacy[l] || !(N.cap[l] > 0)) return [[fromState, 1]];
  const G = legGraph(tables), w0 = N.w[2 * l], w1 = N.w[2 * l + 1];
  if (!(w1 > 0)) return [[G.from[l], 1]];
  if (!(w0 > 0)) return [[G.to[l], 1]];
  return w1 > w0 ? [[G.to[l], w1], [G.from[l], w0]] : [[G.from[l], w0], [G.to[l], w1]];
}

/** pipeline(world, tables, l) -> bulk-units a week of live railway sites on leg l (as if finished). */
function pipeline(world, tables, l, size, b1) {
  if (!(size > 0)) return 0;
  let p = 0;
  for (const st of world.sites ?? []) if (isLive(st) && st.type === RAIL_TYPE && st.leg === l) p += st.size / size * b1;
  return p;
}

/** gapOf(world, tables, l) -> max(0, want - cap - pipeline): bulk-units a week no line or site carries yet. */
export function gapOf(world, tables, l) {
  const N = railNet(world, tables), b1 = bulkPerLevel(tables);
  return Math.max(0, world.legs.want[l] - N.cap[l] - pipeline(world, tables, l, N.size[l], b1));
}

/**
 * legsAt(world, tables, s) -> [{ leg, end, size, gap, want }] for every leg at state s where a railway may be built
 * (rail allowed, leg open). end = s's end of the leg.
 */
export function legsAt(world, tables, s) {
  const G = legGraph(tables), L = world.legs, outL = [];
  for (let j = G.adjStart[s]; j < G.adjStart[s + 1]; j++) {
    const l = G.adjLeg[j];
    if (L.closed[l]) continue;
    const size = legSize(world, tables, l);
    if (!(size > 0)) continue;
    outL.push({ leg: l, end: G.from[l] === s ? 0 : 1, size, gap: gapOf(world, tables, l), want: L.want[l] });
  }
  return outL;
}

/** bestLegAt(world, tables, s) -> the leg at s with the largest gap (then want, then lower index), or null. */
export function bestLegAt(world, tables, s) {
  let best = null;
  for (const x of legsAt(world, tables, s)) {
    if (!best || x.gap > best.gap || (x.gap === best.gap && (x.want > best.want || (x.want === best.want && x.leg < best.leg)))) best = x;
  }
  return best;
}

/** finishSite(world, tables, site): a finished railway site lays size / leg size track levels on its leg. */
export function finishSite(world, tables, site) {
  if (site.type !== RAIL_TYPE || !(site.leg >= 0)) return;
  const size = legSize(world, tables, site.leg);
  if (size > 0) addLevels(world, tables, site.leg, site.end, site.size / size);
}
