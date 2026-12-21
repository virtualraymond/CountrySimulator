// Legs and freight (Phase 2, package A). The leg graph, which carrier serves each mode, freight units per
// unit of goods by bulk, bulk class, terrain and mode, leg capacity, transit time and the freight floor.
// Contract: core/trade/CONTRACTS.md. Spec: markets.md s.3, world.md s.1-3, goods.md s.1 and s.2.7.
// Pure helpers marked DONE are fixed by the contract; the package A bodies follow them.

import { listServices, openCap } from '../state.js';
import { RUNNING_COST_SERVICES, FREIGHT_FLOOR, serviceIndex, nServicesOf } from '../services.js';
// The freight floor's own limits (the same numbers the old price band had; the market itself has no floor or ceiling now).
const FLOOR_MIN = 0.25, FLOOR_MAX = 1.75;
import { recipeOf } from '../production.js';
import { wageWeek } from '../households.js';
import { initRail, railCap, railNet, sellers, WANT_EMA, pinRail } from './rail.js';

/** Modes of a leg. Stable small ints (stored in Int8Array route leg lists). */
export const MODE = Object.freeze({ ROAD: 0, RIVER: 1, CANAL: 2, RAIL: 3, COAST: 4, SEA: 5 });
export const MODE_IDS = Object.freeze(['road', 'river', 'canal', 'rail', 'coast', 'sea']);

/** Which freight service (services axis id) a mode buys, in the state where the leg starts (markets s.3.1). */
export const MODE_SERVICE = Object.freeze(['haulage', 'haulage', 'haulage', 'railfreight', 'shipping', 'shipping']);

/**
 * Mode factors (world.md s.1, decided / PROVISIONAL D7). Freight units per unit of bulk per unit of leg length
 * (sea: per sail week; coast: flat per unit of bulk, length ignored). One freight unit carries ten times what it
 * did before 18 Dec 2026 (Raymond): every factor here is a tenth, and the goods-unit capacities below ten times.
 */
export const MODE_FACTOR = Object.freeze({
  road: 0.100, riverDown: 0.025, riverUp: 0.040, canal: 0.020, rail: 0.0125,
  seaSail: 0.006, seaSteam: 0.0033, coastSail: 0.015, coastSteam: 0.010,
});

/** Terrain factors [road, rail] (world.md s.1, v2 column). rail null = no rail allowed. */
export const TERRAIN = Object.freeze({
  Plains: [1.0, 1.0], Steppe: [1.0, 1.0], Forest: [1.3, 1.3], Wetlands: [1.8, 2.0], Hills: [1.5, 1.7],
  Highlands: [2.5, 3.0], MountainPass: [2.5, 3.5], MountainNoPass: [4.0, null],
});

/** Capacity in goods units a week (world.md s.1; goods.md s.2.7). Road unlimited. Rail per level. A port has no goods cap:
 *  its limit is the shipping it makes, priced (portCapacity). */
export const CAPACITY = Object.freeze({ river: 400, canal: 600, railPerLevel: 1000 });

/** Transit weeks (markets s.3.5): legs per week by mode; sea = sail weeks (steam halves). */
export const LEGS_PER_WEEK = Object.freeze({ road: 1, river: 2, canal: 2, rail: 4 });

/** Bulk classes (goods.md s.1 badges). LOCAL never leaves its state; SELF (ships) pays no freight. */
export const CLS = Object.freeze({ BULK: 0, GENERAL: 1, FINE: 2, LOCAL: 3, SELF: 4 });

/**
 * CLASS_MODE[cls][mode]: extra multiplier on freight units by bulk class and mode ("how much each carrier helps
 * each class"). PROVISIONAL hook: all 1.0, so freight = bulk x length x terrain x mode exactly as decided
 * (goods.md: classes set how many units a good needs through bulk, not which service carries it). Tune in build.
 */
export const CLASS_MODE = Object.freeze([
  Object.freeze([1, 1, 1, 1, 1, 1]), Object.freeze([1, 1, 1, 1, 1, 1]), Object.freeze([1, 1, 1, 1, 1, 1]),
]);

// Paths price one bulk unit. Equal mode multipliers give identical edges,
// including ties. Self-propelled goods and local goods have special costs.
const pathClasses = CLASS_MODE.map(row =>
  CLASS_MODE.findIndex(other => row.every((k, m) => k === other[m])));
export const pathClass = cls => pathClasses[cls] ?? cls;

/**
 * bulkClassOf(row) -> CLS. DONE. row.bulkClass if given ('bulk'|'general'|'fine'|'local'), else from goods.md:
 * row.local or a service -> LOCAL; id 'clippers' / 'steamers' or bulk null with sailsItself -> SELF; bulk >= 0.8 BULK;
 * bulk <= 0.1 FINE; else GENERAL.
 */
export function bulkClassOf(row) {
  const named = { bulk: CLS.BULK, general: CLS.GENERAL, fine: CLS.FINE, local: CLS.LOCAL, self: CLS.SELF };
  if (typeof row.bulkClass === 'string' && row.bulkClass in named) return named[row.bulkClass];
  if (row.local === true || row.kind === 'freight' || row.kind === 'service') return CLS.LOCAL;
  if (row.id === 'clippers' || row.id === 'steamers') return CLS.SELF;
  if (typeof row.bulk !== 'number') return CLS.LOCAL;
  if (row.bulk >= 0.8) return CLS.BULK;
  if (row.bulk <= 0.1) return CLS.FINE;
  return CLS.GENERAL;
}

/**
 * goodFreight(tables) -> { bulk: Float64Array(nGoods), cls: Int8Array(nGoods) } (cached per tables). DONE.
 * bulk 0 for LOCAL and SELF goods.
 */
const gfCache = new WeakMap();
export function goodFreight(tables) {
  let r = gfCache.get(tables);
  if (r) return r;
  const rows = tables.goods.rows;
  const cls = Int8Array.from(rows, bulkClassOf);
  const bulk = Float64Array.from(rows, (row, g) => (cls[g] >= CLS.LOCAL ? 0 : row.bulk));
  r = { bulk, cls };
  gfCache.set(tables, r);
  return r;
}

/**
 * terrainFactors(legRow) -> [road, rail|null]. DONE. Aurelith rows carry roadFactor / railFactor (pass false and
 * terrain Mountain: rail null); test maps carry a numeric terrain used for both; a string terrain uses TERRAIN.
 */
export function terrainFactors(legRow) {
  if (typeof legRow.roadFactor === 'number') {
    const noRail = /mountain/i.test(String(legRow.terrain)) && legRow.pass === false;
    return [legRow.roadFactor, noRail ? null : legRow.railFactor];
  }
  if (typeof legRow.terrain === 'number') return [legRow.terrain, legRow.terrain];
  return TERRAIN[legRow.terrain] ?? TERRAIN.Plains;
}

/**
 * freightUnits(bulk, cls, mode, { length = 1, terrain = [1, 1], downstream = true, steam = false, sailWeeks = 0 })
 * -> freight units (of the mode's service) to move ONE unit of a good over one leg. DONE.
 *   road  bulk x length x terrainRoad x 0.100
 *   river bulk x length x terrainRoad x (0.025 down | 0.040 up)
 *   canal bulk x length x terrainRoad x 0.020
 *   rail  bulk x length x terrainRail x 0.0125     (terrainRail null -> Infinity: no rail)
 *   coast bulk x (0.015 | 0.010 steam port)            (length and terrain ignored)
 *   sea   bulk x sailWeeks x (0.006 | 0.0033 steam)
 * times CLASS_MODE[cls][mode]. LOCAL -> Infinity (cannot leave); SELF -> 0.
 * Check (markets worked example 3): grain bulk 1.0 Highlands + Hills + Plains by road = 0.5; by rail 0.071.
 */
