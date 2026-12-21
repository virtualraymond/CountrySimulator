import { bundles, addUse } from './freightBundles.js';
// Traders and transit (Phase 2, package B): each nation's trade sector finds routes monthly, moves its flows a quarter
// of the way to target each week, buys goods at the source and freight from the right carriers, ships lots that are
// a stock in transit, and sells what lands. Stage 3 (freight) code plus the hooks the clearing stage calls.
// Contract: core/trade/CONTRACTS.md (order of calls s.2, money s.3, goods s.4, reasons s.6).
// Spec: markets.md s.3.5, s.4, s.5; R4 rule 6 (no money, no buying).

import { openFreightRates } from '../services.js';
import { MODE, MODE_SERVICE, CLS as BULK_CLS, freightUnits, freightUnitsAt, transitWeeks, goodFreight, legGraph, cheapestPaths, SEA_WEEKS_PER_HOP, seaHopWeeks } from './legs.js';
import * as legs from './legs.js';
import { fx as principleFx } from '../politics/principles.js';
import * as tariffs from './tariffs.js';
import { deliveryQuote, domesticTargets, originBid, grossFunding, eligibleWaiting, exploreSource } from './delivery-margin.js';
import { GOLD, fxRate, convert, landedInto, FX_FEE } from './tariffs.js'; // live bindings (Phase 3 import cycle via finance)
import * as overseas from './overseas.js';
import { noteTrade } from './book.js';
import { sellers as railSellers, pinRail, railNet } from './rail.js';
import { HOLDER, pay } from '../money.js';
import { bookSpend } from '../fiscal/budget.js';
import { LINE } from '../fiscal/consts.js';
import { at, listServices } from '../state.js';
import { taperOf } from '../market/curve.js';
import { shelfPrice, coverOf, etaOf, OUTPUT_WINDOW } from '../market/clearing.js';   // (import cycle: read at call time only)
import { CLS as BUY_CLS } from '../market/rationing.js';
import { recipeOf, yieldOf, compileRecipes } from '../production.js';   // (import cycle: read at call time only)
import { levelLimit } from '../finance/investment.js';   // (import cycle: read at call time only)
import { methodOpen } from '../research/gates.js';


/** Starting values (markets s.4). Decided unless marked. */
export const TRADE = Object.freeze({
  STEP: 0.25,          // a flow moves a quarter of the way to its target each week (decided; overseas routes)
  SHRINK: 0.25,        // a losing route shrinks by a quarter a week
  NEW_FLOW: 5,         // a new route starts at 5 units a week
  MIN_MARGIN: 0.03,    // trader's minimum margin, share of the source price
  KEEP: 3,             // the cheapest sources always kept per (destination state, good); more while short of volume (findRoutes)
  MAX_LEGS: 8,         // land legs searched from each source
  ROUTE_EVERY: 4,      // each destination's routes are searched every 4 weeks (findRoutes: by slices on large maps)
  STAGGER_STATES: 16,  // Phase 10 stagger (speed, PROVISIONAL): the search is split into min(ROUTE_EVERY, ceil(states / 16))
                       // slices, one a week (test maps: 1 slice, the search at week % 4 === 0 as before; Aurelith: 4)
  FLOW_EPS: 0.01,      // a flow under this is 0 (route kept until the next search)
  NOTE_MOVE: 0.25,     // flow reason when the flow moves >= 25% since the last record (contract s.6)
  BID_CEIL: 1.75,      // freight bid = price x 1.75 (contract postFreightBuys)
});

/** Weeks over which a state-to-state route closes the price gap (the transfer D is shipped over this many weeks), and the
 *  smoothing of its actual shipments (stock market, 18 Dec 2026; prototypes/stock-equilibrium posted.js traderH, 0.25). */
const ROUTE_HORIZON = 8, SHIP_AVG = 0.25;

/** Weeks of a region route's average flow (route.avg52, an average with weight 1 / AVG_WEEKS a week; market audit T4). */
const AVG_WEEKS = 52;

/** Route end that is an overseas region: encoded as -1 - regionIndex in route.src / route.dst. */
export const regionEnd = (r) => -1 - r;
export const isRegionEnd = (x) => x < 0;
export const regionOf = (x) => -1 - x;

/**
 * Route record (world.trade.routes, saved; dense order = creation order; dropped routes removed at the next search):
 * { key: `${nation}:${src}>${dst}:${good}` (ids), nation (trade sector running it = destination nation; for exports
 *   overseas the exporting nation), good, src, dst (state index or regionEnd(r)),
 *   legs: number[] (leg indices, source to destination, land part), dir: number[] (+1 from->to, -1 to->from),
 *   modes: number[] (planned MODE per leg from the search), sea: { port, region|null, sailWeeks, steam } | null,
 *   landed, margin (dst currency per unit, at the last search or week), flow (goods/week), target,
 *   order (units to buy this week, after overrides, capacity and cash), bought, waiting (bought, not yet shipped,
 *   held by the trader in the source state's stock), fill: number[] (freight fill per leg this week),
 *   guaranteed (nation index or -1), age (weeks), blocked (code or null) }
 * Implementation fields (also saved, plain numbers): kept (1 = among the KEEP cheapest at the last search),
 *   noted (flow at the last flow reason), costUnit (dst currency per unit: goods + freight + duty - subsidy),
 *   costN (same in the trader's currency), border (dst currency per unit, border value), srcPrice, tariff, subsidy,
 *   freightUnit (freight per unit in dst currency, a report),
 *   seaUnits (shipping units per unit of goods on the sea part). fill has one slot per land leg plus one for the sea
 *   part when sea != null (tag slot i = legs.length).
 *   carry: always null. It was a cap at what freight last carried; removed (Raymond, 17 Dec 2026): a route asks freight
 *   for its full flow, short freight is shared pro rata, goods not carried wait. The field stays for old saves.
 * Lot record (world.trade.lots, saved; append order; removed on arrival):
 * { route: key, nation, good, src, dst, qty, arrive (week), unitCost (dst currency per unit: goods + freight + duty) }
 */

// ---- small helpers ----

const serviceCache = new WeakMap();
/** modeServices(tables) -> Int32Array: per MODE, the service axis index of its freight service, or -1. */
function modeServices(tables) {
  let m = serviceCache.get(tables);
  if (!m) {
    const list = listServices(tables);
    m = Int32Array.from(MODE_SERVICE, (id) => list.findIndex((sv) => sv.id === id));
    serviceCache.set(tables, m);
  }
  return m;
}
/** serviceOfMode(tables, mode) -> service axis index of the mode's freight service, or -1. */
const serviceOfMode = (tables, mode) => modeServices(tables)[mode];
const nServices = (world) => world.services.band.length / world.dims.nStates;
const servicePrice = (world, s, k) => (k < 0 ? 0 : world.services.price[s * nServices(world) + k]);

/** nationOfEnd(world, x) -> nation index of a route end, GOLD for an overseas region. */
export const nationOfEnd = (world, x) => (isRegionEnd(x) ? GOLD : world.states.nation[x]);
const heldIndex = (world, n, s, g) => (n * world.dims.nStates + s) * world.dims.nGoods + g;
const endId = (tables, x) => (isRegionEnd(x)
  ? (tables.overseas_regions?.rows[regionOf(x)]?.id ?? `region${regionOf(x)}`) : tables.states.rows[x].id);
const nationId = (tables, n) => tables.nations.rows[n].id;
const routeKey = (tables, n, src, dst, g) => `${nationId(tables, n)}:${endId(tables, src)}>${endId(tables, dst)}:${tables.goods.rows[g].id}`;
const legModeOf = (route, i) => (route.legMode ? route.legMode[i] : route.modes[i]);
/** Share of step i on its mode this week (legs.allocateCapacity); the rest goes by road (OVER = road-part tag offset). */
const shareOf = (route, i) => (route.legShare && route.legMode && route.legMode[i] !== MODE.ROAD ? route.legShare[i] : 1);
const OVER = 16;
/** P10 rail lines: tag = route index x TAG + slot; slot RAIL2 + i = the second railway selling rail freight on step i. */
const TAG = 64, RAIL2 = 32;
/** Start state of step i: a land leg by its direction; a COAST step is its port (legs[i]); a SEA hop departs from the
 *  port of the COAST step before it (legs.pathOf encoding of a sea hop between two Aurelith ports). */
const legStart = (graph, route, i) => {
  const m = route.modes[i];
  if (m === MODE.COAST) return route.legs[i];
  if (m === MODE.SEA) return route.legs[i - 1];
  return route.dir[i] > 0 ? graph.from[route.legs[i]] : graph.to[route.legs[i]];
};
/** sellersOf(world, tables, graph, route, i) -> [[state, weight], ...]: who sells step i's freight on its mode. Rail: the
 *  railways that own the line (rail.sellers, main seller first); other modes: the step's start state. */
const sellersOf = (world, tables, graph, route, i, mode) => (mode === MODE.RAIL
  ? railSellers(world, tables, route.legs[i], legStart(graph, route, i)) : [[legStart(graph, route, i), 1]]);
/** Land legs of a route (closed-leg checks): COAST steps hold a port state and SEA steps -1, not leg indices. */
const landLegs = (route) => route.legs.filter((l, i) => route.modes[i] <= MODE.RAIL);
/** Sail weeks of the sea hop at step i (between the ports of the COAST steps around it): legs.seaHopWeeks (P8-map
 *  sea_legs; SEA_WEEKS_PER_HOP on maps without them). */
