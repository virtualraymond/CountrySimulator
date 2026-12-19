// Trade centres (markets-trade.md "Traders do the routing", Raymond 18 Dec 2026): every state has exactly one, a building that is
// never built or demolished, where all trade in that state is seen. It belongs to the nation's owners, whose cash the traders
// spend, so its wages and paper are a cost of trade (firms.cover pays its bill from ownersCash). Cost only: it never limits a route.
// Its size follows the goods routes carry into and out of the state, as Victoria 3's building_trade_center grows when its trade
// capacity is used up and shrinks when 10% of it is spare (defines AUTO_DOWNSIZE_BUILDING_MIN_UNUSED_TRADE_CAPACITY_FRACTION),
// but by resizing at month end, with no construction.

import { makeBuilding, levelsOf } from '../state.js';
import { HOLDER } from '../money.js';
import { initFirm } from '../finance/firms.js';
import { normShares } from '../finance/shares.js';
import { ensureStaff } from '../labour/market.js';
import { BLOC } from '../politics/consts.js';
import { fx as principleFx, fxTexts } from '../politics/principles.js';

export const TRADE_CENTRE = 'trade_centre';
// Goods units a week (into plus out of the state) one level handles. Scaling constant, not Victoria 3's (its 10 trade capacity
// per level would need about 2,900 levels here): fitted so the 1836 start needs about the levels the nine old centres had.
export const UNITS_PER_LEVEL = 4800;
/** perLevel(world, nation) -> goods units a week one level handles: UNITS_PER_LEVEL, 25% more in the states of an active Power Bloc's leader
 *  (V3 identity_trade_league state_trade_capacity_mult 0.25; world.diplo.union[n] === n marks a leader of a bloc of 2+ members). */
export const perLevel = (world, nation) => UNITS_PER_LEVEL * (1 + (nation >= 0 && world.diplo?.union?.[nation] === nation ? BLOC.TRADE_CAPACITY : 0)
  + (nation >= 0 ? principleFx(world, nation, 'tradeCap') : 0));   // + External trade (design/unrest-diplomacy.md; consts.js PRINCIPLES)
export const SPARE = 0.1;               // V3: shrink once 10% of the capacity is unused

/** isFixedType(type) -> the type is never built, idled or demolished by anyone. */
export const isFixedType = (type) => type === TRADE_CENTRE || type === 'school';   // the school is the Schools institution's staff (core/progress/schools.js)

const hasRow = (tables) => tables.buildings?.index?.has(TRADE_CENTRE) === true;

/** carried(r) -> goods a week a route carries: its smoothed shipments (route.avg), or before its first week what traders plan (flow). */
const carried = (r) => r.avg ?? r.flow ?? 0;

/** stateTrade(world) -> Float64Array per state: goods a week routes carry into and out of it (carried). */
export function stateTrade(world) {
  const out = new Float64Array(world.dims.nStates);
  for (const r of world.trade?.routes ?? []) {
    const q = carried(r);
    if (!(q > 0)) continue;
    if (r.src >= 0) out[r.src] += q;
    if (r.dst >= 0) out[r.dst] += q;
  }
  return out;
}

/** resized(cap, units) -> the new capacity: up to the trade at once, down only once over SPARE of it is unused, to 10% spare. */
export function resized(cap, units, per = UNITS_PER_LEVEL) {
  const need = units / per;
  if (need > cap) return need;
  if (need < cap * (1 - SPARE)) return need / (1 - SPARE);
  return cap;
}

function setCapacity(world, bd, cap) {
  bd.capacity = cap;
  bd.built = cap;
  bd.levels = levelsOf(cap);
  normShares(world, bd);
}

/** owned(world, bd): the nation's owners hold the whole centre (one share); its run is never capped by a budget line. */
function owned(world, bd) {
  bd.ownerType = HOLDER.OWNERS;
  bd.ownerNation = world.states.nation[bd.state];
  delete bd.purpose;
  if (Array.isArray(bd.shares) && bd.shares.length > 1) bd.shares = bd.shares.slice(0, 1);
  bd.mothballed = false; bd.hold = false;
  if (bd.moth) bd.moth = 0;
  if (world.fiscal) bd.runCap = 1;
  normShares(world, bd);
}

