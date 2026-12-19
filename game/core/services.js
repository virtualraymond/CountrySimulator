// Services: made and bought in one state in the same week, never stored (markets.md s.1.3, goods.md services).
// Stock market (18 Dec 2026): a carrier's "shelf" is this week's capacity with normal cover 0.2 weeks, so one with spare
// capacity asks under the normal price and one running full asks over it; the clearing is clearing.clearUniform (one price
// per state x service, no ceiling); unsold capacity is lost; the carrier's running cost is the lowest price it may return.
// Contract: core/market/CONTRACTS.md. Owner: package D (services).
//
// Service axis = listServices(tables) (state.js): the `services` table (full tables: haulage, railfreight,
// shipping, shoptrade, lodging, service) or, in the test model, goods rows of kind 'freight'.
// Prices live in world.services (per state x service). Unsold capacity is simply not made: no stock, no spoilage,
// no goods flows (the goods ledger never sees services). Test-model service goods keep their goods cells
// untouched (price = base, stock 0) and are skipped by clearingOrder.

import { listServices } from './state.js';
import * as clearing from './market/clearing.js';
import * as production from './production.js';
import * as households from './households.js';
import { HOOKS } from './hooks.js';
import * as traders from './trade/traders.js';
import * as investment from './finance/investment.js';
import { CONSTRUCTION, initConstructionBase, ownCostPerCp, crewWage, fallbackBill } from './finance/construction.js';

export { listServices };

/** Freight services' price floor = carrier running cost, about 0.7 x base (decided); others use SERVICE_FLOOR. */
export const SERVICE_FLOOR = 0.25;
export const FREIGHT_SERVICES = Object.freeze(['haulage', 'railfreight', 'shipping']);
export const FREIGHT_FLOOR = 0.7;
/** Services whose floor is the makers' running cost (freight, and construction points: specs/CONSTRUCTION-SECTOR.md s.2). */
export const RUNNING_COST_SERVICES = Object.freeze([...FREIGHT_SERVICES, CONSTRUCTION]);

/**
 * Domestic service made by one Servants staff-week (PROVISIONAL, tune in build). No building makes it
 * (households hire Servants directly: goods.md D2, buildings.md), so the tables give no per-staff output.
 */
export const SERVANT_OUT_WEEK = 1;
export const SERVANTS_PROF = 'servants';

const maskCache = new WeakMap();
/** isServiceGood(tables) -> Uint8Array(nGoods): 1 for goods rows that are services (test model only). */
export function isServiceGood(tables) {
  let m = maskCache.get(tables);
  if (!m) {
    m = new Uint8Array(tables.goods.rows.length);
    for (const sv of listServices(tables)) if (sv.good >= 0) m[sv.good] = 1;
    maskCache.set(tables, m);
  }
  return m;
}

const idCache = new WeakMap();
/** serviceIndex(tables, id) -> service index or -1 (Map cached per tables object). */
export function serviceIndex(tables, id) {
  let m = idCache.get(tables);
  if (!m) { m = new Map(listServices(tables).map((sv, k) => [sv.id, k])); idCache.set(tables, m); }
  return m.get(id) ?? -1;
}

/**
 * floorMult(tables, k, world?, s?) -> world.services.floor[s,k] when the Phase 2 floors exist (legs.initLegs;
 * freight recomputed at month end from the carriers' running cost, markets s.3.4); else 0.7 for the freight
 * services and SERVICE_FLOOR for the others.
 */
export function floorMult(tables, k, world = null, s = -1) {
  const f = world?.services?.floor;
  if (f && s >= 0) return f[s * nServicesOf(world) + k];
  return RUNNING_COST_SERVICES.includes(listServices(tables)[k].id) ? FREIGHT_FLOOR : SERVICE_FLOOR;
}

/** nServicesOf(world) -> length of the service axis (not in world.dims). */
export const nServicesOf = (world) => world.services.band.length / world.dims.nStates;

/** atS(world, s, k) -> index of (state, service) in the world.services arrays. */
export const atS = (world, s, k) => s * nServicesOf(world) + k;

/**
 * initBases(world, tables): services with a null basePrice (domestic service: "priced from wages") get
 * services.base[s,k] = state wage of one Servants staff-week / SERVANT_OUT_WEEK (households_stub.wageWeek;
 * prof = professions 'servants', or -1 when there is no professions table); price and lastPrice start at
 * base, band 0. Services with a table base are left alone. Called once from the first production stage
 * (world.week === 0); call again after a load that reset the services section (saves RESET_ON_REMAP).
 */