export function freightUnits(bulk, cls, mode, { length = 1, terrain = [1, 1], downstream = true, steam = false, sailWeeks = 0 } = {}) {
  return freightUnitsAt(bulk, cls, mode, length, terrain[0], terrain[1], downstream, steam, sailWeeks);
}
/** freightUnitsAt(bulk, cls, mode, length, tRoad, tRail, downstream, steam, sailWeeks): freightUnits with the options
 *  as plain arguments (terrain = [tRoad, tRail]; tRail null = no rail). P10 speed-cold: the hot callers (traders.legUnits,
 *  modeUnits) make no options object or terrain array per call; the same products in the same order. */
export function freightUnitsAt(bulk, cls, mode, length, tRoad, tRail, downstream, steam, sailWeeks) {
  if (cls === CLS.LOCAL) return Infinity;
  if (cls === CLS.SELF) return 0;
  const k = CLASS_MODE[cls]?.[mode] ?? 1;
  switch (mode) {
    case MODE.ROAD: return bulk * length * tRoad * MODE_FACTOR.road * k;
    case MODE.RIVER: return bulk * length * tRoad * (downstream ? MODE_FACTOR.riverDown : MODE_FACTOR.riverUp) * k;
    case MODE.CANAL: return bulk * length * tRoad * MODE_FACTOR.canal * k;
    case MODE.RAIL: return tRail == null ? Infinity : bulk * length * tRail * MODE_FACTOR.rail * k;
    case MODE.COAST: return bulk * (steam ? MODE_FACTOR.coastSteam : MODE_FACTOR.coastSail) * k;
    case MODE.SEA: return bulk * sailWeeks * (steam ? MODE_FACTOR.seaSteam : MODE_FACTOR.seaSail) * k;
    default: throw new Error(`legs: unknown mode ${mode}`);
  }
}

/**
 * transitWeeks(legModes: number[], sailWeeks = 0, steam = false) -> whole weeks, at least 1. DONE.
 * road 1 per leg; river and canal 1 per 2 legs; rail 1 per 4 legs (each group rounded up separately); coast 0;
 * sea = sail weeks (steam halves, rounded up).
 */
export function transitWeeks(legModes, sailWeeks = 0, steam = false) {
  let road = 0, water = 0, rail = 0;
  for (const m of legModes) {
    if (m === MODE.ROAD) road++;
    else if (m === MODE.RIVER || m === MODE.CANAL) water++;
    else if (m === MODE.RAIL) rail++;
  }
  const sea = sailWeeks > 0 ? Math.ceil(steam ? sailWeeks / 2 : sailWeeks) : 0;
  return Math.max(1, road + Math.ceil(water / LEGS_PER_WEEK.river) + Math.ceil(rail / LEGS_PER_WEEK.rail) + sea);
}

// ---- package A (filled) ----

/** Sail weeks of one sea hop between two Aurelith ports on a map without a sea_legs table (test maps). The full map
 *  reads sea_legs (specs/P8-map-start.md s.8.1): seaHopWeeks. */
export const SEA_WEEKS_PER_HOP = 1;
/** A built mountain pass (world.md s.1; specs/P8-map-start.md s.8.1): road 2.5, rail 3.5. Before it: the row's road
 *  factor (4.0) and no rail (issue D1). */
export const PASS_BUILT = Object.freeze({ road: 2.5, rail: 3.5 });
/**
 * Goods freight turned away, per state (17 Dec 2026, for the Freight bottlenecks map mode). world.legs.heldWk (this
 * week) and world.legs.held (running average, HELD_EMA a week), Float64Array(nStates x HELD.N), goods units a week:
 * haulage / railfreight / shipping = goods held back because the state sold too little of that freight service
 * (traders.dispatch, by the worst-filled step of each route, the state selling it); port = orders cut at a full port
 * (allocateCapacity). world.legs.over (nLegs x modes): requests over a river / canal / rail leg's capacity, sent by
 * road. world.legs.shortPts (nStates x 3, same average): freight points wanted but not sold, max(0, services.demand -
 * supply), for haulage / railfreight / shipping. Read-only reporting: nothing in the simulation reads these arrays.
 * Made on first use (old saves).
 */
export const HELD = Object.freeze({ haulage: 0, railfreight: 1, shipping: 2, port: 3, N: 4 });
export const HELD_EMA = 0.25;
export function heldArrays(world) {
  const L = world.legs, n = world.dims.nStates * HELD.N;
  if (!L.heldWk || L.heldWk.length !== n) L.heldWk = new Float64Array(n);
  if (!L.held || L.held.length !== n) L.held = new Float64Array(n);
  if (!L.shortPts || L.shortPts.length !== world.dims.nStates * 3) L.shortPts = new Float64Array(world.dims.nStates * 3);
  return L;
}
/** foldHeld(world, tables): this week's goods turned away and freight points short into the running averages
 *  (traders.dispatch, end of the week's freight, after services.clearServices recorded demand and supply). */
export function foldHeld(world, tables) {
  const L = heldArrays(world), a = L.held, w = L.heldWk;
  for (let i = 0; i < a.length; i++) a[i] += HELD_EMA * (w[i] - a[i]);
  const sv = world.services, list = listServices(tables), nK = list.length, sp = L.shortPts;
  if (!sv?.demand || !sv?.supply) return;
  for (let j = 0; j < 3; j++) {
    const k = list.findIndex((r) => r.id === HELD_IDS[j]);
    if (k < 0) continue;
    for (let s = 0; s < world.dims.nStates; s++) {
      const i = s * nK + k, gap = Math.max(0, (sv.demand[i] || 0) - (sv.supply[i] || 0));
      sp[s * 3 + j] += HELD_EMA * (gap - sp[s * 3 + j]);
    }
  }
}
/** Service ids of HELD slots 0-2. */
export const HELD_IDS = Object.freeze(['haulage', 'railfreight', 'shipping']);

/** Building type that makes shipping; a coast leg exists only where it stands. */
export const PORT_TYPE = 'port';
/** Weekly coast capacity: unlimited where a port stands, none elsewhere. As in Victoria 3, where shipping a unit of goods
 *  costs merchant marine (GOODS_DEFAULT_MERCHANT_MARINE_COST_MULTIPLIER) and a port has no other goods limit, a port's
 *  limit is the shipping it makes: goods wait when shipping is short, and its price tells owners to build (18 Dec 2026). */
export const portCapacity = (levels) => (levels > 0 ? Infinity : 0);
/** freeFreight(world) -> true while the debug switch world.trade.freeFreight is on (command debug_free_freight,
 *  Freight screen): routes pay no freight and every port, river, canal and rail leg that exists has no capacity limit.
 *  Paths, modes and transit times are unchanged. A price-system test only (Raymond, 17 Dec 2026). */
export const freeFreight = (world) => world?.trade?.freeFreight === true;

const NM = 6; // modes per leg in world.legs.used / full

/**
 * River direction of a leg: +1 navigable downstream from -> to, -1 downstream to -> from, 0 not navigable.
 * Test maps: modes include 'river' (+1, or row.riverDir). Aurelith: river text '(navigable)'; direction from
 * row.riverDir if given, else toward the endpoint with a sea zone (the mouth), else +1 (PROVISIONAL: no rivers
 * table in data yet; map.md s.10 has the source-to-mouth order).
 */
function riverOf(row, sFrom, sTo) {
  if (Array.isArray(row.modes)) return row.modes.includes('river') ? (row.riverDir === -1 ? -1 : 1) : 0;
  // Full map (P8-map s.4.3): river id + navigable flag + riverDir (+1 water flows from -> to).
  if (typeof row.navigable === 'boolean') return row.navigable ? (row.riverDir === -1 ? -1 : 1) : 0;
  if (typeof row.river !== 'string' || !/\(navigable\)/i.test(row.river)) return 0;
  if (row.riverDir === -1 || row.riverDir === 1) return row.riverDir;
  const za = sFrom.seaZone != null, zb = sTo.seaZone != null;
  return za && !zb ? -1 : 1;
}