const hopWeeks = (graph, route, i) => (route.modes[i] === MODE.SEA ? seaHopWeeks(graph, route.legs[i - 1], route.legs[i + 1]) : SEA_WEEKS_PER_HOP);
/** Sail weeks of a route: the overseas voyage plus each sea hop between Aurelith ports (hopWeeks). */
const sailWeeksOf = (route, graph) => {
  let w = route.sea ? route.sea.sailWeeks : 0;
  for (let i = 0; i < route.modes.length; i++) if (route.modes[i] === MODE.SEA) w += hopWeeks(graph, route, i);
  return w;
};
/** sameList(a, b): same length and the same entries. sameSea(a, b): both null, or the same port, region, weeks, steam. */
/** lagOf(route, graph) -> weeks a lot of the route spends in transit (dispatch's arrive week). */
function lagOf(r, graph) {
  const lms = r.legMode ?? r.modes, modes = lms.length === r.legs.length ? lms : r.legs.map((_, i) => legModeOf(r, i));
  return transitWeeks(modes, sailWeeksOf(r, graph), r.sea ? r.sea.steam : false);
}
const sameList = (a, b) => {
  if (a === b) return true;
  if (!a || !b || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
};
const sameSea = (a, b) => (a == null || b == null ? a === b
  : a.port === b.port && a.region === b.region && a.sailWeeks === b.sailWeeks && a.steam === b.steam);
const spent = (ctx) =>(ctx.scratch.tradeSpent ??= new Float64Array(ctx.world.dims.nNations));
const hasOverseas = (world) => world.continent?.overseas != null;

/**
 * legUnits(graph, l, mode, dir, bulk, cls, steam = false) -> freight units to move one unit of goods over leg l by `mode` in
 * direction dir (+1 from->to). Terrain [graph.road[l], graph.rail[l] (NaN -> no rail)]; a river leg is downstream
 * when graph.river[l] x dir > 0. Coast and sea steps: steam = the step's start port runs a steam method (legs.ports;
 * the same rule as legs.legCost, review P2 fix 5; callers pass it, see stepSteam). Pure.
 */
export function legUnits(graph, l, mode, dir, bulk, cls, steam = false, sailWeeks = SEA_WEEKS_PER_HOP) {
  // (P10 speed-cold: freightUnitsAt, the same units without an options object or a terrain array per call)
  if (mode === MODE.COAST) return freightUnitsAt(bulk, cls, mode, 1, 1, 1, true, steam, 0);              // port handling
  if (mode === MODE.SEA) return freightUnitsAt(bulk, cls, mode, 1, 1, 1, true, steam, sailWeeks);     // sailWeeks: hopWeeks (P8-map)
  const rail = graph.rail[l];
  return freightUnitsAt(bulk, cls, mode, graph.length[l], graph.road[l], Number.isNaN(rail) ? null : rail,
    graph.river[l] * dir > 0, false, 0);
}

/** stepSteam(P, graph, route, i, mode) -> true when step i is a coast or sea step whose start port runs steam
 *  (P = legs.ports(world, tables); legs.legCost's rule: steam of the step's fromState). */
const stepSteam = (P, graph, route, i, mode) => mode >= MODE.COAST && P.steam[legStart(graph, route, i)] === 1;

/**
 * Phase 10 (speed; same numbers): freight units of a route's steps do not change while its path, good and the ports'
 * steam stay the same, so they are worked out once (legUnits) and kept outside the world (never saved):
 *   plan[i] = units of step i on its planned mode (route.modes[i]); road[i] = units of land step i by ROAD (the share
 *   over capacity, or legMode ROAD); land = the route's land legs (closed-leg checks).
 * Rebuilt when route.legs / modes / dir / sea (new arrays at each re-path) or the ports answer (legs.ports) change.
 */
// (P10 speed-cold: the record is kept on the route under a non-enumerable symbol key, not in a WeakMap: Object.keys,
// JSON (saves, hashWorld), spreads and structuredClone all leave it out, so nothing saved or hashed changes)
const UNITS = Symbol('units');
function unitsOf(tables, graph, P, route) {
  let u = route[UNITS];
  if (u && u.legs === route.legs && u.modes === route.modes && u.dir === route.dir && u.sea === route.sea
    && u.good === route.good && u.graph === graph) {
    if (u.P === P) return u;
    // a new ports answer (a port's level moved): still valid while every coast / sea step's start port has the same steam
    let same = u.free === P.free;
    for (let j = 0; same && j < u.steamAt.length; j++) if (P.steam[u.steamAt[j]] !== u.steamWas[j]) { same = false; break; }
    if (same) { u.P = P; return u; }
  }
  const g = route.good, { bulk, cls } = goodFreight(tables), n = route.legs.length;
  const plan = new Float64Array(n), road = new Float64Array(n), steamAt = [], steamWas = [];
  const start = new Int32Array(n);   // (P10 speed-cold) legStart of each step: fixed by the path, kept with the units
  for (let i = 0; i < n; i++) {
    const m = route.modes[i];
    start[i] = legStart(graph, route, i);
    if (P.free) { road[i] = m <= MODE.RAIL ? 0 : NaN; continue; }   // debug switch: no freight to buy (legs.freeFreight)
    plan[i] = legUnits(graph, route.legs[i], m, route.dir[i], bulk[g], cls[g], stepSteam(P, graph, route, i, m), hopWeeks(graph, route, i));
    road[i] = m <= MODE.RAIL ? legUnits(graph, route.legs[i], MODE.ROAD, route.dir[i], bulk[g], cls[g]) : NaN;
    if (m >= MODE.COAST) { const s = legStart(graph, route, i); steamAt.push(s); steamWas.push(P.steam[s]); }
  }
  u = { legs: route.legs, modes: route.modes, dir: route.dir, sea: route.sea, P, free: P.free, good: g, graph, plan, road, start,
    land: landLegs(route), steamAt, steamWas };
  if (Object.prototype.hasOwnProperty.call(route, UNITS)) route[UNITS] = u;
  else Object.defineProperty(route, UNITS, { value: u, writable: true, configurable: true });   // not enumerable: tests' deepEqual
  return u;
}
/** stepUnitsNow(...) -> the same record, not kept: findRoutes' candidates (most are dropped at once). */
function stepUnitsNow(tables, graph, P, route, buffer = null) {
  const g = route.good, { bulk, cls } = goodFreight(tables), n = route.legs.length;
  const { plan, road, start } = buffer ?? { plan: new Array(n), road: new Array(n), start: new Array(n) };   // (plain arrays: cheaper to make than typed ones; the same numbers)
  for (let i = 0; i < n; i++) {
    const m = route.modes[i];
    start[i] = legStart(graph, route, i);
    if (P.free) { plan[i] = 0; road[i] = NaN; continue; }   // debug switch: no freight to buy
    plan[i] = legUnits(graph, route.legs[i], m, route.dir[i], bulk[g], cls[g], stepSteam(P, graph, route, i, m), hopWeeks(graph, route, i));
    road[i] = m <= MODE.RAIL && m !== MODE.ROAD && route.legShare ? legUnits(graph, route.legs[i], MODE.ROAD, route.dir[i], bulk[g], cls[g]) : NaN;
  }
  return buffer ?? { plan, road, start };
}
let candidateUnits = false;   // true while findRoutes prices candidates
/** stepUnits(u, route, i, mode) -> legUnits of step i by `mode` (the planned mode or ROAD, as allocateCapacity sets). */
const stepUnits = (u, route, i, mode) => (mode === route.modes[i] ? u.plan[i] : u.road[i]);

/** seaUnitsOf(bulk, cls, sea) -> shipping units per unit of goods for the coast handling + the sea voyage. Pure. */
export function seaUnitsOf(bulk, cls, sea) {
  if (!sea) return 0;
  return freightUnits(bulk, cls, MODE.COAST, { steam: sea.steam })
    + freightUnits(bulk, cls, MODE.SEA, { sailWeeks: sea.sailWeeks, steam: sea.steam });
}

/**
 * routeCosts(ctx, route, graph) -> per-unit costs of a route at this week's posted prices (markets s.4.2).
 * Freight per leg = legUnits x the leg-start state's service price (that state's currency). Legs that start outside
 * the destination nation, and the whole sea part, are "before the border" (converted to the source currency); the
 * rest is "after". Same nation: no fee, no duty (payAcross charges no fee at home). Overseas source: the region's
 * ask in gold; overseas destination: dst currency is gold, no tariff.
 * u: the route's unit record (unitsOf), else looked up; out: an object to write the answer into (else a new one).
 */
export function routeCosts(ctx, route, graph, u = null, out = null) {
  const { world, tables } = ctx;
  const g = route.good, { bulk, cls } = goodFreight(tables);
  const srcN = nationOfEnd(world, route.src), dstN = nationOfEnd(world, route.dst);
  const srcPrice = isRegionEnd(route.src)
    ? overseas.askPrice(world, regionOf(route.src), g) : world.markets.pe[at(world, route.src, g)];   // decisions read the expected price
  let before = 0, after = 0;
  u ??= candidateUnits ? stepUnitsNow(tables, graph, legs.ports(world, tables), route)
    : unitsOf(tables, graph, legs.ports(world, tables), route);
  // (Phase 10, speed; the same sums in the same order: service indices and prices read directly, and a step that is
  // not rail has one seller, its start state, at weight 1, so no sellers list is built for it)
  const svc = modeServices(tables), nK = nServices(world), sp = world.services.price, nat = world.states.nation;
  const lm = route.legMode, modes = route.modes, nL = route.legs.length;
  for (let i = 0; i < nL; i++) {
    const mode = lm ? lm[i] : modes[i], s = u.start[i], sN = nat[s];   // (u.start: legStart, kept with the units)
    const units = mode === modes[i] ? u.plan[i] : u.road[i];
    const sh = route.legShare && lm && mode !== MODE.ROAD ? route.legShare[i] : 1;
    if (units > 0) {   // P10 rail lines: rail freight is bought from the owning railways, each in its own currency
      const k = svc[mode];
      if (mode === MODE.RAIL) {
        for (const [t, w] of sellersOf(world, tables, graph, route, i, mode)) {
          const c = sh * units * w * (k < 0 ? 0 : sp[t * nK + k]), tN = nat[t];
          if (tN === dstN) after += c; else before += convert(world, c, tN, srcN);
        }
      } else {
        const c = sh * units * (k < 0 ? 0 : sp[s * nK + k]);   // x weight 1 (exact)
        if (sN === dstN) after += c; else before += convert(world, c, sN, srcN);
      }
    }
    if (sh < 1) {   // over capacity: the rest of the goods go by road on this leg (legs.allocateCapacity)
      const ru = u.road[i], kR = svc[MODE.ROAD];
      const cost = ru > 0 ? (1 - sh) * ru * (kR < 0 ? 0 : sp[s * nK + kR]) : 0;
      if (sN === dstN) after += cost; else before += convert(world, cost, sN, srcN);
    }
  }
  let seaUnits = 0;
  if (route.sea) {
    seaUnits = legs.freeFreight(world) ? 0 : seaUnitsOf(bulk[g], cls[g], route.sea);   // debug switch: free shipping
    const p = route.sea.port;
    const cost = seaUnits > 0 ? seaUnits * servicePrice(world, p, serviceOfMode(tables, MODE.SEA)) : 0;
    before += convert(world, cost, world.states.nation[p], srcN);
  }
  // External trade (V3 state_trade_advantage_mult; stand-in: the members' traders' freight cost divided by 1 + the advantage; consts.js PRINCIPLES)
  const adv = world.diplo?.blocs?.length ? principleFx(world, route.nation, 'tradeAdv') : 0;
  if (adv) { before /= 1 + adv; after /= 1 + adv; }
  let landed, border = 0, tariff = 0, subsidy = 0, expTariff = 0, impSub = 0, margin;
  const fx = fxRate(world, srcN, dstN);
  if (srcN === dstN) {
    margin = TRADE.MIN_MARGIN * srcPrice;
    landed = srcPrice + before + after + margin;
  } else {
    tariff = isRegionEnd(route.dst) ? 0 : Math.max(0, tariffOf(world, tables, dstN, srcN, g));
    subsidy = srcN === GOLD ? 0 : subsidyOf(world, tables, srcN, g);
    // per-good levels (markets-trade.md): the exporter's export tariff and the importer's import subvention too
    expTariff = srcN === GOLD ? 0 : tariffs.exportTariffRate(world, tables, srcN, g);
    impSub = isRegionEnd(route.dst) ? 0 : tariffs.importSubventionRate(world, tables, dstN, g);
    // tariffs.landedCost's sums (landedInto), written into a kept object (Phase 10, speed: no objects per route)
    const r = landedInto(LANDED, srcPrice, before, after, fx, tariff, subsidy, TRADE.MIN_MARGIN, expTariff, impSub);
    landed = r.landed; border = r.border; margin = r.margin;
  }
  const costUnit = landed - margin;
  const costN = convert(world, costUnit, dstN, route.nation);
  if (out) {   // the caller's kept object (planFlows: copied onto the route at once by storeCosts)
    out.srcPrice = srcPrice; out.before = before; out.after = after; out.seaUnits = seaUnits; out.fx = fx;
    out.tariff = tariff; out.subsidy = subsidy; out.expTariff = expTariff; out.impSub = impSub; out.border = border; out.landed = landed; out.costUnit = costUnit;
    out.costN = costN;
    return out;
  }
  return { srcPrice, before, after, seaUnits, fx, tariff, subsidy, expTariff, impSub, border, landed, costUnit, costN };
}
const LANDED = { border: 0, duty: 0, sub: 0, margin: 0, landed: 0 };
/** costsOut() -> a fresh object of routeCosts' shape, for routeCosts(..., out) (one per planFlows call). */
const costsOut = () => ({ srcPrice: 0, before: 0, after: 0, seaUnits: 0, fx: 0, tariff: 0, subsidy: 0, expTariff: 0, impSub: 0, border: 0, landed: 0,
  costUnit: 0, costN: 0 });

// Phase 10 (speed; same numbers): tariff and subsidy rates per (importer, exporter, good) are looked up once per
// findRoutes / planFlows call (nothing they read, laws, exceptions, overrides, treaties, changes inside the freight
// stage); so are blockedBy's nation/good codes and guaranteeOf.
let rateMemo = null;
function makeRates(world) {
  const nN = world.dims.nNations, nG = world.dims.nGoods;
  // mayBlock: false when blockedBy is null for every route (no embargo exception, no embargo or export-ban override,
  // no closed leg): blockOf then answers at once (the same null).
  const ex = world.trade?.exceptions ?? [], ov = world.trade?.overrides ?? [];
  const mayBlock = ex.some((e) => e.kind === tariffs.EXCEPTION.EMBARGO) || !!world.legs?.closed?.some((x) => x)
    || ov.some((o) => o.kind === tariffs.OVERRIDE.EMBARGO || o.kind === tariffs.OVERRIDE.EXPORT_BAN);
  // stateBan: an export ban names a state; without one, blockedBy's answer does not depend on the source state.
  const stateBan = ov.some((o) => o.kind === tariffs.OVERRIDE.EXPORT_BAN && o.state != null);
  const anyClosed = !!world.legs?.closed?.some((x) => x);
  return { nN, nG, tariff: new Float64Array(nN * (nN + 1) * nG).fill(NaN), subsidy: new Float64Array(nN * nG).fill(NaN),
    block: new Map(), guarantee: new Map(), mayBlock, stateBan, anyClosed };
}
function withRates(world, fn, rates = makeRates(world)) {
  const previous = rateMemo;
  rateMemo = rates;
  try { return fn(); } finally { rateMemo = previous; }
}
function tariffOf(world, tables, imp, exp, g) {
  const m = rateMemo;
  if (!m || imp < 0) return tariffs.tariffRate(world, tables, imp, exp, g);
  const i = (imp * (m.nN + 1) + exp + 1) * m.nG + g;
  let v = m.tariff[i];
  if (Number.isNaN(v)) v = m.tariff[i] = tariffs.tariffRate(world, tables, imp, exp, g);
  return v;
}
function subsidyOf(world, tables, exp, g) {
  const m = rateMemo;
  if (!m || exp < 0) return tariffs.subsidyRate(world, tables, exp, g);
  const i = exp * m.nG + g;
  let v = m.subsidy[i];
  if (Number.isNaN(v)) v = m.subsidy[i] = tariffs.subsidyRate(world, tables, exp, g);
  return v;
}

/** dstPrice(world, route) -> what the destination is expected to pay: the state's expected price (pe), or the region's bid (gold). */
function dstPrice(world, route) {
  return isRegionEnd(route.dst)
    ? overseas.bidPrice(world, regionOf(route.dst), route.good) : world.markets.pe[at(world, route.dst, route.good)];
}

/**
 * shelvesOf(world, tables) -> Float64Array(nStates x nGoods): the goods on sale in each state market, the sum of its buildings'
 * shelves and the traders' landed goods (not the treasury's stores, not goods bought for a route and waiting for freight).
 */
function shelvesOf(world, tables) {
  const nG = world.dims.nGoods, out = new Float64Array(world.dims.nStates * nG), gIdx = tables.goods.index;
  for (const b of world.buildings) {
    const held = b.held;
    for (const gid in held) { const g = gIdx.get(gid); if (g !== undefined) out[b.state * nG + g] += held[gid]; }
  }
  const th = world.trade.held, cells = out.length;
  for (let k = 0; k < th.length; k++) if (th[k] > 0) out[k % cells] += th[k];
  return out;
}

/**
 * planStock(...) -> the weekly flow change Dflow = D / ROUTE_HORIZON of a route: D is the transfer (goods, any sign) that
 * closes the gap between the two ends' prices, the stock-market rule of prototypes/stock-equilibrium posted.js routeFlows.
 * A state end's price at a shelf S is the cover formula a x (S / (F c*))^(-1/eta) (clearing.shelfPrice) with F the market's
 * normal sales (markets.flowAvg): the destination's shelf grows by D (and by extra, its goods to come
 * beyond its use: importNeeds), the source's shrinks by D. A region end is linear: its slope x the change of flow (D / H).
 * margin(D) = margin - drop(D) - conv x rise(D) (margin = destination price - landed, dst money; conv = d landed / d source
 * price). Monotone in D: solved by 60 halvings between the largest shipment back and the largest one out.
 * othersIn / othersOut (planJointly): the transfers the other routes plan this week into the destination and out of the
 * source (goods, any sign): the destination reads its price at its shelf plus them, the source at its shelf less them,
 * and the source can give only what they leave on its shelf.
 */
function planStock(world, tables, route, g, margin, conv, extra, shelf, flowBase, othersIn = 0, othersOut = 0) {
  const m = world.markets, nG = world.dims.nGoods, H = ROUTE_HORIZON, cov = coverOf(tables)[g], eta = etaOf(tables)[g];
  const dReg = isRegionEnd(route.dst), sReg = isRegionEnd(route.src);
  const taper = taperOf(eta, cov);
  let drop, rise, lo, hi, pipeAdj = 0;
  const cap = Math.max(4 * Math.max(flowBase, 1), 1) * H;
  if (dReg) {
    const sl = endSlope(world, tables, route.dst, g, true);
    drop = (D) => sl * (othersIn + D) / H; lo = -flowBase * H;
  } else {
    const i = at(world, route.dst, g), a = m.base[i], F = m.flowAvg[i], S0 = Math.max(0, shelf[i] + extra + othersIn);
    const p0 = shelfPrice(a, eta, S0, F, cov, taper);
    pipeAdj = S0 === Math.max(0, shelf[i]) ? 0 : shelfPrice(a, eta, Math.max(0, shelf[i]), F, cov, taper) - p0;   // the goods in the pipe and the others' plans will land: the margin is read at the shelf plus them
    drop = (D) => D === 0 ? 0 : p0 - shelfPrice(a, eta, Math.max(0, S0 + D), F, cov, taper); lo = -S0;
  }
  if (sReg) {
    const sl = endSlope(world, tables, route.src, g, false);
    rise = (D) => sl * (othersOut + D) / H; hi = cap;
  } else {
    const i = at(world, route.src, g), a = m.base[i], F = m.flowAvg[i], S0 = Math.max(0, shelf[i]), left = Math.max(0, S0 - othersOut);
    const p0 = shelfPrice(a, eta, S0, F, cov, taper);
    rise = (D) => D === 0 && left === S0 ? 0 : shelfPrice(a, eta, Math.max(0, left - D), F, cov, taper) - p0; hi = left;
  }
  if (dReg && !sReg) lo = -flowBase * H;
  if (!dReg && sReg) hi = cap;
  const gap = (D) => margin - pipeAdj - drop(D) - conv * rise(D);
  if (hi < 0) hi = 0;
  if (lo > 0) lo = 0;
  let D;
  const g0 = gap(0);
  // A nonpositive gap can only reduce shipments. The caller clamps
  // the reduction to the existing flow, so a zero base stays at zero.
  if (flowBase === 0 && g0 <= 0) return 0;
  if (g0 > 0) { const gh = gap(hi); D = gh >= 0 ? hi : solve(gap, 0, hi, g0, gh); }
  else { const gl = gap(lo); D = gl <= 0 ? lo : solve(gap, lo, 0, gl, g0); }
  return D / H;
}

/** ownOutput(world, tables) -> Float64Array(nStates x nGoods): each state's own buildings' normal output (outAvg). */
function ownOutput(world, tables) {
  const nG = world.dims.nGoods, out = new Float64Array(world.dims.nStates * nG), gIdx = tables.goods.index;
  for (const b of world.buildings) {
    const oa = b.outAvg;
    if (!oa) continue;
    for (const id in oa) { const g = gIdx.get(id); if (g !== undefined) out[b.state * nG + g] += oa[id]; }
  }
  return out;
}

/**
 * idleOutput(world, tables) -> Float64Array(nStates x nGoods): what each state's buildings could add for a new buyer: their
 * output at full staff x the share of staff they idle only for lack of buyers (building.idleSales, set by labour decide: the
 * margin's staff target less the sales cap). Capacity idle for lack of margin or workers is no spare. Plots do not count.
 */
function idleOutput(world, tables) {
  const nG = world.dims.nGoods, out = new Float64Array(world.dims.nStates * nG), mods = world.mods.output;
  for (const bd of world.buildings) {
    const idle = bd.idleSales ?? 0;
    if (bd.plot || bd.closed || bd.mothballed || !(bd.capacity > 0) || !(idle > 0)) continue;
    const r = recipeOf(tables, bd), cap = bd.capacity - (bd.moth > 0 ? bd.moth : 0), s = bd.state;
    for (const o of r.outputs) {
      if (o.item.kind !== 'good') continue;
      const i = s * nG + o.item.idx;
      let full = o.perCap * cap * mods[i];
      if (r.yieldApplies) full *= yieldOf(world, tables, s);
      out[i] += full * idle;
    }
  }
  return out;
}

// Only the unfilled, eligible part of a first export order is a signal to makers alone.
// Filled sales and ordinary export orders still support profitable onward trade.
function importGap(markets, own, i) {
  return markets.flowAvg[i] - (markets.seedWaitAvg?.[i] ?? 0) - own[i];
}

/**
 * spareGoods(world, tables, own, stock) -> Float64Array(nStates x nGoods): the goods a week a state market can
 * send out, shared by every route out of it (markets-trade.md, 18 Dec 2026): its stock above its own normal cover over
 * the planning horizon, plus its output beyond its own use (normal sales less what routes already take out), plus what its
 * producers could add at full staff (idleOutput): producers make only what sells (Raymond, 18 Dec 2026), so a new route's
 * buying is what raises their output, as an export's buy orders do in Victoria 3. An
 * overseas region has no such limit: its price rises with the volume instead. The source search and the import need's
 * allocation (importNeeds) read the same measure.
 */
function spareGoods(world, tables, own = ownOutput(world, tables), stock = shelvesOf(world, tables)) {
  const nG = world.dims.nGoods, n = world.dims.nStates * nG, flowAvg = world.markets.flowAvg, cov = coverOf(tables);
  // Eligible exports and total demand must decay together, even after a route closes.
  const { exportAvg } = world.markets, out = new Float64Array(n), idle = idleOutput(world, tables);
  for (let i = 0; i < n; i++) {
    const F = flowAvg[i];
    out[i] = Math.max(0, stock[i] - cov[i % nG] * F) / ROUTE_HORIZON + Math.max(0, own[i] - Math.max(0, F - (exportAvg?.[i] ?? 0))) + idle[i];
  }
  return out;
}

/**
 * makerStates(world, tables) -> Uint8Array(nStates x nGoods): 1 where the state's nation has a method open that makes
 * the good, for a building type that may have a level there (levelLimit > 0: a deposit for a mine; most works anywhere),
 * so a first exporter could be built there. Found once a week.
 */
const makerCache = new WeakMap();
function makerStates(world, tables) {
  const nG = world.dims.nGoods, nS = world.dims.nStates, hit = makerCache.get(world);
  if (hit && hit.week === world.week && hit.tables === tables) return hit.out;
  const out = new Uint8Array(nS * nG), nat = world.states.nation;
  const room = new Map();   // building type -> Uint8Array(nStates): may have a level there
  for (const r of compileRecipes(tables).list) {
    const goods = r.outputs.filter((o) => o.item.kind === 'good' && o.perCap > 0).map((o) => o.item.idx);
    if (!goods.length) continue;
    let ok = room.get(r.type);
    if (!ok) { ok = new Uint8Array(nS); for (let s = 0; s < nS; s++) ok[s] = levelLimit(tables, { type: r.type, state: s }) > 0 ? 1 : 0; room.set(r.type, ok); }
    const open = new Map();   // nation -> method open
    for (let s = 0; s < nS; s++) {
      if (!ok[s]) continue;
      const n = nat[s];
      if (!open.has(n)) open.set(n, methodOpen(world, tables, n, r.id));
      if (open.get(n)) for (const g of goods) out[s * nG + g] = 1;
    }
  }
  makerCache.set(world, { week: world.week, tables, out });
  return out;
}

/**
 * importNeeds(world, tables, routes, plan, solo, bases, margins, pipe, graph, shelf) -> { anchors, extras } (one value per
 * route): the steady flow each kept route plans from, and the goods its destination gains, beyond its use, by the time
 * this week's shipment lands. A state destination's import need N = its normal sales (markets.flowAvg, rationed buyers
 * included) less its own buildings' normal output (outAvg) less what its solo routes (blocked, guaranteed) bring, at
 * least 0. Sterman's supply-line rule: the anchors and the wanted pipe come from what the market uses, never from the
 * routes' own flows, so a rising flow cannot plan itself higher (it did: imports ran to 20 times a market's use).
 * Cheapest sources first (markets-trade.md, 18 Dec 2026): the planned routes take N in planJointly's booking order
 * (margin over landed cost), each up to its source's spare goods (spareGoods) as the routes before it, into any
 * destination, left them; shares by past shipments kept a cheaper newcomer at 0 for ever. Sources landing within the
 * minimum margin of the cheapest one left share as one tier, by spare, as Victoria 3 spreads trade over routes of similar
 * cost (00_defines.txt TRADE_ROUTE_PREFERENCE_VARIANCE): switching gains a trader less than its margin, so two
 * near-equal sources do not hand the whole need back and forth. Each anchor moves a quarter of the way to its share a
 * week (flows adjust a quarter a week), so the goods already sent by a source losing its share still land and count.
 * extra = goods in the destination's pipe less the pipe its anchors want (anchor x (transit weeks - 1), each route its
 * own transit), so a share moving to a farther source asks for the longer pipe. A region destination keeps its own base
 * and no extra; its routes still take their source's spare in booking order. Guarantees and blocked routes take first.
 */
function importNeeds(world, tables, routes, plan, solo, bases, margins, pipe, graph, shelf, inventory, order) {
  const nG = world.dims.nGoods, anchors = Float64Array.from(bases), extras = new Float64Array(routes.length);
  const cellOf = (r) => (isRegionEnd(r.dst) ? -1 : r.dst * nG + r.good);
  const srcOf = (r) => (isRegionEnd(r.src) ? -1 : r.src * nG + r.good);
  const need = new Float64Array(shelf.length).fill(NaN), destinations = [];
  for (const list of [plan, solo]) for (const k of list) {
    const c = cellOf(routes[k]);
    if (c >= 0 && Number.isNaN(need[c])) { need[c] = 0; destinations.push(c); }
  }
  if (!destinations.length) return { anchors, extras };
  const own = inventory?.own ?? ownOutput(world, tables), spare = inventory?.spare ?? spareGoods(world, tables, own, shelf);
  const spareOf = (r) => { const s = srcOf(r); return s < 0 ? Infinity : spare[s]; };
  const take = (r, q) => { const s = srcOf(r); if (s >= 0) spare[s] = Math.max(0, spare[s] - q); };
  // a market's stock above its normal cover is supply for the horizon, as spareGoods counts it for exports: the same goods
  // cannot also be wanted from imports (a flooded state imported more while its flood was re-exported; Victoria 3 trades
  // a good one way, its import price above its export price: localization concept_import_price_desc)
  const cov = coverOf(tables);
  const glut = (c) => Math.max(0, shelf[c] - cov[c % nG] * world.markets.flowAvg[c]) / ROUTE_HORIZON;
  for (const c of destinations) need[c] = importGap(world.markets, own, c) - glut(c);
  for (const k of solo) {
    const r = routes[k], c = cellOf(r);
    if (c >= 0) need[c] -= bases[k];
    take(r, bases[k]);
  }
  for (const c of destinations) need[c] = Math.max(0, need[c]);
  const share = new Float64Array(routes.length), done = new Uint8Array(routes.length);
  // speed (19 Dec 2026): each destination's routes in booking order, so a tier scans its own destination only
  const byCell = new Array(shelf.length), posIn = new Int32Array(order.length);
  for (let i = 0; i < order.length; i++) {
    const c = cellOf(routes[order[i]]);
    if (c < 0) continue;
    const l = byCell[c] ??= [];
    posIn[i] = l.length; l.push(order[i]);
  }
  for (let i = 0; i < order.length; i++) {
    const k = order[i], r = routes[k], c = cellOf(r);
    if (done[k]) continue;
    done[k] = 1;
    if (c < 0) { take(r, bases[k]); continue; }
    if (need[c] === 0) continue;   // remaining tiers cannot book any supply
    // the tier: this route (the cheapest left into its destination: one destination price, so the booking order is the
    // landed order) and every later route into the same destination landing within the minimum margin of it
    const tier = [k], top = r.landed * (1 + TRADE.MIN_MARGIN), same = byCell[c];
    for (let j = posIn[i] + 1; j < same.length; j++) {
      const q = same[j];
      if (!done[q] && routes[q].landed <= top) { tier.push(q); done[q] = 1; }
    }
    const N = need[c], w = tier.map((q) => Math.min(spareOf(routes[q]), N));
    const W = w.reduce((a, b) => a + b, 0);
    if (!(W > 0)) continue;
    const total = Math.min(N, W);
    for (let m = 0; m < tier.length; m++) { const q = tier[m], a = total * w[m] / W; share[q] = a; take(routes[q], a); }
    need[c] = N - total;
  }
  // First exporter (19 Dec 2026, markets-trade.md): need no source's spare covers goes to the kept routes from states with
  // no spare where a maker of the good could be built (makerStates), shared equally, so their buy orders stand unfilled at the source and owners there see a first maker's sales,
  // as Victoria 3 seeds world-market demand for goods nobody exports (00_defines.txt WORLD_MARKET_GOODS_DEMAND_BUFFER:
  // "always profitable to be the first country exporting something"). It was: a good made nowhere near never got a maker.
  // Only the destination's own buyers' need is seeded (markets.buyLocal: traders' orders left out), so an unfilled export
  // order never seeds another (it spread a web of empty routes over every state).
  const idleBy = new Map(), local = world.markets.localWanted ?? world.markets.buyLocal, maker = makerStates(world, tables);
  const seedOf = (c) => Math.min(need[c], Math.max(0, (local?.[c] ?? 0) - own[c]));
  for (const k of plan) {
    const r = routes[k], c = cellOf(r);
    if (c < 0 || isRegionEnd(r.src) || share[k] > 0 || spareOf(r) > 0 || !maker[srcOf(r)] || !(seedOf(c) > 0)) continue;
    let l = idleBy.get(c);
    if (!l) idleBy.set(c, l = []);
    l.push(k);
  }

  for (const [c, l] of idleBy) for (const k of l) routes[k].firstOrder = share[k] = seedOf(c) / l.length;
  const wanted = new Float64Array(shelf.length);
  for (const list of [plan, solo]) {
    for (const k of list) {
      const r = routes[k], c = cellOf(r);
      if (c < 0) continue;
      if (list === plan) { const prev = r.anchor ?? 0; anchors[k] = prev + SHIP_AVG * (share[k] - prev); }
      wanted[c] += anchors[k] * Math.max(0, lagOf(r, graph) - 1);
    }
  }
  for (const list of [plan, solo]) {
    for (const k of list) {
      const c = cellOf(routes[k]);
      if (c >= 0) extras[k] = pipe[c] - wanted[c];   // review 18 Dec: dispatch follows planning
    }
  }
  return { anchors, extras };
}

/**
 * planJointly(world, tables, routes, plan, solo, margins, bases, extras, shelf) -> Float64Array: each planned route's target,
 * bases = each route's anchor and extras = its destination's goods to come (importNeeds).
 * Routes plan jointly (markets-trade.md, 18 Dec 2026): one shelf (a state market's or an overseas region's, one good)
 * is shared by every route into or out of it, whatever nation's traders run them, as Victoria 3 prices a good from all
 * its imports and exports together. The routes in plan (kept, can ship) book in order of margin over landed cost, the
 * most profitable first, as buyers buy the cheapest first: each plans its transfer against the shelves at both ends as
 * the routes before it left them, so no shelf and no price gap is counted twice. A plan that would cut a flow below zero
 * frees only that flow. Routes in solo (blocked or guaranteed: their flow is not their plan) plan alone and book nothing.
 * (One pass, not an equilibrium: routes with a constant margin a unit are substitutes, so repeated passes only trade
 * the same gap back and forth between them.)
 */
/** rateOf(route, margin) -> margin over landed cost: the booking order of planJointly and of the cash limit. */
const rateOf = (r, m) => (r.landed > 0 ? m / r.landed : m);

function planJointly(world, tables, routes, plan, solo, margins, bases, extras, shelf) {
  const nGd = world.dims.nGoods, H = ROUTE_HORIZON, out = new Float64Array(routes.length);
  const one = (k, oIn, oOut) => {   // the weekly flow change of route k, the earlier plans given
    const r = routes[k];
    return Math.max(-bases[k], planStock(world, tables, r, r.good, margins[k], r.conv, extras[k], shelf, bases[k], oIn, oOut));
  };
  // One way per market (Victoria 3: a good's import price is above its export price, localization
  // concept_import_price_desc, so a market imports or exports a good, never both): a state market that a booked route
  // already ships out of takes no rising import, and one already shipping in sends no rising export. Without it a
  // flooded market's re-exports, booked first, emptied its shelf in the plan and an import route refilled it.
  const goesOut = new Uint8Array(shelf.length), comesIn = new Uint8Array(shelf.length);
  const note = (k) => {
    const r = routes[k];
    if (!(out[k] > 0)) return;
    if (!isRegionEnd(r.src)) goesOut[r.src * nGd + r.good] = 1;
    if (!isRegionEnd(r.dst)) comesIn[r.dst * nGd + r.good] = 1;
  };
  for (const k of solo) { out[k] = Math.max(0, bases[k] + one(k, 0, 0)); note(k); }
  const offset = (world.continent?.overseas?.purse?.length ?? 0) * nGd;   // region ends are negative
  const net = new Float64Array(offset + shelf.length);   // per (end, good): the booked plans' goods in less goods out, over the horizon
  for (const k of plan) {
    const r = routes[k], kIn = r.dst * nGd + r.good, kOut = r.src * nGd + r.good;
    const opposed = (!isRegionEnd(r.dst) && goesOut[kIn]) || (!isRegionEnd(r.src) && comesIn[kOut]);
    if (opposed && bases[k] === 0) continue;   // no increase allowed and nothing to reduce
    let x = one(k, net[offset + kIn], -net[offset + kOut]);
    if (x > 0 && opposed) x = 0;
    out[k] = Math.max(0, bases[k] + x);
    note(k);
    if (x !== 0) { net[offset + kIn] += x * H; net[offset + kOut] -= x * H; }
  }
  return out;
}

/**
 * solve(f, lo, hi, flo, fhi) -> x in [lo, hi] with f(x) = 0, f decreasing, flo = f(lo) > 0 >= fhi = f(hi). Illinois false
 * position (speed, 19 Dec 2026: was 60 halvings, two shelf prices each, for every route every week): the bracket keeps
 * the root, a stale end's value is halved so both ends move, and a step outside the bracket falls back to its middle.
 * Stops when the bracket is within SOLVE_TOL of its size (the 60 halvings went 1e-18 deep), at most 60 steps.
 */
const SOLVE_TOL = 1e-12;
function solve(f, lo, hi, flo, fhi) {
  let side = 0;
  for (let k = 0; k < 60; k++) {
    if (hi - lo <= SOLVE_TOL * Math.max(1, Math.abs(lo), Math.abs(hi))) break;
    let x = flo - fhi > 0 ? lo + (hi - lo) * flo / (flo - fhi) : 0.5 * (lo + hi);
    if (!(x > lo && x < hi)) x = 0.5 * (lo + hi);
    const fx = f(x);
    if (fx > 0) { lo = x; flo = fx; if (side === 1) fhi *= 0.5; side = 1; }
    else { hi = x; fhi = fx; if (side === -1) flo *= 0.5; side = -1; }
  }
  return 0.5 * (lo + hi);
}

/**
 * endSlope(world, tables, x, g, buying) -> price change per extra unit a week at an overseas region end (overseas.js).
 * buying: x is the destination (the region's planned bid, market audit T4); else the source (the ask's long-run slope).
 */
function endSlope(world, tables, x, g, buying) {
  const o = world.continent.overseas, i = regionOf(x) * world.dims.nGoods + g;
  if (!(o.normal[i] > 0)) return 0;
  return buying
    ? overseas.planBid(world, regionOf(x), g) * overseas.OVERSEAS.DEPTH * 52 / o.normal[i]
    : o.price[i] * overseas.OVERSEAS.ASK_RISE * 52 / o.normal[i];
}

/** basis(route) -> units the route's freight is bought for this week: waiting goods, or the order of a region import.
 *  route.unpaid = goods carried over from earlier weeks whose freight the trade sector cannot pay this week (planFlows
 *  cash limit, R4 rule 6: no money, no freight); they keep waiting. */
const basisOf = (route) => (isRegionEnd(route.src)
  ? route.order : Math.max(0, route.waiting - (route.unpaid ?? 0)));
/** carried(route) -> goods freight can be bought for this week before the cash limit: all that wait. */
const carried = eligibleWaiting;

// ---- world state ----

/**
 * initTrade(world, tables): adds (saved)
 *   world.trade = { held: Float64Array(nNations * nStates * nGoods) (goods landed and owned by nation n's traders in state s,
 *     for sale), routes: [], lots: [], exceptions: [], overrides: [] (tariffs.initTariffs), noCash: Uint8Array(nNations)
 *     (reason on change), moneyIn / moneyOut: Float64Array(nNations) (what HOLDER.TRADER received / paid so far this week),
 *     weekIn / weekOut (the last week's, published by settle) }. No purse: merchants pay from the owners' cash
 *     (markets-trade.md, Raymond 18 Dec 2026), so trade profits and losses reach investment directly.
 *   world.flows.shippedOut, shippedIn: Float64Array(nStates * nGoods) (zeroed each tick with the other flows)
 *   world.stocks.inTransit (exists): land lots counted at their DESTINATION state cell from dispatch
 * Calls legs.initLegs, tariffs.initTariffs; overseas.initOverseas runs at the end of week 0 (traders.settle).
 */
export function initTrade(world, tables) {
  const { nStates, nNations, nGoods } = world.dims;
  world.trade = {
    held: new Float64Array(nNations * nStates * nGoods),
    inAvg: new Float64Array(nNations * nStates * nGoods),   // normal weekly inflow of landed goods: 13-week average of landings
    landed: new Float64Array(nNations * nStates * nGoods),  // goods landed this week (feeds inAvg; zeroed when read)
    soldAvg: new Float64Array(nNations * nStates * nGoods).fill(-1), // normal weekly sales its ask reads: 13-week average (-1 = none yet)
    routes: [], lots: [], exceptions: [], overrides: [],
    noCash: new Uint8Array(nNations),
    moneyIn: new Float64Array(nNations), moneyOut: new Float64Array(nNations),   // this week so far (money.addCash)
    weekIn: new Float64Array(nNations), weekOut: new Float64Array(nNations),     // last week: the trade lines of the owners' books
  };
  world.flows.shippedOut = new Float64Array(nStates * nGoods);
  world.flows.shippedIn = new Float64Array(nStates * nGoods);
  legs.initLegs(world, tables);
  tariffs.initTariffs(world, tables);
  seedRoutes(world, tables);
}

/**
 * seedRoutes(world, tables): routes from the frozen start's startFlows (specs/P8-map-start.md s.7 "initTrade (routes
 * from startFlows)"; REVIEW-W2 item 8). Rows 'from>to:good' (state or region ids), qtyWeek = the flow the warm-up ended
 * with. Each row becomes a route record with flow = target = qtyWeek, kept, age 1 (an established flow: planFlows does
 * not restart it at NEW_FLOW), noted = flow (no 'start' reason for flows that were already running). Run by the
 * destination nation (an export to a region: the source nation), as findRoutes would. Path: legs.cheapestPaths at the
 * start prices; a region end goes through the port (overseas.seaRoute) with the cheapest freight, shipping + land, in
 * gold. Week 0's search (week % 4 === 0) prices every seed and re-paths the ones it keeps; the rest shrink as any
 * route not kept. Rows that name an unknown id, a good that cannot travel, or have no path are skipped.
 * PROVISIONAL (owner): seeds only with the frozen start (tables.startMeta present). The test maps' startFlows are the
 * model's reference flows (tests/test-maps.test.js), not a frozen start, so test-map worlds stay unchanged.
 * Money and goods: none move (a route record holds no goods until it buys).
 */
function seedRoutes(world, tables) {
  const rows = tables.startFlows?.rows;
  if (!rows?.length || !tables.startMeta?.rows?.length) return;
  const nS = world.dims.nStates, graph = legGraph(tables);
  const { bulk, cls } = goodFreight(tables);
  const regions = tables.overseas_regions?.rows ?? [];
  const regionIx = new Map(regions.map((r, i) => [r.id, i]));
  const endOf = (id) => {
    const s = tables.states.index.get(id);
    if (s !== undefined) return s;
    const r = regionIx.get(id);
    return r === undefined ? null : regionEnd(r);
  };
  const pathsByCls = [];
  const goldAt = (s) => world.nations.par[world.states.nation[s]];
  const kShip = serviceOfMode(tables, MODE.SEA);
  const seaGold = (g, sea) => {
    const u = seaUnitsOf(bulk[g], cls[g], sea);
    return (u > 0 ? u * servicePrice(world, sea.port, kShip) : 0) * goldAt(sea.port);
  };
  const portsOf = (r) => {
    const out = [];
    for (let p = 0; p < nS; p++) {
      const sr = overseas.seaRoute(world, tables, p, r);
      if (sr) out.push({ p, sea: { port: p, region: r, sailWeeks: sr.sailWeeks, steam: sr.steam } });
    }
    return out;
  };
  const portCache = new Map();
  const routes = world.trade.routes, seen = new Set();
  for (const row of rows) {
    const id = String(row.id), k = id.lastIndexOf(':'), j = id.indexOf('>');
    if (k < 0 || j < 0 || j > k) continue;
    const src = endOf(id.slice(0, j)), dst = endOf(id.slice(j + 1, k)), g = tables.goods.index.get(id.slice(k + 1));
    const q = row.qtyWeek;
    if (src == null || dst == null || g === undefined || !(q > 0) || src === dst) continue;
    if (isRegionEnd(src) && isRegionEnd(dst)) continue;
    if (cls[g] === BULK_CLS.LOCAL) continue;   // ships sail themselves (SELF): no freight, but they trade
    const paths = (pathsByCls[legs.pathClass(cls[g])] ??= cheapestPaths(world, tables, cls[g], TRADE.MAX_LEGS));
    const pathOf = (a, b) => (a === b ? { legs: [], dir: [], modes: [] } : tracePath(paths, tables, nS, a, b));
    let path = null, sea = null;
    if (!isRegionEnd(src) && !isRegionEnd(dst)) {
      if (paths.cost[src * nS + dst] < Infinity) path = pathOf(src, dst);
    } else {
      const r = regionOf(isRegionEnd(src) ? src : dst), land = isRegionEnd(src) ? dst : src;
      if (!portCache.has(r)) portCache.set(r, portsOf(r));
      let best = Infinity;
      for (const pt of portCache.get(r)) {   // ports in state order; the first on a tie
        const [a, b] = isRegionEnd(src) ? [pt.p, land] : [land, pt.p];
        if (a !== b && !(paths.cost[a * nS + b] < Infinity)) continue;
        const f = seaGold(g, pt.sea) + (a === b ? 0 : bulk[g] * paths.cost[a * nS + b] * goldAt(b));
        if (!(f < best)) continue;
        const pp = pathOf(a, b);
        if (!pp) continue;
        best = f; path = pp; sea = pt.sea;
      }
    }
    if (!path) continue;
    const n = isRegionEnd(dst) ? world.states.nation[src] : world.states.nation[dst];
    const route = makeRoute(tables, n, g, src, dst, path, sea);
    if (seen.has(route.key)) continue;
    seen.add(route.key);
    route.flow = q; route.target = q; route.noted = q; route.age = 1;
    // A seed supplies an opening plan only. Physical receipts come from lots and dispatch.
    route.arrived = 0; route.seed = q;
    route.seedWeeks = 0;
    if (isRegionEnd(dst)) route.avg52 = q;
    routes.push(route);
  }
}

/**
 * initTraderStocks(world, tables): the stock market's start for imports (review 18 Dec 2026). Every trade sector landing goods
 * in a state starts with a shelf of normal cover of what its start routes land a week (like a building's), and that inflow
 * counts in the state's normal sales; before, importing states started empty and sat at the top ask for months.
 */
export function initTraderStocks(world, tables) {
  const cover = coverOf(tables), tr = world.trade, nG = world.dims.nGoods, nS = world.dims.nStates;
  // a start written from a running game (startMeta settledWeeks; production.settledStart) carries the traders' normal
  // inflow and sales as the run left them (startMarkets traderIn / traderSold); their shelves are its traderHeld
  if ((tables.startMeta?.rows?.[0]?.settledWeeks ?? 0) > 0) {
    const nid = new Map(tables.nations.rows.map((r, n) => [r.id, n]));
    for (const r of tables.startMarkets?.rows ?? []) {
      const k = r.id.lastIndexOf(':'), s = tables.states.index.get(r.id.slice(0, k)), g = tables.goods.index.get(r.id.slice(k + 1));
      if (s === undefined || g === undefined) continue;
      for (const [id, q] of Object.entries(r.traderIn ?? {})) tr.inAvg[heldIndex(world, nid.get(id), s, g)] = q;
      for (const [id, q] of Object.entries(r.traderSold ?? {})) tr.soldAvg[heldIndex(world, nid.get(id), s, g)] = q;
    }
    return;
  }
  const plan = new Float64Array(tr.held.length);
  for (const r of tr.routes) if (!isRegionEnd(r.dst) && r.flow > 0) plan[heldIndex(world, r.nation, r.dst, r.good)] += r.flow;
  for (let k = 0; k < plan.length; k++) {
    if (!(plan[k] > 0)) continue;
    const g = k % nG, s = Math.floor(k / nG) % nS, add = cover[g] * plan[k] - tr.held[k];
    if (add > 0) { tr.held[k] += add; world.stocks.qty[s * nG + g] += add; }
    if (tr.inAvg) tr.inAvg[k] = plan[k];
    if (world.markets.flowAvg) world.markets.flowAvg[s * nG + g] += plan[k];
  }
}

/**
 * seedPipeline(world, tables): the freight pipeline of the frozen start (called by createWorld's applyStartTrade, after
 * seedRoutes; fix of the week-1 price crash: the pipeline used to be folded into traderHeld and offered for sale at once).
 *   startFlows.waiting: goods bought at the source and waiting for freight -> route.waiting of the route seedRoutes made
 *     for the row (one route a row: its key holds the trader's nation, fixed by the row's ends); stocks.qty[src,g] += it
 *     (the stock-owners ledger counts route.waiting). A row whose route was not seeded (no path, a good that cannot
 *     travel) puts its waiting in trade.held at the source instead, so no goods are lost.
 *   startLots: one lot per row, arrive = week + weeksLeft, route = the key of its route (as routeKey writes it);
 *     a land destination: stocks.inTransit[dst,g] += qty (ledger 'transit'); a region destination (overseas-bound):
 *     overseas.inbound[r,g] += qty (sold to the region on arrival; skipped when the start has no overseas state).
 *     A route that gets lots stops counting its start flow as arrivals (seedWeeks 0: the lots are its arrivals).
 * Goods only: traders paid for waiting goods and lots in stage A, so no money moves. No rows (test maps, old starts) = no-op.
 */
export function seedPipeline(world, tables) {
  sellerIndex.delete(world.trade);
  const flowRows = tables.startFlows?.rows ?? [], lotRows = tables.startLots?.rows ?? [];
  if (!flowRows.some((r) => r.waiting > 0) && !lotRows.length) return;
  const nS = world.dims.nStates, nG = world.dims.nGoods;
  const regionIx = new Map((tables.overseas_regions?.rows ?? []).map((r, i) => [r.id, i]));
  const endOf = (id) => {
    const s = tables.states.index.get(id);
    if (s !== undefined) return s;
    const r = regionIx.get(id);
    return r === undefined ? null : regionEnd(r);
  };
  const parse = (id) => {
    id = String(id);
    const k = id.lastIndexOf(':'), j = id.indexOf('>');
    if (k < 0 || j < 0 || j > k) return null;
    const src = endOf(id.slice(0, j)), dst = endOf(id.slice(j + 1, k)), g = tables.goods.index.get(id.slice(k + 1));
    return src == null || dst == null || g === undefined || src === dst || (isRegionEnd(src) && isRegionEnd(dst)) ? null : { src, dst, g };
  };
  const byKey = new Map(world.trade.routes.map((r) => [r.key, r]));
  const { qty, inTransit } = world.stocks;
  for (const row of flowRows) {
    if (!(row.waiting > 0)) continue;
    const p = parse(row.id);
    if (!p || isRegionEnd(p.src)) continue;
    const n = isRegionEnd(p.dst) ? world.states.nation[p.src] : world.states.nation[p.dst];
    const route = byKey.get(routeKey(tables, n, p.src, p.dst, p.g));
    if (route) route.waiting += row.waiting;
    else world.trade.held[heldIndex(world, n, p.src, p.g)] += row.waiting;
    qty[at(world, p.src, p.g)] += row.waiting;
  }
  const o = world.continent?.overseas;
  for (const row of lotRows) {
    const p = parse(row.route), n = tables.nations.index.get(row.nation);
    if (!p || n === undefined || !(row.qty > 0)) continue;
    const key = routeKey(tables, n, p.src, p.dst, p.g);
    if (isRegionEnd(p.dst)) {
      if (!o) continue;
      o.inbound[regionOf(p.dst) * nG + p.g] += row.qty;
    } else inTransit[at(world, p.dst, p.g)] += row.qty;
    world.trade.lots.push({ route: key, nation: n, good: p.g, src: p.src, dst: p.dst, qty: row.qty,
      arrive: world.week + Math.max(0, Math.round(row.weeksLeft ?? 0)), unitCost: row.unitCost ?? 0 });
    const r = byKey.get(key);
    if (r) r.seedWeeks = 0;
  }
}

/**
 * runFreight(ctx): stage 3 'freight', weekly. The order is part of the contract (CONTRACTS.md s.2).
 *   1. tariffs.expireOverrides(ctx)
 *   2. overseas.weekly(ctx)                       (region prices, pools, rings; before anyone reads them)
 *   4. arrive(ctx)                                (lots due land in trade.held at dst, or are sold to the region)
 *   5. findRoutes(ctx)                            (route search on last week's prices, a quarter of the destinations a
 *                                                 week: each one every ROUTE_EVERY weeks; Phase 10 stagger)
 *   6. planFlows(ctx)                            (targets, quarter step, overrides, capacity, cash -> route.order)
 *   7. month end: legs.monthEnd(ctx)              (freight floors at running cost)
 * Overseas steps are skipped until continent.overseas exists (created at the end of week 0).
 */
export function runFreight(ctx) {
  for (const _ of freightDays(ctx)) { /* synchronous tick */ }
}

export function* freightDays(ctx) {
  const { world } = ctx;
  legs.pinPorts(world, ctx.tables, true);   // seam-2 (speed): port levels and steam cannot change inside this stage
  try {
    tariffs.expireOverrides(ctx);
    if (hasOverseas(world)) overseas.weekly(ctx);
    arrive(ctx);
    openFreightRates(ctx);
    // Search only changes routes. Prices, tariffs and stocks stay fixed until
    // allocation, which consumes the spare quantities in route order.
    const rates = makeRates(world);
    const inventory = withRates(world, () => searchRoutes(ctx), rates);
    if (!ctx.date?.monthEnd) yield 'routes';
    // A suspended worker must never leave a module-wide rates cache active.
    const work = flowDays(ctx, inventory);
    for (;;) {
      const step = withRates(world, () => work.next(), rates);
      if (step.done) break;
      yield step.value;
    }
    if (ctx.date?.monthEnd) legs.monthEnd(ctx);
  } finally {
    legs.pinPorts(world, ctx.tables, false);
  }
}

// Compatibility with isolated transit packets.
export function spoilTransit() {}

/**
 * arrive(ctx): lots with arrive <= week, in lot order. Land lot: inTransit[dst,g] -= qty, stocks.qty[dst,g] += qty,
 * trade.held[n,dst,g] += qty (same cell, no flows). Overseas-bound lot: overseas.sellTo(ctx, r, g, qty, n).
 * route.arrived counts physical receipts only.
 */
export function arrive(ctx) {
  const { world } = ctx;
  world.trade.deliveryVersion = 1;
  const lots = world.trade.lots, keep = [], routes = world.trade.routes;
  for (let k = 0; k < routes.length; k++) {
    const r = routes[k];
    r.arrived = 0;
    if (r.seedWeeks > 0) r.seedWeeks = 0;
  }
  let byKey = null;   // route key -> route, made on the first lot that lands this week
  for (const lot of lots) {
    if (lot.arrive > world.week) { keep.push(lot); continue; }
    if (lot.qty > 0) {   // market audit T1: what each route landed this week (the base of its target flow)
      if (byKey === null) { byKey = new Map(); for (let k = 0; k < routes.length; k++) byKey.set(routes[k].key, routes[k]); }
      const r = byKey.get(lot.route);
      if (r !== undefined) r.arrived += lot.qty;
    }
    if (isRegionEnd(lot.dst)) {
      if (lot.qty > 0) overseas.sellTo(ctx, regionOf(lot.dst), lot.good, lot.qty, lot.nation);
    } else {
      world.stocks.inTransit[at(world, lot.dst, lot.good)] -= lot.qty;
      addTraderHeld(world, lot.nation, lot.dst, lot.good, lot.qty, lot.unitCost ?? -1);
      if (lot.qty > 0 && world.trade.landed) world.trade.landed[heldIndex(world, lot.nation, lot.dst, lot.good)] += lot.qty;   // feeds inAvg
    }
  }
  world.trade.lots = keep;
}

/**
 * tracePath(paths, tables, nS, src, dst) -> { legs, dir, modes } from cheapestPaths (legs.pathOf), or null when
 * unreachable or longer than MAX_LEGS land legs. A sea hop between two Aurelith ports is three steps (COAST at the
 * departing port, SEA, COAST at the arriving port; legs[i] = port state, -1 for SEA), as legs.pathOf writes them.
 */
function tracePath(paths, tables, nS, src, dst) {
  const p = legs.pathOf(paths, nS, src, dst, tables);
  if (!p) return null;
  let land = 0;
  for (const m of p.modes) if (m <= MODE.RAIL) land++;
  if (land > TRADE.MAX_LEGS) return null;
  return { legs: p.legs, dir: p.dir, modes: p.modes };
}

/** makeRoute(...) -> a fresh route record (flow 0, age 0). */
function makeRoute(tables, n, g, src, dst, path, sea) {
  return {
    key: routeKey(tables, n, src, dst, g), nation: n, good: g, src, dst,
    legs: path.legs, dir: path.dir, modes: path.modes, sea,
    landed: 0, margin: 0, flow: 0, target: 0, order: 0, bought: 0, waiting: 0, unpaid: 0,
    arrived: 0, avg52: isRegionEnd(dst) ? 0 : undefined,   // market audit T1 / T4 (avg52: region destinations only)
    firstOrder: 0,                                           // importNeeds: a first exporter's share (markets-trade.md)
    seed: undefined, seedWeeks: undefined,                  // start routes only (startRoutes; arrive)
    fill: new Array(path.legs.length + (sea ? 1 : 0)).fill(0),
    guaranteed: -1, age: 0, blocked: null, kept: 1, noted: 0, carry: null,
    anchor: 0,   // the steady flow the route planned from last week: its share of the destination's import need (importNeeds)
    costUnit: 0, costN: 0, border: 0, srcPrice: 0, tariff: 0, subsidy: 0, expTariff: undefined, impSub: undefined, seaUnits: 0, freightUnit: 0,
    // set later by allocateCapacity / planFlows; declared here so every route keeps one shape (Phase 10, speed).
    // undefined is not saved or hashed (JSON), so saves are unchanged.
    legMode: undefined, legShare: undefined, fillRoad: undefined, fillRail2: undefined,
  };
}

/** blockArgs(world, route) -> the blockedBy query of a route. */
function blockOf(ctx, route, land = null) {
  const m = rateMemo;
  if (m && !m.mayBlock) return null;
  const { world, tables } = ctx;
  const srcNation = nationOfEnd(world, route.src), dstNation = nationOfEnd(world, route.dst);
  const srcState = isRegionEnd(route.src) ? null : route.src;
  if (!m) {
    return tariffs.blockedBy(world, tables, { trader: route.nation, srcNation, dstNation, srcState, good: route.good,
      legs: land ?? landLegs(route) });
  }
  // Phase 10 (speed; same result): the codes before 'closed_leg' depend only on the two nations, the source state and
  // the good, so they are looked up once per call; 'closed_leg' (checked last by blockedBy) is checked per route.
  // The source state enters blockedBy only through an export ban that names a state (stateBan); without one the
  // answer is the same for every source state of a nation, so the key leaves it out (fewer look-ups).
  const sKey = m.stateBan ? (srcState ?? -1) + 1 : 0;
  const pair = (srcNation + 1) * (m.nN + 1) + dstNation + 1;
  const key = (m.stateBan ? pair * (world.dims.nStates + 1) + sKey : pair) * m.nG + route.good;
  let code = m.block.get(key);
  if (code === undefined) {
    m.block.set(key, code = tariffs.blockedBy(world, tables, { trader: route.nation, srcNation, dstNation, srcState,
      good: route.good, legs: null }));
  }
  if (code != null) return code;
  const closed = world.legs?.closed;
  if (closed && m.anyClosed) for (const l of land ?? landLegs(route)) if (closed[l]) return 'closed_leg';
  return null;
}
/** guaranteeAt(world, tables, dst, g) -> tariffs.guaranteeOf, looked up once per (state, good) within a call. */
function guaranteeAt(world, tables, dst, g) {
  const m = rateMemo;
  if (!m) return tariffs.guaranteeOf(world, tables, dst, g);
  const key = dst * m.nG + g;
  let n = m.guarantee.get(key);
  if (n === undefined) m.guarantee.set(key, n = tariffs.guaranteeOf(world, tables, dst, g));
  return n;
}

/**
 * findRoutes(ctx): monthly. For each good g (row order, tradeable: legs.goodFreight cls BULK/GENERAL/FINE) and each
 * destination state d (dense order), candidates are every other state within MAX_LEGS (legs.cheapestPaths for g's
 * class, x bulk) and every region selling g through any port the destination reaches (overseas.seaRoute); for each
 * candidate tariffs.landedCost in d's currency; drop candidates blockedBy != null or landed >= price[d,g].
 * Keep the KEEP cheapest (ties: lower source index); existing routes keep flow, new ones start at NEW_FLOW; routes
 * not kept get target 0 and shrink. Exports overseas: for each port state p and region r buying g, a route
 * src = cheapest source state reaching p, dst = regionEnd(r), run by the source nation, kept when bid > landed.
 * Reasons: 'trade' act 'route' / 'drop' (on change only).
 * Paths: cheapestPaths(...).prevLeg / prevMode indexed [src * nS + state] = leg (mode) entering `state` on the
 * cheapest path from src. A route not kept and empty (flow 0, nothing waiting) is removed here.
 * Phase 10 stagger (speed; PROVISIONAL, owner): called every week. With K = min(ROUTE_EVERY, ceil(states /
 * STAGGER_STATES)) slices, week w (wk = w % ROUTE_EVERY) searches slice wk when wk < K: destination states d with
 * d % K === wk (imports into d) and regions r with r % K === wk (exports to r); other weeks search nothing. A route
 * belongs to the slice of its destination; only those routes are reset, kept, dropped (reasons) or removed. Each
 * destination is still searched every ROUTE_EVERY weeks, so the cost is spread (the full search took about 110 ms of
 * one week in four on the 60-state Aurelith map, K = 4). K = 1 (the 5- and 12-state test maps) is the search as it
 * was: everything at week % ROUTE_EVERY === 0. Week 0 with no routes yet (a large map without startFlows seeds)
 * searches every destination, so trade starts at once.
 */
export function findRoutes(ctx) {
  withRates(ctx.world, () => searchRoutes(ctx));
}
// Merchants advertise last week's spare stock and idle output before orders
// change the world. These are leads only. No stock, money or capacity moves.
export function offerPacket({ world, tables }) {
  if (!world.trade?.network) return null;
  const { nStates: n, nGoods } = world.dims, { cls, bulk } = goodFreight(tables);
  const slices = Math.max(1, Math.min(TRADE.ROUTE_EVERY, Math.ceil(n / TRADE.STAGGER_STATES)));
  const stride = !world.week && !world.trade.routes.length ? 1 : slices;
  const first = n <= TRADE.STAGGER_STATES ? 0 : world.week % TRADE.ROUTE_EVERY;
  if (first >= stride) return null;
  const own = ownOutput(world, tables), spare = spareGoods(world, tables, own);
  const graphs = [], goods = [], m = world.markets;
  const makers = makerStates(world, tables);
  legs.pinPorts(world, tables, true);
  try {
    for (let g = 0; g < nGoods; g++) {
      if (cls[g] === BULK_CLS.LOCAL) continue;
      const ask = new Float64Array(n).fill(Infinity), bid = new Float64Array(n);
      const discount = Float64Array.from(world.nations.par, (_, nation) =>
        tariffs.subsidyRate(world, tables, nation, g));
      let sellers = 0, buyers = 0;
      for (let s = 0; s < n; s++) {
        const i = s * nGoods + g;
        if (spare[i] > 0) {
          ask[s] = m.pe[i] * world.nations.par[world.states.nation[s]];
          sellers++;
        }
        // Local production may cover normal demand while a cheaper import
        // still pays. Let every trading market hear those offers.
        if (s % stride === first && (m.flowAvg[i] > 0 || m.localWanted?.[i] > 0)) {
          const nation = world.states.nation[s];
          bid[s] = m.pe[i] * world.nations.par[nation] /
            (1 - tariffs.importSubventionRate(world, tables, nation, g));
          buyers++;
        }
      }
      if (!buyers) continue;
      // Keep first-exporter orders possible when no one has spare output.
      if (!sellers) for (let s = 0; s < n; s++) {
        const i = s * nGoods + g;
        if (makers[i]) ask[s] = m.pe[i] * world.nations.par[world.states.nation[s]];
      }
      const graph = legs.pathClass(cls[g]);
      graphs[graph] ??= legs.offerGraph(world, tables, cls[g]);
      goods.push({ g, graph, ask, bid, discount, bulk: bulk[g] });
    }
  } finally { legs.pinPorts(world, tables, false); }
  return { n, graphs, goods, stride, first, margin: TRADE.MIN_MARGIN, keep: TRADE.KEEP, maxLand: TRADE.MAX_LEGS };
}

// Partition before posting. Each ask, bid and discount buffer is made
// solely for this search and has one consumer. Graphs alias live world
// data, so only clone the classes used by this worker, never transfer them.
export function splitOffers(packet, parts) {
  const jobs = Array.from({ length: Math.min(parts, packet.goods.length) }, () =>
    ({ packet: { ...packet, graphs: [], goods: [] }, transfer: [] }));
  for (let i = 0; i < packet.goods.length; i++) {
    const item = packet.goods[i], job = jobs[i % jobs.length];
    job.packet.goods.push(item);
    job.packet.graphs[item.graph] = packet.graphs[item.graph];
    job.transfer.push(item.ask.buffer, item.bid.buffer, item.discount.buffer);
  }
  return jobs;
}

// Decode in good order regardless of which worker completed first. Retain
// incumbents through searchRoutes' live-route pass, even off the shortlist.
function reviewOffers(ctx, graph, keepRoute, chunks, byKey, spare) {
  const { world } = ctx, nG = world.dims.nGoods;
  const ports = legs.ports(world, ctx.tables), byGood = [];
  for (const a of chunks) for (let i = 0; i < a.length;) {
    const g = a[i++], dst = a[i++], src = a[i++], len = a[i++];
    const price = world.markets.pe[dst * nG + g];
    const route = { nation: world.states.nation[dst], src, dst, good: g, legs: [], modes: [], dir: [], sea: null };
    let v = dst, valid = true;
    for (let j = 0; j < len; j++) {
      const l = a[i++], m = a[i++], u = a[i++];
      if (m === MODE.SEA) {
        if (!ports.levels[v] || !ports.levels[u]) valid = false;
        route.legs.push(v, -1, u); route.modes.push(MODE.COAST, m, MODE.COAST); route.dir.push(0, 0, 0);
      } else {
        if (!(legs.legCapacity(world, ctx.tables, l, m) > 0)) valid = false;
        route.legs.push(l); route.modes.push(m); route.dir.push(graph.from[l] === u ? 1 : -1);
      }
      v = u;
    }
    if (!valid) continue;
    route.legs.reverse(); route.modes.reverse(); route.dir.reverse();
    if (blockOf(ctx, route) != null) continue;
    if (!(spare[src * nG + g] > 0) && !makerStates(world, ctx.tables)[src * nG + g]) continue;
    const c = routeCosts(ctx, route, graph);
    // A merchant remembers a working itinerary even if rivals stop
    // advertising it. Switch paths only on a saving or a disruption.
    const key = routeKey(ctx.tables, route.nation, src, dst, g);
    const old = world.trade.routes[byKey.get(key)];
    if (activeShipment(old) && blockOf(ctx, old) == null &&
        old.modes.every((m, i) => legs.legCapacity(world, ctx.tables, old.legs[i], m) > 0) &&
        routeCosts(ctx, old, graph).landed <= c.landed) continue;
    if (c.landed < price) (byGood[g] ??= []).push({ route, c });
  }
  for (const offers of byGood) if (offers) {
    offers.sort((a,b) => a.route.dst - b.route.dst || a.c.landed - b.c.landed || a.route.src - b.route.src);
    let last = -1, count = 0;
    for (const cand of offers) {
      if (last !== cand.route.dst) { last = cand.route.dst; count = 0; }
      if (++count <= TRADE.KEEP) keepRoute(cand);
    }
  }
}

// The search normally stops after a few quotes. Heapify the affordable
// sources once, then extract only that prefix. Equal bounds follow the
// old stable order: ascending states followed by ascending regions.
function offerHeap(size) {
  const ids = new Int32Array(size), bound = new Float64Array(size);
  const before = (a, b) => bound[a] < bound[b] || (bound[a] === bound[b] && a < b);
  function sink(i, end) {
    const id = ids[i];
    for (let child = i * 2 + 1; child < end; child = i * 2 + 1) {
      if (child + 1 < end && before(ids[child + 1], ids[child])) child++;
      if (!before(ids[child], id)) break;
      ids[i] = ids[child];
      i = child;
    }
    ids[i] = id;
  }
  return { ids, bound, sink };
}

function activeShipment(r) {
  return r && (r.shipped > 0 || (r.shipped == null && r.seed > 0) || r.waiting > 0 || r.arrived > 0 || r.seedWeeks > 0 || r.guaranteed >= 0);
}

function searchRoutes(ctx) {
  const { world, tables } = ctx;
  const { nStates: nS, nGoods: nG } = world.dims;
  const trade = world.trade;
  const every = TRADE.ROUTE_EVERY, wk = ((world.week % every) + every) % every;
  const K = Math.max(1, Math.min(every, Math.ceil(nS / TRADE.STAGGER_STATES)));   // slices
  if (K > 1 && wk >= K) return;   // no slice this week
  const all = K === 1 || (world.week === 0 && trade.routes.length === 0);
  const dLo = all ? 0 : wk, dStep = all ? 1 : K;   // destination states d = dLo, dLo + dStep, ... < nS
  const inSlice = (x) => all || (isRegionEnd(x) ? regionOf(x) : x) % K === wk;
  // P10 speed-cold (one pass, the same results): drop the slice's routes not kept and empty, index the rest by key,
  // note kept before the search, and reset kept on the slice's routes (sliceAt: their new indices, in order).
  const byKey = new Map(), wasKept = [], sliceAt = [], prior = trade.routes, live0 = [];
  for (let j = 0; j < prior.length; j++) {
    const r = prior[j], inS = inSlice(r.dst);
    if (!(r.kept || activeShipment(r) || !inS)) continue;
    const i = live0.length;
    live0.push(r); if (inS) byKey.set(r.key, i); wasKept.push(r.kept);
    if (inS) { r.kept = 0; sliceAt.push(i); }
  }
  trade.routes = live0;
  const nOld = live0.length;
  // The live exception depends on existing flow, never on a new quote.
  const flowing = new Set();
  for (const i of sliceAt) {
    const r = live0[i];
    if (activeShipment(r) && r.src >= 0 && r.dst >= 0 && r.nation === world.states.nation[r.dst])
      flowing.add((r.dst * nG + r.good) * nS + r.src);
  }

  const graph = legGraph(tables);
  const { cls } = goodFreight(tables);
  const pathsByCls = [], surface = [];
  const operating = new Uint8Array(nS);
  for (const b of world.buildings) if (b.type === legs.PORT_TYPE && !b.closed && !b.mothballed &&
    b.capacity > (b.moth || 0) && b.run > 0) operating[b.state] = 1;
  const price = world.markets.pe;   // the search is a decision: it reads expected prices
  const o = hasOverseas(world) ? world.continent.overseas : null;
  const nR = o ? o.purse.length : 0;
  const ports = [];               // ports[r] = [{ p, sea }] (state order)
  const lvAt = new Float64Array(nS).fill(NaN);   // (speed) portLevels once per state, not once per region
  for (let r = 0; r < nR; r++) {
    ports.push([]);
    for (let p = 0; p < nS; p++) {
      const sr = overseas.seaRoute(world, tables, p, r, lvAt);
      if (sr) ports[r].push({ p, sea: { port: p, region: r, sailWeeks: sr.sailWeeks, steam: sr.steam } });
    }
  }

  const keepRoute = (cand) => {
    const p = cand.route;
    const i = byKey.get(p.key ?? routeKey(tables, p.nation, p.src, p.dst, p.good));
    // Only materialize a state offer when it wins a new route.
    let route;
    if (i === undefined) {
      route = p.key !== undefined ? p : makeRoute(tables, p.nation, p.good, p.src, p.dst, p, null);
      byKey.set(route.key, trade.routes.length);
      trade.routes.push(route);
      wasKept.push(0);
    } else {
      route = trade.routes[i];
      // (Phase 10, speed: the same path keeps its arrays, so unitsOf's cache holds; the values are the same)
      if (!(sameList(route.legs, p.legs) && sameList(route.dir, p.dir) && sameList(route.modes, p.modes) && sameSea(route.sea, p.sea))) {
        Object.assign(route, { legs: p.legs, dir: p.dir, modes: p.modes, sea: p.sea });
      }
      route.fill = new Array(route.legs.length + (route.sea ? 1 : 0)).fill(0);
      route.legMode = undefined;   // (was `delete`: same meaning and the same save, without slowing every route object)
    }
    route.kept = 1;
    storeCosts(world, route, cand.c);
    return route;
  };

  // Phase 10 (speed; the same routes as the full search): before a candidate is traced and priced (pathOf, makeRoute,
  // routeCosts), a lower bound of its cost is taken from prices and the unlimited cheapest freight (cheapestPaths
  // .floor, per unit of bulk). For every candidate, with x = source price in the destination's money:
  //   costUnit >= LBc = x (1 - subsidy) + bulk x floor (+ the sea part, region ends)     (fee factor, duty >= 0)
  //   landed    = costUnit + MIN_MARGIN x x  >=  LBl = LBc + MIN_MARGIN x x
  // A candidate with LBc >= the destination price fails both tests (landed < price; live: costUnit < price), so it is
  // skipped. The rest are priced in LBl order, and the search stops once KEEP candidates are held and the next LBl is
  // above the KEEP-th landed cost (it cannot enter the kept set; no ties possible). Same for the cheapest port of a
  // region import and the cheapest source of each export port. LB_EPS absorbs rounding (sums in another order).
  const LB_EPS = 1e-9, par = world.nations.par, natOf = world.states.nation;
  const { bulk } = goodFreight(tables);
  const kShip = serviceOfMode(tables, MODE.SEA);
  const lbCut = (lb) => lb * (1 - LB_EPS);
  const subsidyN = new Float64Array(world.dims.nNations), impSubN = new Float64Array(world.dims.nNations);
  const parOf = (n) => (n === GOLD ? 1 : par[n]);
  const seaCost = (g, sea) => {   // shipping money per unit at the port (port state's currency), as routeCosts
    const u = seaUnitsOf(bulk[g], cls[g], sea);
    return u > 0 ? u * servicePrice(world, sea.port, kShip) : 0;
  };
  /** insertTop(top, cand): keep `top` sorted by landed cost, then source index (every candidate priced). */
  const insertTop = (top, cand) => {
    let i = top.length;
    while (i > 0 && (top[i - 1].c.landed > cand.c.landed
      || (top[i - 1].c.landed === cand.c.landed && top[i - 1].route.src > cand.route.src))) i--;
    top.splice(i, 0, cand);
  };
  const byLb = (a, b) => a.lb - b.lb;
  // Volume (Raymond, 18 Dec 2026, markets-trade.md): beyond the KEEP cheapest, sources are added cheapest first until
  // their spare goods cover the destination's import need, so a cheap source with little stock cannot hide a dearer one
  // with plenty. spare = stock above the source's own normal cover over the planning horizon + its output beyond its own
  // use (normal sales less what routes already take out); need = normal sales less own output (as importNeeds, solo
  // routes left out). An overseas region's spare is unlimited: its price rises with the volume instead.
  const ownOut = ownOutput(world, tables);
  const shelf = shelvesOf(world, tables);
  const spareAt = spareGoods(world, tables, ownOut, shelf);
  // Scan a contiguous price column. Reuse currency conversions for all goods.
  const fx = Array.from({ length: world.dims.nNations }, (_, d) =>
    Float64Array.from(natOf, n => fxRate(world, n, d)));
  const asks = new Float64Array(nS), exportDuty = new Float64Array(subsidyN.length);
  const heap = offerHeap(nS);
  // Each path class is fixed throughout this search. Read its reachable
  // sources in destination order instead of striding a world-sized matrix
  // once per good. Costs and their lower bounds stay in double precision.
  const columns = [];
  const portsNow = legs.ports(world, tables);
  // Every state import here is run by the destination's traders. A bloc
  // elsewhere cannot change their freight discount (see routeCosts).
  const plainByNation = Array.from(subsidyN, (_, n) => !portsNow.free && !principleFx(world, n, 'tradeAdv'));
  // Rejected offers never become route records. Retain the winning paths
  // and costs, then build each route when it enters the book.
  const units = { plan: [], road: [], start: [] }, quote = costsOut();
  const probe = { nation: 0, good: 0, src: 0, dst: 0, legs: [], modes: [], dir: [], sea: null };
  candidateUnits = true;
  try {
    // The Earth data can contain abstract regions with no connected ports.
    // Where a region has a sailing link, retain the complete region search.
    if (trade.network && !ports.some(list => list.length)) {
      reviewOffers(ctx, graph, keepRoute, ctx.scratch.offers ?? [legs.relayOffers(offerPacket(ctx))], byKey, spareAt);
      delete ctx.scratch.offers;
    } else for (let g = 0; g < nG; g++) {
      if (cls[g] === BULK_CLS.LOCAL) continue;   // ships sail themselves (SELF): no freight, but they trade
      const paths = (pathsByCls[legs.pathClass(cls[g])] ??= cheapestPaths(world, tables, cls[g], TRADE.MAX_LEGS));
      const floor = paths.floor;
      const byDestination = columns[legs.pathClass(cls[g])] ??= [];
      const pathOf = (a, b) => (a === b ? { legs: [], dir: [], modes: [] } : tracePath(paths, tables, nS, a, b));
      for (let n = 0; n < subsidyN.length; n++) subsidyN[n] = tariffs.subsidyRate(world, tables, n, g);
      for (let n = 0; n < impSubN.length; n++) impSubN[n] = tariffs.importSubventionRate(world, tables, n, g);
      const bg = bulk[g];
      for (let n = 0; n < exportDuty.length; n++) exportDuty[n] = tariffs.exportTariffRate(world, tables, n, g);
      for (let s = 0; s < nS; s++) asks[s] = price[s * nG + g];
      // per region and port: the region's ask in gold + shipping at the port in gold (lower-bound parts)
      const portSea = [];
      for (let r = 0; r < nR; r++) portSea.push(ports[r].map(({ p, sea }) => seaCost(g, sea) * parOf(natOf[p])));
      // Imports into each destination state.
      for (let d = dLo; d < nS; d += dStep) {
        const dN = natOf[d], pd = asks[d], rates = fx[dN];
        const plainFreight = plainByNation[dN];
        // A new route needs the landed cost (with the 3% minimum margin) under the destination price; a live route
        // (flow > 0) stays a candidate while it still pays its costs, so a route at its equilibrium (margin about 0)
        // is not dropped for a month and re-found (the gap would reopen by a sawtooth).
        const live = (route) => { const i = byKey.get(route.key); return i !== undefined && activeShipment(trade.routes[i]); };
        const worth = (route, c) => c.landed < pd || (live(route) && c.costUnit < pd);
        let column = byDestination[d];
        if (!column) {
          const sources = new Int32Array(nS), floors = new Float64Array(nS);
          let count = 0;
          for (let s = 0; s < nS; s++) if (s !== d && paths.cost[s * nS + d] < Infinity) {
            sources[count] = s;
            floors[count++] = floor[s * nS + d];
          }
          column = byDestination[d] = { sources, floors, count };
        }
        let length = 0;
        for (let j = 0; j < column.count; j++) {
          const s = column.sources[j];
          const sN = natOf[s], x = asks[s] * rates[s];
          const cut = sN === dN ? 0 : impSubN[dN];   // an import subvention can take landed under the source price

          const shipping = bg * column.floors[j];
          const lbc = (x * (1 - (sN === dN ? 0 : subsidyN[sN])) + shipping) * (1 - cut);
          if (lbc * (1 - LB_EPS) >= pd) continue;
          // A foreign shipment pays fees and duties even before freight.
          // Charge those on the goods alone and discount all freight by the
          // import subvention (only pre-border freight actually qualifies).
          // The same conservative minimum also orders the heap. Final
          // ties still use actual landed cost and source, via insertTop.
          let minCost = lbc;
          if (plainFreight) {
            if (sN !== dN) {
              const duty = tariffOf(world, tables, dN, sN, g);
              minCost = x * ((1 + duty - cut) / (1 - FX_FEE) + exportDuty[sN] - subsidyN[sN])
                + shipping * (1 - cut);
            }
            if (lbCut(minCost) >= pd) continue;
            if (lbCut(minCost + TRADE.MIN_MARGIN * x) >= pd && !flowing.has((d * nG + g) * nS + s)) continue;
          }
          heap.ids[length++] = s;
          heap.bound[s] = minCost + TRADE.MIN_MARGIN * x;
        }
        // Move a rotating group of stocked sources ahead of price pruning.
        const stocked = [];
        for (let j = 0; j < length; j++) if (shelf[heap.ids[j] * nG + g] > 0) stocked.push(heap.ids[j]);
        for (let j = 0; j < stocked.length; j++)
          if (exploreSource(j, stocked.length, world.week, nS)) heap.bound[stocked[j]] = -Infinity;
        const top = [];
        for (let r = 0; r < nR; r++) {
          if (!(overseas.askPrice(world, r, g) < Infinity)) continue;
          let best = null;
          for (const { p, sea } of ports[r]) {
            const path = pathOf(p, d);
            if (!path) continue;
            const route = makeRoute(tables, dN, g, regionEnd(r), d, path, sea);
            const c = routeCosts(ctx, route, graph);
            if (worth(route, c) && blockOf(ctx, route) == null && (!best || c.landed < best.c.landed)) best = { route, c };
          }
          if (best) insertTop(top, best);
        }
        for (const c of top) stocked.push(c.route.src);
        const seen = new Set();
        function inspect(source) {
          if (seen.has(source)) return;
          seen.add(source);
          let path = pathOf(source, d);
          if (!path) return;
          if (!portsNow.free && cls[g] !== BULK_CLS.SELF && (path.modes.includes(MODE.SEA) || path.modes.includes(MODE.RAIL))) {
            const old = live0[byKey.get(routeKey(tables, dN, source, d, g))];
            if (old?.freightWait > 0 || ctx.scratch.prod && path.modes.some((mode, i) => mode === MODE.COAST && !operating[path.legs[i]])) {
              const land = surface[legs.pathClass(cls[g])] ??= cheapestPaths(world, tables, cls[g], TRADE.MAX_LEGS, true);
              const alternative = tracePath(land, tables, nS, source, d);
              if (alternative) {
                const other = makeRoute(tables, dN, g, source, d, alternative, null);
                if (blockOf(ctx, other) == null && routeCosts(ctx, other, graph).landed < pd) path = alternative;
              }
            }
          }
          probe.src = source; probe.dst = d; probe.nation = dN; probe.good = g;
          probe.legs = path.legs; probe.dir = path.dir; probe.modes = path.modes;
          if (blockOf(ctx, probe) != null) return;
          const u = stepUnitsNow(tables, graph, portsNow, probe, units);
          routeCosts(ctx, probe, graph, u, quote);
          if (quote.landed < pd || (quote.costUnit < pd && flowing.has((d * nG + g) * nS + source))) {
            insertTop(top, { route: { ...probe }, c: { ...quote } });
          }
        }
        for (let i = (length >> 1) - 1; i >= 0; i--) heap.sink(i, length);
        while (length) {
          const source = heap.ids[0];
          if (nS > 16 && top.length >= TRADE.KEEP && lbCut(heap.bound[source]) > top[TRADE.KEEP - 1].c.landed) break;
          heap.ids[0] = heap.ids[--length];
          heap.sink(0, length);
          inspect(source);
        }
        const choices = nS <= 16 ? [] : stocked.filter(s =>
          !top.slice(0, TRADE.KEEP).some(c => c.route.src === s) &&
          !activeShipment(live0[byKey.get(routeKey(tables, dN, s, d, g))]));
        let fallback;
        for (let i = 0; i < Math.min(TRADE.KEEP, choices.length); i++) {
          const s = choices[(Math.floor(world.week / 4) + i) % choices.length];
          if (s >= 0) inspect(s);
          if (top.some((c, j) => j >= TRADE.KEEP && c.route.src === s)) { fallback = s; break; }
        }
        for (let i = 0; i < top.length; i++) {
          const s = top[i].route.src;
          if (nS <= 16 || i < TRADE.KEEP || s === fallback) keepRoute(top[i]);
        }
      }
      // Exports overseas, run by the source nation.
      for (let r = 0; r < nR; r++) {
        if (!inSlice(regionEnd(r))) continue;
        const bid = overseas.bidPrice(world, r, g);
        if (!(bid > 0)) continue;
        const cands = [];
        ports[r].forEach(({ p, sea }, j) => {
          const pG = parOf(natOf[p]), sea0 = portSea[r][j];
          let min = Infinity;
          const sl = [];
          for (let s = 0; s < nS; s++) {
            if (s !== p && !(paths.cost[s * nS + p] < Infinity)) continue;
            const sN = natOf[s], x = price[at(world, s, g)] * parOf(sN);   // source price in gold
            const lbc = x * (1 - subsidyN[sN]) + sea0 + (s === p ? 0 : bg * floor[s * nS + p] * pG);
            sl.push({ lb: lbc + TRADE.MIN_MARGIN * x, s });
            if (lbc < min) min = lbc;
          }
          if (!sl.length || min * (1 - LB_EPS) >= bid) return;   // the cheapest source cannot pay its costs
          sl.sort(byLb);
          let best = null;
          for (const { lb, s } of sl) {
            if (best && lbCut(lb) > best.c.landed) break;
            const path = pathOf(s, p);
            if (!path) continue;
            const route = makeRoute(tables, natOf[s], g, s, regionEnd(r), path, sea);
            const c = routeCosts(ctx, route, graph);
            if (blockOf(ctx, route) != null || !(c.landed < bid || (activeShipment(trade.routes[byKey.get(route.key)]) && c.costUnit < bid))) continue;
            if (!best || c.landed < best.c.landed || (c.landed === best.c.landed && s < best.route.src)) best = { route, c };
          }
          const keepsGoing = (rt, c) => c.landed < bid || (byKey.has(rt.key) && activeShipment(trade.routes[byKey.get(rt.key)]) && c.costUnit < bid);
          if (best && keepsGoing(best.route, best.c) && blockOf(ctx, best.route) == null) cands.push(best);
        });
        cands.sort((a, b) => a.c.landed - b.c.landed || a.route.src - b.route.src);
        const seen = new Set();
        for (const cand of cands) {
          if (seen.has(cand.route.key)) continue;   // two ports chose the same source: keep the cheaper port
          seen.add(cand.route.key);
          keepRoute(cand);
        }
      }
    }
  } finally {
    candidateUnits = false;
  }

  // Owner answer to market Q2 (16 Dec 2026, option (b)): the search keeps an EXISTING route of its slice (flow > 0) unless
  // the flow rule's own test says it actually loses money (stepFlows: the destination pays less than the route's cost,
  // the minimum margin left out) or it is blocked. A settled route (margin about 0) is no longer dropped for a month when
  // its margin dips at a search week, nor when cheaper sources fill the KEEP set: the flow rule shrinks it as its margin
  // falls. New routes still need landed (minimum margin in) under the price and a place among the KEEP cheapest.
  for (const i of sliceAt) {
    const route = trade.routes[i];
    if (!route.kept && !activeShipment(route)) route.flow = 0;
    if (route.kept || !activeShipment(route) || blockOf(ctx, route) != null) continue;
    const c = routeCosts(ctx, route, graph);
    if (dstPrice(world, route) < c.costUnit) continue;                 // losing: the search drops it
    route.kept = 1;
    storeCosts(world, route, c);
  }

  // Reasons on change only. (P10 speed-cold: only the slice's routes and the new ones can change, and keepRoute only
  // keeps routes of the slice, so those are visited, in route order: the same reasons in the same order.)
  const visit = (route, i) => {
    if (route.kept === wasKept[i]) return;
    ctx.reason({
      kind: 'trade', actor: { type: 'trader', id: nationId(tables, route.nation) },
      act: route.kept ? 'route' : 'drop', target: { type: 'good', id: tables.goods.rows[route.good].id },
      where: { from: endId(tables, route.src), to: endId(tables, route.dst) }, amount: route.landed,
      because: [{ factor: 'src_price', value: route.srcPrice },
        { factor: 'freight', value: route.costUnit - route.srcPrice * fxRate(world, nationOfEnd(world, route.src), nationOfEnd(world, route.dst)) },
        { factor: 'tariff', value: route.tariff },
        { factor: 'fx', value: fxRate(world, nationOfEnd(world, route.src), nationOfEnd(world, route.dst)) },
        { factor: 'margin', value: route.margin }],
    });
  };
  for (let a = 0; a < sliceAt.length; a++) visit(trade.routes[sliceAt[a]], sliceAt[a]);
  for (let i = nOld; i < trade.routes.length; i++) visit(trade.routes[i], i);
  return { own: ownOut, shelf, spare: spareAt, inSlice };
}

/**
 * quoteTrade(ctx, n, goods) -> read only, for the Trade screen (markets-trade.md, Screens): for each good index in `goods`,
 * the cheapest route by which nation n could import it, and the best by which it could export it, one per partner (each
 * other nation, n's own other states, each overseas region), priced as findRoutes prices its candidates (routeCosts at
 * expected prices, blockOf). Victoria 3's world market panel shows each market's imports and exports of a good with its
 * import and export advantage (gui/goods_world_market_panel.gui, IMPORTS_TA / EXPORTS_TA); this is the same answer, route by route.
 * Imports are quoted into n's state with the largest use beyond its own output (ties: the higher price); exports out of
 * n's state with the most spare goods (spareGoods). Money is per unit, in n's money.
 * -> [{ good, imp: { at, need, quotes }, exp: { at, spare, quotes } }]; quote: { src, dst, partner (nation index, GOLD for
 *    a region), parts: { src, freight, fee, impDuty, expDuty, sub, margin }, landed, buyer, pay (buyer less landed: a new
 *    route opens above 0), block, flow, waiting, dear: { state, mode } (the dearest freight step, -1 state when none) }.
 */
export function quoteTrade(ctx, n, goods) {
  return withRates(ctx.world, () => {
    candidateUnits = true;
    try { return quoteAll(ctx, n, goods); } finally { candidateUnits = false; }
  });
}
function quoteAll(ctx, n, goods) {
  const { world, tables } = ctx;
  const { nStates: nS, nGoods: nG } = world.dims, natOf = world.states.nation, pe = world.markets.pe;
  const mine = [];
  for (let s = 0; s < nS; s++) if (natOf[s] === n) mine.push(s);
  if (!mine.length) return [];
  const graph = legGraph(tables), { cls, bulk } = goodFreight(tables), pathsByCls = [];
  const nR = hasOverseas(world) ? world.continent.overseas.purse.length : 0;
  const ports = [], lvAt = new Float64Array(nS).fill(NaN);
  for (let r = 0; r < nR; r++) {
    ports.push([]);
    for (let p = 0; p < nS; p++) {
      const sr = overseas.seaRoute(world, tables, p, r, lvAt);
      if (sr) ports[r].push({ p, sea: { port: p, region: r, sailWeeks: sr.sailWeeks, steam: sr.steam } });
    }
  }
  const ownOut = ownOutput(world, tables), spare = spareGoods(world, tables, ownOut);
  const live = new Map(world.trade.routes.map((r) => [r.key, r]));
  const svc = modeServices(tables), P = legs.ports(world, tables), FEE = 1 / (1 - FX_FEE);
  const toN = (nat) => (nat === n ? 1 : fxRate(world, nat, n));
  const quote = (route) => {
    const c = routeCosts(ctx, route, graph);
    const sN = nationOfEnd(world, route.src), dN = nationOfEnd(world, route.dst), k = toN(dN), x = c.srcPrice * c.fx;
    const p = sN === dN
      ? { src: x, freight: c.before + c.after, fee: 0, impDuty: 0, expDuty: 0, sub: 0, margin: TRADE.MIN_MARGIN * x }
      : { src: x, freight: c.before * c.fx * FEE + c.after, fee: x * (FEE - 1), impDuty: c.tariff * c.border, expDuty: (c.expTariff || 0) * x,
        sub: c.subsidy * x + (c.impSub || 0) * c.border, margin: TRADE.MIN_MARGIN * x };
    for (const key in p) p[key] *= k;
    // the dearest freight step, in n's money: where more carriers would cut this route's cost most
    const u = stepUnitsNow(tables, graph, P, route);
    let dear = { state: -1, mode: -1 }, top = 0;
    for (let i = 0; i < route.legs.length; i++) {
      const s = u.start[i], v = u.plan[i] * servicePrice(world, s, svc[route.modes[i]]) * toN(natOf[s]);
      if (v > top) { top = v; dear = { state: s, mode: route.modes[i] }; }
    }
    if (route.sea) {
      const s = route.sea.port, v = seaUnitsOf(bulk[route.good], cls[route.good], route.sea) * servicePrice(world, s, svc[MODE.SEA]) * toN(natOf[s]);
      if (v > top) dear = { state: s, mode: MODE.SEA };
    }
    const buyer = dstPrice(world, route), lr = live.get(route.key);
    return { src: route.src, dst: route.dst, parts: p, landed: c.landed * k, buyer: buyer * k, pay: (buyer - c.landed) * k,
      block: blockOf(ctx, route), flow: lr?.flow ?? 0, waiting: lr?.waiting ?? 0, dear };
  };
  const offer = (m, partner, q) => { if (q && (!m.has(partner) || q.landed < m.get(partner).landed)) m.set(partner, { ...q, partner }); };
  const empty = { legs: [], dir: [], modes: [] };
  const out = [];
  for (const g of goods) {
    if (!(g >= 0 && g < nG) || cls[g] === BULK_CLS.LOCAL) continue;   // ships (SELF) trade too
    const paths = (pathsByCls[legs.pathClass(cls[g])] ??= cheapestPaths(world, tables, cls[g], TRADE.MAX_LEGS));
    const reach = (a, b) => (a === b ? empty : paths.cost[a * nS + b] < Infinity ? tracePath(paths, tables, nS, a, b) : null);
    const use = (s) => importGap(world.markets, ownOut, s * nG + g), price = (s) => pe[at(world, s, g)];
    const into = mine.reduce((b, s) => (use(s) > use(b) || (use(s) === use(b) && price(s) > price(b)) ? s : b), mine[0]);
    const from = mine.reduce((b, s) => (spare[s * nG + g] > spare[b * nG + g] || (spare[s * nG + g] === spare[b * nG + g] && price(s) < price(b)) ? s : b), mine[0]);
    const imp = new Map(), exp = new Map();
    for (let s = 0; s < nS; s++) {
      if (s === into) continue;
      const path = reach(s, into);
      if (path) offer(imp, natOf[s], quote(makeRoute(tables, n, g, s, into, path, null)));
    }
    for (let d = 0; d < nS; d++) {
      if (natOf[d] === n) continue;   // exports: other nations' states only (moving goods between your own states is not export)
      const path = reach(from, d);
      if (path) offer(exp, natOf[d], quote(makeRoute(tables, natOf[d], g, from, d, path, null)));
    }
    for (let r = 0; r < nR; r++) {
      const ask = overseas.askPrice(world, r, g) < Infinity, bid = overseas.bidPrice(world, r, g) > 0;
      for (const { p, sea } of ports[r]) {
        const pin = ask ? reach(p, into) : null, pout = bid ? reach(from, p) : null;
        if (pin) offer(imp, `r${r}`, quote(makeRoute(tables, n, g, regionEnd(r), into, pin, sea)));
        if (pout) offer(exp, `r${r}`, quote(makeRoute(tables, n, g, from, regionEnd(r), pout, sea)));
      }
    }
    const fix = (m) => [...m.values()].map((q) => ({ ...q, partner: typeof q.partner === 'string' ? GOLD : q.partner, region: typeof q.partner === 'string' ? Number(q.partner.slice(1)) : -1 }))
      .sort((a, b) => b.pay - a.pay);
    out.push({ good: g, imp: { at: into, need: Math.max(0, use(into)), quotes: fix(imp) }, exp: { at: from, spare: spare[from * nG + g], quotes: fix(exp) } });
  }
  return out;
}

/**
 * targetFlow(flow, margin, slopeDst, slopeSrc) -> goods a week that would close the margin to the minimum. DONE.
 * = max(0, flow + margin / (slopeDst + slopeSrc)); margin = dst price - landed (dst currency; landed already holds
 * the minimum margin); slopeSrc already converted to dst currency and grossed up by fee and tariff by the caller.
 * Overseas end: slope = price x DEPTH x 52 / normal (overseas.js). Zero slopes -> flow unchanged.
 */
export function targetFlow(flow, margin, slopeDst, slopeSrc) {
  const s = slopeDst + slopeSrc;
  if (!(s > 0)) return flow;
  return Math.max(0, flow + margin / s);
}

/**
 * stepFlow(flow, target, { isNew = false, losing = false, blocked = false }) -> next flow. DONE.
 * blocked -> 0 at once (an override bites the same week; lots already shipped still land);
 * isNew -> NEW_FLOW (or target if smaller); losing (margin < 0) -> flow x (1 - SHRINK);
 * else flow + STEP x (target - flow). Under FLOW_EPS -> 0.
 * Check: from 0 toward a fixed target T: 25%, 43.75%, 57.8%, 68.4% of T after weeks 1-4 (markets s.4.3).
 */
export function stepFlow(flow, target, { isNew = false, losing = false, blocked = false } = {}) {
  let f;
  if (blocked) f = 0;
  else if (isNew) f = Math.min(TRADE.NEW_FLOW, target);
  else if (losing) f = flow * (1 - TRADE.SHRINK);
  else f = flow + TRADE.STEP * (target - flow);
  return f < TRADE.FLOW_EPS ? 0 : f;
}

/**
 * cashScale(cash, needed) -> share of planned orders the trade sector can pay for this week. DONE.
 * needed <= 0 -> 1; cash <= 0 -> 0 (R4 rule 6: no money, no buying of goods or freight); else min(1, cash / needed).
 */
export function cashScale(cash, needed) {
  if (!(needed > 0)) return 1;
  if (!(cash > 0)) return 0;
  return Math.min(1, cash / needed);
}

/** storeCosts(route, c): copy routeCosts results onto the route record. */
function storeCosts(world, route, c) {
  route.landed = c.landed; route.costUnit = c.costUnit; route.costN = c.costN; route.border = c.border;
  route.srcPrice = c.srcPrice; route.tariff = c.tariff; route.subsidy = c.subsidy;
  route.expTariff = c.expTariff || undefined; route.impSub = c.impSub || undefined; route.seaUnits = c.seaUnits;
  route.freightUnit = c.before * c.fx + c.after;   // freight per unit in dst money (report: debug panels, scenarios)
  route.margin = dstPrice(world, route) - c.landed;
}

/**
 * planFlows(ctx): weekly, after findRoutes.
 * 1. zero nations.tariffWeek / subsidyWeek, world.legs.used.
 * 2. per route (dense order): blocked = tariffs.blockedBy; margin from this week's posted prices (dst price - landed
 *    recomputed with current freight and region prices); target = targetFlow; flow = stepFlow; guaranteed routes
 *    (tariffs.guaranteeOf, home sources only) take target = the destination's unfilled order of g last week and are
 *    never "losing". order = flow + waiting carried over is NOT re-bought (order = max(0, flow - waiting)).
 *    Routes not kept at the last search: target 0. Region imports have no waiting (bought at dispatch): order = flow.
 * 3. legs.allocateCapacity(world, tables, routes) (over capacity -> road, or the coast leg cuts the order).
 * 4. per nation: needed = sum of order x (src price converted + freight + duty) over its routes;
 *    short of cash (cashScale < 1): routes paid in booking order, guarantees first, then by margin over landed cost
 *    (best routes first); order *= the route's paid share; reason 'trade' act 'no_cash' / 'cash_ok' when noCash changes.
 * 5. reasons on change only: act 'start' / 'stop' / 'raise' / 'cut' when flow crosses 0 or moves >= 25% since the
 *    last record; 'blocked' with because { factor: code } when blocked turns on.
 * Also resets each route's bought (this week) and fill (1 for a leg that needs no freight, else 0 until noteBuy).
 */
export function planFlows(ctx) {
  withRates(ctx.world, () => stepFlows(ctx));
}
function stepFlows(ctx, inventory) {
  for (const _ of flowDays(ctx, inventory)) { /* synchronous planner */ }
}
function* flowDays(ctx, inventory) {
  const { world, tables } = ctx;
  const nat = world.nations, trade = world.trade, nN = world.dims.nNations;
  nat.tariffWeek?.fill(0); nat.subsidyWeek?.fill(0); nat.dutyImp?.fill(0); nat.dutyExp?.fill(0); world.legs?.used?.fill(0);
  const graph = legGraph(tables), svc = modeServices(tables);
  // Phase 10 (speed): a route that is not kept, carries nothing (flow 0) and holds nothing (waiting 0) cannot start
  // again before the next search (only the search keeps a route; only a kept or guaranteed route gets a target), and
  // the search removes it. It is removed here, up to 3 weeks sooner: no goods, money or other route change.
  if (trade.routes.some((r) => isDead(world, tables, r))) trade.routes = trade.routes.filter((r) => !isDead(world, tables, r));
  const routes = trade.routes;
  const P = legs.ports(world, tables);
  // Phase 10 (speed): tariffs.blockedBy is null for every route without an embargo exception, an embargo or export-ban
  // override or a closed leg; guaranteeOf is -1 without a guarantee override.
  const ex = trade.exceptions ?? [], ov = trade.overrides ?? [];
  const mayBlock = ex.some((e) => e.kind === tariffs.EXCEPTION.EMBARGO) || !!world.legs?.closed?.some((x) => x)
    || ov.some((o) => o.kind === tariffs.OVERRIDE.EMBARGO || o.kind === tariffs.OVERRIDE.EXPORT_BAN);
  // (P10 speed-cold: without mayBlock every route's blocked is null this week, so the 'blocked' reason below never
  // reads the old values: they are only listed when it can)
  const prevBlocked = mayBlock ? routes.map((r) => r.blocked) : null;
  const mayGuarantee = ov.some((o) => o.kind === tariffs.OVERRIDE.GUARANTEE);
  const us = new Array(routes.length);
  const cOut = costsOut();   // routeCosts' answer for one route at a time (copied onto the route by storeCosts)
  // Stock market (18 Dec 2026): the shelves of every state market, and per (destination state, good) the goods already in
  // the pipe (every route into it, whatever nation runs it: goods on lots + goods bought and waiting for freight).
  const nGd = world.dims.nGoods, shelf = inventory?.shelf ?? shelvesOf(world, tables), pipe = new Float64Array(shelf.length), lotQty = new Map();
  for (const l of world.trade.lots) if (!isRegionEnd(l.dst)) lotQty.set(l.route, (lotQty.get(l.route) ?? 0) + l.qty);
  for (const r of routes) {
    if (isRegionEnd(r.dst)) continue;
    const k = r.dst * nGd + r.good;
    pipe[k] = pipe[k] + (lotQty.get(r.key) ?? 0) + r.waiting;
  }

  // At month end the first day also counts incoming shipments. Leave
  // pricing to day two as the number of active routes grows.
  if (ctx.date?.monthEnd) yield 'shipments';
  const bases = new Float64Array(routes.length), margins = new Float64Array(routes.length), plan = [], solo = [];
  for (let k = 0; k < routes.length; k++) {
    const route = routes[k];
    const g = route.good;
    route.bought = 0;
    const u = us[k] = unitsOf(tables, graph, P, route);
    route.blocked = mayBlock ? blockOf(ctx, route, u.land) : null;
    // Search just priced every kept route in this slice, including incumbents.
    // Nothing has moved yet. Capacity changes below still trigger repricing.
    const quoted = route.kept && inventory?.inSlice(route.dst);
    if (!quoted) storeCosts(world, route, routeCosts(ctx, route, graph, u, cOut));
    const srcN = nationOfEnd(world, route.src), dstN = nationOfEnd(world, route.dst);
    // Use completed shipments as the prior flow, separately from legacy arrivals.
    const toRegion = isRegionEnd(route.dst), stateState = !toRegion && !isRegionEnd(route.src);
    // the route's smoothed ACTUAL shipments (what dispatch sent; never what it ordered and was not filled)
    const shipped = route.shipped ?? route.flow;
    route.avg = (route.avg ?? route.flow) + SHIP_AVG * (shipped - (route.avg ?? route.flow));
    const previous = route.shipped ?? route.seed ?? route.flow;
    route.shipped = 0;
    route.firstOrder = 0;
    const base = stateState ? route.avg : toRegion ? (route.avg52 ?? route.flow) : (previous);
    // Dispatch retains the quoted tax bases when the goods clear.
    const conv = srcN === dstN ? 1 + TRADE.MIN_MARGIN
      : fxRate(world, srcN, dstN) * (1 / (1 - FX_FEE) + TRADE.MIN_MARGIN);
    route.conv = conv;
    route.guaranteed = isRegionEnd(route.dst) || !mayGuarantee ? -1 : guaranteeAt(world, tables, route.dst, g);
    if (route.guaranteed >= 0 && route.guaranteed !== srcN) route.guaranteed = -1;   // home sources only
    bases[k] = base;
    if (route.kept) {   // (P10 speed-cold: the target only for a kept route, the only one it moves)
      margins[k] = toRegion ? overseas.planBid(world, regionOf(route.dst), g) - route.landed : route.margin;
      (route.blocked == null && route.guaranteed < 0 ? plan : solo).push(k);
    }
  }
  // every kept route that can ship plans against the shelves as the others' plans leave them (planJointly)
  // Both passes book by the same margin. Keep the original dense order for
  // importNeeds' sums and use the sorted copy for its tiers and joint planning.
  const rates = new Float64Array(routes.length);
  // These two passes only share stock by (endpoint, good). Sort within
  // each good. Capacity and cash still compete across goods later.
  const groups = Array.from({ length: nGd }, () => []);
  for (const k of plan) {
    rates[k] = rateOf(routes[k], margins[k]);
    groups[routes[k].good].push(k);
  }
  const order = new Int32Array(plan.length);
  let offset = 0;
  const priority = (a, b) => rates[b] - rates[a] || a - b;
  for (const group of groups) {
    group.sort(priority);
    order.set(group, offset);
    offset += group.length;
  }
  const { anchors, extras } = importNeeds(world, tables, routes, plan, solo, bases, margins, pipe, graph, shelf, inventory, order);
  if (!ctx.date?.monthEnd) yield 'needs';
  const regional = order.filter(k => routes[k].src < 0 || routes[k].dst < 0);
  const targets = planJointly(world, tables, routes, regional, solo, margins, anchors, extras, shelf);
  domesticTargets(world, tables, routes, order, shelf, targets);

  for (let k = 0; k < routes.length; k++) {
    const route = routes[k], g = route.good, base = bases[k];
    const toRegion = isRegionEnd(route.dst), stateState = !toRegion && !isRegionEnd(route.src);
    let target = targets[k];
    // "A route that loses money shrinks by a quarter a week" (markets s.4.3): losing = the destination is expected to pay less
    // than the route's cost (goods + freight + duty). Earning less than the 3% minimum margin is not a loss. Routes between two
    // state markets need no such rule: their gap turns negative and they ship back toward 0 (and stop buying above their bid).
    let losing = !stateState && dstPrice(world, route) < route.costUnit;
    if (route.guaranteed >= 0) {
      // market audit T5 (16 Dec 2026): served up to the full order (markets.md s.5): what the route landed plus what
      // the destination still could not get last week (was the unfilled order alone: the flow settled at half the gap)
      const i = at(world, route.dst, g);
      target = base + (world.markets.localWait?.[i] ?? world.markets.demand[i] * (1 - world.markets.fill[i]));
      losing = false;
    }
    const isNew = route.age === 0 && route.kept && route.margin > 0;
    // Track the seeded part through the same smoothing as the whole anchor.
    const seed = route.seedAnchor ?? 0;
    route.seedAnchor = route.guaranteed >= 0 ? 0 : Math.min(anchors[k], seed + SHIP_AVG * (route.firstOrder - seed));
    route.anchor = anchors[k];
    route.target = target;
    if (stateState && route.kept && route.guaranteed < 0 && route.blocked == null) {
      route.flow = target;
    } else route.flow = stepFlow(route.flow, target, { isNew, losing: losing && route.kept, blocked: route.blocked != null });
    if (toRegion) route.avg52 = (route.avg52 ?? route.flow) + (route.flow - (route.avg52 ?? route.flow)) / AVG_WEEKS;
    route.age += 1;
    // Review P2 fix 2: goods already bought on a route that is now blocked do not ship; they go back to the trader's
    // held stock in the source state (same stocks.qty cell) and are offered there this week at the local price.
    if (route.blocked != null && !isRegionEnd(route.src) && route.waiting > 0) {
      creditShelf(world, route.nation, route.src, g, route.waiting);
      ctx.reason({ kind: 'trade', actor: { type: 'trader', id: nationId(tables, route.nation) }, act: 'unship',
        target: { type: 'good', id: tables.goods.rows[g].id },
        where: { from: endId(tables, route.src), to: endId(tables, route.dst) }, amount: route.waiting,
        because: [{ factor: route.blocked, value: 1 }] });
      route.waiting = 0; route.unpaid = 0;
    }
    route.order = isRegionEnd(route.src) ? route.flow : Math.max(0, route.flow - route.waiting);
  }

  // Phase 10 (speed): allocateCapacity says which routes' step modes or shares changed; only those are priced again
  // (the same prices, modes and shares give the same costs).
  const changed = legs.allocateCapacity(world, tables, routes, ctx.reason, carried);

  // Cash limit per trade sector (costs again: allocateCapacity may move legs to road). Goods carried over (waiting from
  // earlier weeks: freight was short) need their freight bought again this week, so it counts too (review fix: it was
  // left out, so a sector with a pile of waiting goods could spend past its cash on freight).
  const needed = new Float64Array(nN), need = new Float64Array(routes.length);
  for (let k = 0; k < routes.length; k++) {
    const route = routes[k];
    if (route.legMode && changed[k]) storeCosts(world, route, routeCosts(ctx, route, graph, us[k], cOut));
    need[k] = grossFunding(world, route, dstPrice(world, route));
    needed[route.nation] += need[k];
  }
  // Funding is reserved together with the full journey in reserveFreight.
  const own = world.nations.ownersCash;
  for (let n = 0; n < nN; n++) {
    const no = needed[n] > 0 && !(own[n] > 0) ? 1 : 0;
    if (no !== trade.noCash[n]) {
      trade.noCash[n] = no;
      ctx.reason({ kind: 'trade', actor: { type: 'trader', id: nationId(tables, n) }, act: no ? 'no_cash' : 'cash_ok',
        amount: own[n], because: [{ factor: 'needed', value: needed[n] }] });
    }
  }
  // P10 speed-cold: this loop also builds routeIndex's buckets (the clearing hooks' index), as routeIndex would build them
  // in the clearing stage from the same step modes, shares, units, sellers and seaUnits: the same lists in the same
  // order. routeIndex keeps them while the ports and railway answers read here are still the answers there.
  const nG = world.dims.nGoods, nK = nServices(world), kRoad = svc[MODE.ROAD], kSea = svc[MODE.SEA];
  const bySrcGood = new Array(world.dims.nStates * nG).fill(undefined), freight = new Array(world.dims.nStates * nK).fill(undefined);
  const push4 = (key, a, b, c, d) => { const x = freight[key]; if (!x) freight[key] = [a, b, c, d]; else x.push(a, b, c, d); };
  for (let idx = 0; idx < routes.length; idx++) {
    const route = routes[idx];
    route.seedFlow = Math.min(route.order, route.seedAnchor);
    // goods that keep waiting this week (basisOf): their freight cannot be paid
    route.unpaid = route.waiting - carried(route);
    // fill: legs with no freight to buy count as full.
    const nL = route.legs.length, u = us[idx], nF = nL + (route.sea ? 1 : 0);
    // (Phase 10, speed: last week's arrays are reused at the same length; every slot is written below)
    if (!Array.isArray(route.fill) || route.fill.length !== nF) route.fill = new Array(nF);
    // (P10 speed-cold: index loops instead of Array.prototype.fill on the kept arrays; the same values)
    const fR = route.fillRoad, f2 = route.fillRail2;
    if (Array.isArray(fR) && fR.length === nL) for (let i = 0; i < nL; i++) fR[i] = 1;
    else route.fillRoad = new Array(nL).fill(1);   // road part of a leg over capacity (tag slot OVER + i)
    if (Array.isArray(f2) && f2.length === nL) for (let i = 0; i < nL; i++) f2[i] = 1;
    else route.fillRail2 = new Array(nL).fill(1);   // P10 rail lines: second railway's share of a rail step (slot RAIL2 + i)
    // A route can only add to waiting through this week's goods order.
    // Fill records are still written even where no freight can be bought.
    const canShip = route.order > 0 || carried(route) > 0;
    if (route.order > 0 && !isRegionEnd(route.src)) {   // routeIndex's bySrcGood in route order
      const a = bySrcGood[route.src * nG + route.good];
      if (!a) bySrcGood[route.src * nG + route.good] = [idx]; else if (a[a.length - 1] !== idx) a.push(idx);
    }
    for (let i = 0; i < nL; i++) {
      const mode = legModeOf(route, i);
      const units = stepUnits(u, route, i, mode);
      const kM = svc[mode], sh = shareOf(route, i);
      route.fill[i] = units > 0 && kM >= 0 ? 0 : 1;
      if (sh < 1 && u.road[i] > 0 && kRoad >= 0) route.fillRoad[i] = 0;
      const sl = mode === MODE.RAIL && kM >= 0 ? sellersOf(world, tables, graph, route, i, mode) : null;
      if (sl !== null && route.fill[i] === 0 && sl.length > 1) route.fillRail2[i] = 0;
      if (!canShip) continue;
      // routeIndex's freight orders of this step: its mode (each owning railway on a rail step), then the road part
      if (kM >= 0) {
        if (sl !== null) for (let q = 0; q < sl.length; q++) push4(sl[q][0] * nK + kM, idx, idx * TAG + (q ? RAIL2 : 0) + i, sh * sl[q][1], units);
        else push4(u.start[i] * nK + kM, idx, idx * TAG + i, sh, units);
      }
      if (sh < 1 && kRoad >= 0) push4(u.start[i] * nK + kRoad, idx, idx * TAG + OVER + i, 1 - sh, u.road[i]);
    }
    if (route.sea) route.fill[nL] = route.seaUnits > 0 && svc[MODE.SEA] >= 0 ? 0 : 1;
    if (canShip && route.sea && kSea >= 0) push4(route.sea.port * nK + kSea, idx, idx * TAG + nL, route.seaUnits, route.sea.steam ? 1 : 1 - overseas.OVERSEAS.CARRIER_SHARE);
    // Reasons on change only.
    if (route.blocked != null && prevBlocked !== null && prevBlocked[idx] == null) {
      ctx.reason(flowReason(tables, route, 'blocked', route.flow, [{ factor: route.blocked, value: 1 }]));
    }
    const f = route.flow, noted = route.noted;
    let act = null;
    if (noted === 0 && f > 0) act = 'start';
    else if (noted > 0 && f === 0) act = 'stop';
    else if (noted > 0 && Math.abs(f - noted) >= TRADE.NOTE_MOVE * noted) act = f > noted ? 'raise' : 'cut';
    if (act) {
      route.noted = f;
      ctx.reason(flowReason(tables, route, act, f, [{ factor: 'margin', value: route.margin },
        { factor: 'target_flow', value: route.target }]));
    }
  }
  if (ctx.scratch) {
    // the clearing hooks index the steps as planned here (P10 speed-cold: built above; routeIndex checks P and net)
    ctx.scratch.routeIndex = { routes, n: routes.length, bySrcGood, freight, check: true, P,
      net: world.legs?.railOwn ? railNet(world, tables) : null };
    ctx.scratch.planUnits = { routes, n: routes.length, us };   // (speed) routeIndex reads the same unit records
  }
}

/** isDead(world, tables, r): not kept, no flow, nothing waiting, no supply guarantee (planFlows removes it). */
function isDead(world, tables, r) {
  if (r.kept || r.flow > 0 || r.waiting > 0) return false;
  return guaranteedTo(world, tables, r) < 0;
}
/** guaranteedTo(world, tables, r) -> the nation guaranteeing supply of r's good to its destination state, or -1. */
function guaranteedTo(world, tables, r) {
  return isRegionEnd(r.dst) || !(world.trade.overrides?.length) ? -1 : guaranteeAt(world, tables, r.dst, r.good);
}

/** flowReason(tables, route, act, amount, because) -> one of planFlows' 'trade' reasons (built only when one is written;
 *  the same fields in the same order as before, in one object). */
function flowReason(tables, route, act, amount, because) {
  return {
    kind: 'trade', actor: { type: 'trader', id: nationId(tables, route.nation) },
    target: { type: 'good', id: tables.goods.rows[route.good].id },
    where: { from: endId(tables, route.src), to: endId(tables, route.dst) },
    act, amount, because,
  };
}

// ---- hooks called from the clearing stage (core/stages/clearing.js, core/market/clearing.js, core/services.js) ----

/**
 * postSells(ctx, book, s, g): after production.postSells. Each nation n (dense order) posts its landed goods trade.held[n,s,g]
 * as a shelf, like a building's: book.addSell({ type: HOLDER.TRADER, id: n, qty: the whole shelf, F: its normal weekly
 * sales (trade.soldAvg, starting at its normal inflow), out: its normal weekly inflow (trade.inAvg: the 13-week average of
 * what it landed; unknown while none has landed: the shelf is its normal cover), tag: -3 }). The average takes this week's landings here (trade.landed), so every cell moves once a week.
 */
/** plannedInflow(ctx) -> sparse Map (nation x state x good, heldIndex): the summed smoothed ACTUAL shipments (route.avg, what
 *  dispatch sent) of the routes landing there (state destinations only), built once a week into ctx.scratch. Not route.flow:
 *  that is what a route would like to ship before the cash limit, and read as inflow it let a pile of hundreds of weeks of
 *  landed goods pass for normal cover, so the trader asked the normal price, sold almost nothing and its cash sat in unsold
 *  stock (markets-trade.md, trader stock; 18 Dec 2026). */
function plannedInflow(ctx) {
  const sc = ctx.scratch;
  if (sc.plannedInflow) return sc.plannedInflow;
  const { world } = ctx, a = new Map();
  for (const r of world.trade.routes) if (!isRegionEnd(r.dst) && r.avg > 0) {
    const k = heldIndex(world, r.nation, r.dst, r.good);
    a.set(k, (a.get(k) ?? 0) + r.avg);
  }
  return (sc.plannedInflow = a);
}

// Derived only. A new world (including a loaded save) starts with a full scan.
// Arrivals and returned cargo are the only new shelves during play. Inflow
// histories start at arrival and survive until they decay to zero.
const sellerIndex = new WeakMap();
function creditShelf(world, n, s, g, qty, unitCost = -1) {
  const k = heldIndex(world, n, s, g);
  const basis = world.trade.heldBasis ??= new Float64Array(world.trade.held.length);
  basis[k] = unitCost < 0 || basis[k] < 0 || (world.trade.held[k] > 0 && basis[k] === 0)
    ? -1 : basis[k] + qty * unitCost;
  world.trade.held[k] += qty;
  const cached = sellerIndex.get(world.trade);
  if (cached) cached.flags[k >>> 5] |= 1 << (k & 31);
}

// Between arrival and dispatch each state/good clears once. No other market
// changes its trader shelves. Scan in storage order, keeping zero-stock cells
// that still update their inflow or initialise their sales history.
export function indexSellers(ctx) {
  const { held, inAvg, landed } = ctx.world.trade;
  const { nStates, nGoods, nNations } = ctx.world.dims;
  const cells = nStates * nGoods, sellers = new Array(cells);
  const plan = plannedInflow(ctx);
  // Merge planned-only cells without probing the route map for every empty
  // cell. Enumerating low bits first preserves nation order.
  const count = nNations * cells;
  const trade = ctx.world.trade, week = ctx.world.week;
  const prev = sellerIndex.get(trade);
  let flags;
  if (prev && prev.week + 1 === week && prev.held === held && prev.inAvg === inAvg && prev.landed === landed) {
    flags = prev.flags;
  } else {
    flags = new Uint32Array(Math.ceil(count / 32));
    for (let k = 0; k < count; k++) {
      if (held[k] > 0 || trade.soldAvg?.[k] > 0 || (inAvg && (inAvg[k] !== 0 || landed[k] > 0))) flags[k >>> 5] |= 1 << (k & 31);
    }
  }
  sellerIndex.set(trade, { week, flags, held, inAvg, landed });
  if (inAvg) for (const k of plan.keys()) flags[k >>> 5] |= 1 << (k & 31);
  for (let j = 0; j < flags.length; j++) {
    for (let bits = flags[j]; bits; bits &= bits - 1) {
      const k = j * 32 + 31 - Math.clz32(bits & -bits);
      if (!(held[k] > 0) && !(trade.soldAvg?.[k] > 0) && (!inAvg || (inAvg[k] === 0 && !(landed[k] > 0) && !plan.has(k)))) {
        flags[j] &= ~(1 << (k & 31));
        continue;
      }
      (sellers[k % cells] ??= []).push(Math.floor(k / cells));
    }
  }
  return sellers;
}

export function postSells(ctx, book, s, g, commit = true) {
  const { world } = ctx;
  const tr = world.trade, held = tr.held, inAvg = tr.inAvg, landed = tr.landed;
  const index = ctx.scratch.traderSellers;
  const active = index?.[at(world, s, g)];
  if (index && !active) return;
  const plan = plannedInflow(ctx);
  const count = active ? active.length : world.dims.nNations;
  for (let i = 0; i < count; i++) {
    const n = active ? active[i] : i;
    const k = heldIndex(world, n, s, g);
    const q = held[k];
    let F = -1;
    if (inAvg) {
      // normal inflow = what it has been landing (inAvg) or what its routes now really ship, whichever is larger: a route
      // that is ramping up must not read its first lots as many weeks of cover and dump them (18 Dec 2026, one-year check)
      const pl = Math.max(inAvg[k], plan.get(k) ?? 0);
      F = pl > 0 ? pl : -1;
      const land = landed[k];
      if (commit && (land > 0 || inAvg[k] > 0)) { inAvg[k] += (land - inAvg[k]) / OUTPUT_WINDOW; landed[k] = 0; }
      if (commit && inAvg[k] < 1e-12) inAvg[k] = 0;
    }
    // Throughput never establishes an owner's sales history.
    const S = Math.max(0, tr.soldAvg?.[k] ?? 0);
    if (commit && !(q > 0) && S > 0) noteTraderSold(world, n, s, g, 0);
    if (q > 0) book.addSellAt(HOLDER.TRADER, n, q, -3, S, 0, 0, F);
  }
}

/** noteTraderSold(world, n, s, g, got): nation n's trade sector in state s moves its normal sales of g toward this week's
 *  (clearing.noteSales); none yet: it starts at what it sold. */
export function noteTraderSold(world, n, s, g, got) {
  const sa = world.trade?.soldAvg;
  if (!sa) return;
  const k = heldIndex(world, n, s, g);
  sa[k] = sa[k] >= 0 ? sa[k] + (got - sa[k]) / OUTPUT_WINDOW : got;
}

// seam-2 (speed on the full map: postBuys and postFreightBuys scanned every route for every state x good / service,
// ~40 ms a week): routes are bucketed once a week by (src, good) and by the states their steps start in (legs by
// direction, and the sea port). Buckets keep route index order, and each loop still applies its full test, so the book
// gets the same entries in the same order. Rebuilt when the routes array or its length changes.
const NONE = Object.freeze([]);
function routeIndex(ctx) {
  const { world, tables } = ctx, routes = world.trade.routes, sc = ctx.scratch ?? {};
  const c = sc.routeIndex;
  if (c && c.routes === routes && c.n === routes.length) {
    if (!c.check) return c;
    // P10 speed-cold: planFlows' buckets hold while the ports answer and the railway answer (after the same refresh
    // pinRail makes below) are the objects it read; else they are built again here.
    const was = pinRail(world, tables, true), net = railNet(world, tables);
    pinRail(world, tables, was);
    if (c.net !== null && net === c.net && legs.ports(world, tables) === c.P) { c.check = false; return c; }
  }
  const nG = world.dims.nGoods, graph = legGraph(tables);
  // (Phase 10, speed: dense arrays by key instead of Maps; the same lists)
  const bySrcGood = new Array(world.dims.nStates * nG).fill(undefined), freight = new Array(world.dims.nStates * nServices(world)).fill(undefined);
  const add = (m, k, i) => { const a = m[k]; if (!a) m[k] = [i]; else if (a[a.length - 1] !== i) a.push(i); };
  // Phase 10 (speed): freight[s * nServices + k] lists the freight orders postFreightBuys posts in state s for
  // service k, in its order (route index, then step, the mode part before the road part, the sea part last), as
  // [route index, tag, a, b] with qty = basis x a x b (a = share, b = units; the same products in the same order).
  // Step modes, shares, units and seaUnits are set by planFlows (stage 3), before clearing reads them.
  const nK = nServices(world), P = legs.ports(world, tables), svc = modeServices(tables);
  const kRoad = svc[MODE.ROAD], kSea = svc[MODE.SEA];
  // (speed) planFlows' unit records for these routes (the same records unitsOf returns: no path, good or port changed
  // since stage 3); checked per route as unitsOf checks them, else unitsOf.
  const pu = sc.planUnits, us = pu && pu.routes === routes && pu.n === routes.length ? pu.us : null;
  const push4 = (key, a, b, c, d) => { const x = freight[key]; if (!x) freight[key] = [a, b, c, d]; else x.push(a, b, c, d); };
  const wasPinned = pinRail(world, tables, true);   // (speed) nothing here changes railways: rail.sellers' answer holds
  try {
    for (let i = 0; i < routes.length; i++) {
      const r = routes[i];
      if (!isRegionEnd(r.src)) add(bySrcGood, r.src * nG + r.good, i);
      const nL = r.legs.length;
      let u = null;
      for (let j = 0; j < nL; j++) {
        const mode = legModeOf(r, j), sh = shareOf(r, j);
        const kM = svc[mode], kR = sh < 1 ? kRoad : -1;
        if (kM < 0 && kR < 0) continue;
        if (u === null) {
          const v = us ? us[i] : null;
          u = v && v.P === P && v.legs === r.legs && v.modes === r.modes && v.dir === r.dir && v.sea === r.sea && v.good === r.good
            && v.graph === graph ? v : unitsOf(tables, graph, P, r);
        }
        const s = u.start[j];   // legStart (P10 speed-cold: kept with the unit record)
        if (kM >= 0) {
          if (mode === MODE.RAIL) {   // P10 rail lines: each owning railway sells its share of the step (slot j, RAIL2 + j)
            const sl = sellersOf(world, tables, graph, r, j, mode);
            for (let q = 0; q < sl.length; q++) push4(sl[q][0] * nK + kM, i, i * TAG + (q ? RAIL2 : 0) + j, sh * sl[q][1], stepUnits(u, r, j, mode));
          } else push4(s * nK + kM, i, i * TAG + j, sh, stepUnits(u, r, j, mode));
        }
        if (kR >= 0) push4(s * nK + kR, i, i * TAG + OVER + j, 1 - sh, u.road[j]);   // part over capacity, by road
      }
      if (r.sea && kSea >= 0) push4(r.sea.port * nK + kSea, i, i * TAG + nL, r.seaUnits, r.sea.steam ? 1 : 1 - overseas.OVERSEAS.CARRIER_SHARE);
    }
  } finally {
    pinRail(world, tables, wasPinned);
  }
  const out = { routes, n: routes.length, bySrcGood, freight };
  if (ctx.scratch) ctx.scratch.routeIndex = out;
  return out;
}

/**
 * postBuys(ctx, book, s, g): after stores.postBuys. For each route with src === s, good g, order > 0:
 * book.addBuy({ type: HOLDER.TRADER, id: route.nation, qty: order, bid: landed value at dst converted to s's currency,
 * cls: rationing.CLS.TRADER, tag: route index }). Landed value = what the destination pays now (state price or
 * region bid), converted dst -> s.
 */
export function postBuys(ctx, book, s, g, full = false) {
  const { world } = ctx;
  const routes = world.trade.routes, sN = world.states.nation[s];
  for (const i of routeIndex(ctx).bySrcGood[s * world.dims.nGoods + g] ?? NONE) {
    const r = routes[i];
    if (r.src !== s || r.good !== g || !(r.order > 0)) continue;
    // the most it will pay at the source: what the destination is expected to pay, less freight, duty and the minimum margin
    // (landed = fixed + conv x the source price, both in the destination's money), in the source state's money
    const bid = originBid(r, dstPrice(world, r));
    if (!(bid > 0)) continue;
    const booked = full ? undefined : ctx.scratch.bookings?.cargo[i];
    const qty = booked == null ? r.order : Math.min(r.order, Math.max(0, booked - basisOf(r)));
    if (qty > 0) book.addBuyAt(HOLDER.TRADER, r.nation, qty, bid, BUY_CLS.TRADER, -1, -1, i);
  }
}

/**
 * postFreightBuys(ctx, book, s, k): in services.clearService after households.postServiceBuys. For each route with
 * waiting > 0 (region imports: order > 0) and each leg i whose start state (by direction) is s and whose mode this
 * week buys service k: qty = waiting x freightUnits(leg i, mode); the sea part (slot i = legs.length) buys shipping in
 * the port state, x (1 - CARRIER_SHARE) when the port has no steam method (the rest is paid to the region at dispatch).
 * book.addBuy({ type: HOLDER.TRADER, id: route.nation, qty, bid: price x 1.75, cls: CLS.TRADER,
 * tag: routeIndex * 64 + i; P10 rail lines: a rail step buys from each railway owning the line, slot 32 + i for the second).
 */
// Keep every missing service visible without bidding on the rest of an impossible journey.
export function freightDemand(desired, cells, offers, demand, gap) {
  const eligible = desired.slice();
  for (let pass = 0; pass < 2; pass++) {
    for (let c = 0; c < demand.length; c++) {
      const list = cells[c], supplied = !!offers?.[c]?.length;
      if (!list || supplied !== (pass === 1)) continue;
      let qty = 0;
      for (let x = 0; x < list.length; x += 4) {
        const i = list[x], amount = supplied ? eligible[i] : desired[i];
        if (!(amount > 0 && list[x+2] > 0 && list[x+3] > 0)) continue;
        qty += amount * list[x+2] * list[x+3];
        if (!supplied && eligible[i] > 0) {
          gap?.(i, c);
          eligible[i] = 0;
        }
      }
      demand[c] = qty;
    }
  }
}

export function reserveFreight(ctx, quote) {
  const { world, scratch } = ctx, routes = world.trade?.routes;
  scratch.bookings = null;
  if (!routes?.length) return;
  const desired = Float64Array.from(routes, r => (r.order ?? 0) + (r.src < 0 ? 0 : basisOf(r)));
  const cells = routeIndex(ctx).freight, width = world.services.price.length;
  const demand = new Float64Array(width), grant = new Float64Array(width), price = new Float64Array(width);
  const held = world.legs?.heldWk, names = listServices(ctx.tables);
  freightDemand(desired, cells, scratch.carrierOffers, demand, (i, c) => {
    const r = routes[i];
    if (!held || r.src < 0 || !(r.order > 0)) return;
    const k = legs.HELD[names[c % names.length]?.id];
    if (k >= 0 && k < 3) held[4 * Math.floor(c / names.length) + k] += r.order;
  });
  for (let c = 0; c < width; c++) {
    const qty = demand[c];
    if (!(qty > 0)) continue;
    const book = quote(c, qty, world.services.price[c] * TRADE.BID_CEIL, HOLDER.TRADER, BUY_CLS.TRADER);
    grant[c] = book.bGot[book.nBuy-1]; price[c] = book.pStar;
  }
  const cash = world.nations.ownersCash.slice();
  const unit = Float64Array.from(routes, (r, i) => desired[i] > 0 ? grossFunding(world, r, dstPrice(world, r))/desired[i] : 0);
  const gain = Float64Array.from(routes, r => (deliveryQuote(r)?.gain ?? r.margin ?? 0) * (r.dst < 0 ? 1 : world.nations.par[world.states.nation[r.dst]]));
  const bid = Float64Array.from(routes, r => originBid(r, dstPrice(world, r)));
  scratch.bookings = { desired, cells, demand, price, grant, cash, unit, gain, bid };
  allocateFreight(ctx);
}

export function reserveJourneys(desired, cells, demand, grant) {
  return bundles(desired, cells, grant);
}

export function redistributeFreight(ctx, caps) {
  const b = ctx.scratch.bookings;
  if (!b) return;
  if (b.redistributed) throw Error('Second freight redistribution');
  b.redistributed = true;
  allocateFreight(ctx, caps);
}

export function diagnoseFreight(ctx, residual) {
  if (ctx.scratch.bookings) allocateFreight(ctx, null, residual);
}

function allocateFreight(ctx, caps, residual) {
  const { world, scratch } = ctx, routes = world.trade.routes, plan = scratch.bookings;
  const { grant, cells, gain, unit } = plan, cash = plan.cash.slice(), width = world.dims.nGoods;
  const done = plan.confirmed ?? plan.cargo, o = world.continent?.overseas;
  const desired = plan.desired.slice(), capacity = grant.slice();
  const delivered = new Map(), imported = new Map(), exported = new Map();
  const count = (map, key, value) => map.set(key, (map.get(key) ?? 0) + value);
  if (residual) {
    for (let i = 0; i < routes.length; i++) {
      desired[i] = Math.max(0, desired[i]-done[i]);
      const r = routes[i];
      cash[r.nation] -= done[i]*unit[i];
      count(delivered, r.dst*width+r.good, done[i]);
      if (r.src < 0) count(imported, regionOf(r.src)*width+r.good, done[i]);
      if (r.dst < 0 && done[i] > 0) {
        const reg = regionOf(r.dst);
        count(exported, reg, done[i]*overseas.bidPrice(world, reg, r.good));
      }
    }
    for (let c = 0; c < capacity.length; c++) capacity[c] = Math.max(0, world.services.supply[c]-world.services.sold[c]);
  } else if (caps) for (let i = 0; i < routes.length; i++) desired[i] = Math.min(desired[i], caps[i]);
  const winners = plan.winners = new Array(grant.length);
  const result = bundles(desired, cells, capacity, (b, resource) => {
    const i = b.key, r = routes[i];
    b.gain = gain[i]; b.id = r.key ?? ''; b.priority = r.guaranteed >= 0 ? 0 : 1;
    const need = deliveryQuote(r)?.need, d = r.dst*width+r.good;
    if (need > 0) addUse(b, resource('need'+d, need-(delivered.get(d) ?? 0)), 1);
    if (unit[i] > 0) addUse(b, resource('cash'+r.nation, cash[r.nation]), unit[i]);
    if (r.src < 0) {
      const reg = regionOf(r.src), a = reg*width+r.good;
      if (!o || !Number.isFinite(overseas.askPrice(world, reg, r.good))) b.quantity = 0;
      else if (!(o.normal[a] > 0)) addUse(b, resource('pool'+a, o.pool[a]-(imported.get(a) ?? 0)), 1);
    } else if (residual) {
      const a = r.src*width+r.good;
      b.stock = resource('stock'+a, residual[a]);
      b.eligible = world.markets.price[a] > 0 && plan.bid[i] >= world.markets.price[a];
      b.paid = Math.max(0, plan.desired[i]-r.order-done[i]);
    }
    if (r.dst < 0) {
      const reg = regionOf(r.dst), price = overseas.bidPrice(world, reg, r.good);
      if (price > 0) addUse(b, resource('purse'+reg, o.purse[reg]-(exported.get(reg) ?? 0)), price);
      else b.quantity = 0;
    }
  }, !!caps, !!residual);
  if (!residual) Object.assign(plan, result);
  else {
    plan.gaps = result;
    const uses = new Map();
    for (let c = 0; c < cells.length; c++) {
      const list = cells[c];
      if (!list) continue;
      for (let j = 0; j < list.length; j += 4) {
        const i = list[j], q = done[i]*list[j+2]*list[j+3];
        if (!(q > 0)) continue;
        if (!uses.has(i)) uses.set(i, new Map());
        const map = uses.get(i);
        map.set(c, (map.get(c) ?? 0)+q);
      }
    }
    for (const [i, map] of uses) for (const [c, quantity] of map)
      (winners[c] ??= []).push({ quantity, additionalBudget: Math.max(0, gain[i]*done[i]) });
  }
}
export function postFreightBuys(ctx, book, s, k) {
  const { world } = ctx;
  const routes = world.trade.routes;
  const cell = s * nServices(world) + k;
  if (ctx.scratch?.bookings && !(ctx.scratch.bookings.grant[cell] > 0)) return;
  const list = routeIndex(ctx).freight[cell];
  if (!list) return;
  const bid = servicePrice(world, s, k) * TRADE.BID_CEIL;
  if (world.trade.network && list.length > 4) {
    // One service market, one bid price. Pool only the same payer, mode,
    // physical leg and direction. The two rail sellers keep separate books.
    const groups = new Map(), pools = ctx.scratch.freightPools ??= [];
    for (let x = 0; x < list.length; x += 4) {
      const r = routes[list[x]], tag = list[x+1], slot = tag % TAG, i = slot % OVER;
      const qty = Math.min(basisOf(r), ctx.scratch.bookings?.confirmed?.[list[x]] ?? ctx.scratch.bookings?.cargo[list[x]] ?? Infinity) * list[x+2] * list[x+3];
      if (!(qty > 0)) continue;
      const mode = slot >= OVER && slot < RAIL2 ? MODE.ROAD : legModeOf(r, i);
      const leg = mode === MODE.SEA ? r.legs[i+1] : r.legs[i];
      // Pack the same four fields for normal legs. Overseas carrier fees
      // have no domestic leg or direction and keep their original key.
      const dir = r.dir[i], nations = world.dims.nNations;
      const packed = ((leg * 6 + mode) * 3 + dir + 1) * nations + r.nation;
      const key = Number.isSafeInteger(packed) && mode >= 0 && mode <= MODE.SEA
        && dir >= -1 && dir <= 1 && r.nation >= 0 && r.nation < nations
        ? packed : [r.nation, mode, leg, dir].join('/');
      let group = groups.get(key);
      if (!group) groups.set(key, group = { n: r.nation, qty, first: tag, tags: null });
      else {
        group.qty += qty;
        (group.tags ??= [group.first]).push(tag);
      }
    }
    for (const { n, qty, first, tags } of groups.values()) {
      const tag = tags ? -1 - pools.push(tags) : first;
      book.addBuyAt(HOLDER.TRADER, n, qty, bid, BUY_CLS.TRADER, -1, -1, tag);
    }
    return;
  }
  for (let x = 0; x < list.length; x += 4) {
    const r = routes[list[x]];
    const basis = Math.min(basisOf(r), ctx.scratch.bookings?.confirmed?.[list[x]] ?? ctx.scratch.bookings?.cargo[list[x]] ?? Infinity);
    if (!(basis > 0)) continue;
    // a step on its mode (a = share), its part over capacity by road (a = 1 - share), or the sea part at the port
    // (a = seaUnits, b = 1 or 1 - CARRIER_SHARE without steam: the rest is paid to the region at dispatch)
    book.addBuyAt(HOLDER.TRADER, r.nation, basis * list[x + 2] * list[x + 3], bid, BUY_CLS.TRADER, -1, -1, list[x + 1]);
  }
}

function setFreightFill(routes, tag, fill) {
  const route = routes[Math.floor(tag / TAG)], slot = tag % TAG;
  if (slot >= RAIL2) route.fillRail2[slot - RAIL2] = fill;
  else if (slot >= OVER) route.fillRoad[slot - OVER] = fill;
  else route.fill[slot] = fill;
}

/**
 * noteBuy(ctx, n, tag, qty, got, cost, isService): settleBook calls it for TRADER buyers (cost in the book state's
 * currency). Goods: route[tag].bought += got, waiting += got; the goods stay in the source state's stock owned by the
 * trader: settleBook's takeHeld took them out of stocks.qty, so noteBuy puts them back (stocks.qty[src,g] += got, no
 * flows; settleBook must not add them to flows.used). Service: route[tag >> 6] slot tag & 63: fill (0-15), fillRoad
 * (16-31), fillRail2 (32-47) = got / qty.
 * Payment itself is in settleBook (tariffs.payAcross when nations differ). Spend this week (scratch.tradeSpent) += cost
 * converted to n's currency. bookState: the state of the book (services: the seller's state), -1 = look it up.
 */
export function noteBuy(ctx, n, tag, qty, got, cost, isService, bookState = -1) {
  const { world, tables } = ctx;
  if (isService) {
    if (tag < -1) {
      // The carrier sold one fraction of the load. Give each consignment
      // that fraction and record the payer's actual purchase exactly once.
      const tags = ctx.scratch.freightPools[-tag-2];
      const fill = qty > 0 ? Math.min(1, got / qty) : 1;
      for (let j = 1; j < tags.length; j++) setFreightFill(world.trade.routes, tags[j], fill);
      tag = tags[0];
    }
    const r = world.trade.routes[Math.floor(tag / TAG)], slot = tag % TAG;
    const f = qty > 0 ? Math.min(1, got / qty) : 1;
    const i = slot >= RAIL2 ? slot - RAIL2 : slot >= OVER ? slot - OVER : slot;
    setFreightFill(world.trade.routes, tag, f);
    // P10 speed-cold (the same state): the freight was bought in the book of the state that sells it (routeIndex keys
    // each order by that state: the step's start, the railway selling it, or the sea port), so settleBook's book state is
    // the seller noteBuy would look up below; callers without a book state (-1) still look it up.
    if (bookState >= 0) { spent(ctx)[n] += convert(world, cost, world.states.nation[bookState], n); return; }
    const graph = legGraph(tables), mode = i < r.legs.length ? legModeOf(r, i) : -1;
    // (a step that is not rail has one seller, its start state: sellersOf is only asked for rail steps; same answer)
    const s = i >= r.legs.length ? r.sea.port
      : mode === MODE.RAIL && (slot < OVER || slot >= RAIL2) ? (sellersOf(world, tables, graph, r, i, mode)[slot >= RAIL2 ? 1 : 0] ?? [legStart(graph, r, i)])[0]
        : legStart(graph, r, i);
    spent(ctx)[n] += convert(world, cost, world.states.nation[s], n);
    return;
  }
  const r = world.trade.routes[tag];
  r.bought += got; r.waiting += got;
  world.stocks.qty[at(world, r.src, r.good)] += got;
  spent(ctx)[n] += convert(world, cost, world.states.nation[r.src], n);
}

/** takeTraderHeld(world, n, s, g, qty) / addTraderHeld: the only writers of trade.held (keep stocks.qty in step). */
export function takeTraderHeld(world, n, s, g, qty) {
  if (!(qty > 0)) return;
  const i = heldIndex(world, n, s, g);
  const left = world.trade.held[i] - qty;
  if (left < -1e-9 * Math.max(1, qty)) throw new Error(`traders: nation ${n} sells ${qty} of good ${g} in state ${s} but holds ${world.trade.held[i]}`);
  const basis = world.trade.heldBasis;
  if (basis && left <= 0) basis[i] = 0;
  else if (basis?.[i] > 0) basis[i] *= left / world.trade.held[i];
  world.trade.held[i] = left > 0 ? left : 0;
  world.stocks.qty[at(world, s, g)] -= qty;
}
export function addTraderHeld(world, n, s, g, qty, unitCost = -1) {
  if (!(qty > 0)) return;
  creditShelf(world, n, s, g, qty, unitCost);
  world.stocks.qty[at(world, s, g)] += qty;
}

// Only a final source fill can supply the destination book. Dispatch checks
// this receipt before moving cargo so it cannot credit the shelf twice.
export function precreditDelivery(ctx, routeIndex, qty, sourcePrice) {
  const { world, scratch } = ctx, routes = world.trade.routes;
  const r = routes[routeIndex];
  if (!(qty > 0) || !Number.isFinite(qty) || r.dst < 0) throw new Error('Invalid freight receipt');
  const credited = scratch.deliveryReceipts ??= new Float64Array(routes.length);
  if (credited[routeIndex]) throw new Error('Duplicate freight receipt');
  credited[routeIndex] = qty;
  let cost = r.costUnit ?? -1;
  if (r.src >= 0) cost = (r.waiting ?? 0) > (r.unpaid ?? 0) || sourcePrice == null || cost < 0
    ? -1 : cost + (sourcePrice - r.srcPrice) * fxRate(world, nationOfEnd(world, r.src), nationOfEnd(world, r.dst));
  addTraderHeld(world, r.nation, r.dst, r.good, qty, Number.isFinite(cost) ? cost : -1);
  if (world.trade.landed) world.trade.landed[heldIndex(world, r.nation, r.dst, r.good)] += qty;
  if (scratch.traderSellers) {
    const active = scratch.traderSellers[at(world, r.dst, r.good)] ??= [];
    if (!active.includes(r.nation)) { active.push(r.nation); active.sort((a, b) => a - b); }
  }
}

/**
 * dispatch(ctx): clearing step 4b, after services.clearServices, before production.settle.
 * Per route (dense order) with waiting > 0 (imports from a region: with order > 0):
 *   q = eligible cargo capped by the end-to-end booking. Standalone stages use leg fills;
 *   region source: q = overseas.buyFrom(ctx, r, g, order x min fill, n);
 *   land part: stocks.qty[src,g] -= q (waiting -= q), flows.shippedOut[src,g] += q;
 *   credit the destination once or settle a regional spot sale.
 *   cross-border: tariffs.chargeTariff on q x border value (importer = dst nation; none for exports overseas);
 *   export subsidy: tariffs.paySubsidy; carrier share: payAcross TRADER[n] -> region r (shipping not bought at home);
 *   guaranteed route: TREASURY[guarantor] -> TRADER[n] max(0, unitCost - dst price) x q (reason 'finance' 'guarantee');

 * No carry cap: goods the freight could not take this week wait at the source for next week.
 */
export function dispatch(ctx) {
  const { world, tables } = ctx;
  const nG = world.dims.nGoods;
  const { qty } = world.stocks;
  const { shippedOut, shippedIn } = world.flows;
  const sp = spent(ctx), graph = legGraph(tables);
  const routes = world.trade.routes;
  const heldWk = world.legs ? legs.heldArrays(world).heldWk : null;
  for (let ri = 0; ri < routes.length; ri++) {
    const r = routes[ri];
    const basis = basisOf(r);
    r.freightWait = 0;
    if (!(basis > 0)) continue;
    const booked = ctx.scratch.bookings?.confirmed?.[ri] ?? ctx.scratch.bookings?.cargo[ri];
    const slot = ctx.scratch.bookings?.bottleneck[ri];
    if (booked < basis && slot >= 0) {
      r.fill?.fill(1); r.fillRoad?.fill(1); r.fillRail2?.fill(1);
      setFreightFill(routes, ri * TAG + slot, booked / basis);
    }
    let minFill = 1;
    minFill = minOf(r.fill, minFill); minFill = minOf(r.fillRoad, minFill); minFill = minOf(r.fillRail2, minFill);
    if (minFill < 1) {
      r.freightWait = basis * (1 - minFill);
      noteHeld(world, tables, graph, r, r.freightWait, heldWk);
    }
    r.carry = null;                                          // no carry cap (17 Dec 2026); clears one from an old save
    if (!(minFill > 0)) continue;
    const g = r.good, n = r.nation;
    const srcN = nationOfEnd(world, r.src), dstN = nationOfEnd(world, r.dst);
    let q;
    if (isRegionEnd(r.src)) {
      const reg = regionOf(r.src);
      const ask = overseas.askPrice(world, reg, g);
      q = overseas.buyFrom(ctx, reg, g, booked == null ? basis * minFill : Math.min(basis, booked), n);
      if (!(q > 0)) continue;
      sp[n] += convert(world, q * ask, GOLD, n);
    } else {
      q = booked == null ? basis * minFill : Math.min(basis, booked);
      const i = at(world, r.src, g);
      qty[i] -= q; r.waiting -= q; shippedOut[i] += q;
      if (r.waiting < 1e-12) r.waiting = 0;
    }
    if (isRegionEnd(r.dst)) {
      overseas.sellTo(ctx, regionOf(r.dst), g, q, n, true);
    } else {
      const i = at(world, r.dst, g);
      const credited = ctx.scratch.deliveryReceipts?.[ri] ?? 0;
      if (!credited) precreditDelivery(ctx, ri, q);
      else if (Math.abs(credited - q) > 1e-9 * Math.max(1, q)) throw new Error('Freight receipt mismatch');
      shippedIn[i] += q;
    }
    // Money at the border (importer's tariff; exporter's subsidy; overseas carriers' share).
    let duty = 0;
    if (srcN !== dstN) {
      if (!isRegionEnd(r.dst) && r.tariff > 0) duty = tariffs.chargeTariff(ctx, dstN, q * r.border, r.tariff, g, n);
      if (!isRegionEnd(r.dst) && r.impSub > 0) tariffs.paySubsidy(ctx, dstN, n, q * r.border, r.impSub, g, 'import');
      // bilateral trade book (R15): gold value at the border, nation to nation (regions are not booked)
      if (srcN !== GOLD && dstN !== GOLD && !isRegionEnd(r.src) && !isRegionEnd(r.dst)) noteTrade(world, dstN, srcN, g, q * r.border * world.nations.par[dstN]);
      if (srcN !== GOLD && r.subsidy > 0) tariffs.paySubsidy(ctx, srcN, n, q * r.srcPrice, r.subsidy, g, 'export');
      if (srcN !== GOLD && r.expTariff > 0) {
        tariffs.chargeExportTariff(ctx, srcN, n, q * r.srcPrice, r.expTariff, g);
        duty += tariffs.convert(world, q * r.srcPrice * r.expTariff, srcN, n);   // the trader's spend, its own money
      }
    }
    sp[n] += duty;
    if (r.sea && !r.sea.steam && r.sea.region != null && r.seaUnits > 0) {
      const p = r.sea.port;
      const share = overseas.OVERSEAS.CARRIER_SHARE * q * r.seaUnits * servicePrice(world, p, serviceOfMode(tables, MODE.SEA));
      const amt = convert(world, share, world.states.nation[p], n);
      if (amt > 0) { tariffs.payAcross(ctx, HOLDER.TRADER, n, overseas.OVERSEAS_HOLDER, r.sea.region, amt); sp[n] += amt; }
    }
    if (r.guaranteed >= 0 && !isRegionEnd(r.dst)) {
      const loss = Math.max(0, r.costUnit - world.markets.price[at(world, r.dst, g)]) * q;
      if (loss > 0) {
        // loss is in the destination's money (costUnit): convert to the guarantor's, pay across, book on the budget line
        const paid = convert(world, loss, world.states.nation[r.dst], r.guaranteed);
        tariffs.payAcross(ctx, HOLDER.TREASURY, r.guaranteed, HOLDER.TRADER, n, paid);
        if (world.fiscal) bookSpend(world, r.guaranteed, LINE.FOOD_GUARANTEE, paid);
        ctx.reason({ kind: 'finance', actor: { type: 'nation', id: nationId(tables, r.guaranteed) }, act: 'guarantee',
          target: { type: 'good', id: tables.goods.rows[g].id }, amount: loss });
      }
    }
    r.shipped = q;
    r.arrived = (r.arrived ?? 0) + q;
  }
  if (heldWk) legs.foldHeld(world, tables);
}

/**
 * noteHeld(world, tables, graph, r, amount, wk): goods route r could not ship this week for want of freight, charged to
 * its worst-filled step: wk[state selling that step's freight x HELD.N + service] += amount (legs.HELD). Reporting only.
 */
function noteHeld(world, tables, graph, r, amount, wk) {
  if (!wk || !(amount > 0)) return;
  const nL = r.legs.length, H = legs.HELD;
  let best = Infinity, s = -1, k = -1;
  const f1 = r.fill;
  if (f1) for (let i = 0; i < f1.length; i++) {
    if (!(f1[i] < best)) continue;
    if (i >= nL) { if (r.sea) { best = f1[i]; s = r.sea.port; k = H.shipping; } continue; }
    const m = legModeOf(r, i);
    best = f1[i]; k = H[MODE_SERVICE[m]] ?? H.haulage;
    s = m === MODE.RAIL ? (sellersOf(world, tables, graph, r, i, m)[0]?.[0] ?? legStart(graph, r, i)) : legStart(graph, r, i);
  }
  const fr = r.fillRoad;
  if (fr) for (let i = 0; i < fr.length && i < nL; i++) if (fr[i] < best) { best = fr[i]; s = legStart(graph, r, i); k = H.haulage; }
  const f2 = r.fillRail2;
  if (f2) for (let i = 0; i < f2.length && i < nL; i++) {
    if (!(f2[i] < best)) continue;
    const sl = sellersOf(world, tables, graph, r, i, MODE.RAIL);
    best = f2[i]; s = sl[1]?.[0] ?? legStart(graph, r, i); k = H.railfreight;
  }
  if (s >= 0 && k >= 0) wk[s * H.N + k] += amount;
}

/** minOf(a, m) -> the smallest of m and a's entries (a may be missing). (Phase 10, speed: an index loop, no iterator) */
function minOf(a, m) {
  if (!a) return m;
  for (let i = 0; i < a.length; i++) if (a[i] < m) m = a[i];
  return m;
}

// Compatibility with isolated settlement packets.
export function spoilHeld() {}

/**
 * settle(ctx): clearing step 5b, after production.settle. Per nation: the week's trade lines (weekIn / weekOut: what its
 * merchants received and paid, all from and into the owners' cash) are published and the counters start again. End of
 * week 0: overseas.initOverseas(world, tables, 52 x week 0 output per good).
 */
export function settle(ctx) {
  const { world, tables } = ctx;
  const trade = world.trade;
  if (trade.moneyIn) {
    trade.weekIn.set(trade.moneyIn); trade.weekOut.set(trade.moneyOut);
    trade.moneyIn.fill(0); trade.moneyOut.fill(0);
  }
  if (world.week === 0 && !hasOverseas(world)) {
    const nG = world.dims.nGoods, made = world.flows.made, yearly = new Float64Array(nG);
    for (let i = 0; i < made.length; i++) yearly[i % nG] += 52 * made[i];
    overseas.initOverseas(world, tables, yearly);
  }
}

/** transitTotals(world) -> Float64Array(nStates * nGoods): sum of land lots by (dst, good) (ledger 'transit'). */
export function transitTotals(world) {
  const out = new Float64Array(world.dims.nStates * world.dims.nGoods);
  for (const lot of world.trade?.lots ?? []) if (!isRegionEnd(lot.dst)) out[at(world, lot.dst, lot.good)] += lot.qty;
  return out;
}

/** Modes re-exported for the hooks' callers. */
export { MODE };
