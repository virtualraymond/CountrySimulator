// Services: made and bought in one state in the same week, never stored (markets.md s.1.3, goods.md services).
// Stock market (18 Dec 2026): a carrier's "shelf" is this week's capacity with normal cover 0.2 weeks, so one with spare
// capacity asks under the normal price and one running full asks over it; the clearing is clearing.clearUniform (one price
// per state x service, no ceiling); unsold capacity is lost; the carrier's running cost is the lowest price it may return.
// Contract: core/market/CONTRACTS.md. Owner: package D (services).
//
// Service axis = listServices(tables) (state.js): the `services` table (full tables: haulage, railfreight,
// shipping, lodging, service) or, in the test model, goods rows of kind 'freight'.
// Prices live in world.services (per state x service). Unsold capacity is simply not made: no stock, no spoilage,
// no goods flows (the goods ledger never sees services). Test-model service goods keep their goods cells
// untouched (price = base, stock 0) and are skipped by clearingOrder.

import { fxRate, GOLD } from './trade/tariffs.js';
import { listServices } from './state.js';
import * as clearing from './market/clearing.js';
import * as production from './production.js';
import * as households from './households.js';
import { HOOKS } from './hooks.js';
import * as traders from './trade/traders.js';
import * as investment from './finance/investment.js';
import { CONSTRUCTION, initConstructionBase, pointCost, pointQty, setCpBill } from './finance/construction.js';

export { listServices };

/** Freight services' price floor = carrier running cost, about 0.7 x base (decided); others use SERVICE_FLOOR. */
export const SERVICE_FLOOR = 0.25;
export const FREIGHT_SERVICES = Object.freeze(['haulage', 'railfreight', 'shipping']);
export const FREIGHT_FLOOR = 0.7;

// Pending prices live alongside the paid price. Old saves have no due week.
export function openFreightRates({ world, tables }) {
  const sv = world.services, week = world.week ?? 0;
  if (sv.freightOpenedWeek === week) return;
  sv.lastPrice ??= sv.price.slice();
  sv.pe ??= sv.price.slice();
  sv.base ??= sv.price.slice();
  if (sv.nextFreightPrice && sv.nextFreightPrice.length !== sv.price.length) delete sv.nextFreightPrice;
  const due = sv.freightDueWeek != null && sv.freightDueWeek <= week;
  const list = listServices(tables), width = nServicesOf(world);
  for (let i = 0; i < sv.price.length; i++) {
    const k = i % width;
    if (!FREIGHT_SERVICES.includes(list[k]?.id)) continue;
    sv.lastPrice[i] = sv.price[i];
    const p = due && sv.nextFreightPrice?.[i] > 0 ? sv.nextFreightPrice[i] : sv.price[i];
    const floor = Math.max(clearing.PRICE.FLOOR, floorMult(tables, k, world, Math.floor(i / width))) * sv.base[i];
    sv.pe[i] = sv.price[i] = Math.min(clearing.PRICE.CEIL * sv.base[i], Math.max(floor, p > 0 ? p : sv.base[i]));
  }
  sv.freightOpenedWeek = week;
  if (due) delete sv.freightDueWeek;
}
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
  else if (listServices(tables)[k].id === CONSTRUCTION) sv.base[i] = pointCost(world, tables, s);
  if (listServices(tables)[k].id === CONSTRUCTION) {
    // Raymond, 17 Dec 2026 (later): construction points have no price, as in Victoria 3. Builders pay what a point costs
    // to make (the crew-week plus the bill at today's prices); short points make sites wait, never cost more.
    sv.lastPrice[i] = sv.price[i];
    sv.price[i] = sv.base[i];
    sv.pe[i] = sv.base[i];
    sv.band[i] = 0;
    return;
  }
  const band = book.rationed > 1e-12 && clearing.atCeiling(book.pStar, sv.base[i]) ? 1 : (book.sellTotal > 0 && book.soldTotal <= 0 ? -1 : 0);
  const id = listServices(tables)[k].id, last = sv.lastPrice[i];
  clearing.stepPrice(ctx, sv, i, book.pStar, band, { type: 'service', id }, s, sv.demand[i], sv.supply[i]);
  if (FREIGHT_SERVICES.includes(id)) {
    sv.lastPrice[i] = last;
    sv.pe[i] = book.pStar;
    sv.nextFreightPrice ??= new Float64Array(sv.price.length);
    sv.nextFreightPrice[i] = book.nextFreightPrice ?? book.pStar;
    sv.freightDueWeek = (world.week ?? 0) + 1;
  }
}