const graphCache = new WeakMap();
/**
 * legGraph(tables) -> static leg graph (cached per tables; never saved).
 * { n, ids: string[], from: Int32Array, to: Int32Array, length: Float64Array, road: Float64Array,
 *   rail: Float64Array (NaN = no rail), river: Int8Array (0 none, +1 navigable downstream from->to, -1 upstream),
 *   pass: Uint8Array, canalSite: Uint8Array, border: Uint8Array (states of different nations),
 *   seaZone: Int32Array(nStates) (-1 inland; sea_zones row index when that table exists, else zones numbered in
 *   order of first appearance in states rows), zones: string[], harbour: Uint8Array(nStates),
 *   needsPass: Uint8Array (P8-map: road 4.0 / no rail until world.legs.passBuilt),
 *   sailWeeks: Float64Array(nZones x nZones) | null (sea_legs; null -> SEA_WEEKS_PER_HOP),
 *   adjStart: Int32Array(nStates + 1), adjLeg: Int32Array, adjTo: Int32Array }   (CSR, both directions, leg row order)
 * Length: row.length, default 1 (an average land leg). Test maps: modes without 'rail' -> rail NaN; 'canal' -> canal site.
 */
export function legGraph(tables) {
  let g = graphCache.get(tables);
  if (g) return g;
  const S = tables.states.rows, nS = S.length;
  const rows = tables.legs?.rows ?? [];
  const n = rows.length;
  const from = new Int32Array(n), to = new Int32Array(n), length = new Float64Array(n), road = new Float64Array(n);
  const rail = new Float64Array(n), river = new Int8Array(n), pass = new Uint8Array(n), canalSite = new Uint8Array(n);
  const border = new Uint8Array(n), needsPass = new Uint8Array(n);
  const ids = rows.map((r) => r.id);
  const nationOf = (s) => S[s].nation;
  rows.forEach((r, l) => {
    const a = tables.states.index.get(r.from), b = tables.states.index.get(r.to);
    if (a === undefined || b === undefined) throw new Error(`legs: leg "${r.id}" names an unknown state`);
    from[l] = a; to[l] = b;
    length[l] = typeof r.length === 'number' ? r.length : 1;
    const [tr, tl] = terrainFactors(r);
    road[l] = tr;
    rail[l] = tl == null || (Array.isArray(r.modes) && !r.modes.includes('rail')) ? NaN : tl;
    river[l] = riverOf(r, S[a], S[b]);
    pass[l] = r.pass === true ? 1 : 0;
    needsPass[l] = r.needsPass === true ? 1 : 0;
    canalSite[l] = (Array.isArray(r.modes) && r.modes.includes('canal')) || (r.canalSite != null && r.canalSite !== false) ? 1 : 0;
    border[l] = typeof r.border === 'boolean' ? (r.border ? 1 : 0) : (nationOf(a) !== nationOf(b) ? 1 : 0);
  });
  const Z = tables.sea_zones;
  const zones = Z ? Z.rows.map((r) => r.id) : [], seaZone = new Int32Array(nS).fill(-1), harbour = new Uint8Array(nS);
  S.forEach((row, s) => {
    harbour[s] = typeof row.harbour === 'number' ? row.harbour : 0;
    const z = row.seaZone;
    if (typeof z === 'number') seaZone[s] = z;
    else if (Z && typeof z === 'string' && z) {
      const i = Z.index.get(z);
      if (i === undefined) throw new Error(`legs: state "${row.id}" names unknown sea zone "${z}"`);
      seaZone[s] = i;
    } else if (typeof z === 'string' && z) {
      let i = zones.indexOf(z);
      if (i < 0) { i = zones.length; zones.push(z); }
      seaZone[s] = i;
    }
  });
  const adjStart = new Int32Array(nS + 1);
  for (let l = 0; l < n; l++) { adjStart[from[l] + 1]++; adjStart[to[l] + 1]++; }
  for (let s = 0; s < nS; s++) adjStart[s + 1] += adjStart[s];
  const fill = adjStart.slice(0, nS), adjLeg = new Int32Array(2 * n), adjTo = new Int32Array(2 * n);
  for (let l = 0; l < n; l++) {
    let j = fill[from[l]]++; adjLeg[j] = l; adjTo[j] = to[l];
    j = fill[to[l]]++; adjLeg[j] = l; adjTo[j] = from[l];
  }
  // Sail weeks between zones (sea_legs, P8-map s.4.4): 0 inside one zone; null without the table.
  let sailWeeks = null;
  if (Z && tables.sea_legs) {
    const nZ = Z.rows.length;
    sailWeeks = new Float64Array(nZ * nZ);
    for (const r of tables.sea_legs.rows) {
      const a = Z.index.get(r.from), b = Z.index.get(r.to);
      if (a === undefined || b === undefined) throw new Error(`legs: sea leg "${r.id}" names an unknown zone`);
      sailWeeks[a * nZ + b] = r.sailWeeks; sailWeeks[b * nZ + a] = r.sailWeeks;
    }
  }
  g = Object.freeze({ n, ids, from, to, length, road, rail, river, pass, canalSite, border, seaZone, zones, harbour,
    needsPass, sailWeeks, adjStart, adjLeg, adjTo });
  graphCache.set(tables, g);
  return g;
}

/**
 * seaHopWeeks(G, a, b) -> sail weeks of a sea hop from port state a to port state b: sea_legs between their zones
 * (0 in one zone; P8-map s.8.1), else SEA_WEEKS_PER_HOP (maps without a sea_legs table).
 */
export function seaHopWeeks(G, a, b) {
  if (!G.sailWeeks || !(a >= 0) || !(b >= 0)) return SEA_WEEKS_PER_HOP;
  const za = G.seaZone[a], zb = G.seaZone[b];
  if (za < 0 || zb < 0) return SEA_WEEKS_PER_HOP;
  return G.sailWeeks[za * G.zones.length + zb];
}

/** passOpen(world, G, l) -> 1 when leg l needs a pass and it has been built (world.legs.passBuilt), else 0. */
const passOpen = (world, G, l) => (G.needsPass[l] && world?.legs?.passBuilt?.[l] ? 1 : 0);

/**
 * legTerrain(world, G, l) -> [road, rail | null]: the static factors, or PASS_BUILT on a needsPass leg whose pass is
 * built (P8-map s.8.1: read here, not baked into the static graph).
 */
export function legTerrain(world, G, l) {
  if (passOpen(world, G, l)) return [PASS_BUILT.road, PASS_BUILT.rail];
  return [G.road[l], Number.isNaN(G.rail[l]) ? null : G.rail[l]];
}

/** Rail levels on a leg have no cap (Raymond, 16 Dec 2026): terrain sets the rail factor and the pass rule only. */

/**
 * buildPass(ctx, l): the pass on needsPass leg l is built (P6 works call it): road 2.5, rail 3.5 from now. Reason
 * kind 'freight', actor { type: 'leg', id }, act 'pass'. No money or goods move here (the works pay for it).
 */
export function buildPass(ctx, l) {
  const G = legGraph(ctx.tables), L = ctx.world.legs;
  if (!G.needsPass[l]) throw new Error(`legs: leg "${G.ids[l]}" needs no pass`);
  if (!L.passBuilt) L.passBuilt = new Uint8Array(G.n);
  if (L.passBuilt[l]) return;
  L.passBuilt[l] = 1;
  ctx.reason({ kind: 'freight', actor: { type: 'leg', id: G.ids[l] }, act: 'pass' });
}

/**
 * initLegs(world, tables): adds world.legs (saved), and world.services.floor when missing.
 * world.legs = { railLevels: Float64Array(nLegs) (from legs rows railLevels, default 0), canal: Uint8Array (rows
 *   canal true, or test-map modes 'canal'), closed: Uint8Array (player override 'close_leg'),
 *   used: Float64Array(nLegs * 6), full: Uint8Array(nLegs * 6),
 *   portUsed: Float64Array(nStates) (coast handling booked this week at each port), portFull: Uint8Array(nStates),
 *   passBuilt: Uint8Array(nLegs) only on maps with needsPass legs (P8-map; 0 = not built) }.
 * world.services.floor: Float64Array(nStates x nServices), 0.7 for the freight services, 0.25 otherwise.
 */