export function initBases(world, tables) {
  const list = listServices(tables);
  const nS = world.dims.nStates, nK = list.length;
  const prof = tables.professions?.index?.get(SERVANTS_PROF) ?? -1;
  const sv = world.services;
  for (let k = 0; k < nK; k++) {
    if (list[k].basePrice != null) continue;
    if (list[k].id === CONSTRUCTION) { initConstructionBase(world, tables); continue; }   // a CP: the crew-week at today's wage + the bill at local base prices
    for (let s = 0; s < nS; s++) {
      const i = s * nK + k;
      const base = households.wageWeek(world, tables, s, prof) / SERVANT_OUT_WEEK;
      sv.base[i] = base;
      if (sv.frozen) continue;       // P8-start: prices from the frozen start tables (createWorld) are kept
      sv.price[i] = base; sv.lastPrice[i] = base; sv.band[i] = 0;
    }
  }
}

/**
 * recordService(world, book, s, k): services.supply = sellTotal, demand = buyTotal, sold = sum of bGot,
 * fill = sold / buyTotal (1 when nothing was ordered). The book must hold (s, k) just after clearUniform.
 */
export function recordService(world, book, s, k) {
  const i = atS(world, s, k), sv = world.services;
  let sold = 0;
  for (let b = 0; b < book.nBuy; b++) sold += book.bGot[b];
  sv.supply[i] = book.offerAtP ?? book.sellTotal;
  (sv.sellOrd ??= new Float64Array(sv.supply.length))[i] = book.normalTotal ?? 0;   // sell orders: capacity offered (needs split by it)
  sv.demand[i] = book.buyTotal;
  sv.sold[i] = sold;
  sv.fill[i] = book.buyTotal > 0 ? sold / book.buyTotal : 1;
}

/**
 * updateServicePrice(ctx, s, k, base0 = null, book = null): lastPrice = price; price = p* (the book's clearing price);
 * pe moves half way to it; band +1 when the book was rationed, else 0 (-1 when nothing sold); one 'price' reason when the band
 * changes (CONTRACTS.md s.6), never every week. Construction points have no price: price = base (the cost of a point).
 */
export function updateServicePrice(ctx, s, k, base0 = null, book = null) {
  const { world, tables } = ctx;
  const i = atS(world, s, k), sv = world.services;
  // Raymond, 17 Dec 2026 (night): builders pay the construction sector its cost. The base of a construction point is
  // what it costs to make today (the crew-week at today's wage + the bill at today's local prices), not the start's.
  // base0: the nation's cost of a point (clearConstruction), in place of the state's own.
  if (base0 != null) sv.base[i] = base0;
  else if (listServices(tables)[k].id === CONSTRUCTION) sv.base[i] = ownCostPerCp(world, tables, s);
  if (listServices(tables)[k].id === CONSTRUCTION) {
    // Raymond, 17 Dec 2026 (later): construction points have no price, as in Victoria 3. Builders pay what a point costs
    // to make (the crew-week plus the bill at today's prices); short points make sites wait, never cost more.
    sv.lastPrice[i] = sv.price[i];
    sv.price[i] = sv.base[i];
    sv.pe[i] = sv.base[i];
    sv.band[i] = 0;
    return;
  }
  const band = book.rationed > 1e-12 ? 1 : (book.sellTotal > 0 && book.soldTotal <= 0 ? -1 : 0);
  clearing.stepPrice(ctx, sv, i, book.pStar, band, { type: 'service', id: listServices(tables)[k].id }, s, sv.demand[i], sv.supply[i]);
}

/** clearService(ctx, book, s, k): one state x service, in the contract order (CONTRACTS.md s.2 step 4). */
export function clearService(ctx, book, s, k) {
  const { world } = ctx;
  const list = listServices(ctx.tables);
  const i = atS(world, s, k), sv = world.services;
  book.reset(s, k, true);
  production.postServiceSells(ctx, book, s, k);
  production.postBuys(ctx, book, s, k, true);
  households.postServiceBuys(ctx, book, s, k);
  const con = list[k]?.id === CONSTRUCTION;
  if (con) investment.postSiteServiceBuys(ctx, book, s, k);   // building sites buy CP
  traders.postFreightBuys(ctx, book, s, k);   // Phase 2: freight for goods waiting on legs that start in s
  if (con) {
    sv.base[i] = ownCostPerCp(world, ctx.tables, s); sv.lastPrice[i] = sv.price[i]; sv.price[i] = sv.base[i];
    clearing.clearBook(ctx, book);               // no price: every point at its cost, pro rata, then the queue below
    investment.queueSiteService(world, book);   // short sector: sites served in queue order, not pro rata
    clearing.settleBook(ctx, book, sv.price[i]);
  } else {
    // lodging: the Housing law's rent cap caps the clearing price (P4-population); freight: the running cost is the floor
    const base = sv.base[i], rc = list[k]?.id === 'lodging' ? HOOKS.rentCap(world, s) : 0;
    clearing.clearUniform(ctx, book, { base, cap: rc > 0 ? rc : Infinity, floor: floorMult(ctx.tables, k, world, s) * base,
      cover: clearing.SERVICE_COVER, eta: clearing.ETA });
    clearing.settleBook(ctx, book, book.pStar); // money only: services never touch stocks or goods flows
  }
  recordService(world, book, s, k);
  updateServicePrice(ctx, s, k, null, book);
}