/** Freight carriers produce before goods purchases. The quote has no payments or ration events. */
export function bookTransport(ctx, book) {
  const { world, tables } = ctx, sv = world.services, width = nServicesOf(world);
  // Post once before purchases. Service settlement replays the frozen offers.
  const offers = ctx.scratch.carrierOffers = new Array(sv.price.length);
  const list = listServices(tables);
  for (let k = 0; k < width; k++) {
    if (!FREIGHT_SERVICES.includes(list[k]?.id)) continue;
    for (let s = 0; s < world.dims.nStates; s++) {
      book.reset(s, k, true);
      production.postServiceSells(ctx, book, s, k);
      const rows = offers[s * width + k] = [];
      for (let j = 0; j < book.nSell; j++) rows.push(book.sType[j], book.sId[j], book.sQty[j]);
    }
  }
  // Household service posting sets a phase flag. Keep it off the live goods budget.
  const scratch = { ...ctx.scratch, hh: ctx.scratch.hh && { ...ctx.scratch.hh } };
  const preview = { ...ctx, scratch, observe: null, reason: null };
  traders.reserveFreight(ctx, (cell, qty, bid, holder, cls) => {
    const s = Math.floor(cell / width), k = cell % width;
    book.reset(s, k, true);
    replayOffers(book, offers[cell]);
    production.postBuys(preview, book, s, k, true, true);
    households.postServiceBuys(preview, book, s, k);
    book.addBuyAt(holder, 0, qty, bid, cls, -1, -1, -1);
    const base = sv.base[cell];
    clearing.clearUniform(preview, book, { base, floor: sv.price[cell], cap: sv.price[cell],
      cover: clearing.SERVICE_COVER, eta: clearing.ETA });
    return book;
  });
}

function replayOffers(book, rows) {
  for (let i = 0; i < rows.length; i += 3) book.addSellAt(rows[i], rows[i+1], rows[i+2], -1, rows[i+2]);
}

export function clearService(ctx, book, s, k) {
  const { world } = ctx;
  const list = listServices(ctx.tables);
  const i = atS(world, s, k), sv = world.services;
  book.reset(s, k, true);
  const offers = ctx.scratch?.carrierOffers?.[i];
  if (offers) replayOffers(book, offers);
  else production.postServiceSells(ctx, book, s, k);
  production.postBuys(ctx, book, s, k, true);
  households.postServiceBuys(ctx, book, s, k);
  const con = list[k]?.id === CONSTRUCTION;
  const local = book.buyTotal, bookings = ctx.scratch?.bookings;
  const booked = bookings?.demand[i] > 0;
  traders.postFreightBuys(ctx, book, s, k);   // Phase 2: freight for goods waiting on legs that start in s
  if (con) {
    sv.base[i] = pointCost(world, ctx.tables, s); sv.lastPrice[i] = sv.price[i]; sv.price[i] = sv.base[i];
    investment.postSiteServiceBuys(ctx, book, s, sv.base[i]);
    clearing.clearBook(ctx, book);               // no price: every point at its cost, pro rata, then the queue below
    investment.queueSiteService(world, book);   // short sector: sites served in queue order, not pro rata
    clearing.settleBook(ctx, book, sv.price[i]);
  } else {
    // lodging: the Housing law's rent cap caps the clearing price (P4-population); freight: the running cost is the floor
    const base = sv.base[i], rc = list[k]?.id === 'lodging' ? HOOKS.rentCap(world, s) : 0;
    clearing.clearUniform(ctx, book, { base, bookedPrice: FREIGHT_SERVICES.includes(list[k]?.id) ? sv.price[i] : undefined,
      cap: rc > 0 ? rc : Infinity, floor: floorMult(ctx.tables, k, world, s) * base,
      cover: clearing.SERVICE_COVER, eta: clearing.ETA });
    clearing.settleBook(ctx, book, book.pStar); // money only: services never touch stocks or goods flows
  }
  const freight = FREIGHT_SERVICES.includes(list[k]?.id);
  if (freight) {
    if (sv.freightRaw) sv.freightRaw[i] = booked ? local + bookings.demand[i] : book.buyTotal;
    book.buyTotal = book.freightLocalPressure;
    book.rationed = Math.max(book.rationed, book.buyTotal - book.offerAtP);
  }
  recordService(world, book, s, k);
  updateServicePrice(ctx, s, k, null, book);
  if (freight && book.freightSchedule?.buyers && ctx.scratch?.freightSchedules)
    ctx.scratch.freightSchedules[i] = book.freightSchedule;
}

/**
 * clearServices(ctx, book): after all goods (so carting demand from this week's sales is known).
 * For k in service order, for s in state order: clearService (book.reset -> production.postServiceSells ->
 * production.postBuys(.., k, true) -> households.postServiceBuys -> clearing.clearUniform (one price, shortage
 * rationed by law, as for goods) -> clearing.settleBook (money only) -> recordService -> updateServicePrice).
 */