export function initLegs(world, tables) {
  const G = legGraph(tables), rows = tables.legs?.rows ?? [], nS = world.dims.nStates;
  const railLevels = Float64Array.from(rows, (r) => (typeof r.railLevels === 'number' ? r.railLevels : 0));
  const canal = Uint8Array.from(rows, (r) => (r.canal === true || (Array.isArray(r.modes) && r.modes.includes('canal')) ? 1 : 0));
  world.legs = {
    railLevels, canal, closed: new Uint8Array(G.n),
    used: new Float64Array(G.n * NM), full: new Uint8Array(G.n * NM),
    portUsed: new Float64Array(nS), portFull: new Uint8Array(nS),
  };
  if (G.needsPass.some((x) => x === 1)) world.legs.passBuilt = new Uint8Array(G.n);
  initRail(world, tables);   // P10 rail lines: owned track levels, traffic average (rail.js)
  if (!world.services.floor) {
    const list = listServices(tables), nK = list.length;
    const floor = new Float64Array(nS * nK);
    for (let s = 0; s < nS; s++) for (let k = 0; k < nK; k++) {
      floor[s * nK + k] = RUNNING_COST_SERVICES.includes(list[k].id) ? FREIGHT_FLOOR : FLOOR_MIN;
    }
    world.services.floor = floor;
  }
}

/**
 * ports(world, tables) -> { levels: Float64Array(nStates), steam: Uint8Array(nStates) }: port building levels per
 * state (OPEN capacity of PORT_TYPE buildings: closed ports, mothballed ports and mothballed levels carry nothing,
 * market audit T8 of 16 Dec 2026) and whether any of them runs a steam method (method id without 'sail'; test-model
 * ports have no method: sail). Scanned on call (buildings change).
 */
export function ports(world, tables) {
  // P8-start (speed on the full map: routeCosts calls this per route): the port buildings' indices are cached per
  // buildings array and length; levels and steam are recomputed from those few records on every call, so a capacity
  // or method change is always seen. A port added or removed changes the length, the last record or the array: rescan.
  const B = world.buildings;
  let c = portCache.get(world);
  if (!c || c.list !== B || c.n !== B.length || c.last !== B[B.length - 1]) {
    const idx = [];
    for (let i = 0; i < B.length; i++) if (B[i].type === PORT_TYPE) idx.push(i);
    c = { list: B, n: B.length, last: B[B.length - 1], idx };
    portCache.set(world, c);
  }
  // seam-2 (speed: ports() is called per route, ~50 ms a week on the full map): the last answer is kept with each
  // port's capacity and method and reused only while every one of them is unchanged (same result, no rebuild).
  // Callers only read the arrays.
  if (c.res && c.pinned) return c.res;   // inside traders.runFreight (pinPorts): no stage step there changes buildings
  const free = freeFreight(world);
  if (c.res) {
    let same = c.res.free === free;   // the debug switch: a new answer, so unit records and route lists are rebuilt
    for (let j = 0; j < c.idx.length; j++) {
      const b = B[c.idx[j]];
      if (b.type !== PORT_TYPE || b.capacity !== c.cap[j] || b.method !== c.meth[j] || b.state !== c.st[j]
        || openCap(b) !== c.open[j] || !!b.closed !== c.shut[j]) { same = false; break; }
    }
    if (same) return c.res;
  }
  const nS = world.dims.nStates, levels = new Float64Array(nS), steam = new Uint8Array(nS);
  const nP = c.idx.length;
  c.cap = new Array(nP); c.meth = new Array(nP); c.st = new Array(nP); c.open = new Array(nP); c.shut = new Array(nP);
  for (let j = 0; j < nP; j++) {
    const b = B[c.idx[j]];
    if (b.type !== PORT_TYPE) { portCache.delete(world); return ports(world, tables); } // reordered: rescan
    const open = openCap(b);
    c.cap[j] = b.capacity; c.meth[j] = b.method; c.st[j] = b.state; c.open[j] = open; c.shut[j] = !!b.closed;
    if (b.closed || !(open > 0)) continue;           // market audit T8: only open levels of a working port carry
    levels[b.state] += open;
    if (typeof b.method === 'string' && !/sail/i.test(b.method)) steam[b.state] = 1;
  }
  c.res = { levels, steam, free };
  return c.res;
}

/** pinPorts(world, tables, on) (seam-2, speed): while on, ports() returns its last answer without re-checking the port
 *  records. traders.runFreight pins it for the freight stage only (that stage never changes buildings). */
export function pinPorts(world, tables, on) {
  if (on) ports(world, tables);
  const c = portCache.get(world);
  if (c) c.pinned = !!on;
  if (world.legs?.railOwn) pinRail(world, tables, on);   // the railway lines likewise (rail.pinRail; Phase 10 speed)
}
const portCache = new WeakMap();

/**
 * legCapacity(world, tables, l, mode) -> goods units a week.
 * Land modes (l = leg index): road Infinity; river 40 if navigable; canal 60 if world.legs.canal[l]; rail
 * 100 x railLevels[l] (0 where rail is not allowed); closed leg 0 for every mode.
 * COAST: l = the PORT STATE index -> unlimited where a port stands, else 0 (portCapacity). SEA: Infinity.
 */
export function legCapacity(world, tables, l, mode) {
  const cap = capacityOf(world, tables, l, mode);
  return cap > 0 && freeFreight(world) ? Infinity : cap;   // debug switch: a mode that exists has no limit
}
function capacityOf(world, tables, l, mode) {
  if (mode === MODE.SEA) return Infinity;
  if (mode === MODE.COAST) return portCapacity(ports(world, tables).levels[l]);
  const G = legGraph(tables), L = world.legs;
  if (L?.closed[l]) return 0;
  switch (mode) {
    case MODE.ROAD: return Infinity;
    case MODE.RIVER: return G.river[l] !== 0 ? CAPACITY.river : 0;
    case MODE.CANAL: return L?.canal[l] ? CAPACITY.canal : 0;
    // P10 rail lines: bulk-units a week from the owning railways (rail.js); legacy legs 1000 x railLevels goods
    case MODE.RAIL: return Number.isNaN(G.rail[l]) && !passOpen(world, G, l) ? 0 : (L ? railCap(world, tables, l) : 0);
    default: throw new Error(`legs: unknown mode ${mode}`);
  }
}

/** servicePrice(world, tables, s, mode) -> price of the mode's freight service in state s (Infinity if absent). */
function servicePrice(world, tables, s, mode) {
  const k = serviceIndex(tables, MODE_SERVICE[mode]);
  if (k < 0) return Infinity;
  return world.services.price[s * nServicesOf(world) + k];
}

/**
 * modeUnits(world, tables, l, mode, fromState, bulk, cls, steam, toState) -> freight units for one unit of goods, or
 * Infinity when the mode is absent on the leg (not navigable, no canal, no rail level, closed).
 * COAST: l = port state; SEA: one hop from port fromState to port toState (seaHopWeeks; SEA_WEEKS_PER_HOP when toState
 * is not given). Land terrain: legTerrain (a built pass).
 */
function modeUnits(world, tables, l, mode, fromState, bulk, cls, steam = false, toState = -1) {
  // (P10 speed-cold: freightUnitsAt, the same units without an options object or a terrain array)
  if (mode === MODE.COAST) return freightUnitsAt(bulk, cls, mode, 1, 1, 1, true, steam, 0);
  const G = legGraph(tables);
  if (mode === MODE.SEA) return freightUnitsAt(bulk, cls, mode, 1, 1, 1, true, steam, seaHopWeeks(G, fromState, toState));
  if (!(legCapacity(world, tables, l, mode) > 0)) return Infinity;
  const downstream = (fromState === G.from[l]) === (G.river[l] > 0);
  const open = passOpen(world, G, l);   // legTerrain's two factors
  return freightUnitsAt(bulk, cls, mode, G.length[l], open ? PASS_BUILT.road : G.road[l],
    open ? PASS_BUILT.rail : (Number.isNaN(G.rail[l]) ? null : G.rail[l]), downstream, false, 0);
}