/**
 * clearServices(ctx, book): after all goods (so carting demand from this week's sales is known).
 * For k in service order, for s in state order: clearService (book.reset -> production.postServiceSells ->
 * production.postBuys(.., k, true) -> households.postServiceBuys -> clearing.clearUniform (one price, shortage
 * rationed by law, as for goods) -> clearing.settleBook (money only) -> recordService -> updateServicePrice).
 */
export function clearServices(ctx, book) {
  const nK = nServicesOf(ctx.world), nS = ctx.world.dims.nStates;
  const list = listServices(ctx.tables);
  for (let k = 0; k < nK; k++) {
    if (list[k]?.id === CONSTRUCTION) { clearConstruction(ctx, book, k); continue; }
    for (let s = 0; s < nS; s++) clearService(ctx, book, s, k);
  }
}

/**
 * clearConstruction(ctx, book, k): construction points are national, as in Victoria 3 (Raymond, 17 Dec 2026). Every
 * construction sector of a nation sells into one book with every live site in the nation's states, at one price; the
 * points go to the sites in queue order (priority first, then the oldest), each at its full weekly rate, until none are
 * left (investment.queueSiteService). Points have no price (Raymond, 17 Dec 2026, later): they are paid at their cost, the
 * nation's base is the cost of a point where it is made (ownCostPerCp of each
 * state, weighted by the points its sectors offer; a plain mean when none offer). Price, base, band, supply, demand and
 * fill are then the same in every state of the nation. States with no nation clear on their own as before.
 */
/**
 * noteCpBill(world, tables, n, ss, offer): what one point cost nation n this week, in parts that add up to the base above:
 * the crew wage and each good of the bill, weighted as the base is (by the points each state offers, else plainly).
 * world.scratchCpBill[n] = { wage, goods: { id: money per point } }; not saved, rebuilt every week (the construction queue's
 * Goods for Construction splits each side's points by it).
 */
function noteCpBill(world, tables, n, ss, offer) {
  const nG = world.dims.nGoods, bill = fallbackBill(tables), out = { wage: 0, goods: {} };
  let W = 0;
  for (let j = 0; j < ss.length; j++) W += offer ? offer[j] : 1;
  if (!(W > 0)) return;
  for (let j = 0; j < ss.length; j++) {
    const f = (offer ? offer[j] : 1) / W, s = ss[j];
    out.wage += f * crewWage(world, tables, s);
    for (const m of bill) out.goods[m.id] = (out.goods[m.id] ?? 0) + f * m.q * world.markets.price[s * nG + m.g];
  }
  (world.scratchCpBill ??= [])[n] = out;
}

export function clearConstruction(ctx, book, k) {
  const { world, tables } = ctx;
  const nS = world.dims.nStates, nat = world.states.nation, sv = world.services;
  const groups = new Map();
  for (let s = 0; s < nS; s++) {
    const n = nat[s];
    if (!(n >= 0)) { clearService(ctx, book, s, k); continue; }
    if (!groups.has(n)) groups.set(n, []);
    groups.get(n).push(s);
  }
  for (const ss of groups.values()) {
    const s0 = ss[0], i0 = atS(world, s0, k);
    book.reset(s0, k, true);
    const offer = new Float64Array(ss.length);
    for (let j = 0; j < ss.length; j++) {
      const n0 = book.nSell;
      production.postServiceSells(ctx, book, ss[j], k);
      for (let e = n0; e < book.nSell; e++) offer[j] += book.sQty[e];
    }
    for (const s of ss) { production.postBuys(ctx, book, s, k, true); households.postServiceBuys(ctx, book, s, k); }
    investment.postSiteServiceBuys(ctx, book, ss, k);
    let w = 0, c = 0, plain = 0;
    for (let j = 0; j < ss.length; j++) {
      const cost = ownCostPerCp(world, tables, ss[j]);
      plain += cost; w += offer[j]; c += offer[j] * cost;
    }
    const base = w > 0 ? c / w : plain / ss.length;
    noteCpBill(world, tables, nat[s0], ss, w > 0 ? offer : null);
    sv.base[i0] = base;   // no price (Raymond, 17 Dec 2026, later): every point this week is paid at the nation's cost
    clearing.clearBook(ctx, book);
    const n = nat[s0], share = world.politics ? world.lawFx?.stateBuild?.[n] : undefined;   // the law's state share of construction
    investment.queueSiteService(world, book, share ?? null);
    clearing.settleBook(ctx, book, base);
    recordService(world, book, s0, k);
    updateServicePrice(ctx, s0, k, base);
    for (let j = 1; j < ss.length; j++) {
      const i = atS(world, ss[j], k);
      for (const a of ['price', 'lastPrice', 'pe', 'base', 'band', 'supply', 'demand', 'sold', 'fill']) if (sv[a]) sv[a][i] = sv[a][i0];
    }
  }
}