export function clearServices(ctx, book) {
  const nK = nServicesOf(ctx.world), nS = ctx.world.dims.nStates;
  beginServiceRecording(ctx);
  const list = listServices(ctx.tables);
  for (let k = 0; k < nK; k++) {
    if (list[k]?.id === CONSTRUCTION) { clearConstruction(ctx, book, k); continue; }
    for (let s = 0; s < nS; s++) clearService(ctx, book, s, k);
  }
}

export function beginServiceRecording(ctx) {
  const { world } = ctx, scratch = ctx.scratch ??= {}, sv = world.services;
  for (const field of ['freightRaw', 'freightSingle', 'freightJoint']) {
    if (sv[field]?.length !== sv.price.length) sv[field] = new Float64Array(sv.price.length);
    else sv[field].fill(0);
  }
  scratch.freightSchedules = [];
  sv.freightOpportunities = [];
}

export function applyFreightEvidence(ctx) {
  const { world, scratch } = ctx, sv = world.services, nK = nServicesOf(world);
  const schedules = scratch.freightSchedules;
  if (!schedules) return;
  delete scratch.freightSchedules;
  const winners = [];
  const accepted = scratch.bookings?.winners;
  if (accepted) for (let i = 0; i < sv.price.length; i++) {
    if (!accepted[i]) continue;
    const fx = fxRate(world, world.states.nation[Math.floor(i / nK)], GOLD);
    if (!(fx > 0)) continue;
    for (const { quantity, additionalBudget } of accepted[i]) {
      if (quantity > 0) (winners[i] ??= []).push({ qty: quantity,
        limit: sv.price[i] + Math.max(0, additionalBudget) / (quantity * fx) });
    }
  }
  const extras = [];
  for (const gap of scratch.bookings?.gaps ?? []) {
    if (!(gap.additionalBudget > 0)) continue;
    const missing = [];
    for (const [i, qty] of gap.missing) {
      if (i < 0 || i >= sv.price.length || !(qty > 0)) continue;
      missing.push({ cell: i, units: qty });
      if (gap.missing.size !== 1) { sv.freightJoint[i] += qty; continue; }
      const fx = fxRate(world, world.states.nation[Math.floor(i / nK)], GOLD);
      if (fx > 0) (extras[i] ??= []).push({ qty, limit: sv.price[i] + gap.additionalBudget / (qty * fx) });
    }
    if (missing.length === gap.missing.size) sv.freightOpportunities.push({
      cargo: gap.cargo, budget: gap.additionalBudget, missing
    });
  }
  for (let i = 0; i < schedules.length; i++) {
    if (!schedules[i]) continue;
    if (extras[i]) {
      for (const x of extras[i]) sv.freightSingle[i] += x.qty;
      sv.demand[i] += sv.freightSingle[i];
      sv.fill[i] = sv.sold[i] / sv.demand[i];
    }
    sv.nextFreightPrice[i] = clearing.nextFreightRate(schedules[i], extras[i], winners[i]);
  }
}

/**
 * clearConstruction(ctx, book, k): construction points are national, as in Victoria 3 (Raymond, 17 Dec 2026). Every
 * construction sector of a nation sells into one book with every live site in the nation's states, at one price; the
 * points go to the sites in queue order (priority first, then the oldest), each at its full weekly rate, until none are
 * left (investment.queueSiteService). Points have no price (Raymond, 17 Dec 2026, later): they are paid at their cost, the
 * nation's base is the cost of a point where it is made (pointCost of each
 * state, weighted by the points its sectors offer; a plain mean when none offer). Price, base, band, supply, demand and
 * fill are then the same in every state of the nation. States with no nation clear on their own as before.
 */
/**
 * noteCpBill(world, tables, n, ss, offer): what one point cost nation n this week, in parts that add up to the base above:
 * each good it uses (pointQty), weighted as the base is (by the points each state offers, else plainly).
 * construction.cpBillOf(world, n) = { wage: 0, goods: { id: money per point } }; not saved, rebuilt every week (the construction queue's
 * Goods for Construction splits each side's points by it).
 */
function noteCpBill(world, tables, n, ss, offer) {
  const nG = world.dims.nGoods, out = { wage: 0, goods: {} };
  let W = 0;
  for (let j = 0; j < ss.length; j++) W += offer ? offer[j] : 1;
  if (!(W > 0)) return;
  for (let j = 0; j < ss.length; j++) {
    const f = (offer ? offer[j] : 1) / W, s = ss[j];
    for (const m of pointQty(world, tables, s)) out.goods[m.id] = (out.goods[m.id] ?? 0) + f * m.q * world.markets.price[s * nG + m.g];
  }
  setCpBill(world, n, out);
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
    let w = 0, c = 0, plain = 0;
    for (let j = 0; j < ss.length; j++) {
      const cost = pointCost(world, tables, ss[j]);
      plain += cost; w += offer[j]; c += offer[j] * cost;
    }
    const base = w > 0 ? c / w : plain / ss.length;
    investment.postSiteServiceBuys(ctx, book, ss, base);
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