/** legUnitsAt(world, tables, l, mode, fromState, bulk, cls, toState) -> freight units (not money) of one unit of goods
 *  over one step, as legCost prices it (tools and checks; P8-map scenarios). */
export function legUnitsAt(world, tables, l, mode, fromState, bulk, cls, toState = -1) {
  const steam = mode >= MODE.COAST ? ports(world, tables).steam[fromState] === 1 : false;
  return modeUnits(world, tables, l, mode, fromState, bulk, cls, steam, toState);
}

/**
 * legCost(world, tables, l, mode, fromState, bulk, cls, toState) -> money per unit of goods in fromState's currency,
 * = freightUnits(...) x services.price[fromState, MODE_SERVICE[mode]]. Infinity when the mode is absent.
 * COAST: l = port state (steam rate if that port runs a steam method); SEA: l ignored, one hop from port fromState to
 * port toState (sail weeks seaHopWeeks).
 */
export function legCost(world, tables, l, mode, fromState, bulk, cls, toState = -1) {
  const steam = mode >= MODE.COAST ? ports(world, tables).steam[fromState] === 1 : false;
  return priceLeg(world, tables, l, mode, fromState, bulk, cls, toState, steam);
}

// A shortest-path search reads one immutable port snapshot for all of its sea edges.
function priceLeg(world, tables, l, mode, fromState, bulk, cls, toState, steam) {
  const u = modeUnits(world, tables, l, mode, fromState, bulk, cls, steam, toState);
  if (u === Infinity) return Infinity;
  if (u === 0) return 0;
  if (mode === MODE.RAIL) return u * railPrice(world, tables, l, fromState);
  return u * servicePrice(world, tables, fromState, mode);
}

/** railPrice(world, tables, l, fromState) -> rail freight price on leg l in fromState's currency: the sellers' prices
 *  (rail.sellers, weighted) converted at par (P10 rail lines: bought from the railways that own the line). */
function railPrice(world, tables, l, fromState) {
  const par = world.nations?.par, nat = world.states.nation;
  const gold = (s) => (par ? par[nat[s]] : 1);
  let p = 0;
  for (const [s, w] of sellers(world, tables, l, fromState)) p += w * servicePrice(world, tables, s, MODE.RAIL) * gold(s);
  return p / gold(fromState);
}

/**
 * cheapestPaths(world, tables, cls, maxLegs = 8) -> { cost: Float64Array(nS*nS), prevLeg: Int32Array(nS*nS),
 * prevMode: Int8Array(nS*nS), prevFrom: Int32Array(nS*nS) }, index src * nS + dst.
 * (P8-map: a sea hop u -> v sails seaHopWeeks(u, v) weeks: 0 in one zone, sea_legs between zones.)
 * Cost per unit of bulk (bulk 1) from every source to every state within maxLegs hops, in the DESTINATION's currency
 * (each leg's cost at its start state's price x par[start nation], summed in gold, / par[dst nation]: the same as
 * tariffs.fxRate per leg). On each land leg the cheapest mode with capacity (a mode full last week stays a
 * choice: allocateCapacity sends the overflow by road); ties to the lower mode. Sea hop between two ports with free coast capacity (one hop): coast at
 * the departing port + SEA_WEEKS_PER_HOP sail weeks at the departing port + coast at the arriving port; encoded
 * prevLeg = -1, prevMode = SEA. Bellman-Ford with maxLegs rounds, strict improvement only, edges in dense order
 * (lower leg index wins ties): deterministic. Unreachable: cost Infinity, prevLeg -1, prevMode -1.
 * pathOf(paths, nS, src, dst) turns the arrays into route lists.
 */
export function cheapestPaths(world, tables, cls, maxLegs = 8, surfaceOnly = false) {
  return searchPaths(world, tables, cls, maxLegs, false, surfaceOnly);
}

// Investment needs only the bounded costs. Freeze edge prices and exchange rates
// now, then calculate each requested source once against that same graph.
export function freightCostRows(world, tables, cls, maxLegs = 8) {
  return searchPaths(world, tables, cls, maxLegs, true);
}

function transportEdges(world, tables, cls, surfaceOnly = false) {
  const G = legGraph(tables), nS = world.dims.nStates, L = world.legs;
  const par = world.nations.par, nationOf = world.states.nation;
  const gold = (s) => (par ? par[nationOf[s]] : 1);
  // Edge costs (in gold) per CSR entry, both directions.
  const nE = G.adjLeg.length, eCost = new Float64Array(nE).fill(Infinity), eMode = new Int8Array(nE).fill(-1);
  for (let u = 0; u < nS; u++) {
    for (let j = G.adjStart[u]; j < G.adjStart[u + 1]; j++) {
      const l = G.adjLeg[j];
      if (L?.closed[l]) continue;
      for (let m = MODE.ROAD; m <= (surfaceOnly ? MODE.CANAL : MODE.RAIL); m++) {
        // A mode full last week stays a choice (integration fix): allocateCapacity sends the overflow by road and
        // traders buy that part from haulage. Skipping it moved every route off a full railway at the next search
        // and back a month later (a monthly flip-flop at capacity).
        const c = legCost(world, tables, l, m, u, 1, cls) * gold(u);
        if (c < eCost[j]) { eCost[j] = c; eMode[j] = m; }
      }
    }
  }
  // Sea hops: ports with coast capacity free last week.
  const P = ports(world, tables), portList = [];
  if (!surfaceOnly) for (let s = 0; s < nS; s++) if (G.seaZone[s] >= 0 && P.levels[s] > 0 && !L?.portFull[s]) portList.push(s);
  // seaOut[iu x nP + iv] = coast at port u + the sail from u to v, in gold (per port pair: sail weeks by zones)
  // Without a sailing table every port has one outbound cost to all other
  // ports. Only a strict improvement on the best departure can relax a port.
  const uniformSea = !G.sailWeeks;
  const nP = portList.length, coastIn = new Float64Array(nS).fill(Infinity);
  const portAt = new Int32Array(nS).fill(-1);
  portList.forEach((p, i) => { portAt[p] = i; });
  for (const p of portList) coastIn[p] = priceLeg(world, tables, p, MODE.COAST, p, 1, cls, -1, P.steam[p] === 1) * gold(p);
  return { G, eCost, eMode, gold, P, portList, coastIn, portAt, uniformSea, nP };
}

// Snapshot only the transport graph. Each sea zone acts as a relay for
// prices, never for cargo. Actual routes still name both physical ports.
export function offerGraph(world, tables, cls) {
  const { G, eCost, eMode, portList, coastIn, gold } = transportEdges(world, tables, cls);
  const zones = [...new Set(portList.map(p => G.seaZone[p]))];
  const ports = zones.map(z => portList.filter(p => G.seaZone[p] === z));
  const sail = [];
  for (const p of portList) sail[p] = ports.map(group =>
    coastIn[p] + legCost(world, tables, -1, MODE.SEA, p, 1, cls, group[0]) * gold(p));
  // A parallel domestic relay keeps duty-free offers visible. Every
  // departure still buys freight and lands through a real port.
  const nation = world.states.nation, domestic = [], homeSail = [];
  for (let z = 0; z < ports.length; z++) {
    const home = new Map();
    for (const p of ports[z]) {
      const n = nation[p];
      if (!home.has(n)) home.set(n, domestic.push([]) - 1);
      domestic[home.get(n)].push(p);
    }
    for (const p of portList) if (home.has(nation[p]))
      (homeSail[p] ??= []).push([home.get(nation[p]), sail[p][z]]);
  }
  return { start: G.adjStart, to: G.adjTo, leg: G.adjLeg, eCost, eMode, ports, sail, coastIn,
    nation, domestic, homeSail };
}

