// Construction sector helpers (specs/CONSTRUCTION-SECTOR.md). Construction points (CP) are the state service
// 'construction' made by the building 'construction'; a site buys CP each week and pays the goods they use (pointCost).
// Tables without the service (the test models) have no sector: every site works as before.

import { listServices, baseOf } from '../state.js';
import { labourParams } from '../labour/params.js';
import { wageWeek } from '../households.js';
import { knows } from '../research/gates.js';
import { recipeOf } from '../production.js';

export const CONSTRUCTION = 'construction';
export const BASE_METHOD = 'construction.timber_and_brick';

// Victoria 3 base 10 + Urbanization 10, then Urban Planning, Modern Sewerage,
// Steel-Frame Buildings and Elevator each unlock another five points per project.
const PROGRESS_TECHS = ['S-AD8', 'S-HE5', 'P-14', 'T-12'];
export function projectRate(world, tables, state) {
  let rate = 20;
  if (tables?.techs && world?.nations?.tech) {
    for (const tech of PROGRESS_TECHS) if (knows(world, tables, world.states.nation[state], tech)) rate += 5;
  }
  return rate;
}

export function siteRate(site) {
  return Math.min(site.rate ?? 20, Math.max(0, site.crewWeeks - site.workDone));
}

const kCache = new WeakMap();
/** serviceOf(tables) -> the index of the construction service, or -1 (test models, tables without it). */
/**
 * Construction sector bids (Raymond, 17 Dec 2026: sites bid what the sector bids). sectorBid[n x nG + g] = the highest bid the
 * nation's construction sector posted for good g this week (its value added per unit, production.postBuys); kept until the
 * sector posts again, so a state cleared before the sector's own state uses last week's. Not saved: rebuilt by the next week.
 */
export function noteSectorBid(world, s, g, bid) {
  const nG = world.dims.nGoods, N = world.dims.nNations * nG;
  const sb = (world.scratchSectorBid ??= { bid: new Float64Array(N), week: new Int32Array(N).fill(-1) });
  const k = world.states.nation[s] * nG + g;
  if (sb.week[k] !== world.week) { sb.week[k] = world.week; sb.bid[k] = bid; } else if (bid > sb.bid[k]) sb.bid[k] = bid;
}

/** sectorBid(world, s, g) -> the nation's construction sector's latest bid for good g (0: none posted yet). */
export function sectorBid(world, s, g) {
  const sb = world.scratchSectorBid;
  return sb ? sb.bid[world.states.nation[s] * world.dims.nGoods + g] || 0 : 0;
}

export function serviceOf(tables) {
  let k = kCache.get(tables);
  if (k === undefined) { k = listServices(tables).findIndex((sv) => sv.id === CONSTRUCTION); kCache.set(tables, k); }
  return k;
}

const billCache = new WeakMap();
/**
 * fallbackBill(tables) -> [{ g, id, q }]: goods per CP that a site's own crews use (the base method's inputs per CP made:
 * timber and cloth at the start). [] when the tables have no construction method.
 */
export function fallbackBill(tables) {
  let b = billCache.get(tables);
  if (b) return b;
  b = [];
  const row = tables.methods?.rows?.[tables.methods?.index?.get(BASE_METHOD)];
  const out = row?.outputs?.find((o) => o.good === CONSTRUCTION)?.qty;
  if (row && out > 0) for (const x of row.inputs ?? []) {
    const g = tables.goods.index.get(x.good);
    if (g !== undefined) b.push({ g, id: x.good, q: x.qty / out });
  }
  billCache.set(tables, b);
  return b;
}

/** crewWage(world, tables, s) -> money per crew-week (CREW x the Hands wage; the generic wage without Hands). */
export function crewWage(world, tables, s) {
  const LP = labourParams(tables);
  return LP.ha < 0 ? wageWeek(world, tables, s, -1) : LP.CREW * wageWeek(world, tables, s, LP.ha);
}

/**
 * pointQty(world, tables, s) -> [{ g, id, q }]: goods one construction point uses in state s, as in Victoria 3 (localization
 * concept_budget_construction_goods_desc: "Goods consumed by Construction Sector Buildings in order to construct new
 * buildings"): the inputs of the state's construction sectors by their own methods per point they make, weighted by their
 * points; the base method's bill where the state has no sector. Cached for the week (methods switch at most weekly).
 */
const qtyCache = new WeakMap();   // world -> { week, n, by: Map(state -> bill) }: kept off the world (not saved, not hashed)
const billCache2 = new WeakMap();  // world -> [nation] -> { wage, goods } (noteCpBill)
/** cpBillOf(world, n) -> what one point cost nation n this week, by good ({ wage: 0, goods: { id: money per point } }), or null. */
export const cpBillOf = (world, n) => billCache2.get(world)?.[n] ?? null;
/** setCpBill(world, n, bill): services.clearConstruction's breakdown of the week's point price. */
export function setCpBill(world, n, bill) { let a = billCache2.get(world); if (!a) billCache2.set(world, a = []); a[n] = bill; }

