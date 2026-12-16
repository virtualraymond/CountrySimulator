// Traders and transit (Phase 2, package B): each nation's trade sector finds routes monthly, moves its flows a quarter
// of the way to target each week, buys goods at the source and freight from the right carriers, ships lots that are
// a stock in transit, and sells what lands. Stage 3 (freight) code plus the hooks the clearing stage calls.
// Contract: core/trade/CONTRACTS.md (order of calls s.2, money s.3, goods s.4, reasons s.6).
// Spec: markets.md s.3.5, s.4, s.5; R4 rule 6 (no money, no buying).

import { MODE, MODE_SERVICE, CLS as BULK_CLS, freightUnits, transitWeeks, goodFreight, legGraph, cheapestPaths, SEA_WEEKS_PER_HOP, seaHopWeeks } from './legs.js';
import * as legs from './legs.js';
import * as tariffs from './tariffs.js';
import { GOLD, fxRate, convert, landedCost, FX_FEE } from './tariffs.js'; // live bindings (Phase 3 import cycle via finance)
import * as overseas from './overseas.js';
import { noteTrade } from './book.js';
import { HOLDER, pay } from '../money.js';
import { at, listServices } from '../state.js';
import { spoilRates } from '../market/stocks.js';
import { CLS as BUY_CLS } from '../market/rationing.js';