// Multi-source shortest paths, settled in price order. Relay the cheapest
// distinct sellers per stop. Discarded offers can include useful second-tier
// suppliers (including ones with lower duties). Only discovery is approximate.
export function relayOffers(packet, part = 0, parts = 1) {
  const { n, goods, graphs, keep, maxLand, stride, first } = packet;
  const result = [];
  for (let j = part; j < goods.length; j += parts) {
    const { g, graph, ask, bulk, bid, discount } = goods[j];
    const { start, to, leg, eCost, eMode, ports, sail, coastIn, nation, domestic, homeSail } = graphs[graph];
    // Each stop keeps at most "keep" distinct sources. National and global
    // offers have separate slots, including their respective sea hubs.
    const seaEnd = n + ports.length, books = seaEnd + (domestic ? n + domestic.length : 0);
    const counts = new Int32Array(books), sources = new Int32Array(books * keep);
    const heap = [];
    function book(v, src) {
      if (domestic && v < n && nation[v] === nation[src]) return seaEnd + v;
      return v >= seaEnd ? v + n : v;
    }
    function full(id, src) {
      const count = counts[id];
      if (count >= keep) return true;
      const offset = id * keep;
      for (let i = 0; i < count; i++) if (sources[offset + i] === src) return true;
      return false;
    }
    function push(v, cost, src, prev, edge, mode, land, sailed) {
      if (!Number.isFinite(cost) || full(book(v, src), src)) return;
      let i = heap.length;
      while (i > 0) {
        const parent = (i - 1) >> 1;
        if (heap[parent].cost <= cost) break;
        heap[i] = heap[parent]; i = parent;
      }
      heap[i] = { v, cost, src, prev, edge, mode, land, sailed };
    }
    for (let s = 0; s < n; s++) if (ask[s] < Infinity) push(s, ask[s], s, null, -1, -1, 0, false);
    while (heap.length) {
      const a = heap[0], last = heap.pop();
      if (heap.length) {
        let i = 0;
        while (2 * i + 1 < heap.length) {
          let k = 2 * i + 1;
          if (k + 1 < heap.length && heap[k+1].cost < heap[k].cost) k++;
          if (last.cost <= heap[k].cost) break;
          heap[i] = heap[k]; i = k;
        }
        heap[i] = last;
      }
      const { v, src, cost, land, sailed } = a;
      const id = book(v, src);
      if (full(id, src)) continue;
      sources[id * keep + counts[id]++] = src;
      if (v >= n) {
        const targets = v < seaEnd ? ports[v-n] : domestic[v-seaEnd];
        for (const p of targets) if (p !== a.prev.v)
          push(p, cost + bulk * coastIn[p], src, a.prev, -1, MODE.SEA, land, true);
        continue;
      }
      if (v !== src && v % stride === first && bid[v] > 0) {
        // Don't send a losing offer to the central book. Ignore freight
        // here since treaties can reduce it. Always relay through the stop.
        const subsidy = discount && nation[src] !== nation[v] ? discount[nation[src]] : 0;
        if (packet.margin == null || ask[src] * (1 + packet.margin - subsidy) < bid[v]) {
          result.push(g, v, src, land + Number(sailed));
          for (let b = a; b.prev; b = b.prev) result.push(b.edge, b.mode, b.prev.v);
        }
      }
      if (land < maxLand) for (let i = start[v]; i < start[v+1]; i++) {
        if (eMode[i] >= 0) push(to[i], cost + bulk * eCost[i], src, a, leg[i], eMode[i], land + 1, sailed);
      }
      if (!sailed && sail[v]) {
        for (let z = 0; z < ports.length; z++)
          push(n + z, cost + bulk * sail[v][z], src, a, -1, MODE.SEA, land, true);
        if (domestic && nation[v] === nation[src]) for (const [z, fee] of homeSail[v])
          push(seaEnd + z, cost + bulk * fee, src, a, -1, MODE.SEA, land, true);
      }
    }
  }
  return Int32Array.from(result);
}

function searchPaths(world, tables, cls, maxLegs, rowsOnly, surfaceOnly = false) {
  const nS = world.dims.nStates;
  const { G, eCost, eMode, gold, P, portList, coastIn, portAt, uniformSea, nP } = transportEdges(world, tables, cls, surfaceOnly);
  const seaOut = new Float64Array(nP * nP).fill(Infinity);
  for (let i = 0; i < nP; i++) {
    const p = portList[i], coastOut = priceLeg(world, tables, p, MODE.COAST, p, 1, cls, -1, P.steam[p] === 1);
    for (let j = 0; j < nP; j++) {
      if (j !== i) seaOut[i * nP + j] = (coastOut + priceLeg(world, tables, -1, MODE.SEA, p, 1, cls, portList[j], P.steam[p] === 1)) * gold(p);
    }
  }
  const cells = rowsOnly ? 0 : nS * nS;
  const cost = new Float64Array(cells).fill(Infinity);
  const prevLeg = new Int32Array(cells).fill(-1), prevMode = new Int8Array(cells).fill(-1);
  const prevFrom = new Int32Array(cells).fill(-1);
  // Phase 10 (speed): floor[src * nS + dst] = the cheapest cost with NO hop limit (the same edges, relaxed to a fixed
  // point), in the destination's currency. Every path pathOf can trace costs at least this much, so traders.findRoutes
  // uses it as an exact lower bound to skip candidates before tracing and pricing them. cost / prev* are unchanged.
  const floor = new Float64Array(cells).fill(Infinity);
  let cur = new Float64Array(nS), nxt = new Float64Array(nS);
  // Phase 10 (speed; the same arrays): a round relaxes only from states whose cost changed in the round before (the
  // active list, in state order). A state whose cost did not change was relaxed with that same cost a round earlier, so
  // it cannot strictly improve any state now: the strict improvements, and so cost / prev*, are the ones the full scan
  // makes, in the same order.
  // P10 speed-cold (the same arrays): the CSR lists and per-port arrays are read from locals; a port's sea hop to itself
  // is skipped by its Infinity entry in seaOut (never a strict improvement) instead of a test; the two cost buffers
  // swap instead of copying back; the floor's fixed point is reached by a work list (below).
  const adjStart = G.adjStart, adjTo = G.adjTo, adjLeg = G.adjLeg;
  const coastInP = new Float64Array(nP);
  for (let i = 0; i < nP; i++) coastInP[i] = coastIn[portList[i]];
  const goldOf = new Float64Array(nS);
  for (let s = 0; s < nS; s++) goldOf[s] = gold(s);
  const act = new Int32Array(nS), queue = new Int32Array(nS), inQ = new Uint8Array(nS);
  function solve(src) {
    const o = src * nS;
    cur.fill(Infinity); cur[src] = 0;
    act[0] = src;
    let nAct = 1, changed = true, bestSea = Infinity;
    for (let round = 0; round < maxLegs; round++) {
      nxt.set(cur);
      changed = false;
      for (let a = 0; a < nAct; a++) {
        const u = act[a], cu = cur[u];
        if (cu === Infinity) continue;
        for (let j = adjStart[u], jEnd = adjStart[u + 1]; j < jEnd; j++) {
          const v = adjTo[j], c = cu + eCost[j];
          if (c < nxt[v]) {
            nxt[v] = c; changed = true;
            if (!rowsOnly) { prevLeg[o + v] = adjLeg[j]; prevMode[o + v] = eMode[j]; prevFrom[o + v] = u; }
          }
        }
        const iu = portAt[u];
        if (iu >= 0) {
          const row = iu * nP;
          if (uniformSea && nP > 1) {
            const departure = cu + seaOut[row + (iu === 0 ? 1 : 0)];
            if (departure >= bestSea) continue;
            bestSea = departure;
          }
          for (let iv = 0; iv < nP; iv++) {
            const v = portList[iv], c = cu + seaOut[row + iv] + coastInP[iv];
            if (c < nxt[v]) {
              nxt[v] = c; changed = true;
              if (!rowsOnly) { prevLeg[o + v] = -1; prevMode[o + v] = MODE.SEA; prevFrom[o + v] = u; }
            }
          }
        }
      }
      nAct = 0;
      for (let v = 0; v < nS; v++) if (nxt[v] !== cur[v]) act[nAct++] = v;
      const t = cur; cur = nxt; nxt = t;
      if (!changed) break;
    }
    const row = rowsOnly ? new Float64Array(nS) : cost;
    const offset = rowsOnly ? 0 : o;
    for (let d = 0; d < nS; d++) row[offset + d] = cur[d] === Infinity ? Infinity : cur[d] / goldOf[d];
    if (rowsOnly) return row;
    // floor: keep relaxing in place (no prev updates) until nothing improves. With costs that only add (a <= b gives
    // a + e <= b + e in floating point too) that fixed point is unique: each state's cheapest walk summed from the
    // source, whatever order the relaxations run in. P10 speed-cold: a work list of the states whose cost moved (first
    // the ones the last round changed; a state not changed since it was relaxed cannot improve another) instead of
    // full passes: the same floor.
    if (changed) {
      let qh = 0, qn = 0;
      for (let a = 0; a < nAct; a++) { const u = act[a]; queue[qn++] = u; inQ[u] = 1; }
      while (qn > 0) {
        const u = queue[qh]; qh = qh + 1 === nS ? 0 : qh + 1; qn--; inQ[u] = 0;
        const cu = cur[u];
        if (cu === Infinity) continue;
        for (let j = adjStart[u], jEnd = adjStart[u + 1]; j < jEnd; j++) {
          const v = adjTo[j], c = cu + eCost[j];
          if (c < cur[v]) { cur[v] = c; if (!inQ[v]) { inQ[v] = 1; queue[(qh + qn) % nS] = v; qn++; } }
        }
        const iu = portAt[u];
        if (iu >= 0) {
          const row = iu * nP;
          for (let iv = 0; iv < nP; iv++) {
            const v = portList[iv], c = cu + seaOut[row + iv] + coastInP[iv];
            if (c < cur[v]) { cur[v] = c; if (!inQ[v]) { inQ[v] = 1; queue[(qh + qn) % nS] = v; qn++; } }
          }
        }
      }
    }
    for (let d = 0; d < nS; d++) floor[o + d] = cur[d] === Infinity ? Infinity : cur[d] / goldOf[d];
  }
  if (rowsOnly) {
    const rows = [];
    return src => (rows[src] ??= solve(src));
  }
  for (let src = 0; src < nS; src++) solve(src);
  // The bound holds while traders' freight units (static terrain, traders.legUnits) are at least these edges' units
  // (legTerrain: a built pass). On a built pass whose static factor is under PASS_BUILT (none on Aurelith: the pass legs
  // are 4+) it would not: the floor is then 0, and the search prunes by prices only.
  for (let l = 0; l < G.n; l++) {
    if (passOpen(world, G, l) && (G.road[l] < PASS_BUILT.road || G.rail[l] < PASS_BUILT.rail)) { floor.fill(0); break; }
  }
  return { cost, prevLeg, prevMode, prevFrom, floor };
}