export function pointQty(world, tables, s) {
  let c = qtyCache.get(world);
  if (c && c.week === world.week && c.n === world.buildings.length) { const v = c.by.get(s); if (v) return v; }
  else {
    qtyCache.set(world, c = { week: world.week, n: world.buildings.length, by: new Map(), sectors: [] });
    // Index membership only. Built levels and recipes are read at first use.
    for (const bd of world.buildings) if (bd.type === CONSTRUCTION) (c.sectors[bd.state] ??= []).push(bd);
  }
  const k = serviceOf(tables), acc = new Map();
  let W = 0;
  if (k >= 0) for (const bd of c.sectors[s] ?? []) {
    if (!(bd.built > 0)) continue;
    const r = recipeOf(tables, bd), o = r.outputs.find((x) => x.item.kind === 'service' && x.item.idx === k);
    if (!(o?.perCap > 0)) continue;
    const w = o.perCap * bd.built;
    W += w;
    for (const x of r.inputs) if (x.item.kind === 'good' && x.perCap > 0) acc.set(x.item.idx, (acc.get(x.item.idx) ?? 0) + w * x.perCap / o.perCap);
  }
  const v = W > 0 ? [...acc].map(([g, q]) => ({ g, id: tables.goods.rows[g].id, q: q / W })) : fallbackBill(tables);
  c.by.set(s, v);
  return v;
}

/**
 * pointCost(world, tables, s, price) -> what one construction point costs in s: its goods (pointQty) at price(g), by default the
 * state's goods price. No wage: the sector is the treasury's and its staff are the government's cost, as in Victoria 3
 * (buildings-construction.md); builders pay the goods their points use.
 */
export function pointCost(world, tables, s, price = null) {
  const nG = world.dims.nGoods;
  let c = 0;
  for (const m of pointQty(world, tables, s)) c += m.q * (price ? price(m.g) : world.markets.price[s * nG + m.g]);
  return c;
}

/** baseServicePrice(world, tables, s) -> the base price of a CP in s: its goods at local base prices. */
export function baseServicePrice(world, tables, s) {
  return pointCost(world, tables, s, (g) => baseOf(world, tables, s, g));
}

/** cpPrice(world, tables, s) -> today's price of a CP in s (the service price); 0 when there is no construction service. */
export function cpPrice(world, tables, s) {
  const k = serviceOf(tables);
  if (k < 0 || !world.services) return 0;
  return world.services.price[s * (world.services.band.length / world.dims.nStates) + k];
}

/**
 * meanCpPrice(world, tables, s) -> the 12-month mean price of a CP in s (world.invest.avgCon, EMA 1/52 a week, created on
 * first use for older saves), else today's.
 */
export function meanCpPrice(world, tables, s) {
  const a = world.invest?.avgCon;
  return a && a[s] > 0 ? a[s] : cpPrice(world, tables, s);
}

/** noteCpPrice(world, tables, rate): invest.avgCon += (price - avgCon) x rate for every state (weekly). */
export function noteCpPrice(world, tables, rate) {
  const inv = world.invest;
  if (!inv || serviceOf(tables) < 0) return;
  const nS = world.dims.nStates;
  if (!inv.avgCon || inv.avgCon.length !== nS) { inv.avgCon = new Float64Array(nS); for (let s = 0; s < nS; s++) inv.avgCon[s] = cpPrice(world, tables, s); }
  for (let s = 0; s < nS; s++) inv.avgCon[s] += (cpPrice(world, tables, s) - inv.avgCon[s]) * rate;
}

/**
 * initConstructionBase(world, tables): the construction service is priced from its goods (its table base is null): per state the
 * base is the goods of a point (pointQty) at local base prices; a price the start tables did
 * not give (still the 1 placeholder) starts at base. Called at the end of createWorld (wages exist) and by services.initBases.
 */
export function initConstructionBase(world, tables) {
  const k = serviceOf(tables);
  const sv = world.services;
  if (k < 0 || !sv || listServices(tables)[k].basePrice != null) return;
  const nK = sv.band.length / world.dims.nStates;
  for (let s = 0; s < world.dims.nStates; s++) {
    const i = s * nK + k, base = baseServicePrice(world, tables, s);
    sv.base[i] = base;
    if (sv.price[i] === 1 && sv.lastPrice[i] === 1) { sv.price[i] = base; sv.lastPrice[i] = base; sv.band[i] = 0; if (sv.pe) sv.pe[i] = base; }
  }
}