/** Starting values (markets s.4). Decided unless marked. */
export const TRADE = Object.freeze({
  STEP: 0.25,          // a flow moves a quarter of the way to its target each week (decided)
  SHRINK: 0.25,        // a losing route shrinks by a quarter a week
  NEW_FLOW: 5,         // a new route starts at 5 units a week
  MIN_MARGIN: 0.03,    // trader's minimum margin, share of the source price
  KEEP: 3,             // live routes per (destination state, good)
  MAX_LEGS: 8,         // land legs searched from each source
  ROUTE_EVERY: 4,      // route search when week % 4 === 0
  BUFFER_WEEKS: 8,     // trade sector keeps 8 weeks of purchases as working cash; the excess goes to OWNERS (PROVISIONAL)
  START_SHARE: 0.1,    // trade sector's start cash = nations row traderCash ?? 10% of ownersCash, moved out of
                       // ownersCash at world creation (money unchanged; PROVISIONAL)
  FLOW_EPS: 0.01,      // a flow under this is 0 (route kept until the next search)
  SPEND_AVG: 0.25,     // boughtWeek = rolling average of weekly spend, weight of this week (PROVISIONAL)
  NOTE_MOVE: 0.25,     // flow reason when the flow moves >= 25% since the last record (contract s.6)
  BID_CEIL: 1.75,      // freight bid = price x 1.75 (contract postFreightBuys)
  CARRY_GROW: 0.25,    // a route capped by its freight carry (review P2 fix 1) that got all the freight it asked for
                       // tries a quarter more next week (PROVISIONAL)
  CARRY_MIN: 5,        // carry never set under this (goods a week), so a stuck route keeps probing (PROVISIONAL)
});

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
 *   carry (goods a week the route's tightest freight leg carried when freight was last short; null = no limit):
 *   caps the target flow and the goods freight is bought for (review P2 fix 1; set in dispatch).
 * Lot record (world.trade.lots, saved; append order; removed on arrival):
 * { route: key, nation, good, src, dst, qty, arrive (week), unitCost (dst currency per unit: goods + freight + duty) }
 */

// ---- small helpers ----

const serviceCache = new WeakMap();
/** serviceOfMode(tables, mode) -> service axis index of the mode's freight service, or -1. */
function serviceOfMode(tables, mode) {
  let m = serviceCache.get(tables);
  if (!m) {
    const list = listServices(tables);
    m = Int32Array.from(MODE_SERVICE, (id) => list.findIndex((sv) => sv.id === id));
    serviceCache.set(tables, m);
  }
  return m[mode];
}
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
/** Start state of step i: a land leg by its direction; a COAST step is its port (legs[i]); a SEA hop departs from the
 *  port of the COAST step before it (legs.pathOf encoding of a sea hop between two Aurelith ports). */
const legStart = (graph, route, i) => {
  const m = route.modes[i];
  if (m === MODE.COAST) return route.legs[i];
  if (m === MODE.SEA) return route.legs[i - 1];
  return route.dir[i] > 0 ? graph.from[route.legs[i]] : graph.to[route.legs[i]];
};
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
const spent = (ctx) => (ctx.scratch.tradeSpent ??= new Float64Array(ctx.world.dims.nNations));
const hasOverseas = (world) => world.continent?.overseas != null;

/**
 * legUnits(graph, l, mode, dir, bulk, cls, steam = false) -> freight units to move one unit of goods over leg l by `mode` in
 * direction dir (+1 from->to). Terrain [graph.road[l], graph.rail[l] (NaN -> no rail)]; a river leg is downstream
 * when graph.river[l] x dir > 0. Coast and sea steps: steam = the step's start port runs a steam method (legs.ports;
 * the same rule as legs.legCost, review P2 fix 5; callers pass it, see stepSteam). Pure.
 */
export function legUnits(graph, l, mode, dir, bulk, cls, steam = false, sailWeeks = SEA_WEEKS_PER_HOP) {
  if (mode === MODE.COAST) return freightUnits(bulk, cls, mode, { steam });              // port handling
  if (mode === MODE.SEA) return freightUnits(bulk, cls, mode, { sailWeeks, steam });     // sailWeeks: hopWeeks (P8-map)
  const rail = graph.rail[l];
  return freightUnits(bulk, cls, mode, {
    length: graph.length[l],
    terrain: [graph.road[l], Number.isNaN(rail) ? null : rail],
    downstream: graph.river[l] * dir > 0,
  });
}

/** stepSteam(P, graph, route, i, mode) -> true when step i is a coast or sea step whose start port runs steam
 *  (P = legs.ports(world, tables); legs.legCost's rule: steam of the step's fromState). */
const stepSteam = (P, graph, route, i, mode) => mode >= MODE.COAST && P.steam[legStart(graph, route, i)] === 1;

/** seaUnitsOf(bulk, cls, sea) -> shipping units per unit of goods for the coast handling + the sea voyage. Pure. */
export function seaUnitsOf(bulk, cls, sea) {
  if (!sea) return 0;
  return freightUnits(bulk, cls, MODE.COAST, { steam: sea.steam })
    + freightUnits(bulk, cls, MODE.SEA, { sailWeeks: sea.sailWeeks, steam: sea.steam });
}

/** excessCash(cash, startCash, boughtWeek) -> trade cash paid out to owners: cash above max(start cash,
 *  BUFFER_WEEKS x rolling weekly spend). Pure. */
export function excessCash(cash, startCash, boughtWeek) {
  const keep = Math.max(startCash, TRADE.BUFFER_WEEKS * boughtWeek);
  return cash > keep ? cash - keep : 0;
}

/**
 * routeCosts(ctx, route, graph) -> per-unit costs of a route at this week's posted prices (markets s.4.2).
 * Freight per leg = legUnits x the leg-start state's service price (that state's currency). Legs that start outside
 * the destination nation, and the whole sea part, are "before the border" (converted to the source currency); the
 * rest is "after". Same nation: no fee, no duty (payAcross charges no fee at home). Overseas source: the region's
 * ask in gold; overseas destination: dst currency is gold, no tariff.
 */
export function routeCosts(ctx, route, graph) {
  const { world, tables } = ctx;
  const g = route.good, { bulk, cls } = goodFreight(tables);
  const srcN = nationOfEnd(world, route.src), dstN = nationOfEnd(world, route.dst);
  const srcPrice = isRegionEnd(route.src)
    ? overseas.askPrice(world, regionOf(route.src), g) : world.markets.price[at(world, route.src, g)];
  let before = 0, after = 0;
  const P = legs.ports(world, tables);
  for (let i = 0; i < route.legs.length; i++) {
    const mode = legModeOf(route, i), s = legStart(graph, route, i), sN = world.states.nation[s];
    const units = legUnits(graph, route.legs[i], mode, route.dir[i], bulk[g], cls[g], stepSteam(P, graph, route, i, mode), hopWeeks(graph, route, i));
    const sh = shareOf(route, i);
    let cost = units > 0 ? sh * units * servicePrice(world, s, serviceOfMode(tables, mode)) : 0;
    if (sh < 1) {   // over capacity: the rest of the goods go by road on this leg (legs.allocateCapacity)
      const ru = legUnits(graph, route.legs[i], MODE.ROAD, route.dir[i], bulk[g], cls[g]);
      if (ru > 0) cost += (1 - sh) * ru * servicePrice(world, s, serviceOfMode(tables, MODE.ROAD));
    }
    if (sN === dstN) after += cost; else before += convert(world, cost, sN, srcN);
  }
  let seaUnits = 0;
  if (route.sea) {
    seaUnits = seaUnitsOf(bulk[g], cls[g], route.sea);
    const p = route.sea.port;
    const cost = seaUnits > 0 ? seaUnits * servicePrice(world, p, serviceOfMode(tables, MODE.SEA)) : 0;
    before += convert(world, cost, world.states.nation[p], srcN);
  }
  let landed, border = 0, tariff = 0, subsidy = 0, margin;
  const fx = fxRate(world, srcN, dstN);
  if (srcN === dstN) {
    margin = TRADE.MIN_MARGIN * srcPrice;
    landed = srcPrice + before + after + margin;
  } else {
    tariff = isRegionEnd(route.dst) ? 0 : Math.max(0, tariffs.tariffRate(world, tables, dstN, srcN, g));
    subsidy = srcN === GOLD ? 0 : tariffs.subsidyRate(world, tables, srcN, g);
    const r = landedCost({ srcPrice, freight: { before, after }, rateSrcToDst: fx, tariff, subsidy, minMargin: TRADE.MIN_MARGIN });
    landed = r.landed; border = r.border; margin = r.margin;
  }
  const costUnit = landed - margin;
  return { srcPrice, before, after, seaUnits, fx, tariff, subsidy, border, landed, costUnit,
    costN: convert(world, costUnit, dstN, route.nation) };
}

/** dstPrice(world, route) -> what the destination pays now: state price, or the region's bid (gold). */
function dstPrice(world, route) {
  return isRegionEnd(route.dst)
    ? overseas.bidPrice(world, regionOf(route.dst), route.good) : world.markets.price[at(world, route.dst, route.good)];
}

/** endSlope(world, tables, x, g) -> price change per extra unit a week at a route end (markets s.1.1; overseas.js). */
function endSlope(world, tables, x, g, buying) {
  if (isRegionEnd(x)) {
    const o = world.continent.overseas, i = regionOf(x) * world.dims.nGoods + g;
    if (!(o.normal[i] > 0)) return 0;
    return buying
      ? o.price[i] * overseas.OVERSEAS.DEPTH * 52 / o.normal[i]
      : o.price[i] * overseas.OVERSEAS.ASK_RISE * 52 / o.normal[i];
  }
  const i = at(world, x, g), m = world.markets;
  return marketSlope(tables.goods.rows[g].basePrice ?? 1, m.demand[i], m.supply[i]);
}

/** basis(route) -> units the route's freight is bought for this week: waiting goods, or the order of a region import.
 *  route.unpaid = goods carried over from earlier weeks whose freight the trade sector cannot pay this week (planFlows
 *  cash limit, R4 rule 6: no money, no freight); they keep waiting. */
const basisOf = (route) => (isRegionEnd(route.src)
  ? Math.min(route.order, route.carry ?? Infinity) : Math.max(0, route.waiting - (route.unpaid ?? 0)));
/** carried(route) -> goods freight can be bought for this week before the cash limit: waiting, capped by carry. */
const carried = (route) => Math.min(route.waiting, route.carry ?? Infinity);

// ---- world state ----

/**
 * initTrade(world, tables): adds (saved)
 *   world.trade = { cash: Float64Array(nNations) (HOLDER.TRADER id = nation), held: Float64Array(nNations * nStates *
 *     nGoods) (goods landed and owned by nation n's traders in state s, for sale), routes: [], lots: [],
 *     exceptions: [], overrides: [] (tariffs.initTariffs), noCash: Uint8Array(nNations) (reason on change),
 *     boughtWeek: Float64Array(nNations) (goods + freight + duty paid a week, rolling average, for BUFFER_WEEKS),
 *     startCash: Float64Array(nNations) (working capital kept even when spend is low; contract addition) }
 *   world.flows.shippedOut, shippedIn: Float64Array(nStates * nGoods) (zeroed each tick with the other flows)
 *   world.stocks.inTransit (exists): land lots counted at their DESTINATION state cell from dispatch
 * Calls legs.initLegs, tariffs.initTariffs; overseas.initOverseas runs at the end of week 0 (traders.settle).
 */
export function initTrade(world, tables) {
  const { nStates, nNations, nGoods } = world.dims;
  const cash = new Float64Array(nNations), startCash = new Float64Array(nNations);
  const owners = world.nations.ownersCash;
  tables.nations.rows.forEach((row, n) => {
    const c = typeof row.traderCash === 'number' ? row.traderCash : TRADE.START_SHARE * owners[n];
    owners[n] -= c; cash[n] = c; startCash[n] = c;   // moved, not created
  });
  world.trade = {
    cash, startCash,
    held: new Float64Array(nNations * nStates * nGoods),
    routes: [], lots: [], exceptions: [], overrides: [],
    noCash: new Uint8Array(nNations),
    boughtWeek: new Float64Array(nNations),
  };
  world.flows.shippedOut = new Float64Array(nStates * nGoods);
  world.flows.shippedIn = new Float64Array(nStates * nGoods);
  legs.initLegs(world, tables);
  tariffs.initTariffs(world, tables);
}

/**
 * runFreight(ctx): stage 3 'freight', weekly. The order is part of the contract (CONTRACTS.md s.2).
 *   1. tariffs.expireOverrides(ctx)
 *   2. overseas.weekly(ctx)                       (region prices, pools, rings; before anyone reads them)
 *   3. spoilTransit(ctx)                          (lots lose goods.md spoilage for this week at sea / on the road)
 *   4. arrive(ctx)                                (lots due land in trade.held at dst, or are sold to the region)
 *   5. week % ROUTE_EVERY === 0: findRoutes(ctx)  (monthly route search on last week's prices)
 *   6. planFlows(ctx)                             (targets, quarter step, overrides, capacity, cash -> route.order)
 *   7. month end: legs.monthEnd(ctx)              (freight floors at running cost)
 * Overseas steps are skipped until continent.overseas exists (created at the end of week 0).
 */
export function runFreight(ctx) {
  const { world } = ctx;
  legs.pinPorts(world, ctx.tables, true);   // seam-2 (speed): port levels and steam cannot change inside this stage
  try {
    tariffs.expireOverrides(ctx);
    if (hasOverseas(world)) overseas.weekly(ctx);
    spoilTransit(ctx);
    arrive(ctx);
    if (world.week % TRADE.ROUTE_EVERY === 0) findRoutes(ctx);
    planFlows(ctx);
    if (ctx.date?.monthEnd) legs.monthEnd(ctx);
  } finally {
    legs.pinPorts(world, ctx.tables, false);
  }
}

/**
 * spoilTransit(ctx): each lot loses qty x spoilRates[g] (goods.md classes; same rates as stock). Land lots: inTransit
 * [dst,g] -= loss, flows.used[dst,g] and flows.spoiled[dst,g] += loss. Overseas-bound lots: inbound[r,g] -= loss,
 * wkSpoil[r,g] += loss.
 */
export function spoilTransit(ctx) {
  const { world, tables } = ctx;
  const rates = spoilRates(tables), nG = world.dims.nGoods;
  const { used, spoiled } = world.flows;
  for (const lot of world.trade.lots) {
    const rate = rates[lot.good];
    if (!(rate > 0) || !(lot.qty > 0)) continue;
    const loss = lot.qty * rate;
    lot.qty -= loss;
    if (isRegionEnd(lot.dst)) {
      const o = world.continent.overseas, i = regionOf(lot.dst) * nG + lot.good;
      o.inbound[i] -= loss; o.wkSpoil[i] += loss;
    } else {
      const i = at(world, lot.dst, lot.good);
      world.stocks.inTransit[i] -= loss; used[i] += loss; spoiled[i] += loss;
    }
  }
}

/**
 * arrive(ctx): lots with arrive <= week, in lot order. Land lot: inTransit[dst,g] -= qty, stocks.qty[dst,g] += qty,
 * trade.held[n,dst,g] += qty (same cell, no flows). Overseas-bound lot: overseas.sellTo(ctx, r, g, qty, n).
 */
export function arrive(ctx) {
  const { world } = ctx;
  const lots = world.trade.lots, keep = [];
  for (const lot of lots) {
    if (lot.arrive > world.week) { keep.push(lot); continue; }
    if (isRegionEnd(lot.dst)) {
      if (lot.qty > 0) overseas.sellTo(ctx, regionOf(lot.dst), lot.good, lot.qty, lot.nation);
    } else {
      world.stocks.inTransit[at(world, lot.dst, lot.good)] -= lot.qty;
      addTraderHeld(world, lot.nation, lot.dst, lot.good, lot.qty);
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
    fill: new Array(path.legs.length + (sea ? 1 : 0)).fill(0),
    guaranteed: -1, age: 0, blocked: null, kept: 1, noted: 0, carry: null,
    costUnit: 0, costN: 0, border: 0, srcPrice: 0, tariff: 0, subsidy: 0, seaUnits: 0, freightUnit: 0,
  };
}

/** blockArgs(world, route) -> the blockedBy query of a route. */
function blockOf(ctx, route) {
  const { world, tables } = ctx;
  return tariffs.blockedBy(world, tables, {
    trader: route.nation, srcNation: nationOfEnd(world, route.src), dstNation: nationOfEnd(world, route.dst),
    srcState: isRegionEnd(route.src) ? null : route.src, good: route.good, legs: landLegs(route),
  });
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
 */
export function findRoutes(ctx) {
  const { world, tables } = ctx;
  const { nStates: nS, nGoods: nG } = world.dims;
  const trade = world.trade;
  trade.routes = trade.routes.filter((r) => r.kept || r.flow > 0 || r.waiting > 0);
  const byKey = new Map(trade.routes.map((r, i) => [r.key, i]));
  const wasKept = trade.routes.map((r) => r.kept);
  for (const r of trade.routes) r.kept = 0;

  const graph = legGraph(tables);
  const { cls } = goodFreight(tables);
  const pathsByCls = [];
  const price = world.markets.price;
  const o = hasOverseas(world) ? world.continent.overseas : null;
  const nR = o ? o.purse.length : 0;
  const ports = [];               // ports[r] = [{ p, sea }] (state order)
  for (let r = 0; r < nR; r++) {
    ports.push([]);
    for (let p = 0; p < nS; p++) {
      const sr = overseas.seaRoute(world, tables, p, r);
      if (sr) ports[r].push({ p, sea: { port: p, region: r, sailWeeks: sr.sailWeeks, steam: sr.steam } });
    }
  }

  const keepRoute = (cand) => {
    const i = byKey.get(cand.route.key);
    let route;
    if (i === undefined) {
      route = cand.route;
      byKey.set(route.key, trade.routes.length);
      trade.routes.push(route);
      wasKept.push(0);
    } else {
      route = trade.routes[i];
      if (String(route.legs) !== String(cand.route.legs) || String(route.modes) !== String(cand.route.modes)) route.carry = null;
      Object.assign(route, { legs: cand.route.legs, dir: cand.route.dir, modes: cand.route.modes, sea: cand.route.sea });
      route.fill = new Array(route.legs.length + (route.sea ? 1 : 0)).fill(0);
      delete route.legMode;
    }
    route.kept = 1;
    storeCosts(world, route, cand.c);
    return route;
  };

  for (let g = 0; g < nG; g++) {
    if (cls[g] > BULK_CLS.FINE) continue;
    const paths = (pathsByCls[cls[g]] ??= cheapestPaths(world, tables, cls[g], TRADE.MAX_LEGS));
    const pathOf = (a, b) => (a === b ? { legs: [], dir: [], modes: [] } : tracePath(paths, tables, nS, a, b));
    // Imports into each destination state.
    for (let d = 0; d < nS; d++) {
      const dN = world.states.nation[d], pd = price[at(world, d, g)];
      const cands = [];
      // A new route needs the landed cost (with the 3% minimum margin) under the destination price; a live route
      // (flow > 0) stays a candidate while it still pays its costs, so a route at its equilibrium (margin about 0)
      // is not dropped for a month and re-found (the gap would reopen by a sawtooth).
      const live = (route) => { const i = byKey.get(route.key); return i !== undefined && trade.routes[i].flow > 0; };
      const worth = (route, c) => c.landed < pd || (live(route) && c.costUnit < pd);
      const consider = (src, path, sea) => {
        if (!path) return;
        const route = makeRoute(tables, dN, g, src, d, path, sea);
        if (blockOf(ctx, route) != null) return;
        const c = routeCosts(ctx, route, graph);
        if (!worth(route, c)) return;
        cands.push({ route, c });
      };
      for (let s = 0; s < nS; s++) {
        if (s === d) continue;
        if (price[at(world, s, g)] * fxRate(world, world.states.nation[s], dN) >= pd) continue; // landed > src price
        if (!(paths.cost[s * nS + d] < Infinity)) continue;
        consider(s, pathOf(s, d), null);
      }
      for (let r = 0; r < nR; r++) {
        if (!(overseas.askPrice(world, r, g) < Infinity)) continue;
        let best = null;
        for (const { p, sea } of ports[r]) {
          if (p !== d && !(paths.cost[p * nS + d] < Infinity)) continue;
          const path = pathOf(p, d);
          if (!path) continue;
          const route = makeRoute(tables, dN, g, regionEnd(r), d, path, sea);
          const c = routeCosts(ctx, route, graph);
          if (!best || c.landed < best.c.landed) best = { route, c };
        }
        if (best && blockOf(ctx, best.route) == null && worth(best.route, best.c)) cands.push(best);
      }
      cands.sort((a, b) => a.c.landed - b.c.landed || a.route.src - b.route.src);
      for (let k = 0; k < cands.length && k < TRADE.KEEP; k++) keepRoute(cands[k]);
    }
    // Exports overseas, run by the source nation.
    for (let r = 0; r < nR; r++) {
      const bid = overseas.bidPrice(world, r, g);
      if (!(bid > 0)) continue;
      const cands = [];
      for (const { p, sea } of ports[r]) {
        let best = null;
        for (let s = 0; s < nS; s++) {
          if (s !== p && !(paths.cost[s * nS + p] < Infinity)) continue;
          const path = pathOf(s, p);
          if (!path) continue;
          const route = makeRoute(tables, world.states.nation[s], g, s, regionEnd(r), path, sea);
          const c = routeCosts(ctx, route, graph);
          if (!best || c.landed < best.c.landed || (c.landed === best.c.landed && s < best.route.src)) best = { route, c };
        }
        const keepsGoing = (rt, c) => c.landed < bid || (byKey.has(rt.key) && trade.routes[byKey.get(rt.key)].flow > 0 && c.costUnit < bid);
        if (best && keepsGoing(best.route, best.c) && blockOf(ctx, best.route) == null) cands.push(best);
      }
      cands.sort((a, b) => a.c.landed - b.c.landed || a.route.src - b.route.src);
      const seen = new Set();
      for (const cand of cands) {
        if (seen.has(cand.route.key)) continue;   // two ports chose the same source: keep the cheaper port
        seen.add(cand.route.key);
        keepRoute(cand);
      }
    }
  }

  // Reasons on change only.
  trade.routes.forEach((route, i) => {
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
  });
}

/**
 * marketSlope(base, buy, sell) -> change of the target price per extra unit traded a week (price rule,
 * markets s.1.1): K x base / max(1, min(buy, sell)). DONE.
 */
export function marketSlope(base, buy, sell, K = 0.75) {
  return K * base / Math.max(1, Math.min(buy, sell));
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
  route.srcPrice = c.srcPrice; route.tariff = c.tariff; route.subsidy = c.subsidy; route.seaUnits = c.seaUnits;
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
 *    k = cashScale(trade.cash[n], needed); order *= k; reason 'trade' act 'no_cash' / 'cash_ok' when noCash changes.
 * 5. reasons on change only: act 'start' / 'stop' / 'raise' / 'cut' when flow crosses 0 or moves >= 25% since the
 *    last record; 'blocked' with because { factor: code } when blocked turns on.
 * Also resets each route's bought (this week) and fill (1 for a leg that needs no freight, else 0 until noteBuy).
 */
export function planFlows(ctx) {
  const { world, tables } = ctx;
  const nat = world.nations, trade = world.trade, nN = world.dims.nNations;
  nat.tariffWeek?.fill(0); nat.subsidyWeek?.fill(0); world.legs?.used?.fill(0);
  const graph = legGraph(tables);
  const routes = trade.routes;
  const prevBlocked = routes.map((r) => r.blocked);

  for (const route of routes) {
    const g = route.good;
    route.bought = 0;
    route.blocked = blockOf(ctx, route);
    const c = routeCosts(ctx, route, graph);
    storeCosts(world, route, c);
    const srcN = nationOfEnd(world, route.src), dstN = nationOfEnd(world, route.dst);
    let slopeSrc = endSlope(world, tables, route.src, g, false) * c.fx;
    if (srcN !== dstN) slopeSrc *= (1 + c.tariff) / (1 - FX_FEE);
    let target = route.kept ? targetFlow(route.flow, route.margin, endSlope(world, tables, route.dst, g, true), slopeSrc) : 0;
    route.guaranteed = isRegionEnd(route.dst) ? -1 : tariffs.guaranteeOf(world, tables, route.dst, g);
    if (route.guaranteed >= 0 && route.guaranteed !== srcN) route.guaranteed = -1;   // home sources only
    // "A route that loses money shrinks by a quarter a week" (markets s.4.3): losing = the destination pays less than
    // the route's cost (goods + freight + duty). Earning less than the 3% minimum margin is not a loss: the target
    // flow then sits below the flow and the flow steps down a quarter of the way (no sawtooth at the equilibrium).
    let losing = dstPrice(world, route) < route.costUnit;
    if (route.guaranteed >= 0) {
      const i = at(world, route.dst, g);
      target = world.markets.demand[i] * (1 - world.markets.fill[i]);
      losing = false;
    }
    // Review P2 fix 1: no flow larger than the tightest freight leg carried when freight was last short.
    if (route.carry != null && target > route.carry) target = route.carry;
    const isNew = route.age === 0 && route.kept && route.margin > 0;
    route.target = target;
    route.flow = stepFlow(route.flow, target, { isNew, losing: losing && route.kept, blocked: route.blocked != null });
    route.age += 1;
    // Review P2 fix 2: goods already bought on a route that is now blocked do not ship; they go back to the trader's
    // held stock in the source state (same stocks.qty cell) and are offered there this week at the local price.
    if (route.blocked != null && !isRegionEnd(route.src) && route.waiting > 0) {
      world.trade.held[heldIndex(world, route.nation, route.src, g)] += route.waiting;
      ctx.reason({ kind: 'trade', actor: { type: 'trader', id: nationId(tables, route.nation) }, act: 'unship',
        target: { type: 'good', id: tables.goods.rows[g].id },
        where: { from: endId(tables, route.src), to: endId(tables, route.dst) }, amount: route.waiting,
        because: [{ factor: route.blocked, value: 1 }] });
      route.waiting = 0; route.unpaid = 0;
    }
    route.order = isRegionEnd(route.src) ? route.flow : Math.max(0, route.flow - route.waiting);
  }

  legs.allocateCapacity(world, tables, routes, ctx.reason);

  // Cash limit per trade sector (costs again: allocateCapacity may move legs to road). Goods carried over (waiting from
  // earlier weeks: freight was short) need their freight bought again this week, so it counts too (review fix: it was
  // left out, so a sector with a pile of waiting goods could spend past its cash on freight).
  const needed = new Float64Array(nN);
  for (const route of routes) {
    if (route.legMode) storeCosts(world, route, routeCosts(ctx, route, graph));
    if (route.order > 0) needed[route.nation] += route.order * route.costN;
    if (!isRegionEnd(route.src) && route.waiting > 0) {
      needed[route.nation] += carried(route) * convert(world, route.freightUnit, nationOfEnd(world, route.dst), route.nation);
    }
  }
  const scale = new Float64Array(nN);
  for (let n = 0; n < nN; n++) {
    scale[n] = cashScale(trade.cash[n], needed[n]);
    const no = needed[n] > 0 && scale[n] === 0 ? 1 : 0;
    if (no !== trade.noCash[n]) {
      trade.noCash[n] = no;
      ctx.reason({ kind: 'trade', actor: { type: 'trader', id: nationId(tables, n) }, act: no ? 'no_cash' : 'cash_ok',
        amount: trade.cash[n], because: [{ factor: 'needed', value: needed[n] }] });
    }
  }

  const { bulk, cls } = goodFreight(tables);
  const P = legs.ports(world, tables);
  routes.forEach((route, idx) => {
    const g = route.good;
    route.order *= scale[route.nation];
    // goods that keep waiting this week (basisOf): over the carry cap, or their freight cannot be paid
    route.unpaid = route.waiting - carried(route) * scale[route.nation];
    // fill: legs with no freight to buy count as full.
    const nL = route.legs.length;
    route.fill = new Array(nL + (route.sea ? 1 : 0));
    route.fillRoad = new Array(nL).fill(1);   // road part of a leg over capacity (tag slot OVER + i)
    for (let i = 0; i < nL; i++) {
      const mode = legModeOf(route, i);
      const units = legUnits(graph, route.legs[i], mode, route.dir[i], bulk[g], cls[g], stepSteam(P, graph, route, i, mode), hopWeeks(graph, route, i));
      route.fill[i] = units > 0 && serviceOfMode(tables, mode) >= 0 ? 0 : 1;
      if (shareOf(route, i) < 1 && legUnits(graph, route.legs[i], MODE.ROAD, route.dir[i], bulk[g], cls[g]) > 0
        && serviceOfMode(tables, MODE.ROAD) >= 0) route.fillRoad[i] = 0;
    }
    if (route.sea) route.fill[nL] = route.seaUnits > 0 && serviceOfMode(tables, MODE.SEA) >= 0 ? 0 : 1;
    // Reasons on change only.
    const base = {
      kind: 'trade', actor: { type: 'trader', id: nationId(tables, route.nation) },
      target: { type: 'good', id: tables.goods.rows[g].id },
      where: { from: endId(tables, route.src), to: endId(tables, route.dst) },
    };
    if (route.blocked != null && prevBlocked[idx] == null) {
      ctx.reason({ ...base, act: 'blocked', amount: route.flow, because: [{ factor: route.blocked, value: 1 }] });
    }
    const f = route.flow, noted = route.noted;
    let act = null;
    if (noted === 0 && f > 0) act = 'start';
    else if (noted > 0 && f === 0) act = 'stop';
    else if (noted > 0 && Math.abs(f - noted) >= TRADE.NOTE_MOVE * noted) act = f > noted ? 'raise' : 'cut';
    if (act) {
      route.noted = f;
      ctx.reason({ ...base, act, amount: f, because: [{ factor: 'margin', value: route.margin },
        { factor: 'target_flow', value: route.target }, { factor: 'cash_scale', value: scale[route.nation] }] });
    }
  });
}

// ---- hooks called from the clearing stage (core/stages/clearing.js, core/market/clearing.js, core/services.js) ----

/**
 * postSells(ctx, book, s, g): after production.postSells. Each nation n (dense order) offers ALL of trade.held[n,s,g]
 * (landed goods are for sale, not stock to hoard): book.addSell({ type: HOLDER.TRADER, id: n, qty, tag: -3 }).
 */
export function postSells(ctx, book, s, g) {
  const { world } = ctx;
  const held = world.trade.held;
  for (let n = 0; n < world.dims.nNations; n++) {
    const q = held[heldIndex(world, n, s, g)];
    if (q > 0) book.addSell({ type: HOLDER.TRADER, id: n, qty: q, tag: -3 });
  }
}

// seam-2 (speed on the full map: postBuys and postFreightBuys scanned every route for every state x good / service,
// ~40 ms a week): routes are bucketed once a week by (src, good) and by the states their steps start in (legs by
// direction, and the sea port). Buckets keep route index order, and each loop still applies its full test, so the book
// gets the same entries in the same order. Rebuilt when the routes array or its length changes.
const NONE = Object.freeze([]);
function routeIndex(ctx) {
  const { world, tables } = ctx, routes = world.trade.routes, sc = ctx.scratch ?? {};
  const c = sc.routeIndex;
  if (c && c.routes === routes && c.n === routes.length) return c;
  const nG = world.dims.nGoods, graph = legGraph(tables);
  const bySrcGood = new Map(), byStart = new Map();
  const add = (m, k, i) => { const a = m.get(k); if (!a) m.set(k, [i]); else if (a[a.length - 1] !== i) a.push(i); };
  for (let i = 0; i < routes.length; i++) {
    const r = routes[i];
    if (!isRegionEnd(r.src)) add(bySrcGood, r.src * nG + r.good, i);
    for (let j = 0; j < r.legs.length; j++) add(byStart, legStart(graph, r, j), i);
    if (r.sea) add(byStart, r.sea.port, i);
  }
  const out = { routes, n: routes.length, bySrcGood, byStart };
  if (ctx.scratch) ctx.scratch.routeIndex = out;
  return out;
}

/**
 * postBuys(ctx, book, s, g): after stores.postBuys. For each route with src === s, good g, order > 0:
 * book.addBuy({ type: HOLDER.TRADER, id: route.nation, qty: order, bid: landed value at dst converted to s's currency,
 * cls: rationing.CLS.TRADER, tag: route index }). Landed value = what the destination pays now (state price or
 * region bid), converted dst -> s.
 */
export function postBuys(ctx, book, s, g) {
  const { world } = ctx;
  const routes = world.trade.routes, sN = world.states.nation[s];
  for (const i of routeIndex(ctx).bySrcGood.get(s * world.dims.nGoods + g) ?? NONE) {
    const r = routes[i];
    if (r.src !== s || r.good !== g || !(r.order > 0)) continue;
    const bid = convert(world, dstPrice(world, r), nationOfEnd(world, r.dst), sN);
    book.addBuy({ type: HOLDER.TRADER, id: r.nation, qty: r.order, bid, cls: BUY_CLS.TRADER, tag: i });
  }
}

/**
 * postFreightBuys(ctx, book, s, k): in services.clearService after households.postServiceBuys. For each route with
 * waiting > 0 (region imports: order > 0) and each leg i whose start state (by direction) is s and whose mode this
 * week buys service k: qty = waiting x freightUnits(leg i, mode); the sea part (slot i = legs.length) buys shipping in
 * the port state, x (1 - CARRIER_SHARE) when the port has no steam method (the rest is paid to the region at dispatch).
 * book.addBuy({ type: HOLDER.TRADER, id: route.nation, qty, bid: price x 1.75, cls: CLS.TRADER,
 * tag: routeIndex * 32 + i }).
 */
export function postFreightBuys(ctx, book, s, k) {
  const { world, tables } = ctx;
  const routes = world.trade.routes;
  const price = servicePrice(world, s, k);
  const bid = price * TRADE.BID_CEIL;
  let graph = null, P = null;
  const { bulk, cls } = goodFreight(tables);
  for (const ri of routeIndex(ctx).byStart.get(s) ?? NONE) {
    const r = routes[ri];
    const basis = basisOf(r);
    if (!(basis > 0)) continue;
    const g = r.good;
    for (let i = 0; i < r.legs.length; i++) {
      const mode = legModeOf(r, i), sh = shareOf(r, i);
      const onMode = serviceOfMode(tables, mode) === k, onRoad = sh < 1 && serviceOfMode(tables, MODE.ROAD) === k;
      if (!onMode && !onRoad) continue;
      graph ??= legGraph(tables);
      if (legStart(graph, r, i) !== s) continue;
      if (onMode) {
        P ??= legs.ports(world, tables);
        const units = legUnits(graph, r.legs[i], mode, r.dir[i], bulk[g], cls[g], stepSteam(P, graph, r, i, mode), hopWeeks(graph, r, i));
        book.addBuy({ type: HOLDER.TRADER, id: r.nation, qty: basis * sh * units, bid, cls: BUY_CLS.TRADER, tag: ri * 32 + i });
      }
      if (onRoad) {   // the part over the leg's capacity goes by road (legs.allocateCapacity)
        const units = legUnits(graph, r.legs[i], MODE.ROAD, r.dir[i], bulk[g], cls[g]);
        book.addBuy({ type: HOLDER.TRADER, id: r.nation, qty: basis * (1 - sh) * units, bid, cls: BUY_CLS.TRADER, tag: ri * 32 + OVER + i });
      }
    }
    if (r.sea && r.sea.port === s && serviceOfMode(tables, MODE.SEA) === k) {
      const home = r.sea.steam ? 1 : 1 - overseas.OVERSEAS.CARRIER_SHARE;
      book.addBuy({ type: HOLDER.TRADER, id: r.nation, qty: basis * r.seaUnits * home, bid, cls: BUY_CLS.TRADER,
        tag: ri * 32 + r.legs.length });
    }
  }
}

/**
 * noteBuy(ctx, n, tag, qty, got, cost, isService): settleBook calls it for TRADER buyers (cost in the book state's
 * currency). Goods: route[tag].bought += got, waiting += got; the goods stay in the source state's stock owned by the
 * trader: settleBook's takeHeld took them out of stocks.qty, so noteBuy puts them back (stocks.qty[src,g] += got, no
 * flows; settleBook must not add them to flows.used). Service: route[tag >> 5].fill[tag & 31] = got / qty.
 * Payment itself is in settleBook (tariffs.payAcross when nations differ). Spend this week (for boughtWeek) += cost
 * converted to n's currency.
 */
export function noteBuy(ctx, n, tag, qty, got, cost, isService) {
  const { world, tables } = ctx;
  if (isService) {
    const r = world.trade.routes[tag >> 5], slot = tag & 31;
    const f = qty > 0 ? Math.min(1, got / qty) : 1;
    const i = slot >= OVER ? slot - OVER : slot;
    if (slot >= OVER) r.fillRoad[i] = f; else r.fill[i] = f;
    const s = i < r.legs.length ? legStart(legGraph(tables), r, i) : r.sea.port;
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
  world.trade.held[i] = left > 0 ? left : 0;
  world.stocks.qty[at(world, s, g)] -= qty;
}
export function addTraderHeld(world, n, s, g, qty) {
  if (!(qty > 0)) return;
  world.trade.held[heldIndex(world, n, s, g)] += qty;
  world.stocks.qty[at(world, s, g)] += qty;
}

/**
 * dispatch(ctx): clearing step 4b, after services.clearServices, before production.settle.
 * Per route (dense order) with waiting > 0 (imports from a region: with order > 0):
 *   q = waiting x min(fill over its legs) (freight bought but unused is a sunk cost, PROVISIONAL);
 *   region source: q = overseas.buyFrom(ctx, r, g, order x min fill, n);
 *   land part: stocks.qty[src,g] -= q (waiting -= q), flows.shippedOut[src,g] += q;
 *   destination state: flows.shippedIn[dst,g] += q, stocks.inTransit[dst,g] += q;
 *   destination region: overseas.inbound[r,g] += q, wkSent[r,g] += q;
 *   cross-border: tariffs.chargeTariff on q x border value (importer = dst nation; none for exports overseas);
 *   export subsidy: tariffs.paySubsidy; carrier share: payAcross TRADER[n] -> region r (shipping not bought at home);
 *   guaranteed route: TREASURY[guarantor] -> TRADER[n] max(0, unitCost - dst price) x q (reason 'finance' 'guarantee');
 *   lot { route, nation, good, src, dst, qty: q, arrive: week + transitWeeks, unitCost }.
 */
export function dispatch(ctx) {
  const { world, tables } = ctx;
  const nG = world.dims.nGoods;
  const { qty, inTransit } = world.stocks;
  const { shippedOut, shippedIn } = world.flows;
  const sp = spent(ctx);
  for (const r of world.trade.routes) {
    const basis = basisOf(r);
    if (!(basis > 0)) continue;
    let minFill = 1;
    for (const f of r.fill) if (f < minFill) minFill = f;
    for (const f of r.fillRoad ?? []) if (f < minFill) minFill = f;
    r.carry = nextCarry(r.carry, basis, minFill);
    if (!(minFill > 0)) continue;
    const g = r.good, n = r.nation;
    const srcN = nationOfEnd(world, r.src), dstN = nationOfEnd(world, r.dst);
    let q;
    if (isRegionEnd(r.src)) {
      const reg = regionOf(r.src);
      const ask = overseas.askPrice(world, reg, g);
      q = overseas.buyFrom(ctx, reg, g, basis * minFill, n);
      if (!(q > 0)) continue;
      sp[n] += convert(world, q * ask, GOLD, n);
    } else {
      q = basis * minFill;
      const i = at(world, r.src, g);
      qty[i] -= q; r.waiting -= q; shippedOut[i] += q;
      if (r.waiting < 1e-12) r.waiting = 0;
    }
    if (isRegionEnd(r.dst)) {
      const o = world.continent.overseas, i = regionOf(r.dst) * nG + g;
      o.inbound[i] += q; o.wkSent[i] += q;
    } else {
      const i = at(world, r.dst, g);
      shippedIn[i] += q; inTransit[i] += q;
    }
    // Money at the border (importer's tariff; exporter's subsidy; overseas carriers' share).
    let duty = 0;
    if (srcN !== dstN) {
      if (!isRegionEnd(r.dst) && r.tariff > 0) duty = tariffs.chargeTariff(ctx, n, q * r.border, r.tariff, g);
      // bilateral trade book (R15): gold value at the border, nation to nation (regions are not booked)
      if (srcN !== GOLD && dstN !== GOLD && !isRegionEnd(r.src) && !isRegionEnd(r.dst)) noteTrade(world, dstN, srcN, g, q * r.border * world.nations.par[dstN]);
      if (srcN !== GOLD && r.subsidy > 0) tariffs.paySubsidy(ctx, srcN, n, q * r.srcPrice, r.subsidy);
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
        pay(world, HOLDER.TREASURY, r.guaranteed, HOLDER.TRADER, n, loss);
        ctx.reason({ kind: 'finance', actor: { type: 'nation', id: nationId(tables, r.guaranteed) }, act: 'guarantee',
          target: { type: 'good', id: tables.goods.rows[g].id }, amount: loss });
      }
    }
    const modes = r.legs.map((_, i) => legModeOf(r, i));
    const weeks = transitWeeks(modes, sailWeeksOf(r, legGraph(tables)), r.sea ? r.sea.steam : false);
    world.trade.lots.push({ route: r.key, nation: n, good: g, src: r.src, dst: r.dst, qty: q,
      arrive: world.week + weeks, unitCost: r.costUnit });
  }
}

/**
 * nextCarry(carry, basis, minFill) -> the route's carry for next week (review P2 fix 1; PROVISIONAL). Pure.
 * Freight short (minFill < 1): what the tightest leg could take, basis x minFill (at least CARRY_MIN).
 * Freight full and the basis was held at the carry: carry x (1 + CARRY_GROW) (try for more). Otherwise null (no limit).
 */
export function nextCarry(carry, basis, minFill) {
  if (minFill < 1) return Math.max(TRADE.CARRY_MIN, basis * minFill);
  if (carry != null && basis >= carry * (1 - 1e-9)) return carry * (1 + TRADE.CARRY_GROW);
  return null;
}

/**
 * spoilHeld(ctx): clearing step 3b, right after stocks.spoil. Goods the traders own in state stocks spoil at the same
 * rate as stores (review P2 fix 3): trade.held[n,s,g] and route.waiting (source state) lose qty x spoilRates[g];
 * stocks.qty, flows.used and flows.spoiled at that cell follow. route.unpaid shrinks in step.
 */
export function spoilHeld(ctx) {
  const { world, tables } = ctx;
  const rates = spoilRates(tables);
  const { nStates: nS, nGoods: nG } = world.dims;
  const { used, spoiled } = world.flows;
  const held = world.trade.held;
  for (let j = 0; j < held.length; j++) {
    const g = j % nG, rate = rates[g];
    if (!(rate > 0) || !(held[j] > 0)) continue;
    const s = Math.floor(j / nG) % nS, n = Math.floor(j / (nG * nS));
    const loss = held[j] * rate;
    takeTraderHeld(world, n, s, g, loss);
    const i = at(world, s, g);
    used[i] += loss; spoiled[i] += loss;
  }
  for (const r of world.trade.routes) {
    const rate = rates[r.good];
    if (!(rate > 0) || !(r.waiting > 0) || isRegionEnd(r.src)) continue;
    const loss = r.waiting * rate;
    r.waiting -= loss;
    if (r.unpaid) r.unpaid *= 1 - rate;
    const i = at(world, r.src, r.good);
    world.stocks.qty[i] -= loss; used[i] += loss; spoiled[i] += loss;
  }
}

/**
 * settle(ctx): clearing step 5b, after production.settle. Per nation: boughtWeek = rolling average of this week's
 * spend (weight SPEND_AVG); trade.cash above max(startCash, BUFFER_WEEKS x boughtWeek) goes to OWNERS[n] (same
 * currency). Never covers losses: a trade sector with no cash stops buying (cashScale) until sales refill it
 * (Phase 3: overdrafts). End of week 0: overseas.initOverseas(world, tables, 52 x week 0 output per good).
 */
export function settle(ctx) {
  const { world, tables } = ctx;
  const trade = world.trade, sp = spent(ctx);
  for (let n = 0; n < world.dims.nNations; n++) {
    trade.boughtWeek[n] += TRADE.SPEND_AVG * (sp[n] - trade.boughtWeek[n]);
    const out = excessCash(trade.cash[n], trade.startCash?.[n] ?? 0, trade.boughtWeek[n]);
    if (out > 0) pay(world, HOLDER.TRADER, n, HOLDER.OWNERS, n, out);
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