/**
 * pathOf(paths, nS, src, dst) -> { legs: number[], dir: number[], modes: number[], buyAt: number[] } | null.
 * Route lists source to destination. Land step: legs[i] = leg index, dir +1 from->to / -1 to->from, modes[i] the
 * planned mode, buyAt[i] = the leg's start state. A sea hop becomes three steps: COAST (legs[i] = departing port,
 * buyAt that port), SEA (legs[i] = -1, buyAt the departing port), COAST (legs[i] = arriving port, buyAt it); dir 0.
 * null when unreachable; empty lists when src === dst.
 */
export function pathOf(paths, nS, src, dst, tables = null) {
  if (paths.cost[src * nS + dst] === Infinity) return null;
  const G = tables ? legGraph(tables) : null;
  // (Phase 10, speed: the four lists are filled directly, destination first, then reversed; the same lists)
  const legs = [], dir = [], modes = [], buyAt = [];
  const step = (a, b, c, d) => { legs.push(a); dir.push(b); modes.push(c); buyAt.push(d); };
  for (let v = dst, guard = 0; v !== src; guard++) {
    if (guard > nS) throw new Error('legs: path loop');
    const i = src * nS + v, u = paths.prevFrom[i], l = paths.prevLeg[i], m = paths.prevMode[i];
    if (m === MODE.SEA) {
      step(v, 0, MODE.COAST, v); step(-1, 0, MODE.SEA, u); step(u, 0, MODE.COAST, u);
    } else {
      step(l, G ? (G.from[l] === u ? 1 : -1) : 0, m, u);
    }
    v = u;
  }
  legs.reverse(); dir.reverse(); modes.reverse(); buyAt.reverse();
  return { legs, dir, modes, buyAt };
}

/** Coast ports a route uses: legs[i] where modes[i] === COAST, else route.sea.port when set. */
const NO_PORTS = Object.freeze([]);
function routePorts(route) {
  let out = null;
  const modes = route.modes ?? [];
  for (let i = 0; i < modes.length; i++) if (modes[i] === MODE.COAST) (out ??= []).push(route.legs[i]);
  if (!out && route.sea && route.sea.port >= 0) return [route.sea.port];
  return out ?? NO_PORTS;   // (Phase 10, speed: no array for the many routes without a port)
}

/**
 * allocateCapacity(world, tables, routes) -> Uint8Array(routes.length): 1 where a route's step modes or shares changed.
 * 1. Closed legs: a route over a closed leg gets order 0.
 * A route's request is the goods its freight is bought for this week: its order plus the goods still waiting from earlier
 * weeks (traders.postFreightBuys buys for both; counting the order alone read a leg with a pile of waiting goods as free,
 * so nothing went by road and the goods waited for rail freight that was never there, 19 Dec 2026).
 * 2. Coast: requests per port; over 40 x levels every route there is cut to the same share of its request, goods
 *    waiting first (the new order takes what is left); world.legs.portUsed / portFull.
 * 3. Land: requests per leg x planned mode (river / canal / rail); over capacity every route gets the same share
 *    on that mode and the rest goes by ROAD. Writes route.legMode (Int8Array: planned mode, ROAD when the share is 0)
 *    and route.legShare (Float64Array: share of the order on legMode; the rest by road), world.legs.used (both
 *    parts), world.legs.full (requests > capacity). One 'freight' reason per leg x mode (port: actor state) when
 *    `full` changes, amount = overflow to road (or goods waiting at the port).
 * Route lists as pathOf: modes[i] COAST -> legs[i] = port state; SEA -> skipped.
 */
