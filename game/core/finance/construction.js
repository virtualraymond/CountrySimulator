// Construction sector helpers (specs/CONSTRUCTION-SECTOR.md). Construction points (CP) are the state service
// 'construction' made by the building 'construction'; a site buys CP each week and does the rest with its own crews
// (the fallback: Hands at the Hands wage plus the 'Timber and brick' bill at local prices). Tables without the service
// (the test models) have no sector: every site works as before.

import { listServices, baseOf } from '../state.js';
import { labourParams } from '../labour/params.js';
import { wageWeek } from '../households.js';

export const CONSTRUCTION = 'construction';
export const BASE_METHOD = 'construction.timber_and_brick';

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
 * timber 2, bricks 3, tools 0.5). [] when the tables have no construction method.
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
 * ownCostPerCp(world, tables, s, price) -> what one CP costs a site's own crews: the crew-week plus the bill at price(g).
 * price defaults to the state's local goods price.
 */
export function ownCostPerCp(world, tables, s, price = null) {
  const nG = world.dims.nGoods;
  let c = crewWage(world, tables, s);
  for (const m of fallbackBill(tables)) c += m.q * (price ? price(m.g) : world.markets.price[s * nG + m.g]);
  return c;
}

/** baseServicePrice(world, tables, s) -> the base price of a CP in s: the crew-week at today's wage + the bill at local base prices. */
export function baseServicePrice(world, tables, s) {
  return ownCostPerCp(world, tables, s, (g) => baseOf(world, tables, s, g));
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
 * initConstructionBase(world, tables): the construction service is priced from wages (its table base is null): per state the
 * base is a crew-week at today's Hands wage plus the timber-and-brick bill at local base prices; a price the start tables did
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