/**
 * ensureCentres(world, tables) -> number added. One open trade centre per state: adds the missing ones (sized to the state's
 * trade now), gives every one to its nation's owners. New games and old saves alike. No-op on tables without the row.
 */
export function ensureCentres(world, tables) {
  if (!hasRow(tables)) return 0;
  const nS = world.dims.nStates, have = new Int32Array(nS).fill(-1);
  world.buildings.forEach((bd, b) => { if (bd.type === TRADE_CENTRE && !bd.closed && have[bd.state] < 0) have[bd.state] = b; });
  const units = stateTrade(world);
  let added = 0;
  for (let s = 0; s < nS; s++) {
    if (have[s] >= 0) { owned(world, world.buildings[have[s]]); continue; }
    const b = world.buildings.length;
    const bd = makeBuilding(tables, { id: `${tables.states.rows[s].id}:${TRADE_CENTRE}`, type: TRADE_CENTRE, state: s, capacity: units[s] / perLevel(world, world.states.nation[s]) });
    world.buildings.push(bd);
    initFirm(world, tables, b);
    if (world.fiscal) bd.profitMonth = 0;
    owned(world, bd);
    if (world.labour?.wage) ensureStaff(world, tables, bd, world.week);
    added++;
  }
  return added;
}

/** sizeCentres(ctx): month end. Each trade centre follows its state's trade (resized). */
export function sizeCentres(ctx) {
  const { world, tables } = ctx;
  if (!hasRow(tables)) return;
  const units = stateTrade(world);
  for (const bd of world.buildings) {
    if (bd.type !== TRADE_CENTRE || bd.closed) continue;
    const cap = resized(bd.capacity, units[bd.state], perLevel(world, world.states.nation[bd.state]));
    if (cap !== bd.capacity) setCapacity(world, bd, cap);
  }
}

/**
 * tradeView(world, tables, s) -> the trade centre page: every route into or out of state s. { units, need (levels the trade asks),
 * goods: [{ good, in, out, value }] (largest first), partners: [{ name, state | region, in, out }] (largest first) }. value: landed
 * price x units a week. Read-only.
 */
export function tradeView(world, tables, s) {
  const goods = new Map(), partners = new Map();
  let units = 0;
  const ends = (r) => [r.src === s ? 'out' : 'in', r.src === s ? r.dst : r.src];
  for (const r of world.trade?.routes ?? []) {
    if (r.src !== s && r.dst !== s) continue;
    const q = carried(r);
    if (!(q > 0)) continue;
    const [dir, other] = ends(r);
    units += q;
    const gid = tables.goods.rows[r.good]?.id ?? String(r.good);
    const g = goods.get(gid) ?? { good: gid, in: 0, out: 0, value: 0 };
    g[dir] += q; g.value += q * (r.landed ?? 0); goods.set(gid, g);
    const key = other >= 0 ? `s${other}` : `r${-1 - other}`;
    const p = partners.get(key) ?? (other >= 0 ? { name: tables.states.rows[other]?.name ?? tables.states.rows[other]?.id, state: tables.states.rows[other]?.id, in: 0, out: 0 }
      : { name: tables.overseas?.rows?.[-1 - other]?.name ?? 'Overseas', region: -1 - other, in: 0, out: 0 });
    p[dir] += q; partners.set(key, p);
  }
  const big = (a, b) => (b.in + b.out) - (a.in + a.out);
  const n = world.states.nation[s], per = perLevel(world, n);
  // why one level handles what it does: the Trade League leader's identity, then each principle (External trade)
  const lines = [...(n >= 0 && world.diplo?.union?.[n] === n ? [`Trade League leader +${Math.round(BLOC.TRADE_CAPACITY * 100)}%`] : []), ...(n >= 0 ? fxTexts(world, n, ['tradeCap']) : [])];
  return { units, per, base: UNITS_PER_LEVEL, lines, need: units / per, goods: [...goods.values()].sort(big), partners: [...partners.values()].sort(big) };
}