export function allocateCapacity(world, tables, routes, reason = null, carried = r => r.waiting) {
  // Physical waiting stock can exceed the amount worth shipping at this rate.
  const waiting = r => Math.max(0, carried(r) ?? 0);
  const freightReq = r => (r.order > 0 ? r.order : 0) + waiting(r);
  const L = world.legs, G = legGraph(tables), nS = world.dims.nStates;
  const P = ports(world, tables);
  L.used.fill(0); L.portUsed.fill(0);
  const H = heldArrays(world).heldWk;   // goods turned away this week (reporting only)
  H.fill(0);
  if (!L.over || L.over.length !== L.used.length) L.over = new Float64Array(L.used.length);
  const say = typeof reason === 'function' ? reason : () => {};
  // 1. closed legs (P10 speed-cold: skipped when no leg is closed; it changes nothing then)
  if (L.closed.some((x) => x)) for (const r of routes) {
    if (!(r.order > 0)) continue;
    const modes = r.modes ?? [];
    for (let i = 0; i < modes.length; i++) if (modes[i] <= MODE.RAIL && L.closed[r.legs[i]]) { r.order = 0; break; }
  }
  // 2. coast
  const portReq = new Float64Array(nS);
  // (Phase 10, speed: routePorts once per route, not three times; P10 speed-cold: only the routes with a port are listed,
  // pk / pp, in route order: the others add nothing below and their share is 1)
  const pk = [], pp = [];
  for (let k = 0; k < routes.length; k++) {   // (index loops: no iterators; the same sums in the same order)
    const r = routes[k], q = freightReq(r);
    if (!(q > 0)) continue;   // neither requests port capacity nor receives a cut
    const ps = routePorts(r);
    if (ps.length === 0) continue;
    pk.push(k); pp.push(ps);
    for (let j = 0; j < ps.length; j++) portReq[ps[j]] += q;
  }
  const portShare = new Float64Array(nS).fill(1);
  for (let p = 0; p < nS; p++) {
    const cap = P.free && P.levels[p] > 0 ? Infinity : portCapacity(P.levels[p]), req = portReq[p];
    const full = req > cap ? 1 : 0;
    if (full) { portShare[p] = cap / req; H[p * HELD.N + HELD.port] = req - cap; }
    if (full !== L.portFull[p]) {
      L.portFull[p] = full;
      say({ kind: 'freight', actor: { type: 'state', id: tables.states.rows[p].id }, act: full ? 'full' : 'free',
        target: { type: 'mode', id: 'coast' }, amount: full ? req - cap : 0 });
    }
  }
  for (let a = 0; a < pk.length; a++) {
    const r = routes[pk[a]], ps = pp[a], q = freightReq(r);
    if (!(q > 0)) continue;
    let sh = 1;
    for (let j = 0; j < ps.length; j++) sh = Math.min(sh, portShare[ps[j]]);
    const w = waiting(r);
    if (sh < 1 && r.order > 0) r.order = Math.max(0, Math.min(r.order, q * sh - w));
    for (let j = 0; j < ps.length; j++) L.portUsed[ps[j]] += w + (r.order > 0 ? r.order : 0);
  }
  // 3. land (P10 rail lines: rail requests and the traffic average count bulk-units, order x bulk of the good)
  const req = new Float64Array(G.n * NM), bulk = goodFreight(tables).bulk, legacy = railNet(world, tables).legacy;
  const wk = new Float64Array(G.n);
  for (const r of routes) {
    const q = freightReq(r);
    if (!(q > 0)) continue;
    const modes = r.modes ?? [], b = bulk[r.good] ?? 1;
    for (let i = 0; i < modes.length; i++) {
      const m = modes[i];
      if (m === MODE.ROAD || m === MODE.RAIL) wk[r.legs[i]] += q * b;
      if (m > MODE.ROAD && m <= MODE.RAIL) req[r.legs[i] * NM + m] += m === MODE.RAIL && !legacy[r.legs[i]] ? q * b : q;
    }
  }
  if (L.want) for (let l = 0; l < G.n; l++) L.want[l] += WANT_EMA * (wk[l] - L.want[l]);
  if (L.railBulk) for (let l = 0; l < G.n; l++) L.railBulk[l] = Math.min(req[l * NM + MODE.RAIL], legCapacity(world, tables, l, MODE.RAIL));
  const share = new Float64Array(G.n * NM).fill(1);
  for (let l = 0; l < G.n; l++) {
    for (let m = MODE.RIVER; m <= MODE.RAIL; m++) {
      const i = l * NM + m, q = req[i];
      const cap = legCapacity(world, tables, l, m);
      const full = q > cap ? 1 : 0;
      if (full) share[i] = cap / q;
      L.over[i] = full ? q - cap : 0;
      if (full !== L.full[i]) {
        L.full[i] = full;
        say({ kind: 'freight', actor: { type: 'leg', id: G.ids[l] }, act: full ? 'full' : 'free',
          target: { type: 'mode', id: MODE_IDS[m] }, amount: full ? q - cap : 0 });
      }
    }
  }
  // Phase 10 (speed): the arrays are reused when the route keeps its length (the same values are written), and
  // changed[k] = 1 when route k's step modes or shares, as traders read them (legModeOf; the share counts only off
  // ROAD), differ from before this call, so traders.planFlows prices again only those routes.
  const changed = new Uint8Array(routes.length);
  for (let k = 0; k < routes.length; k++) {
    const r = routes[k], modes = r.modes ?? [], n = modes.length, q = freightReq(r);
    const om = r.legMode, os = r.legShare;
    const reuse = !!om && !!os && ArrayBuffer.isView(om) && ArrayBuffer.isView(os) && om.length === n && os.length === n;
    const lm = reuse ? om : new Int8Array(n), ls = reuse ? os : new Float64Array(n);
    let diff = 0;
    for (let i = 0; i < n; i++) {
      const m = modes[i];
      let nm = m, ns = 1;
      if (m > MODE.RAIL || m === MODE.ROAD) {
        if (m === MODE.ROAD && q > 0) L.used[r.legs[i] * NM + MODE.ROAD] += q;
      } else {
        const l = r.legs[i], sh = share[l * NM + m];
        nm = sh > 0 ? m : MODE.ROAD; ns = sh > 0 ? sh : 1;
        if (q > 0) {
          L.used[l * NM + m] += (m === MODE.RAIL && !legacy[l] ? q * (bulk[r.good] ?? 1) : q) * sh;   // P10: rail in bulk-units
          L.used[l * NM + MODE.ROAD] += q * (1 - sh);
        }
      }
      if (!diff) {   // read the old step before it is overwritten (lm may be om)
        const m0 = om ? om[i] : m, s0 = om && os && m0 !== MODE.ROAD ? os[i] : 1;
        if (m0 !== nm || s0 !== (nm !== MODE.ROAD ? ns : 1)) diff = 1;
      }
      lm[i] = nm; ls[i] = ns;
    }
    r.legMode = lm; r.legShare = ls;
    changed[k] = diff;
  }
  return changed;
}

/**
 * runningCostFloor(world, tables, s, k) -> floor multiplier of base for freight service k in state s.
 * Carriers = buildings in s with capacity > 0 whose recipe outputs service k. Running cost per unit at full use
 * = sum over carriers of capacity x (wages of staff + method inputs at s's
 * prices) / sum of capacity x output per capacity; divided by services.base[s,k] and clamped to
 * [0.25, 0.999 x 1.75]. No carrier in s -> FREIGHT_FLOOR (0.7). Method inputs (fodder, coal) count as
 * running costs (markets s.3.4 "wages + materials").
 */
export function runningCostFloor(world, tables, s, k, buildings = world.buildings) {
  const nK = nServicesOf(world), nG = world.dims.nGoods;
  const price = (it) => (it.kind === 'good' ? world.markets.price[s * nG + it.idx] : world.services.price[s * nK + it.idx]);
  let cost = 0, out = 0;
  for (const b of buildings) {
    if (b.state !== s || !(b.capacity > 0)) continue;
    const r = recipeOf(tables, b);
    const o = r.outputs.find((x) => x.item.kind === 'service' && x.item.idx === k);
    if (!o || !(o.perCap > 0)) continue;
    let c = 0;
    for (const x of r.staff) c += wageWeek(world, tables, s, x.prof) * x.perCap;
    for (const x of r.inputs) c += price(x.item) * x.perCap;
    for (const x of r.runGoods) c += price(x.item) * x.perCap;
    cost += c * b.capacity;
    out += o.perCap * b.capacity;
  }
  const base = world.services.base[s * nK + k];
  if (!(out > 0) || !(base > 0)) return FREIGHT_FLOOR;
  return Math.min(FLOOR_MAX * 0.999, Math.max(FLOOR_MIN, cost / out / base));
}

/** monthEnd(ctx): recompute world.services.floor[s,k] for the three freight services (runningCostFloor). */
export function monthEnd(ctx) {
  const { world, tables } = ctx;
  if (!world.services.floor) initLegs(world, tables);
  const nS = world.dims.nStates, nK = nServicesOf(world);
  const byState = Array.from({ length: nS }, () => []);
  for (const b of world.buildings) byState[b.state].push(b);
  for (const id of RUNNING_COST_SERVICES) {
    const k = serviceIndex(tables, id);
    if (k < 0) continue;
    for (let s = 0; s < nS; s++) world.services.floor[s * nK + k] = runningCostFloor(world, tables, s, k, byState[s]);
  }
}
