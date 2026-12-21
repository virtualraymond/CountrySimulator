// Investors and construction (Phase 3, package B).
// Contract: core/finance/CONTRACTS.md s.2 (stage 7, clearing 2.iv(c)), s.5. Spec: money.md s.6 (owns the investor
// formulas: expected profit, hurdle, planned capacity), capital.md s.3 (pools, shortages), s.5
// (construction), buildings.md (build time). Test-model form: model4_pipeline.py invest() / supply_growth() / progress().
// Sites are money holders (HOLDER.SITE): the owners' equity and loan draws go in, crews and materials go out, weekly.

import * as banks from './banks.js';
import * as firms from './firms.js';
import { hasTech, GATE } from './centralbank.js';
import { HOLDER, pay } from '../money.js';
import { recipeOf, recipeById, salesShare, RAMP_START, rampMonths, MIN_THROUGHPUT } from '../production.js';
import { mixLock } from '../research/gates.js';
import { partsOf, idOf, legalMixes, stepGroupsOf, stepsOf, stepRow, needsRiver, hasRiver, priceSwitch } from '../pm.js';
import { pathClass, freightCostRows, goodFreight, CLS as BULK_CLS } from '../trade/legs.js';
import { goodShortage } from '../market/shortage.js';
import { buildAudit } from './buildAudit.js';
import { baseOf, listServices, openCap, mothCap } from '../state.js';
import { wageWeek, plotGood, unmetStaple, makeable } from '../households.js';
import { PE_SPEED } from '../market/clearing.js';
import { freePeasants } from '../labour/plots.js';
import { labourParams } from '../labour/params.js';
import { siteFill, donors, payToGroup, profOf, joblessOf, qualifiedWorkers, linesOf } from '../labour/market.js';
import { HOOKS, INCOME } from '../hooks.js';
import { fxRate, payAcross, FX_FEE } from '../trade/tariffs.js';
import { investHosts } from '../politics/rank.js';
import { NLG } from '../politics/consts.js';
import { fx as principleFx, buildMult, blocOfActive } from '../politics/principles.js';
import { buildMultOf } from '../politics/bureaucracy.js';
import { CLS } from '../market/rationing.js';
import * as rail from '../trade/rail.js';
import { makeBook } from './forecast.js';
import { stateFunded, payShortfall, isStateSite } from '../fiscal/statebuild.js';
import { LIMIT } from '../map/land.js';
import { CONSTRUCTION, serviceOf, cpPrice, meanCpPrice, noteCpPrice, sectorBid, pointCost, pointQty, projectRate, siteRate } from './construction.js';
import { DEMAND_GROWTH } from './consts.js';
import { eosMult, eosMarginal } from '../scale.js';

/** Investor constants (money s.6, capital s.3; test-model values; tune in build). */
export const INVEST = Object.freeze({
  EXTRAP: 0.5,              // expected = recent + 0.5 x (recent - older)
  CONF_BASE: 0.7, CONF_K: 0.6, // x (0.7 + 0.6 x conf/100)
  NEW_LINE: 0.7,            // a type new to the state: today's margin (today's wages and prices, output at its best market after freight) x 0.7
  METHOD_LOCK_JITTER: 4,    // owners' lock is 8 weeks give or take this many, per building and switch (nextSwitchWeek)
  METHOD_LOCK_WEEKS: 8,     // method switches (DEPEASANTING s.8): no second switch of a building for 8 weeks (as commands set_method)
  EQUIP_SHARE: 0.5,         // equipment bill of a switch when the methods table lists none: 50% of the building's per-level material bill
  DEMAND_GROWTH,            // demand growth expected over a build (finance/consts.js)
  // Victoria 3 00_ai.txt, production and government construction limits.
  SITE_RATE: 20, SITES_BASE: 1, SITES_PER_CP: 0.05,
  SIZE_K: 0.02, SIZE_STEPS: 5, SIZE_STEP: 0.05, // size = scale x 0.02 x min(5, (return - hurdle) / 0.05)
  MIN_SIZE: 0.5,            // under half a unit (planned) the project waits
  COST_MARKUP: 1.1,         // cost estimate x 1.1
  FILL_FLOOR: 0.2,          // build years / max(0.2, lowest material fill)
  LOW_EMPLOYMENT: 0.8,      // Victoria 3 00_ai.txt PRODUCTION_BUILDING_LOW_EMPLOYMENT_THRESHOLD: no new levels of a type under 80% employed in the state unless it hired last week
  TOPUP_COVER: 10,          // owners top up an overrun when their cash > 10 x the shortfall
  STUCK_WEEKS: 52,          // 12 stalled months -> the bank forecloses on a site with a loan owed (never abandoned)
  PRIORITY_BID: 1.2,        // state priority projects pay 20% more for materials
  RING: 36,                 // months of profit kept per (state, type)
  // Owner decisions of 16 Dec 2026 (rules 1 and 2, reference investment): a type is judged by its return across the
  // nation; growth goes only to states where it can be staffed and its good sells; a new line (a state without the
  // type) is valued at today's wages and prices (DEPEASANTING s.8, 17 Dec 2026; the 'state buys more than it makes' rule is gone).
  SELLS_RUN: 0.75,          // "does not sell" line of the warm-up's seed right-sizing (tools/warmup.js rightSize). No
                            // longer a growth gate: under the reference oversupply rule every building plans run 1, so
                            // the investment audit (16 Dec 2026) replaced the sells gate by the state's own return
});

const clamp = (x, lo, hi) => (x < lo ? lo : x > hi ? hi : x);

// ---------------------------------------------------------------- pure helpers (DONE)

/**
 * expectedProfit(recent12, older24, conf) -> expected profit a year. DONE (money s.6).
 * recent12 / older24: mean monthly profit over the last 12 months and the 24 before.
 * = 12 x (recent + 0.5 x (recent - older)) x (0.7 + 0.6 x conf/100).
 */
export function expectedProfit(recent12, older24, conf) {
  return 12 * (recent12 + INVEST.EXTRAP * (recent12 - older24)) * (INVEST.CONF_BASE + INVEST.CONF_K * clamp(conf, 0, 100) / 100);
}

/** ringMeans(ring36) -> { recent12, older24 }: means of the last 12 and the first 24 of a 36-month ring (oldest first). DONE. */
export function ringMeans(ring36) {
  let r = 0, o = 0;
  const n = ring36.length;
  for (let i = 0; i < n; i++) (i >= n - 12 ? (r += ring36[i]) : (o += ring36[i]));
  return { recent12: r / 12, older24: o / Math.max(1, n - 12) };
}

/**
 * hurdle(loanRate) -> required yearly return = the loan rate itself (DEPEASANTING s.8: no premium for any owner group, abroad
 * included; the interest rate moves on its own with credit and confidence). Extra arguments are ignored (old callers).
 */
export function hurdle(loanRate) {
  return loanRate;
}

// Keep the historical signature for callers. Fill rates no longer define shortages.
// Shortage (18 Dec 2026): every shelf was empty and the order was rationed, i.e. the input arrived short (fill under 99%).
export const shortageSignal = (fill) => Number(fill < 0.99);

/**
 * tiedReturn(exp, cost, hurdle, T) -> exp / (cost x (1 + hurdle x T)): the money is tied up for T years at the hurdle rate
 * (collapse stage 1 B2; T = build years at the pace deliveries allow, replaces the old 50% shortage cut).
 */
export const tiedReturn = (exp, cost, need, T) => exp / (cost * (1 + need * T));

/** buildYears(world, tables, s, row) -> build time in years at the pace the materials (and the goods its points use) are delivered. */
function buildYears(world, tables, s, row) {
  const inv = world.invest, nG = world.dims.nGoods;
  let fill = 1;
  for (const mt of matPerUnit(tables, row)) fill = Math.min(fill, inv.fillLast[s * nG + mt.g]);
  for (const mt of pointQty(world, tables, s)) fill = Math.min(fill, inv.fillLast[s * nG + mt.g]);
  return buildWeeks(crewPerUnit(row), projectRate(world, tables, s)) / 52 / Math.max(INVEST.FILL_FLOOR, fill);
}

export { projectRate, siteRate };
export function buildWeeks(points, rate = INVEST.SITE_RATE) {
  return Math.max(1, Math.ceil(points / rate));
}

// Old saves and the frozen start priced projects in scaled units. Keep the paid
// fraction, historical spending and the order's original bloc discount.
export function repaceSites(world, tables) {
  for (const site of world.sites ?? []) {
    if (site.done || site.abandoned || site.retool || !(site.crewWeeks > 0) || !(site.size > 0)) continue;
    const build = tables?.buildings?.rows[tables.buildings.index.get(site.type)]?.build;
    if (build && site.rate == null) {
      // Only these four building types could carry a construction discount.
      const old = { port: 34.8, wagonyard: 17, railway: 69.7, university: 34.8 }[site.type];
      const levels = site.sizeAll ?? site.size;
      const discount = old ? Math.min(1, site.crewWeeks / (levels * old)) : 1;
      const points = build.crewWeeks * levels * discount;
      site.workDone = points * ((site.workDone ?? 0) / site.crewWeeks);
      site.crewWeeks = points;
      site.cpLast = 0;
    }
    site.rate = projectRate(world, tables, site.state);
    site.weeks = buildWeeks(site.crewWeeks, site.rate);
  }
}

/** projectSize(scale, ret, need) -> capacity units: scale x 0.02 x min(5, (ret - need) / 0.05); 0 when ret <= need. DONE. */
export function projectSize(scale, ret, need) {
  if (!(ret > need)) return 0;
  return scale * INVEST.SIZE_K * Math.min(INVEST.SIZE_STEPS, (ret - need) / INVEST.SIZE_STEP);
}

/**
 * shrinkToCash(size, money, budget) -> { size, equity: money }: built smaller in proportion when owners' budget < the money it
 * needs (plan passes it only when no bank has room for the shortfall);
 * size 0 when it falls under MIN_SIZE (the project waits). DONE (capital s.3.4).
 */
export function shrinkToCash(size, equity, budget, min = INVEST.MIN_SIZE) {
  if (equity <= budget) return { size, equity };
  const s = equity > 0 ? size * budget / equity : 0;
  return s < min ? { size: 0, equity: 0 } : { size: s, equity: budget };
}

/**
 * minSizeOf(c) -> the smallest project of candidate c: 1 whole level on the full tables (V3WAY s.5: a site is exactly one
 * level, all-or-nothing; c.whole), MIN_SIZE for the test model and P10 rail legs (which keep fractional sizes).
 */
export const minSizeOf = (c) => (c?.whole ? 1 : INVEST.MIN_SIZE);

// ---------------------------------------------------------------- stage functions

/**
 * Package B choices beyond the contract text (all PROVISIONAL, tune in build; listed in the package report):
 * - CREW_UNITS: a crew-week is 20 staff units of Hands at the Hands wage (buildings.md C31; contractors' +15% not
 *   charged in Phase 3). Test model (no professions): one worker-week at the state's wageWeek.
 * - Build time uses the per-unit crew-weeks (buildings.md quotes months per level); a bigger project puts more
 *   crews on site, not more months.
 * - NEW_LINE_POP / NEW_LINE_MIN: minimum new-line scale = max(5 units, 3% of the state's population) (test model
 *   0.03 x N[s]; its railway / 4 is not copied). A (state, type) with under 5 units of capacity is valued as a new line.
 * - Profit rings start filled with today's per-unit margin (no warm-up years in the game).
 * - Extra world.invest fields: avgPrice (12-month mean price, EMA 1/52 a week), fillAcc / fillLast (last month's
 *   mean fill), priceLast (last month-end price), supplyAcc / supplyMonth (nation x good: output + net imports a
 *   month, EMA 1/6, for the start limit), natProfit (this month's nation profit), capRing helper none.
 * - Site extra fields: credit (undrawn loan line), gotWeek (this week's receipts), abandoned.
 */
const CREW_UNITS = 20;
const HANDS_ID = 'hands';
const NEW_LINE_POP = 0.03;
const NEW_LINE_MIN = 5;
const AVG_PRICE_WEEK = 1 / 52;
const SUPPLY_EMA = 1 / 6;
const TOPUP_MARGIN = 1.05;   // test model: remaining bill x 1.05 against cash + credit
const DONE_SHARE = 0.99;
const EPS = 1e-9;

const typeRows = (tables) => tables.buildings?.rows ?? [];
const isTestModel = (row) => typeof row.output === 'string';

// ---------------------------------------------------------------- level limit (buildings.md "Limit:"; audit B3)

/**
 * Building type -> its level limit (core/map/land.js, design/buildings-construction.md "Arable land, as in V3"): farms,
 * plantations, vineyards and livestock share the state's one arable pool, each crop only where the state's crops list
 * has it; timber and fish have their own caps; rubber and mines use deposits. A type with no entry is unlimited.
 * Ports and shipyards need a harbour (grade > 0), then have no level limit.
 */
export { LIMIT };

/**
 * levelLimit(tables, bd, buildings?) -> the most levels a building of bd.type in bd.state may have (Infinity when
 * unlimited; test-model rows, capacity in jobs, are unlimited). With the world's buildings given, a shared slot
 * (arable, subtropical) is net of the other buildings of the state that use it (bd itself excluded). (Was
 * tools/warmup.js limitOf; the warm-up re-exports it under that name.)
 */
export function levelLimit(tables, bd, buildings = null) {
  const tr = tables.buildings?.rows?.[tables.buildings.index?.get(bd.type)];
  if (tr && isTestModel(tr)) return Infinity;
  const row = tables.states.rows[bd.state];
  if (bd.type === 'port' || bd.type === 'shipyard') return (row.harbour ?? 0) > 0 ? Infinity : 0;   // a coast, not a cap
  const l = LIMIT[bd.type];
  if (!l) return Infinity;
  if (l[0] === 'none') return Infinity;
  if (l[2] && !(row.crops ?? []).includes(l[2])) return 0;   // the state's climate does not grow this crop
  let lim = l[0] === 'slot' ? row.slots?.[l[1]] ?? 0 : (row.deposits ?? []).find((d) => d.good === l[1])?.known ?? 0;
  if (buildings && l[0] === 'slot') {
    for (const o of buildings) if (o !== bd && o.state === bd.state && !o.plot && LIMIT[o.type]?.[1] === l[1] && LIMIT[o.type]?.[0] === 'slot') lim -= o.capacity;
  }
  return Math.max(0, lim);
}

/** limitKey(type): what a type's level limit counts: a shared slot ('slot:arable') or the type itself. */
const limitKey = (type) => (LIMIT[type]?.[0] === 'slot' ? `slot:${LIMIT[type][1]}` : `type:${type}`);

/**
 * limitRoom(ctx, s, type, used) -> levels a new project of `type` may add in state s under its level limit (audit B3):
 * levelLimit(type, s) - Σ capacity of the state's buildings counted by the same limit (mothballed levels in: they are
 * built) - Σ size of its live sites counted by it; Infinity when unlimited. used: limitUse(ctx) (per call cache).
 */
export function limitRoom(ctx, s, type, used) {
  const lim = levelLimit(ctx.tables, { type, state: s });
  if (lim === Infinity) return Infinity;
  if (lim === 0) return 0;
  const key = limitKey(type);
  if (used) return Math.max(0, lim - (used.get(`${s}|${key}`) ?? 0));
  // A single order needs one state's shared slot, not a map of every slot.
  let taken = 0;
  for (const b of ctx.world.buildings) if (b.state === s && !b.plot && !b.closed && b.capacity > 0 && limitKey(b.type) === key) taken += b.capacity;
  for (const site of ctx.world.sites ?? []) if (site.state === s && isLive(site) && !site.retool && limitKey(site.type) === key) taken += site.size;
  return Math.max(0, lim - taken);
}

/**
 * queuedLevels(ctx, s, type) -> levels the waiting state construction queue (world.fiscal.queue) holds in state s under the
 * same level limit as `type` (rail items excluded: no limit). They are not built yet, so limitRoom leaves them out; the
 * player's Build order and the Construction screen subtract them so the queue can never hold more than the room.
 */
export function queuedLevels(ctx, s, type) {
  const k = limitKey(type);
  let n = 0;
  for (const q of ctx.world.fiscal?.queue ?? []) if (q.state === s && !(q.leg >= 0) && limitKey(q.type) === k) n += q.size;
  return n;
}

/** limitUse(ctx) -> Map('s|limitKey' -> capacity of open buildings (not plots, not closed) + live sites' size). */
export function limitUse(ctx) {
  return countLimits(ctx.world.buildings, ctx.world.sites ?? []);
}

function countLimits(buildings, sites) {
  const used = new Map();
  const add = (s, type, x) => { const k = `${s}|${limitKey(type)}`; used.set(k, (used.get(k) ?? 0) + x); };
  for (const b of buildings) if (!b.plot && !b.closed && b.capacity > 0) add(b.state, b.type, b.capacity);
  for (const site of sites) if (isLive(site) && !site.retool) add(site.state, site.type, site.size);   // a retool adds no level
  return used;
}

/** crewPerUnit(row): crew-weeks per unit of capacity (full tables build.crewWeeks; test model buildLabourWeeks). */
export function crewPerUnit(row) {
  return isTestModel(row) ? (row.buildLabourWeeks ?? 0) : (row.build?.crewWeeks ?? 0);
}

/**
 * projectCost(ctx, type, s, size) -> cost of a project of `size` units of `type` in state s (P5-budget works sites):
 * the owners' cost per unit of candidates() = (crews x crew wage + materials at the 12-month mean price ÷
 * max(0.2, last fill)) x 1.1, times size.
 */
export function projectCost(ctx, type, s, size) {
  const { world, tables } = ctx, inv = world.invest, nG = world.dims.nGoods;
  const row = typeRows(tables)[tables.buildings.index.get(type)];
  let cost = crewPerUnit(row) * cpCost(world, tables, s);
  for (const mt of matPerUnit(tables, row)) {
    const i = s * nG + mt.g;
    const price = inv?.avgPrice?.[i] ?? world.markets.pe[i];
    cost += mt.q * price;
  }
  return cost * INVEST.COST_MARKUP * size * buildMult(world, type, s);   // x Trade League principles (a port, wagon yard, railway or university for less)
}

/** matPerUnit(tables, row) -> [{ g, id, q }] materials per unit of capacity (goods only, table order). */
const matCache = new WeakMap();
export function matPerUnit(tables, row) {
  let byRow = matCache.get(tables);
  if (!byRow) { byRow = new Map(); matCache.set(tables, byRow); }
  let out = byRow.get(row.id);
  if (out) return out;
  const list = isTestModel(row)
    ? (row.buildIron > 0 ? [{ good: 'iron', qty: row.buildIron }] : [])
    : (row.build?.materials ?? []);
  out = [];
  for (const m of list) {
    const g = tables.goods.index.get(m.good);
    if (g !== undefined && m.qty > 0) out.push({ g, id: m.good, q: m.qty });
  }
  byRow.set(row.id, out);
  return out;
}

/**
 * crewWage(world, tables, s): money per crew-week in state s = CREW x the Hands wage (P4-labour s.4.5: CREW 20 full
 * tables, 1 in the test model; no Hands profession: the generic wage).
 */
function crewWage(world, tables, s) {
  const LP = labourParams(tables);
  return LP.ha < 0 ? wageWeek(world, tables, s, -1) : LP.CREW * wageWeek(world, tables, s, LP.ha);
}

/**
 * cpCost(world, tables, s) -> money per construction point (CP, = a crew-week of work) that owners count in a project's
 * cost: the 12-month mean construction price, which is the goods a point uses (construction.pointCost; the sector's staff are
 * the treasury's, buildings-construction.md); before any price, those goods at the 12-month mean prices / fill. Tables
 * without the service (test models): the crew-week alone, the materials are in the bill.
 */
export function cpCost(world, tables, s) {
  if (serviceOf(tables) < 0) return crewWage(world, tables, s);
  const p = meanCpPrice(world, tables, s);
  if (p > 0) return p;
  const inv = world.invest, nG = world.dims.nGoods;
  return pointCost(world, tables, s, (g) => (inv?.avgPrice?.[s * nG + g] ?? world.markets.pe[s * nG + g]) / Math.max(INVEST.FILL_FLOOR, inv?.fillLast?.[s * nG + g] ?? 1));
}

// One eligibility check for the planner and its audit.
function buildHold(world, tables, n, s, row) {
  if (row.public || row.id === CONSTRUCTION) return 'government_only';
  if (isTestModel(row)) {
    if (row.fromYear != null && world.startYear + Math.floor(world.week / 52) < row.fromYear) return 'year';
    if (row.restricted && !(tables.states.rows[s].allowed ?? []).includes(row.id)) return 'restricted';
    return crewPerUnit(row) > 0 || matPerUnit(tables, row).length > 0 ? null : 'no_build_cost';
  }
  if (!row.build) return 'not_buildable';
  for (const t of row.unlockTechs ?? []) if (!hasTech(world, tables, n, t)) return 'locked:' + t;
  return null;
}

// Include alternative methods only to explain absent makers. Never score a recipe the level won't run.
const possibleGoods = new WeakMap();
function makerGoods(tables, type) {
  let cache = possibleGoods.get(tables);
  if (!cache) possibleGoods.set(tables, cache = new Map());
  if (!cache.has(type)) {
    const recipes = [recipeOfType(tables, type), ...methodsOf(tables, type).map(a => a.recipe)];
    const goods = new Set();
    for (const r of recipes) for (const o of r?.outputs ?? []) if (o.item.kind === 'good' && o.perCap > 0) goods.add(o.item.idx);
    cache.set(type, goods);
  }
  return cache.get(type);
}

const yieldOf = (tables, s) => { const r = tables.states.rows[s]; return r.farmYield ?? r.fertility ?? 1; };

/** itemPrice(world, tables, s, item) -> expected local price (pe) of a recipe item (good or service): every decision reads it, 18 Dec 2026. */
function itemPrice(world, tables, s, item) {
  if (item.kind === 'good') return world.markets.pe[s * world.dims.nGoods + item.idx];
  const nK = listServices(tables).length;
  return world.services?.pe?.[s * nK + item.idx] ?? 1;
}

const pathsCache = new WeakMap();
/** freight paths per bulk class, once per week (edge prices fixed on first use). */
function pathsFor(world, tables, cls, batch = null) {
  let c = pathsCache.get(world);
  if (!c || c.week !== world.week) { c = { week: world.week, paths: [] }; pathsCache.set(world, c); }
  // Only combine freshly priced classes within one read. A class already
  // priced earlier this week must keep its original edge snapshot.
  if (c.paths[cls]) return c.paths[cls];
  const key = pathClass(cls);
  const rows = batch?.[key] ?? freightCostRows(world, tables, cls, 8);
  if (batch) batch[key] = rows;
  return (c.paths[cls] = rows);
}

/**
 * bestItemPrice(world, tables, s, item) -> the price a unit of output made in s fetches at its best market after
 * freight (DEPEASANTING s.8): max over the states m reachable by legs of (price_m - bulk x freight(s -> m)) in the
 * currency of s (cheapestPaths: cost per unit of bulk in the destination's currency). Goods only and only with a leg
 * graph (world.legs); services, local goods and test maps without legs: the local price. Tariffs are not netted.
 */
function bestItemPrice(world, tables, s, item, scan) {
  const local = itemPrice(world, tables, s, item);
  if (item.kind !== 'good' || !world.legs || !tables.goods) return local;
  const gf = goodFreight(tables), g = item.idx;
  if (gf.cls[g] > BULK_CLS.FINE) return local;
  const { nStates: nS, nGoods: nG } = world.dims, key = s * nG + g;
  const known = scan?.prices.get(key);
  if (known !== undefined) return known;
  const costs = pathsFor(world, tables, gf.cls[g])(s);
  const par = world.nations.par, nat = world.states.nation, ps = par ? par[nat[s]] : 1;
  let best = local;
  const { pe, localWanted, buyLocal, demand } = world.markets;
  const wanted = localWanted ?? buyLocal ?? demand, bulk = gf.bulk[g];
  const buyers = scan && (scan.buyers[g] ??= orderingStates(wanted, g, nS, nG));
  const count = buyers ? buyers.length : nS;
  for (let j = 0; j < count; j++) {
    const m = buyers ? buyers[j] : j;
    if (m === s || (!buyers && !(wanted[m * nG + g] > 0))) continue;
    const c = costs[m];
    if (!(c < Infinity)) continue;
    const net = (pe[m * nG + g] - bulk * c) * (par ? par[nat[m]] / ps : 1);
    if (net > best) best = net;
  }
  scan?.prices.set(key, best);
  return best;
}

function orderingStates(orders, g, nS, nG) {
  const states = [];
  for (let s = 0; s < nS; s++) if (orders[s * nG + g] > 0) states.push(s);
  return states;
}

/**
 * heldReturn(ctx, b, price) -> { ret, need } for the sale of a bank-held building (firms.sellHeld, registered below: firms cannot import
 * this file). ret = its yearly margin over the price: 52 x marginWeek (today's prices and the wages of its own state) x its open capacity
 * / price; need = the investors' hurdle, the loan rate (hurdle(cheapestRate)), as candidates() uses.
 */
export function heldReturn(ctx, b, price, frac = 1) {
  const { world, tables } = ctx, bd = world.buildings[b], n = world.states.nation[bd.state];
  const r = recipeOf(tables, bd);
  const year = r ? 52 * marginWeek(world, tables, bd.state, r, itemPrice, itemPrice, eosMult(world, tables, bd)) * openCap(bd) * frac : 0;   // frac: the held share's part of the building (Raymond, 18 Dec 2026)
  return { ret: price > 0 ? year / price : 0, need: hurdle(cheapestRate(ctx, n)) };
}
firms.setHeldReturn(heldReturn);

/** mainOut(recipe) -> first output (good or service) or null. */
const mainOut = (r) => r.outputs[0] ?? null;

/** outPerUnit(world, tables, s, recipe, o) -> weekly output of item o per unit of capacity at full run in s. */
export function outPerUnit(world, tables, s, r, o) {
  let q = o.perCap;
  if (o.item.kind === 'good') q *= world.mods?.output?.[s * world.dims.nGoods + o.item.idx] ?? 1;
  if (r.yieldApplies) q *= yieldOf(tables, s);
  return q;
}

/** marginWeek(world, tables, s, recipe) -> profit per unit of capacity per week at today's prices and wages. */
function marginWeek(world, tables, s, r, outPrice = itemPrice, inPrice = itemPrice, k = 1) {   // k: throughput (economy of scale, scale.js) on goods, not staff
  let m = 0;
  for (const o of r.outputs) m += k * outPerUnit(world, tables, s, r, o) * outPrice(world, tables, s, o.item);
  for (const x of r.inputs) m -= k * x.perCap * inPrice(world, tables, s, x.item);
  for (const x of r.runGoods) m -= k * x.perCap * inPrice(world, tables, s, x.item);
  for (const x of r.staff) m -= x.perCap * wageWeek(world, tables, s, x.prof);
  return m;
}

/** revenueWeek(world, tables, s, recipe) -> revenue per unit of capacity per week: its outputs at today's prices (the first term of marginWeek). */
function revenueWeek(world, tables, s, r, outPrice = itemPrice, k = 1) {
  let v = 0;
  for (const o of r.outputs) v += k * outPerUnit(world, tables, s, r, o) * outPrice(world, tables, s, o.item);
  return v;
}

export const recipeOfType = (tables, id) => recipeOf(tables, { type: id });

/**
 * levelRecipe(world, tables, type, s, live) -> the recipe a new level of `type` in state s will run: the method of the state's
 * live building of the type (new levels join it, firms.addLevels), else the method a new building opens on (openingMethod).
 * Owners value a level, and the forecast counts it, by what it will make, not by the type's first method (Raymond, 18 Dec 2026).
 * live: the live building's index when the caller knows it (-1: none); omitted, it is looked up.
 * open: an openMixes memo (many asks while techs, laws and principles stay put); same answer without it.
 */
export function levelRecipe(world, tables, type, s, live, open = null) {
  const b = live ?? firms.liveRecord(world, type, s);
  if (b >= 0) return recipeOf(tables, world.buildings[b]);
  const m = openingMethod(world, tables, world.states.nation[s], type, s, open);
  return (m != null && recipeById(tables, m)) || recipeOfType(tables, type);
}

/** siteRecipe(world, tables, site) -> the recipe a construction site's levels will run (levelRecipe; the building it joins first). */
export const siteRecipe = (world, tables, site) => levelRecipe(world, tables, site.type, site.state, firms.liveRecord(world, site.type, site.state, site.bOpen));

/**
 * recipeMemo(world, tables) -> { level(type, s, pref), site(site) }: levelRecipe and siteRecipe for many asks while the world
 * does not change (speed, 19 Dec 2026): the live buildings are found in one pass and each answer is worked out once per live
 * building, or per type x state when a new building would open. Same answers as levelRecipe / siteRecipe.
 */
export function recipeMemo(world, tables, live = firms.liveIndex(world), open = openMixes(world, tables)) {
  const memo = new Map();
  const level = (type, s, pref = null) => {
    const b = live(type, s, pref), k = b >= 0 ? b : type + '|' + s;
    if (!memo.has(k)) memo.set(k, levelRecipe(world, tables, type, s, b, open));
    return memo.get(k);
  };
  return { level, site: (site) => level(site.type, site.state, site.bOpen) };
}

// Victoria 3 common/goods and 00_ai production building weights. A staff
// unit is 1,000 employees and our 0.035 buys one V3 pound of base output.
const INDUSTRIAL = new Set('clippers steamers silk sulphur coal iron copper rubber oil steel glass fertilizer tools explosives'.split(' '));
const V3_MONEY = 0.035;

export function privatePriority(profit, employees, points, output, price, industry, relief, worsens) {
  const earnings = 7500 * profit / (52 * V3_MONEY * Math.max(1, employees));
  const shortage = (relief ? 5 : 1) * (worsens ? 0.01 : 1);
  const divisor = 1 + 0.001 * points;
  const score = Math.max(0, 1000 + earnings + output + price + industry) * shortage / divisor;
  return { score, earnings, output, price, industry, shortage, divisor };
}

function productionPriority(ctx, book, s, row, r, v) {
  const { world, tables } = ctx, m = world.markets;
  const employees = 1000 * r.staff.reduce((sum, x) => sum + x.perCap, 0);
  let output = 0, price = 0, industry = 0, relief = false, worsens = false;
  const flows = new Map();
  const run = v.kE * v.run;
  for (const x of r.outputs) if (x.item.kind === 'good')
    flows.set(x.item.idx, (flows.get(x.item.idx) ?? 0) + run * outPerUnit(world, tables, s, r, x));
  for (const x of [...r.inputs, ...r.runGoods]) if (x.item.kind === 'good')
    flows.set(x.item.idx, (flows.get(x.item.idx) ?? 0) - run * x.perCap);
  for (const [g, qty] of flows) {
    const i = s * book.nG + g;
    const gap = (m.useWait?.[i] ?? 0) - (book.localQueue.get(i) ?? 0);
    if (m.band?.[i] === 1 && gap > EPS) {
      if (qty > EPS) relief = true;
      if (qty < -EPS) worsens = true;
    }
    if (!(qty > 0)) continue;
    const good = tables.goods.rows[g], base = baseOf(world, tables, s, g);
    const value = qty * (good.basePrice ?? base) / V3_MONEY;
    output += 0.25 * 1.25 * value;
    const ratio = base > 0 ? m.pe[i] * book.factor(g) / base : 1;
    price += value * (ratio > 1.25 ? 0.25 : ratio < 0.75 ? -0.5 : 0);
    const mult = INDUSTRIAL.has(good.id) ? 4 : good.category === 'military' ? 1.5 : 0;
    if (!mult || !(book.industry[g] + book.qb[g] > EPS)) continue;
    const deficit = book.use[g] + book.qb[g] - (book.sell[g] - book.imp[g] + book.qs[g]);
    if (deficit >= -EPS) industry += value * mult * (deficit > EPS ? 0.5 : 0.25);
  }
  return privatePriority(v.exp, employees, crewPerUnit(row), output, price, industry, relief, worsens);
}

/** itemKey(item, nG): goods index, or nG + service index. */
const itemKey = (item, nG) => (item.kind === 'good' ? item.idx : nG + item.idx);

const isLive = (site) => !site.done && !site.abandoned;
const confOf = (world, n) => world.banks?.conf?.[n] ?? 60;

function scratchOf(ctx) {
  if (!ctx.scratch) ctx.scratch = {};
  return ctx.scratch;
}

/** loanById(ctx, id) -> the credit.loans record (scratch map, rebuilt when the book changed). */
function loanById(ctx, id) {
  if (id == null || id < 0) return null;
  const loans = ctx.world.credit?.loans;
  if (!loans) return null;
  const sc = scratchOf(ctx);
  let map = sc.invLoans;
  if (!map || sc.invLoansN !== loans.length || !map.has(id)) {
    map = new Map();
    for (let i = 0; i < loans.length; i++) map.set(loans[i].id, i);
    sc.invLoans = map; sc.invLoansN = loans.length;
  }
  const i = map.get(id);
  return i === undefined ? null : loans[i];
}

/** draw(ctx, i, amount) -> amount drawn on site i's credit line (LEND at the lending bank; deposits created). Exported for
 * banks.service: interest during construction is drawn on the line when the site's cash is short. */
export function draw(ctx, i, amount) {
  const site = ctx.world.sites[i];
  const want = Math.min(amount, site.credit);
  if (!(want > EPS)) return 0;
  const loan = loanById(ctx, site.loanId);
  if (!loan) return 0;
  const got = banks.bankOp(ctx, loan.bank, banks.OP.LEND, HOLDER.SITE, i, want, loan) || 0;
  site.credit -= got;
  return got;
}

/** init(world, tables): world.invest (contract s.6), world.sites = []. Called by banks.initFinance. */
export function init(world, tables) {
  const { nStates: nS, nNations: nN, nGoods: nG } = world.dims;
  const rows = typeRows(tables), nT = rows.length;
  const price = world.markets.price;
  const inv = {
    profitCell: new Float64Array(nS * nT),
    profitRing: new Float64Array(nS * nT * INVEST.RING),
    pipeline: new Float64Array(nS * nG),
    coming: new Float64Array(nS * nG),
    owed: new Float64Array(nN * nG),
    held: Array(nN).fill(null),
    unfunded: new Float64Array(nN),             // DEPEASANTING s.8: projects that beat the rate but found no money this month, per nation
    unfundedCost: new Float64Array(nN),         // their total cost
    avgPrice: Float64Array.from(price),
    fillAcc: new Float64Array(nS * nG),
    fillLast: new Float64Array(nS * nG).fill(1),
    priceLast: Float64Array.from(price),
    supplyAcc: new Float64Array(nN * nG),
    supplyMonth: new Float64Array(nN * nG),
    natProfit: new Float64Array(nN),
    weeks: 0,                                   // weeks accumulated in this month's cells
  };
  ensureTrade(world, tables, inv);
  // Start rings: today's per-unit margin a month for every (state, type) present (one with only mothballed levels
  // too: its ring waits, out of K, until a level reopens); supply from the open levels, the ones that can run.
  // capLast: open capacity per (state, type) at the last month end (audit B2: a cell whose open capacity rises from 0
  // gets a ring, see recordProfits).
  const live = firms.liveIndex(world);
  const cap = new Float64Array(nS * nT), open = new Float64Array(nS * nT);
  for (const b of world.buildings) {
    if (b.closed) continue;
    const t = tables.buildings?.index?.get(b.type);
    if (t !== undefined) { cap[b.state * nT + t] += b.capacity; open[b.state * nT + t] += openCap(b); }
  }
  for (let s = 0; s < nS; s++) {
    const n = world.states.nation[s];
    for (let t = 0; t < nT; t++) {
      if (!(cap[s * nT + t] > 0)) continue;
      const r = levelRecipe(world, tables, rows[t].id, s, live(rows[t].id, s));
      const m = marginWeek(world, tables, s, r) * 52 / 12;
      inv.profitRing.fill(m, (s * nT + t) * INVEST.RING, (s * nT + t + 1) * INVEST.RING);
      if (!(open[s * nT + t] > 0)) continue;
      for (const o of r.outputs) {
        if (o.item.kind !== 'good') continue;
        inv.supplyMonth[n * nG + o.item.idx] += open[s * nT + t] * outPerUnit(world, tables, s, r, o) * 52 / 12;
      }
    }
  }
  inv.capLast = open;
  world.invest = inv;
  world.sites = [];
  loadStartSites(world, tables);
}

/** Site fields a startSites row does not carry in rec: its place in the world (id, state, nation, owner, type) and its
 * bank loan (a start site has none; its loan, if any, was settled into its owner's cash by the freeze). */
export const SITE_OWN_FIELDS = Object.freeze(['id', 'type', 'state', 'nation', 'owner', 'loanId', 'credit', 'done', 'abandoned', 'retool']);

/** loadStartSites(world, tables): the frozen start's construction sites under way (startSites, tools/start-settle.mjs), in
 * their queue order, as the run left them (banks.initFinance loads them first, so the start deposits count their cash). */
export function loadStartSites(world, tables) {
  const rows = tables.startSites?.rows;
  if (!rows?.length) return;
  const bIdx = new Map(world.buildings.map((b, i) => [b.id, i]));
  for (const r of rows) {
    const s = tables.states.index.get(r.state), n = tables.nations.index.get(r.owner);
    if (s === undefined || n === undefined) throw new Error(`startSites "${r.id}": unknown state or owner`);
    const site = { ...structuredClone(r.rec), id: world.sites.length, type: r.type, state: s, nation: world.states.nation[s], owner: n,
      loanId: -1, credit: 0, done: false, abandoned: false };
    if (r.retool) {
      const b = bIdx.get(r.retool.building);
      if (b === undefined) throw new Error(`startSites "${r.id}": unknown building ${r.retool.building}`);
      site.retool = { b, method: r.retool.method };
    }
    world.sites.push(site);
  }
  repaceSites(world, tables);
}

/**
 * ensureTrade(world, tables, inv): the state's own buying and making per state x item (goods, then services) for the
 * new-line rule (owner rule 2 of 16 Dec 2026): buyAcc / makeAcc this month, buyLast / makeLast last month (created
 * lazily for older saves; "last month" is then empty, so no new line opens until a month has been recorded).
 */
function ensureTrade(world, tables, inv) {
  const nI = world.dims.nStates * (world.dims.nGoods + listServices(tables).length);
  if (inv.buyAcc?.length === nI) return;
  inv.buyAcc = new Float64Array(nI); inv.makeAcc = new Float64Array(nI);
  inv.buyLast = new Float64Array(nI); inv.makeLast = new Float64Array(nI);
}

/**
 * noteTrade(ctx, inv): this week's buying and making of each state, into buyAcc / makeAcc. Goods: buy =
 * markets.buyLocal (orders of the state's own buyers, not traders shipping out), make = flows.made less the family
 * plots' output (subsistence, never on the market; owner rule 3). Services: buy = services.demand, make = supply.
 * Owner Q6 (16 Dec 2026): the households' unmet staple need counts as orders for a staple good nobody in the state
 * could order (households.unmetStaple), so a first line of a missing staple can open.
 */
function noteTrade(ctx, inv) {
  const { world, tables } = ctx;
  const { nStates: nS, nGoods: nG } = world.dims, nK = listServices(tables).length, nI = nG + nK;
  ensureTrade(world, tables, inv);
  const m = world.markets, f = world.flows, sv = world.services;
  for (let s = 0; s < nS; s++) {
    for (let g = 0; g < nG; g++) {
      const i = s * nG + g;
      inv.buyAcc[s * nI + g] += m.localWanted?.[i] ?? m.buyLocal?.[i] ?? m.demand[i];
      inv.makeAcc[s * nI + g] += f.made[i];
    }
    for (let k = 0; k < nK; k++) {
      inv.buyAcc[s * nI + nG + k] += sv?.demand?.[s * nK + k] ?? 0;
      inv.makeAcc[s * nI + nG + k] += sv?.supply?.[s * nK + k] ?? 0;
    }
  }
  const um = unmetStaple(ctx);
  if (um) for (let s = 0; s < nS; s++) for (let g = 0; g < nG; g++) inv.buyAcc[s * nI + g] += um[s * nG + g];
  // a plot sells all it makes on the market (economy-arc.md): only what its families eat off it is no supply
  for (const bd of world.buildings) {
    if (!bd.plot || !(bd.acct?.eaten > 0)) continue;
    const g = plotGood(tables);
    if (g >= 0) inv.makeAcc[bd.state * nI + g] = Math.max(0, inv.makeAcc[bd.state * nI + g] - bd.acct.eaten);
  }
}

/** recordProfits(ctx): stage 7.1. profitCell[state, type] += acct.profit of every open building; month end: roll rings. */
export function recordProfits(ctx) {
  const { world, tables } = ctx;
  const inv = world.invest;
  const { nStates: nS, nNations: nN, nGoods: nG } = world.dims;
  const nT = typeRows(tables).length;
  const nat = world.states.nation;
  for (const b of world.buildings) {
    if (b.closed) continue;
    const t = tables.buildings?.index?.get(b.type);
    const p = b.acct?.profit ?? 0;
    if (t !== undefined) inv.profitCell[b.state * nT + t] += p;
    if (!b.plot) inv.natProfit[nat[b.state]] += p;   // a family plot's eaten food is no bank profit (the nation's profit ring is confidence's input)
  }
  noteSellThrough(world, tables, inv, nT);
  // Market memory for investors: 12-month mean price, this month's fill, nation output + net imports.
  const m = world.markets, f = world.flows;
  for (let i = 0; i < nS * nG; i++) {
    inv.avgPrice[i] += (m.price[i] - inv.avgPrice[i]) * AVG_PRICE_WEEK;
    // Export bids and orders below the clearing price cannot delay local construction.
    const wanted = m.localWanted?.[i];
    inv.fillAcc[i] += wanted == null ? m.fill[i] : wanted > 0 ? Math.max(0, 1 - m.localWait[i] / wanted) : 1;
  }
  noteCpPrice(world, tables, AVG_PRICE_WEEK);   // construction points: 12-month mean price per state
  for (let s = 0; s < nS; s++) {
    const n = nat[s];
    for (let g = 0; g < nG; g++) {
      const i = s * nG + g;
      inv.supplyAcc[n * nG + g] += f.made[i] + (f.shippedIn ? f.shippedIn[i] - f.shippedOut[i] : 0);
    }
  }
  noteTrade(ctx, inv);
  inv.weeks += 1;
  if (!ctx.date?.monthEnd) return;
  inv.buyLast.set(inv.buyAcc); inv.makeLast.set(inv.makeAcc);
  inv.buyAcc.fill(0); inv.makeAcc.fill(0);

  // Month end: per-unit profit into the 36-month rings (open capacity 0: repeat the last month, as the test model).
  // Per unit of OPEN capacity: mothballed levels are left out of K (owner answer of 16 Dec 2026 to the investment
  // audit, B1; replaces answer I, which counted them in)
  const cap = new Float64Array(nS * nT);
  for (const b of world.buildings) {
    if (b.closed) continue;
    const t = tables.buildings?.index?.get(b.type);
    if (t !== undefined) cap[b.state * nT + t] += openCap(b);
  }
  const R = INVEST.RING;
  for (let c = 0; c < nS * nT; c++) {
    const o = c * R;
    const last = inv.profitRing[o + R - 1];
    inv.profitRing.copyWithin(o, o + 1, o + R);
    inv.profitRing[o + R - 1] = cap[c] > 0 ? inv.profitCell[c] / cap[c] : last;
    inv.profitCell[c] = 0;
  }
  freshRings(ctx, cap);
  const pr = world.banks?.profitRing;
  if (pr) {
    const PR = pr.length / nN;
    for (let n = 0; n < nN; n++) {
      const o = n * PR;
      pr.copyWithin(o, o + 1, o + PR);
      pr[o + PR - 1] = inv.natProfit[n];
    }
  }
  inv.natProfit.fill(0);
  const w = Math.max(1, inv.weeks);
  for (let i = 0; i < nS * nG; i++) {
    inv.fillLast[i] = inv.fillAcc[i] / w;
    inv.priceLast[i] = m.price[i];
    inv.fillAcc[i] = 0;
  }
  for (let i = 0; i < nN * nG; i++) {
    inv.supplyMonth[i] += (Math.max(0, inv.supplyAcc[i]) - inv.supplyMonth[i]) * SUPPLY_EMA;
    inv.supplyAcc[i] = 0;
  }
  inv.weeks = 0;
}

/**
 * freshRings(ctx, cap): month end, after the rings rolled (investment audit B2, 16 Dec 2026). A (state, type) whose open
 * capacity rose from 0 at the last month end to cap > 0 now (a new line, or a state whose levels were all mothballed
 * reopening) keeps this month's own entry; its 35 older months become the nation's ring of the type over the cells that
 * were already open (weighted by their open capacity, as candidates), or, when there is none, today's per-unit margin a
 * month (the start-ring rule). Was: 35 months of 0 (or stale) weighted into the nation's return by its K, then a phantom
 * rise in the trend term for two years. inv.capLast = cap afterwards (created on the first month end of an old save).
 */
function freshRings(ctx, cap) {
  const { world, tables } = ctx, inv = world.invest, nT = typeRows(tables).length, nS = world.dims.nStates;
  const R = INVEST.RING, nat = world.states.nation;
  if (!inv.capLast || inv.capLast.length !== cap.length) { inv.capLast = Float64Array.from(cap); return; }
  const last = inv.capLast;
  for (let c = 0; c < nS * nT; c++) {
    if (!(cap[c] > 0) || last[c] > 0) continue;
    const s = Math.floor(c / nT), t = c - s * nT, n = nat[s], o = c * R;
    let W = 0;
    const acc = new Float64Array(R - 1);
    for (let s2 = 0; s2 < nS; s2++) {
      const c2 = s2 * nT + t;
      if (nat[s2] !== n || !(cap[c2] > 0) || !(last[c2] > 0)) continue;
      W += cap[c2];
      for (let i = 0; i < R - 1; i++) acc[i] += cap[c2] * inv.profitRing[c2 * R + i];
    }
    if (W > 0) for (let i = 0; i < R - 1; i++) inv.profitRing[o + i] = acc[i] / W;
    else inv.profitRing.fill(marginWeek(world, tables, s, levelRecipe(world, tables, typeRows(tables)[t].id, s)) * 52 / 12, o, o + R - 1);
  }
  last.set(cap);
}

/**
 * outputNow(ctx) -> { cur: Float64Array(nS x (nG + nK)), bld: same }: weekly output at full run of current
 * capacity and of live sites, per state x item (goods, then services). Used for the being-built figure (updatePipeline).
 */
function outputNow(ctx) {
  const { world, tables } = ctx;
  const { nStates: nS, nGoods: nG } = world.dims;
  const nI = nG + listServices(tables).length;
  const cur = new Float64Array(nS * nI), bld = new Float64Array(nS * nI);
  for (const b of world.buildings) {
    if (b.closed || !(b.capacity > 0)) continue;
    const r = recipeOf(tables, b), o = mainOut(r);
    if (o) cur[b.state * nI + itemKey(o.item, nG)] += openCap(b) * eosMult(world, tables, b) * outPerUnit(world, tables, b.state, r, o);   // mothballed levels make nothing (owner answer E)
  }
  const recipeAt = recipeMemo(world, tables).site;   // speed: one recipe per live building or type x state
  for (const site of world.sites) {
    if (!isLive(site) || site.retool) continue;
    const r = recipeAt(site), o = mainOut(r);
    if (o) bld[site.state * nI + itemKey(o.item, nG)] += site.size * outPerUnit(world, tables, site.state, r, o);
  }
  return { cur, bld, nI };
}

/** cheapestRate(ctx, n) -> the cheapest bank's loan rate for n's owners (home, or foreign with T-43). */
function cheapestRate(ctx, n) {
  const { world, tables } = ctx;
  let best = banks.loanRate(banks.bankRateOf(world, n), confOf(world, n));
  const nN = world.dims.nNations;
  for (let m = 0; m < nN; m++) {
    if (m === n || !foreignOk(ctx, m, n)) continue;
    const r = banks.loanRate(banks.bankRateOf(world, m), confOf(world, m), true);
    if (r < best) best = r;
  }
  return best;
}

/** foreignOk(ctx, m, n): banks of m may lend to borrowers in n (T-43 at m, a banking law, no capital controls). */
function foreignOk(ctx, m, n) {
  const { world, tables } = ctx;
  if ((world.nations.banking?.[m] ?? banks.BANKING.CHARTERED) === banks.BANKING.NONE) return false;
  if (world.credit?.controls?.[m] || world.credit?.controls?.[n]) return false;
  if (!HOOKS.lendOpen(world, m, n)) return false;            // P5-politics relations / embargo (default open)
  return hasTech(world, tables, m, GATE.LEND_ABROAD);
}

/**
 * sitesNow(ctx, nT, n) -> { liveST: live sites per state x type, staffSP: full staff (su) the live sites of each state
 * will want plus the unfilled jobs of its open buildings, per state x profession } (owner rule 1: workers already
 * promised to sites are not free for another; investment audit M3 (a), 16 Dec 2026: nor are those a building still
 * hiring wants: vacancies = Σ_lines max(0, perCap x capacity x planned run (at most the open share; the open share
 * before its first plan) - employed), so a finished vintage or a reopened level is not staffed twice).
 */
function sitesNow(ctx, nT, n, local) {
  const { world, tables } = ctx, nS = world.dims.nStates;
  const LP = labourParams(tables), nP = LP.nP;
  const liveST = new Float64Array(local.cells), staffSP = new Float64Array(nS * Math.max(1, nP));
  // speed (19 Dec 2026): candidates reads these only for nation n's states, so other nations' sites and buildings are
  // skipped; a site's recipe (siteRecipe) is found once per live building, or per type x state when it opens a new one
  const recipeAt = local.recipes.site;
  for (const site of local.sites) {
    if (!isLive(site) || site.retool) continue;
    const t = tables.buildings.index.get(site.type);
    if (t !== undefined) liveST[local.offset[site.state] + t] += 1;
    if (!(nP > 0)) continue;
    for (const x of recipeAt(site).staff) {
      const p = profOf(LP, x.prof);
      if (p >= 0) staffSP[site.state * nP + p] += site.size * x.perCap;
    }
  }
  if (nP > 0 && world.households?.employed && world.labour) {
    // Raymond, 17 Dec 2026: a building reserves only the workers it asked for this week and did not get (the labour
    // market's requests), not every empty job: an idle building that is not hiring holds nobody back. With no labour
    // week run yet (no requests on record) the old count stands: every empty job at the planned run.
    const asked = ctx.scratch?.emp?.req, gotW = ctx.scratch?.emp?.got;
    for (const b of local.indices) {
      const bd = world.buildings[b];
      if (bd.plot || bd.closed || bd.mothballed || !(bd.capacity > 0)) continue;
      const K = bd.capacity, share = openCap(bd) / K;
      if (!(share > 0)) continue;
      const run = Math.min(share, bd.runPlan ?? share);
      const lines = linesOf(tables, LP, bd);
      for (let l = 0; l < lines.length; l++) {
        const p = lines[l].p;
        if (!(p >= 0)) continue;
        const v = asked ? (asked[b]?.[l] ?? 0) - (gotW?.[b]?.[l] ?? 0)
          : lines[l].perCap * K * run - (Array.isArray(bd.emp) ? bd.emp[l] ?? 0 : 0);
        if (v > 0) staffSP[bd.state * nP + p] += v;
      }
    }
  }
  // A peasant can change profession only once. Reserve the shortfall across all
  // eligible lines before offering the remaining pool to any new project.
  const peasants = new Float64Array(nS);
  if (!LP.test && LP.co >= 0 && world.households?.employed && world.labour) {
    for (let s = 0; s < nS; s++) {
      if (world.states.nation[s] !== n || !(world.labour.plotWage?.[s] > 0)) continue;
      let left = freePeasants(world, tables, s);
      for (let p = 0; p < nP && left > 0; p++) {
        const jobs = staffSP[s * nP + p];
        if (jobs > 0 && LP.WP[p] && p !== LP.sv)
          left -= Math.min(qualifiedWorkers(world,LP,s,LP.co,p), Math.max(0, jobs - localStaff(world, LP, s, p)));
      }
      peasants[s] = Math.max(0, left);
    }
  }
  return { liveST, staffSP, peasants };
}

function localStaff(world, LP, s, p) {
  let free = joblessOf(world, LP, s, p) + (world.households.onPlot?.[s * LP.nP + p] ?? 0);
  if (!LP.test) for (let q=0; q<LP.nP; q++) {
    if (!LP.WP[q] || q===p) continue;
    free += Math.min(qualifiedWorkers(world,LP,s,q,p),joblessOf(world,LP,s,q)*LP.PW[p]/LP.PW[q]);
  }
  for (const q of LP.donors?.[p] ?? []) free += joblessOf(world, LP, s, q);
  return free;
}

/**
 * staffRoom(ctx, s, r, staffSP, peasants) -> capacity units the free workers of state s could staff for recipe r (owner rule 1,
 * "where it can be staffed"): main line = the production staff line with the largest perCap, profession p;
 * free = jobless p + p on family plots (they take a wage job; s.8.4) + qualified jobless workers in other professions
 * - staff promised to live sites in s - unfilled jobs of p in s's open buildings (audit M3, sitesNow)
 * -> { prof: p, perCap, pool, free: max(0, free) + available peasant pool (su) }; prof -1 (no limit) with no staff
 * line or no labour model. Capacity it can staff = free ÷ perCap.
 */
function staffRoom(ctx, s, r, staffSP, peasants) {
  const { world, tables } = ctx;
  const none = { prof: -1, perCap: 0, free: Infinity };
  if (!r.staff.length || !world.households?.employed || !world.labour) return none;
  const LP = labourParams(tables), nP = LP.nP;
  let main = r.staff[0];
  for (const x of r.staff) if (x.perCap > main.perCap) main = x;
  const p = profOf(LP, main.prof);
  if (p < 0 || !(main.perCap > 0)) return none;
  const available = localStaff(world, LP, s, p) - staffSP[s * nP + p];
  const local = Math.max(0,available);
  // Potential recruits over the life of a level. Actual hires still face the
  // wage test and weekly land-reform quota in labour/market.js.
  const reserved = Math.max(0,-available);
  const pool = LP.co>=0 ? Math.min(peasants[s], Math.max(0, qualifiedWorkers(world,LP,s,LP.co,p)-reserved)) : 0;
  return { prof: p, perCap: main.perCap, free: local + pool, pool };
}

/**
 * employNow(ctx, nT, n) -> (s, t) => { share, hired } | null: Victoria 3's low-employment rule (Raymond, 18 Dec 2026). share =
 * staff ÷ full staff over the open levels of type t in state s (every line); hired = any of those buildings
 * hired this or last week (labour/market.js match, hiredWk). null with no open staffed levels or no labour model.
 */
function employNow(ctx, local) {
  const { world, tables } = ctx;
  if (!world.labour || !world.households?.employed) return () => null;
  const LP = labourParams(tables);
  const E = new Float64Array(local.cells), F = new Float64Array(local.cells), H = new Uint8Array(local.cells);
  for (const bd of local.buildings) {
    if (bd.plot || bd.closed || bd.mothballed || !(bd.capacity > 0)) continue;
    const t = tables.buildings?.index?.get(bd.type);
    if (t === undefined) continue;
    const K = openCap(bd), lines = linesOf(tables, LP, bd), i = local.offset[bd.state] + t;
    for (let l = 0; l < lines.length; l++) {   // lines with no profession hire nobody (as staffRoom)
      if (!(lines[l].p >= 0)) continue;
      F[i] += lines[l].perCap * K; E[i] += Array.isArray(bd.emp) ? bd.emp[l] ?? 0 : 0;
    }
    // no staff record yet: the building has not had its first labour week and will hire (labour/market.js ensureStaff)
    if (!Array.isArray(bd.emp) || (bd.hiredWk ?? -9) >= world.week - 1) H[i] = 1;
  }
  return (s, t) => { const i = local.offset[s] + t; return F[i] > 0 ? { share: E[i] / F[i], hired: H[i] === 1 } : null; };
}

/**
 * noteSellThrough(world, tables, inv, nT): weekly, per nation x type, the buildings' revenue (what they sold, at the price it
 * sold for) and their output at the expected price, each smoothed as the expected price is (PE_SPEED a week); the first
 * week seeds them. sellThrough = revenue ÷ output value, at most 1: the share of a level's output that really sells.
 */
function noteSellThrough(world, tables, inv, nT) {
  const nN = world.dims.nNations, nat = world.states.nation, L = nN * nT;
  if (!inv.stRev || inv.stRev.length !== L) { inv.stRev = new Float64Array(L); inv.stMade = new Float64Array(L); inv.stSeen = new Uint8Array(L); }
  const wr = new Float64Array(L), wm = new Float64Array(L);
  for (const b of world.buildings) {
    if (b.closed || b.plot) continue;
    const t = tables.buildings?.index?.get(b.type);
    if (t === undefined) continue;
    const c = nat[b.state] * nT + t;
    wr[c] += b.acct?.revenue ?? 0; wm[c] += b.acct?.madeVal ?? 0;
  }
  for (let c = 0; c < L; c++) {
    if (!(wm[c] > 0)) continue;
    if (!inv.stSeen[c]) { inv.stRev[c] = wr[c]; inv.stMade[c] = wm[c]; inv.stSeen[c] = 1; continue; }
    inv.stRev[c] += PE_SPEED * (wr[c] - inv.stRev[c]);
    inv.stMade[c] += PE_SPEED * (wm[c] - inv.stMade[c]);
  }
}

/** sellThrough(inv, n, t, nT) -> the smoothed share of type t's output nation n's levels sell (0..1), or null before any is known. */
export function sellThrough(inv, n, t, nT) {
  const c = n * nT + t;
  if (!inv.stSeen?.[c] || !(inv.stMade[c] > 0)) return null;
  return Math.min(1, Math.max(0, inv.stRev[c] / inv.stMade[c]));
}

/**
 * nationDemand(ctx, n) -> { spend (per need: the nation's households' spending a week on its goods), ord (per good: the
 * nation's sell orders, markets.sellOrd), wait (per good: its own buildings' orders left unfilled), foreign (per good:
 * foreignNeed), imp (per good: net imports, units a week shipped into its states beyond those shipped out), svcWait (per
 * service: orders unfilled), gSpend (per good: the nation's households' spending on it this week) }. Read by newOrders.
 */
export function nationDemand(ctx, n) {
  const { world, tables } = ctx, { nStates: nS, nGoods: nG } = world.dims, nK = listServices(tables).length;
  const LP = labourParams(tables), N = LP.needs, H = world.households, nP = LP.nP, m = world.markets, sv = world.services;
  const spend = new Float64Array(N.list.length), ord = new Float64Array(nG), wait = new Float64Array(nG), svcWait = new Float64Array(nK);
  const imp = new Float64Array(nG), f = world.flows;
  const goodSpend = new Float64Array(nG);
  for (let s = 0; s < nS; s++) {
    if (world.states.nation[s] !== n) continue;
    for (let g = 0; g < nG; g++) {
      const i = s * nG + g;
      ord[g] += m.sellOrd?.[i] ?? 0; wait[g] += Math.max(0, (m.bldWait?.[i] ?? 0) - (m.expWait?.[i] ?? 0));   // exports: in foreign
      imp[g] += (f?.shippedIn?.[i] ?? 0) - (f?.shippedOut?.[i] ?? 0);
      if (H?.buyG) for (let p = 0; p < nP; p++) goodSpend[g] += H.buyG[(s * nP + p) * nG + g];
    }
    if (H?.needSpend) for (let j = 0; j < N.nN; j++) spend[j] += H.needSpend[s * N.nN + j];
    for (let k = 0; k < nK; k++) { const i = s * nK + k; svcWait[k] += Math.max(0, (sv?.demand?.[i] ?? 0) - (sv?.sold?.[i] ?? 0)); }
  }
  // Before the first detailed settlement older saves only know totals by good.
  // Credit each once, in the same priority order as the household purchase.
  if (!H?.needSpend) {
    const counted = new Set();
    N.list.forEach((nd, j) => {
      for (const it of nd.items) if (it.kind === 'good' && !counted.has(it.idx)) {
        spend[j] += goodSpend[it.idx]; counted.add(it.idx);
      }
    });
  }
  for (let g = 0; g < nG; g++) imp[g] = Math.max(0, imp[g]);
  // Only needs with spending and a matching good enter the split. Preserve
  // need order, even if several rows of the same need refer to one good.
  const needsByGood = [];
  N.list.forEach((nd, j) => {
    if (!(spend[j] > 0)) return;
    for (const it of nd.items) if (it.kind === 'good') {
      const list = needsByGood[it.idx] ??= [];
      if (list.at(-1) !== j) list.push(j);
    }
  });
  return { spend, ord, wait, foreign: foreignNeed(world, tables, n), imp, svcWait, gSpend: goodSpend, N, needsByGood };
}

/**
 * newOrders(ctx, D, s, r, o, book, pr) -> { st, add } for one new level's output o, for a type the nation has no open level of
 * (Raymond, 18 Dec 2026). The money households would spend on the good: for each need it serves, their spending on that need x
 * the good's share of it under Victoria 3's split by sell-order share once this level's output (and the nation's queued
 * levels') is in (common/pop_needs/00_pop_needs.txt: weight x clamp(share, min_supply_share, max_supply_share), renormalised).
 * Households spend money, so the units they buy = that money ÷ the price; the price is the forecast one with the orders this
 * level draws counted in the book (V3: the pops' new buy orders set its price), solved so price and orders agree:
 * p = pr(add(p)) on [0.25, 1.75] x base (pr(add) -> the forecast price with add extra orders; null: today's price, no book).
 * st = (its own buildings' orders left unfilled + the foreign need its routes reach (foreignNeed) + the orders other buyers now fill by imports, which home output replaces
 * first (markets-trade.md: imports plan from the need left after own output) + the households' units) ÷ the level's output,
 * at most 1 (Raymond, 19 Dec 2026); add = the households' orders beyond what they buy of the good today (the book already
 * holds those). pr(add, st): the price also counts the level's own output at the share st it makes. A service output: the
 * nation's unfilled orders.
 */
export function newOrders(ctx, D, s, r, o, book = null, pr = null, kE = 1) {
  const { world, tables } = ctx, nG = world.dims.nGoods;
  const q = kE * outPerUnit(world, tables, s, r, o);
  if (!(q > 0)) return { st: 0, add: 0 };
  if (o.item.kind !== 'good') return { st: Math.min(1, (D.svcWait[o.item.idx] ?? 0) / q), add: 0 };
  const g = o.item.idx, can = makeable(world, tables), pe = world.markets.pe[s * nG + g];
  const qd = q + (book?.qs?.[g] ?? 0);
  let money = 0;
  const needs = D.needsByGood ? D.needsByGood[g] ?? [] : D.N.list.keys();
  for (const j of needs) {
    const nd = D.N.list[j];
    if (!D.needsByGood && (!(D.spend[j] > 0) || !nd.items.some(it => it.kind === 'good' && it.idx === g))) continue;
    const ok = (it) => it.kind === 'good' && (can[it.idx] === 1 || it.idx === g);
    let S = 0;
    for (const it of nd.items) if (ok(it)) S += Math.max(0, D.ord[it.idx]) + (it.idx === g ? qd : 0);
    let tot = 0, mine = 0;
    for (const it of nd.items) {
      if (!ok(it)) continue;
      const sup = Math.max(0, D.ord[it.idx]) + (it.idx === g ? qd : 0);
      const w = it.weight * Math.min(it.max, Math.max(it.min, S > 0 ? sup / S : 0));
      tot += w; if (it.idx === g) mine += w;
    }
    if (tot > 0) money += D.spend[j] * (mine / tot);
  }
  const more = Math.max(0, money - (D.gSpend?.[g] ?? 0));   // spending beyond today's: the new orders
  // imports the other buyers take (households' own imports are in their spending above), at today's price
  const impOther = Math.max(0, (D.imp?.[g] ?? 0) - (pe > 0 ? (D.gSpend?.[g] ?? 0) / pe : 0));
  const firm = D.wait[g] + (D.foreign?.[g] ?? 0) + impOther;   // units bought whatever the price
  const committed = (book?.qs?.[g] ?? 0) - (book?.qb?.[g] ?? 0);
  const at = (p) => ({ st: clamp((firm + (p > 0 ? money / p : 0) - committed) / q, 0, 1), add: p > 0 ? more / p : 0 });
  if (!pr) return at(pe);
  const prAt = (p) => pr(more / p, at(p).st);
  if (!(more > 0)) { const p0 = pr(0, at(pe).st); return at(p0); }
  const b0 = baseOf(world, tables, s, g);
  let lo = 0.25 * b0, hi = 1.75 * b0;   // forecast range (forecast.js); pr(more / p) - p falls as p rises
  if (prAt(lo) <= lo) return at(lo);
  if (prAt(hi) >= hi) return at(hi);
  for (let i = 0; i < 30; i++) { const m = (lo + hi) / 2; if (prAt(m) > m) lo = m; else hi = m; }
  return at((lo + hi) / 2);
}

const needCache = new WeakMap();
/**
 * foreignNeed(world, tables, n) -> Float64Array per good: the orders left unfilled a week (own orders x (1 - fill)) in the
 * states of other nations that a freight path reaches from one of n's states: what a new maker in n can sell abroad
 * (Raymond, 19 Dec 2026; Victoria 3 counts world-market demand, WORLD_MARKET_GOODS_DEMAND_BUFFER). Goods of a class
 * that does not travel (above FINE) and worlds before their first market week (no expWait: fill is seeded, not recorded)
 * or without legs: none. Once a week.
 */
export function foreignNeed(world, tables, n) {
  const { nStates: nS, nGoods: nG } = world.dims, m = world.markets, nat = world.states.nation;
  let c = needCache.get(world);
  if (!c || c.week !== world.week) { c = { week: world.week, byN: new Map() }; needCache.set(world, c); }
  if (c.byN.has(n)) return c.byN.get(n);
  const out = new Float64Array(nG);
  c.byN.set(n, out);
  if (!m?.expWait || !m.buyLocal || !world.legs || !tables.goods) return out;
  const gf = goodFreight(tables), batch = [], groups = new Map();
  // Different freight classes can share the very same path solver. Group by
  // identity, not class label, as each solver retains its own cost snapshot.
  for (let g = 0; g < nG; g++) {
    const cls = gf.cls[g];
    if (cls > BULK_CLS.FINE) continue;
    const paths = pathsFor(world, tables, cls, batch);
    if (!groups.has(paths)) groups.set(paths, []);
    groups.get(paths).push(g);
  }
  for (const [paths, goods] of groups) {
    const ok = new Uint8Array(nS);
    for (let s = 0; s < nS; s++) if (nat[s] === n) {
      const costs = paths(s);
      for (let d = 0; d < nS; d++) if (nat[d] !== n && costs[d] < Infinity) ok[d] = 1;
    }
    // Preserve ascending destination order for each good.
    for (let d = 0; d < nS; d++) if (ok[d]) for (const g of goods) {
      const i = d * nG + g;
      out[g] += m.localWait?.[i] ?? m.buyLocal[i] * Math.max(0, 1 - m.fill[i]);
    }
  }
  return out;
}

/** sellThroughNew(ctx, D, s, r, o, book) -> newOrders(...).st at today's price (no forecast): the share of the output that would sell. */
export const sellThroughNew = (ctx, D, s, r, o, book = null) => newOrders(ctx, D, s, r, o, book).st;

// Existing sellers can refill a sales-limited line before another level gains buyers.
// Never turn a missing worker, a closed level or an input shortage into spare supply.
// The labour plan already uses normal sales and excess inventory to set its target.
function expansionDemand(ctx, n, book, staffSP, peasants, buildings, scan) {
  const { world, tables } = ctx, { nGoods: nG, nStates: nS } = world.dims;
  const m = world.markets, nat = world.states.nation;
  if (!book || !m.localWanted || !m.sellOrd) return null; // older saves before settlement
  const spare = new Float64Array(nG);
  for (const b of buildings) {
    if (b.plot || b.closed || b.into != null || !(openCap(b) > 0)) continue;
    const r = recipeOf(tables, b), o = mainOut(r);
    if (o?.item.kind !== 'good') continue;
    const planned = salesShare(world, tables, b);
    if (!(planned < 1)) continue;
    const staff = staffRoom(ctx, b.state, r, staffSP, peasants);
    const available = staff.perCap > 0 ? staff.free / staff.perCap : Infinity;
    const idle = Math.min(available, openCap(b) * Math.max(0, 1 - Math.max(planned, b.run ?? 0)));
    const scale = idle * eosMult(world, tables, b) * (b.inFactor ?? 1);
    for (const x of r.outputs) if (x.item.kind === 'good')
      spare[x.item.idx] += scale * outPerUnit(world, tables, b.state, r, x);
  }
  const foreign = foreignNeed(world, tables, n), gf = goodFreight(tables);
  // Only charge distant unmet orders to an expansion that can deliver at its
  // quoted local price. Already realised net shipments stay in the national book.
  const reachable = new Map();
  // The mint buys unsold bullion outside the order book (currency.mine).
  const bullion = !world.nations.goldMiner?.some(x => x > 0);
  const gold = tables.goods.index.get('gold'), silver = tables.goods.index.get('silver');
  return (s, g) => {
    if (bullion && (g === gold || g === silver)) return Infinity;
    const i = s * nG + g;
    if (!reachable.has(i)) {
      let abroad = 0;
      if (foreign[g] > 0) {
        const costs = pathsFor(world, tables, gf.cls[g])(s), par = world.nations.par;
        const waiting = scan && m.localWait && (scan.waiting[g] ??= orderingStates(m.localWait, g, nS, nG));
        const count = waiting ? waiting.length : nS;
        for (let a = 0; a < count; a++) {
          const d = waiting ? waiting[a] : a, j = d * nG + g;
          if (nat[d] === n || (!waiting && !(m.localWait?.[j] > 0))) continue;
          const cost = costs[d];
          if (!Number.isFinite(cost)) continue;
          const net = (m.pe[j] - gf.bulk[g] * cost) * (par ? par[nat[d]] / par[n] : 1);
          if (net >= m.pe[i]) abroad += m.localWait[j];
        }
      }
      reachable.set(i, book.buy[g] - foreign[g] + abroad - Math.max(0, book.sell[g] - book.imp[g]) - spare[g]);
    }
    return Math.max(0, reachable.get(i) + book.qb[g] - book.qs[g]);
  };
}

/**
 * candidates(ctx, n, h, audit, privateRank) -> [{ state, type, perUnit: { exp, cost, ret, signal, coming, hurdle }, scale, place }] sorted by
 * return - hurdle, best first. Existing lines earn the increase in operating
 * profit, including price changes on their own levels. A new line gets the
 * entry factor and its best price after freight. The profit ring supplies the
 * trend only. privateRank adds the private score without changing the return order
 * used by state projects. Placement checks room, staffing, local returns and financing.
 * h (default n): a host nation whose states n's owners may build in (politics/rank.js investRight, Trade League Foreign investment 3): the
 * states, demand, sites, staff and forecast book are h's (V3 concept_foreign_investment: the workforce and market are the host's), the
 * rate, confidence and techs n's; cost is in h's money; each such candidate carries host = h.
 */
export function candidates(ctx, n, h = n, audit = null, privateRank = false, only = null, scan = null) {
  // Only the settled market price is cached through this plan. The forecast
  // multiplier still reads the latest queued orders on every revaluation.
  const quote = scan ? (w, t, s, item) => bestItemPrice(w, t, s, item, scan) : bestItemPrice;
  const possible = type => makerGoods(ctx.tables, type);
  const { world, tables } = ctx;
  const inv = world.invest;
  const { nStates: nS, nGoods: nG } = world.dims;
  const rows = typeRows(tables), nT = rows.length, R = INVEST.RING;
  const conf = confOf(world, n);
  const confK = INVEST.CONF_BASE + INVEST.CONF_K * clamp(conf, 0, 100) / 100;
  const rate = cheapestRate(ctx, n);
  const need = hurdle(rate);
  const nI = nG + listServices(tables).length;   // state x item keys: goods, then services
  // capST = open capacity (K of the returns, scale of a present line); allST = every level, mothballed ones included
  // (a state with mothballed levels of a type has the type: no new line); mothST = mothballed capacity
  // Host states in dense order. A small country should not allocate world-sized
  // capacity, hiring and site arrays every time its investors value a project.
  const offset = new Int32Array(nS);
  let cells = 0;
  for (let s = 0; s < nS; s++) if (world.states.nation[s] === h) {
    offset[s] = cells;
    cells += nT;
  }
  const capST = new Float64Array(cells), allST = new Float64Array(cells), mothST = new Float64Array(cells);
  const liveIdx = new Int32Array(cells).fill(-1);   // the live building new levels of (s, t) join (firms.liveRecord), -1: none
  // One host-local view per valuation. A new site, method or owner can change the
  // next call, so never retain it across calls or reuse a previous forecast book.
  const local = { cells, offset, indices: [], buildings: [], sites: [] };
  // Starts do not create buildings. Only reuse the index during the plan,
  // and resolve the current method again if it changed before book.add.
  if (scan) local.live = (s, type) => {
    const t = tables.buildings?.index?.get(type);
    return t === undefined ? undefined : liveIdx[offset[s] + t];
  };
  for (const site of world.sites ?? []) if (world.states.nation[site.state] === h) local.sites.push(site);
  for (const i of scan?.indices[h] ?? world.buildings.keys()) {
    const b = world.buildings[i];
    if (world.states.nation[b.state] !== h) continue;
    local.indices.push(i);
    local.buildings.push(b);
    if (b.closed) continue;
    const t = tables.buildings?.index?.get(b.type);
    if (t === undefined) continue;
    if (!b.plot && b.into == null && liveIdx[offset[b.state] + t] < 0) liveIdx[offset[b.state] + t] = i;
    capST[offset[b.state] + t] += openCap(b);
    allST[offset[b.state] + t] += b.capacity;
    if (!b.plot && !b.hold) mothST[offset[b.state] + t] += mothCap(b);
  }
  // Owner rule 1 (16 Dec 2026, reference): a type's expected return is the nation's. Per-unit monthly profit ring of
  // type t across n's states: Σ_s K_st x ring_st ÷ Σ_s K_st (K = open capacity now: owner answer to the investment
  // audit, B1); used when Σ_s K_st > 0 (B5).
  const natRing = new Float64Array(nT * R), natCap = new Float64Array(nT);
  for (let s = 0; s < nS; s++) {
    if (world.states.nation[s] !== h) continue;
    for (let t = 0; t < nT; t++) {
      const K = capST[offset[s] + t];
      if (!(K > 0)) continue;
      natCap[t] += K;
      const o = (s * nT + t) * R;
      for (let i = 0; i < R; i++) natRing[t * R + i] += K * inv.profitRing[o + i];
    }
  }
  for (let t = 0; t < nT; t++) if (natCap[t] > 0) for (let i = 0; i < R; i++) natRing[t * R + i] /= natCap[t];
  const openM = scan?.open ?? openMixes(world, tables);
  local.recipes = recipeMemo(world, tables, (type, s, pref) => {
    const b = pref == null ? null : world.buildings[pref];
    if (b && !b.closed && !b.plot && b.into == null && b.type === type && b.state === s) return pref;
    const t = tables.buildings?.index?.get(type);
    return t === undefined ? firms.liveRecord(world, type, s) : liveIdx[offset[s] + t];
  }, openM);
  const { liveST, staffSP, peasants } = sitesNow(ctx, nT, h, local);
  const employ = employNow(ctx, local);
  const used = countLimits(local.buildings, local.sites);
  const out = [];
  // Forecast prices (Raymond, 18 Dec 2026; forecast.js): the nation's queued and building levels count against today's prices; test-model rows keep today's
  const fc = world.markets?.pe && world.flows?.made && tables.goods ? makeBook(ctx, h, local) : null;
  Object.defineProperty(out, 'fc', { value: fc });
  const remaining = expansionDemand(ctx, h, fc, staffSP, peasants, local.buildings, scan);
  let nDem = null;
  const nd = () => (nDem ??= nationDemand(ctx, h));
  // Only restricted test rows have state-dependent gates. Keep denied rows
  // in audit order and avoid repeating national technology checks.
  const gates = new Array(nT);
  for (let s = 0; s < nS; s++) {
    if (world.states.nation[s] !== h || (only && s !== only.state)) continue;
    const wage = cpCost(world, tables, s);
    const pop = world.households?.pop?.[s] ?? tables.states.rows[s].pop ?? 0;
    for (let t = 0; t < nT; t++) {
      const row = rows[t];
      if (only && row.id !== only.type) continue;
      if (gates[t] === undefined && !isTestModel(row)) gates[t] = buildHold(world, tables, n, s, row);
      const denied = gates[t] === undefined ? buildHold(world, tables, n, s, row) : gates[t];
      if (denied) { audit?.inspect(s, row.id, null, null, denied, possible); continue; }
      const r = levelRecipe(world, tables, row.id, s, liveIdx[offset[s] + t], openM), o = mainOut(r);   // the method the level will run
      if (!o) { audit?.inspect(s, row.id, r, null, 'no_output', possible); continue; }
      if (row.id === rail.RAIL_TYPE && world.legs && rail.bulkPerLevel(tables) > 0) {   // P10 rail lines: one candidate per leg at s, valued by its gap
        railCandidates(ctx, s, row, r, confK, wage, need, out, privateRank && fc);
        continue;
      }
      // a new line (no levels and no live site in the state) is valued at today's wages and prices, output at its best market after freight
      const newLine = !(allST[offset[s] + t] > 0) && !(liveST[offset[s] + t] > 0);
      // economy of scale (scale.js): one more level of the live building adds its own throughput and 1% on every level under the cap
      const live = world.buildings[liveIdx[offset[s] + t]];
      const currentScale = eosMarginal(world, tables, live);
      // Raymond, 17 Dec 2026: a new level is valued at today's prices and wages in its own state (a full week's margin),
      // not at the past profit of the buildings already there; the profit rings give only the trend shown to the player.
      // Raymond, 18 Dec 2026: at forecast prices (forecast.js): today's price x V3's price with the queued levels and this one counted.
      let trend = 0;
      const ringed = natCap[t] > 0 && !newLine;
      if (ringed) { const { recent12, older24 } = ringMeans(natRing.subarray(t * R, (t + 1) * R)); trend = recent12 - older24; }
      const useFc = fc && !isTestModel(row), useSt = !isTestModel(row) && !!world.markets?.sellOrd;
      const value = (book, withOwn = true, lines = false) => {
        // A sale of every unit made is compatible with idle capacity. Apply the
        // observed sell share only up to the orders left after feasible supply.
        const kE = book ? book.marginal(s, row.id) : currentScale;
        const main = itemKey(o.item, nG);
        let sold = 1, extra = null;
        if (useSt) {
          const st = natCap[t] > 0 ? sellThrough(inv, h, t, nT) : null;
          for (const x of r.outputs) {
            const k = itemKey(x.item, nG);
            if (natCap[t] > 0 && remaining && x.item.kind === 'good') {
              const q = kE * outPerUnit(world, tables, s, r, x);
              if (k === main) sold = q > 0 ? Math.min(st ?? 1, remaining(s, k) / q) : 0;
              continue;
            }
            if (st !== null) { if (k === main) sold = st; continue; }
            const pr = book && x.item.kind === 'good' ? book.goodQuote(r, s, k, withOwn, kE) : null;
            const d = newOrders(ctx, nd(), s, r, x, book, pr, kE);
            if (k === main) sold = d.st;
            if (d.add > 0) (extra ??= new Map()).set(k, d.add);
          }
        }
        // Raymond, 19 Dec 2026: a building makes only what sells (labour/market.js staffs to its sales), so the level runs at
        // the share of its main output that sells: its inputs, wages and own orders in the book are that share of a full run
        const run = Math.min(1, Math.max(0, sold ?? 1));
        const P = (base) => (book ? book.priceFn(r, s, base, withOwn, extra, run * kE) : base);
        const inP = P(itemPrice), outL = inP;
        // The margin and revenue value the same outputs in this one quote.
        let lastItem, lastPrice;
        const outB = (w, t, state, item) => {
          if (item !== lastItem) {
            lastItem = item;
            lastPrice = book ? inP(w, t, state, item, quote) : quote(w, t, state, item);
          }
          return lastPrice;
        };
        const outN = newLine ? outB : outL;
        // Reprice goods on the levels this expansion joins. Competitors' profits
        // do not belong to this building. Existing payroll cancels in the difference.
        let impact = 0;
        if (book && withOwn && run > 0 && remaining && book.levels(s, row.id) > 0) {
          const prior = book.priceFn(r, s, itemPrice, false);
          const levels = book.levels(s, row.id);
          const committed = Math.max(0, levels - (live?.levels ?? live?.capacity ?? 0));
          const active = committed + (live ? openCap(live) * (live.run ?? 1) * (live.inFactor ?? 1) : 0);
          const units = active * eosMult(world, tables, { state: s, type: row.id, levels });
          const delta = item => outL(world, tables, s, item) - prior(world, tables, s, item);
          for (const x of r.outputs) impact += units * outPerUnit(world, tables, s, r, x) * delta(x.item);
          for (const x of [...r.inputs, ...r.runGoods]) impact -= units * x.perCap * delta(x.item);
        }
        const localMargin = newLine ? 0 : marginWeek(world, tables, s, r, outL, inP, kE);
        const bestMargin = ringed && capNow > 0 ? 0 : marginWeek(world, tables, s, r, outB, inP, kE);
        const newLineExp = INVEST.NEW_LINE * 52 * (run * bestMargin + impact) * confK;
        const here = 52 * (run * localMargin + impact) * confK;
        const res = { exp: ringed ? here : newLineExp, ownExp: capNow > 0 ? here : newLineExp, rev: run * revenueWeek(world, tables, s, r, outN, kE), bal: run * (newLine ? bestMargin : localMargin), impact: remaining ? impact : null, run, kE };
        if (lines) {   // one level's goods and staff at the share it runs, valued as above (the build panel's hover, V3 CAN_EXPAND_BUILDING_TOOLTIP)
          res.out = r.outputs.map((x) => { const q = kE * run * outPerUnit(world, tables, s, r, x); return { item: x.item, qty: q, value: q * outN(world, tables, s, x.item) }; });
          res.in = [...r.inputs, ...r.runGoods].map((x) => ({ item: x.item, qty: kE * run * x.perCap, value: kE * run * x.perCap * inP(world, tables, s, x.item) }));
          res.staff = r.staff.map((x) => ({ prof: x.prof, n: run * x.perCap, wage: run * x.perCap * wageWeek(world, tables, s, x.prof) }));
        }
        return res;
      };
      const capNow = capST[offset[s] + t];
      let v = value(useFc ? fc : null);
      // Placement (rules 1 and 2): a new line needs the state to have bought more of the good than it made last
      // month; any growth needs the state's own return, no idle (mothballed) levels, room under the level limit and
      // workers (staff room, su).
      const buys = (inv.buyLast?.[s * nI + itemKey(o.item, nG)] ?? 0), makes = (inv.makeLast?.[s * nI + itemKey(o.item, nG)] ?? 0);
      const imports = buys > makes;
      const staff = staffRoom(ctx, s, r, staffSP, peasants);
      // Building under way counts toward the site limit (plan) and in the forecast prices (forecast.js), not as a discount on the return.
      const q1 = outPerUnit(world, tables, s, r, o), coming = 0;
      const gapUnits = q1 > 0 ? Math.max(0, buys - makes) / (q1 * 52 / 12) : Infinity;
      // Cost per unit: crews + materials at the 12-month mean price, x 1.1; scarcest input signal. A shortage lengthens
      // the build (T years at the delivery pace), which ties the money up (tiedReturn).
      let cost = crewPerUnit(row) * wage, signal = 0;
      for (const mt of matPerUnit(tables, row)) {
        const i = s * nG + mt.g;
        cost += mt.q * inv.avgPrice[i];
        signal = Math.max(signal, shortageSignal(inv.fillLast[i], inv.priceLast[i], baseOf(world, tables, s, mt.g)));
      }
      for (const mt of pointQty(world, tables, s)) {   // the goods its construction points use
        const i = s * nG + mt.g;
        signal = Math.max(signal, shortageSignal(inv.fillLast[i], inv.priceLast[i], baseOf(world, tables, s, mt.g)));
      }
      cost *= INVEST.COST_MARKUP * buildMult(world, row.id, s);   // the owners plan with the price the site will charge (Trade League principles)
      if (!(cost > 0)) { audit?.inspect(s, row.id, r, null, 'no_build_cost', possible); continue; }
      const T = buildYears(world, tables, s, row);
      const exp = v.exp, raw = exp / cost, ret = tiedReturn(exp, cost, need, T);
      const rev = v.rev, bal = v.bal;   // V3 Balance a week: revenue − wages − inputs
      const own = { exp: v.ownExp, ret: tiedReturn(v.ownExp, cost, need, T), ring: capNow > 0 };
      const scale = capNow > 0 ? capNow : Math.max(NEW_LINE_MIN, NEW_LINE_POP * pop);
      const room = limitRoom(ctx, s, row.id, used);   // arable levels: a new level takes peasant plot land (core/map/land.js)
      const cand = { state: s, type: row.id, whole: !isTestModel(row), perUnit: { exp, cost, ret, raw, rev, bal, signal, T, coming, trend, hurdle: need }, scale,
        place: { newLine, imports, buys, makes, gapUnits, own, moth: mothST[offset[s] + t] > 0, room, staff, employ: employ(s, t) } };
      if (h !== n) cand.host = h;   // foreign investment (politics/rank.js investRight): valued in the host's states and market, at n's rate
      if (fc) Object.defineProperty(cand, 'book', { value: fc });
      // Keep public build forecasts in return order. Only the private planner
      // and its read-only preview need the additional selection weights.
      if (privateRank && useFc) cand.priority = productionPriority(ctx, fc, s, row, r, v);
      if (useFc) {   // plan() values the rest again after each level it starts (reprice), as V3's list updates when you queue
        let keys = scan?.keys.get(r);
        if (!keys) {
          keys = new Set(fc.keysOf(r));
          scan?.keys.set(r, keys);
        }
        Object.defineProperty(cand, 'keys', { value: keys });
        Object.defineProperty(cand, 'reprice', { value: () => {
          const w = value(fc), u = cand.perUnit;
          u.exp = w.exp; u.raw = w.exp / cost; u.ret = tiedReturn(w.exp, cost, need, T); u.rev = w.rev; u.bal = w.bal;
          if (privateRank) cand.priority = productionPriority(ctx, fc, s, row, r, w);
          audit?.utilisation(cand, w.run);
          cand.place.own.exp = w.ownExp; cand.place.own.ret = tiedReturn(w.ownExp, cost, need, T);
        } });
      }
      // detail() -> one level at forecast prices with and without itself, and at today's prices (V3's expansion impact and
      // "from current"): computed only when the build panel asks
      Object.defineProperty(cand, 'detail', { value: () => ({ at: value(useFc ? fc : null, true, true), no: useFc ? value(fc, false) : null, now: value(null, true, true) }) });
      audit?.inspect(s, row.id, r, cand, null, possible, { run: v.run, confidenceFactor: confK, newLineFactor: ringed ? 1 : INVEST.NEW_LINE });
      out.push(cand);
    }
  }
  out.sort((a, b) => b.perUnit.ret - a.perUnit.ret); // best expected return per pound first (one hurdle per nation); stable: dense ties
  return out;
}

/**
 * railCandidates(ctx, s, row, r, confK, wage, need, out): P10 rail lines (specs/P10-rail-lines.md s.5). Per leg at s
 * where rail may run and traffic exceeds the lines and sites (gap > 0): fill of a new level f = min(1, gap / b1);
 * exp per capacity unit = 52 x f x margin x confK; same cost per unit as candidates(); scale = leg size x
 * max(1, gap / b1); maxSize = leg size x gap / b1 (track levels no traffic would fill are never built).
 */
function railCandidates(ctx, s, row, r, confK, wage, need, out, book) {
  const { world, tables } = ctx, inv = world.invest, nG = world.dims.nGoods;
  const b1 = rail.bulkPerLevel(tables);
  if (!(b1 > 0)) return;
  let cost = crewPerUnit(row) * wage, signal = 0;
  for (const mt of matPerUnit(tables, row)) {
    const i = s * nG + mt.g;
    cost += mt.q * inv.avgPrice[i];
    signal = Math.max(signal, shortageSignal(inv.fillLast[i], inv.priceLast[i], baseOf(world, tables, s, mt.g)));
  }
  cost *= INVEST.COST_MARKUP * buildMult(world, row.id, s);
  if (!(cost > 0)) return;
  const T = buildYears(world, tables, s, row);
  const margin = marginWeek(world, tables, s, r), revenue = revenueWeek(world, tables, s, r);
  for (const x of rail.legsAt(world, tables, s)) {
    if (!(x.gap > 0)) continue;
    const f = Math.min(1, x.gap / b1);
    const exp = 52 * f * margin * confK, raw = exp / cost;
    const ret = tiedReturn(exp, cost, need, T);
    out.push({ state: s, type: row.id, leg: x.leg,
      ...(book ? { priority: productionPriority(ctx, book, s, row, r, { exp, run: f, kE: 1 }) } : {}), end: x.end, maxSize: x.size * x.gap / b1,
      perUnit: { exp, cost, ret, raw, rev: f * revenue, bal: f * margin, signal, T, coming: 0, trend: 0, hurdle: need }, scale: x.size * Math.max(1, x.gap / b1),
      // rail lines are placed by their traffic gap (P10-rail-lines), not by owner rules 1-2 (a leg is not a market)
      place: { newLine: false, imports: true, buys: 0, makes: 0, staff: { prof: -1, perCap: 0, free: Infinity } } });
  }
}

/** findLender(ctx, n, loan, roomLeft) -> { bank, rate } or null: the cheapest bank with room for `loan` (n's money). */
function findLender(ctx, n, loan, roomLeft, banksByHost) {
  const { world } = ctx;
  const B = world.banks, nN = world.dims.nNations, wk = world.week;
  const open = (m) => (world.nations.banking?.[m] ?? banks.BANKING.CHARTERED) !== banks.BANKING.NONE
    && !((B?.freezeUntil?.[m] ?? -1) > wk);
  // Access is fixed during the planning pass. Loan room, exposure and the
  // amount requested still change after every decision.
  let eligible = banksByHost?.[n];
  if (banksByHost && !eligible) {
    eligible = banksByHost[n] = [];
    for (let m = 0; m < nN; m++) if (open(m) && (m === n || foreignOk(ctx, m, n))) eligible.push(m);
  }
  let best = null;
  const count = eligible ? eligible.length : nN;
  for (let i = 0; i < count; i++) {
    const m = eligible ? eligible[i] : i;
    const foreign = m !== n;
    if (!eligible && (!open(m) || (foreign && !foreignOk(ctx, m, n)))) continue;
    const amt = foreign ? loan * fxRate(world, n, m) : loan;
    if (!(roomLeft[m] >= amt)) continue;
    if (foreign) {
      const lim = world.credit?.foreignLimit?.[m] ?? 0.2;
      const abroad = B?.foreign?.[m] ?? 0, home = B?.loans?.[m] ?? 0;
      if (abroad + amt > lim * (home + abroad + amt)) continue;
    }
    const rate = banks.loanRate(banks.bankRateOf(world, m), confOf(world, m), foreign);
    if (!best || rate < best.rate) best = { bank: m, rate, amt };
  }
  return best;
}

function poolBudget(world, n) {
  return Math.min(1, HOOKS.investMult(world, n)) * Math.max(0, world.nations.ownersCash[n]);
}

// Quote in host currency. No money or credit is reserved until the owner accepts.
// Recompute both returns because construction time ties up only the financed share at interest.
export function privateQuote(ctx, n, c, budget = poolBudget(ctx.world, n), room = ctx.world.banks?.room ?? [], reserved = 0, banksByHost = null) {
  const u = c.perUnit, own = c.place?.own;
  const k = hostRate(ctx.world, n, c.host ?? n);
  const available = Math.max(0, budget) * k, mn = minSizeOf(c);
  function price(need) {
    u.hurdle = need;
    u.ret = tiedReturn(u.exp, u.cost, need, u.T ?? 0);
    if (own) own.ret = tiedReturn(own.exp, u.cost, need, u.T ?? 0);
  }
  price(0);
  const planned = Math.max(mn, staffCap(c, sizeOf(c), reserved));
  let size = planned, cost = size * u.cost;
  let equity = Math.min(cost, available), loan = cost - equity;
  let lender = loan > EPS ? findLender(ctx, c.host ?? n, loan, room, banksByHost) : null;
  if (loan > EPS && !lender && !c.whole) {
    const shr = shrinkToCash(size, cost, available, mn);
    if (shr.size > 0) { size = shr.size; cost = equity = shr.equity; loan = 0; }
  }
  // Fractional rail and test-model projects shrink until the size fits the
  // financed return. A smaller request may also open a cheaper credit line.
  if (!c.whole && lender) {
    const fits = amount => {
      const bill = amount * u.cost, debt = Math.max(0, bill - available);
      const bank = debt > EPS ? findLender(ctx, c.host ?? n, debt, room, banksByHost) : null;
      if (debt > EPS && !bank) return false;
      price(bank ? bank.rate * (debt / bill) : 0);
      return sizeOf(c) >= amount && !placeHold(c);
    };
    if (!fits(size) && fits(mn)) {
      let lo = mn, hi = size;
      for (let i = 0; i < 32; i++) {
        const mid = (lo + hi) / 2;
        if (fits(mid)) lo = mid; else hi = mid;
      }
      size = lo;
      cost = size * u.cost;
      equity = Math.min(cost, available);
      loan = cost - equity;
      lender = loan > EPS ? findLender(ctx, c.host ?? n, loan, room, banksByHost) : null;
    }
  }
  const missing = loan > EPS && !lender;
  price(lender ? lender.rate * (loan / cost) : 0);
  c.funding = { available, equity, loan, rate: lender?.rate ?? null, missing, size };
  const why = placeHold(c) ?? (staffCap(c, Infinity, reserved) < mn ? 'no_staff'
    : sizeOf(c) < mn ? 'minimum_size' : missing ? 'owners_cash' : null);
  return { why, size, planned, cost, equity, loan, lender, k };
}

function noteHold(ctx, n, c, why) {
  const inv = ctx.world.invest;
  const prev = inv.held[n];
  const key = c ? `${c.state}|${c.type}|${why}` : null;
  if ((prev?.key ?? null) === key) return;
  inv.held[n] = key ? { key, state: c.state, type: c.type, why } : null;
  if (!key) return;
  ctx.reason({
    kind: 'invest', actor: { type: 'owners', id: n }, act: 'hold',
    target: { type: 'building', id: c.type }, where: { state: c.state },
    because: [{ factor: why, value: 1 }, { factor: 'expected_return', value: c.perUnit.ret }, { factor: 'hurdle', value: c.perUnit.hurdle }],
  });
}

/**
 * placeHold(c) -> null when candidate c (from candidates) may be built under owner rules 1-2 of 16 Dec 2026 and the
 * owner's answers to the investment audit (same day), else the hold code: 'below_hurdle' (the type's return in the
 * nation is not above the hurdle: whether to build), 'limit' (under MIN_SIZE left below its level limit, B3),
 * 'state_return' (the state's own return is below the hurdle: where to build, M6 (a); replaces the sells gate
 * 'unsold'; where the state has open levels of the type its own ring, and since the owner answer to investment N1 (b)
 * of 16 Dec 2026 also for a NEW line: its own estimate there, today's full-run margin, place.own; was rule 2 alone),
 * 'mothballed' (the state still has mothballed levels of the type: they reopen first, M5), 'low_employment' (its levels there
 * are under 80% employed and none hired last week: Victoria 3's rule, Raymond 18 Dec 2026).
 * Shared by private investment (plan), the AI's state building projects (ai/works.js; owner decision (c): the same rules)
 * and the start re-check of queued AI state works (queuedCheck, M8).
 */
export function placeHold(c) {
  const u = c.perUnit, pl = c.place;
  if (!(u.ret > u.hurdle)) return 'below_hurdle';
  if (pl?.room !== undefined && !(pl.room >= minSizeOf(c))) return 'limit';
  if (pl?.own && (pl.own.ring || pl.newLine) && !(pl.own.ret >= u.hurdle)) return 'state_return';   // N1 (b): new lines too
  if (pl?.moth) return 'mothballed';
  if (pl?.employ && pl.employ.share < INVEST.LOW_EMPLOYMENT && !pl.employ.hired) return 'low_employment';   // Victoria 3, Raymond 18 Dec 2026
  return null;
}

/**
 * sizeOf(c) -> capacity units of a project for candidate c before the staff, start-limit and cash caps (0 at or below
 * the hurdle): projectSize(scale, ret, hurdle) (scale: candidates; a present line's own open capacity, audit M2 (a)), at
 * least MIN_SIZE (audit M1 (a): a type above the hurdle builds at least half a level when staff, materials and cash
 * allow, so growth stops at the hurdle, not 1.25 ÷ scale above it); at most the room under the level limit (B3). P10 rail lines: at most maxSize, no floor.
 */
export function sizeOf(c) {
  const u = c.perUnit, pl = c.place;
  if (!(u.ret > u.hurdle)) return 0;
  if (c.whole) return pl?.room !== undefined && !(pl.room >= 1) ? 0 : 1;   // V3WAY s.5: one whole level; staff, cash, start limit and room decide whether
  let size = projectSize(c.scale, u.ret, u.hurdle);
  if (c.maxSize !== undefined) return Math.min(size, c.maxSize);
  size = Math.max(INVEST.MIN_SIZE, size);
  if (pl?.room !== undefined) size = Math.min(size, pl.room);
  return size;
}

/**
 * queuedCheck(ctx, n, q) -> { drop: code } | { wait: code } | { size }: investment audit M8 (a), owner answer of 16 Dec
 * 2026: an AI nation's queued state_build item q { state, type, size } is checked by the private rules again when it
 * would start (fiscal/statebuild.js startQueued): the candidate must still pass placeHold (else drop: its hold code,
 * or 'not_buildable'); size = min(q.size, sizeOf), capped by the free workers (staffCap; under MIN_SIZE drop
 * 'no_staff'); no limit on how many sites are live in a state (the cap of 2 was removed: Raymond, 17 Dec 2026)
 * No limit on materials owed: prices and the build time decide (Raymond, 17 Dec 2026).
 * P10 rail lines (q.leg) keep their own placement: { size: q.size }. Player items are not checked (the caller).
 */
export function queuedCheck(ctx, n, q) {
  const { world, tables } = ctx;
  if (q.leg >= 0 || q.type === rail.RAIL_TYPE || q.type === CONSTRUCTION) return { size: q.size };   // rail has its own placement; the construction sector is the state's own (worksConstruction)
  if (q.freight) return { size: q.size };   // a freight carrier ordered where freight turns goods away (ai/gaps.js worksFreight, 17 Dec 2026): the state's, like the sector
  const c = candidates(ctx, n, n, null, false, q).find((x) => x.state === q.state && x.type === q.type && x.leg === undefined);
  if (!c) return { drop: 'not_buildable' };
  const why = placeHold(c);
  if (why) return { drop: why };
  const mn = minSizeOf(c);
  let size = Math.min(q.size, sizeOf(c));
  if (c.place?.staff?.prof >= 0) size = staffCap(c, size);
  if (!(size >= mn)) return { drop: 'no_staff' };
  return { size: c.whole ? 1 : size };
}

/** Placement verdict before cash and materials, using the same minimum as plan(). */
export function investorHold(c) {
  return placeHold(c) ?? (staffCap(c, Infinity) < minSizeOf(c) ? 'no_staff' : null);
}

/**
 * staffCap(c, size, promised = 0) -> size capped by the workers free to staff it (owner rule 1, "where it can be
 * staffed"): min(size, (free - promised) ÷ perCap) on the candidate's main staff line; size unchanged with no limit.
 */
export function staffCap(c, size, promised = 0) {
  const st = c.place?.staff;
  if (!st || !(st.prof >= 0) || !(st.perCap > 0)) return size;
  return Math.min(size, Math.max(0, st.free - promised) / st.perCap);
}

/**
 * siteLimit(ctx, n) -> { cp, cap, staffed, limit, open }: Victoria 3's cap on queued production constructions (00_ai.txt
 * CONSTRUCTION_MAX_NUM_PRODUCTION_BUILDING_CONSTRUCTIONS_BASE / _SCALED, "scaled by construction production"; Raymond,
 * 18 Dec 2026). cp = the points a week n's sector makes now: open levels x its method's points per level x staffing x its
 * input factor, as V3 counts the construction a short sector really produces (the cap on its open capacity, cap, let a
 * sector at a 65% input factor open half again the sites its points can feed: the newest waited with their money tied up);
 * limit = 1 + 0.05 x cp; open = the
 * private owners' live production sites (one site is one construction, whatever its levels; state sites, rail legs,
 * the sector's own sites and method switches are not counted). limit is Infinity in tables without the sector.
 */
export function siteLimit(ctx, n, buildings = ctx.world.buildings) {
  const { world, tables } = ctx;
  const k = serviceOf(tables);
  let open = 0;
  for (const site of world.sites ?? []) {
    if (!isLive(site) || site.retool || site.leg >= 0 || site.type === rail.RAIL_TYPE || site.type === CONSTRUCTION) continue;
    if ((site.ownerType ?? HOLDER.OWNERS) !== HOLDER.OWNERS || world.states.nation[site.state] !== n) continue;
    open += 1;
  }
  if (k < 0) return { cp: 0, cap: 0, staffed: 0, limit: Infinity, open };
  let cp = 0, cap = 0, staffed = 0;
  for (const bd of buildings) {
    if (bd.type !== CONSTRUCTION || bd.closed || world.states.nation[bd.state] !== n) continue;
    const o = recipeOf(tables, bd).outputs.find((x) => x.item.kind === 'service' && x.item.idx === k);
    if (!o) continue;
    cap += o.perCap * openCap(bd);
    const running = o.perCap * openCap(bd) * (bd.run ?? 1);
    staffed += running;
    cp += running * (bd.inFactor ?? 1);
  }
  return { cp, cap, staffed, limit: INVEST.SITES_BASE + INVEST.SITES_PER_CP * cp, open };
}

// mixLock without a state reads just the technology and law rows and
// active bloc principles. Recheck those inputs per planning pass. State
// rivers, prices, margins and the live method are always read at valuation.
const preparedMixes = new WeakMap();
export function planningMixes(world, tables) {
  let entries = preparedMixes.get(world);
  if (!entries || entries.tables !== tables) {
    entries = { tables, nations: [] };
    preparedMixes.set(world, entries);
  }
  const seen = [], width = tables.techs?.rows.length ?? 0;
  return (n, type) => {
    if (!seen[n]) {
      const tech = world.nations?.tech?.slice(n * width, (n + 1) * width);
      const laws = world.politics?.law?.slice(n * NLG, (n + 1) * NLG);
      const key = [tech?.join(','), laws?.join(','), JSON.stringify(blocOfActive(world, n)?.principles)].join('|');
      if (entries.nations[n]?.key !== key) entries.nations[n] = { key, open: openMixes(world, tables) };
      seen[n] = entries.nations[n].open;
    }
    return seen[n](n, type);
  };
}

export function prepareInvestment(world, tables, part) {
  if (!world.fin || !tables.methods || part >= 3) return;
  const open = planningMixes(world, tables);
  for (let n = part; n < world.dims.nNations; n += 3) {
    for (const row of typeRows(tables)) {
      if (!isTestModel(row) && !buildHold(world, tables, n, 0, row)) open(n, row.id);
    }
  }
}

export function plan(ctx) {
  for (const _ of planDays(ctx)) { /* synchronous planner */ }
}
/**
 * plan(ctx): at month end reopen mothballed levels first. Rank feasible private
 * projects by priority and reprice affected choices after each commitment.
 * Owners pay from the pool, borrowing the shortfall if possible. Existing
 * financing, staffing, deposit and site limits still apply.
 */
export function* planDays(ctx) {
  const { world, tables } = ctx;
  const inv = world.invest;
  const { nStates: nS, nNations: nN, nGoods: nG } = world.dims;
  if (inv.unfunded?.length !== nN) { inv.unfunded = new Float64Array(nN); inv.unfundedCost = new Float64Array(nN); }
  inv.unfunded.fill(0); inv.unfundedCost.fill(0);
  // Planning starts sites and changes methods, but building ownership stays fixed.
  // Location and order stay fixed during planning. Read mutable capacity, methods,
  // staffing and live sites anew for each host after the previous owner's starts.
  const banksByHost = [];
  const byHost = Array.from({ length: nN }, () => []);
  const scan = { open: planningMixes(world, tables), indices: Array.from({ length: nN }, () => []), buyers: [], waiting: [], prices: new Map(), keys: new Map() };
  const byOwner = Array.from({ length: nN }, () => []);
  for (let i = 0; i < world.buildings.length; i++) {
    const b = world.buildings[i];
    const host = world.states.nation[b.state];
    byOwner[b.ownerNation ?? host]?.push(i);
    scan.indices[host]?.push(i);
    byHost[host]?.push(b);
  }
  const roomLeft = new Float64Array(nN);
  for (let m = 0; m < nN; m++) roomLeft[m] = Math.max(0, world.banks?.room?.[m] ?? 0);
  // Share owner reviews across Thursday, Friday and Saturday. Thursday
  // also closes services and finance, Saturday still runs population.
  if (!nN) { yield 'early investment'; yield 'investment'; }
  for (let n = 0; n < nN; n++) {
    if (n === Math.floor(nN / 7)) yield 'early investment';
    if (n === Math.floor(3 * nN / 4)) yield 'investment';
    // P5-politics: no private starts (Planned economy); inv.banPrivate: debug toggle, no private starts in any nation
    const priv = HOOKS.privateInvest(world, n) !== 0 && !inv.banPrivate;
    const moth = hasMoth(world, n, byHost[n]);
    const audit = buildAudit(ctx, n, 'owners');
    if (!priv) audit?.finish(inv.banPrivate ? 'private_disabled' : 'private_banned');
    if (!priv && !moth) continue;
    const cands = candidates(ctx, n, n, priv ? audit : null, priv, null, scan);
    if (moth) reopen(ctx, n, cands);                          // owner answer E: mothballed levels first
    if (!priv) continue;
    // foreign investment (Trade League Foreign investment 3, politics/rank.js investRight): projects in fellow members of lower rank are
    // valued in their states and market (candidates' host) and ranked with the home ones by priority, as V3's one investment pool
    const hosts = investHosts(world, tables, n);
    for (const h of hosts) if (HOOKS.privateInvest(world, h) !== 0) {
      audit?.scan(h);
      for (const c of candidates(ctx, n, h, audit, true, null, scan)) cands.push(c);
    }   // none where the host's law allows no private building
    // the government queue keeps its levels (17 Dec 2026): private owners may not start on the room a waiting state project needs,
    // or under Laissez-faire they take it first and the project waits until it is dropped for 'no_room'
    for (const c of cands) {
      const pl = c.place;
      if (pl?.room === undefined || c.leg !== undefined) continue;
      const held = queuedLevels(ctx, c.state, c.type);
      if (!(held > 0)) continue;
      pl.room = Math.max(0, pl.room - held);
    }
    // the whole pool, highest priority first, as in Victoria 3 (Raymond, 18 Dec 2026: no monthly share); investMult (events, mood,
    // capital strike) can only hold part of it back: owners never commit more than they hold
    let budget = poolBudget(world, n);
    const conf = confOf(world, n);
    let blocked = null;
    const block = (c, why) => { if (!blocked) blocked = { c, why }; };
    const unf = (cost) => { inv.unfunded[n] += 1; inv.unfundedCost[n] += cost; };   // beat the rate, found no money: the unfunded queue
    const peasantsUsed = new Map();
    const promised = new Map();                               // su promised this month per 'state|profession'
    // Free method changes go first. Draw once per type and state per round,
    // so repricing a neighbour never rerolls an unrelated choice.
    const sw = switchCandidates(ctx, n, hurdle(cheapestRate(ctx, n)), byOwner[n], byHost[n]);
    // V3 exposes 10 x 2 for type and 0.5 x 1.5 for state, but no draw
    // distribution. Treat them as symmetric percentage ranges here.
    const rng = ctx.rng?.stream('private-investment'), types = new Map(), states = new Map();
    const draw = (map, key, width) => {
      if (!map.has(key)) map.set(key, rng ? rng.range(1 - width, 1 + width) : 1);
      return map.get(key);
    };
    const queue = cands.map(c => {
      const variation = c.priority ? draw(types, c.type, 0.20) * draw(states, c.state, 0.0075) : 1;
      return { c, ret: c.perUnit.ret, variation, score: (c.priority?.score ?? c.perUnit.ret) * variation };
    });
    for (const change of sw) queue.push({ ...change, score: Infinity });
    const rank = (x, y) => y.score - x.score || y.ret - x.ret;
    queue.sort(rank);
    // the site limit is the nation whose construction sector builds the site: the state's (points are bought in its market), so a foreign site counts in the host's
    const lims = new Map();
    const limOf = (x) => { let L = lims.get(x); if (!L) { const l = siteLimit(ctx, x, byHost[x]); L = { limit: l.limit, open: l.open }; lims.set(x, L); } return L; };
    let skipped = 0;
    while (queue.length) {
      const it = queue.shift();   // highest priority first; re-ranked after each start (below)
      if (it.sw) {
        const outcome = fundSwitch(ctx, n, it, { budget, roomLeft, conf, unf, set: (v) => { budget = v; } });
        audit?.switch(it, outcome);
        continue;
      }
      skipped++;
      const c = it.c;
      const u = c.perUnit, pl = c.place;
      if (c.priority) c.priority = { ...c.priority, variation: it.variation, score: it.score };
      const sk = `${c.state}|${pl.staff.prof}`;
      const reserved = (promised.get(sk) ?? 0) + (pl.staff.pool ? peasantsUsed.get(c.state) ?? 0 : 0);
      const { why, size, planned, cost, equity, loan, lender, k } = privateQuote(ctx, n, c, budget, roomLeft, reserved, banksByHost);
      const lim = limOf(c.host ?? n);
      const full = c.leg === undefined && c.type !== rail.RAIL_TYPE && !(lim.open < lim.limit);
      if (why || full) {
        const reason = full && (!why || why === 'owners_cash') ? 'site_limit' : why;
        audit?.record(c, reason, { room: pl.room, employment: pl.employ, ...lim });
        if (reason === 'owners_cash') unf(planned * u.cost / k);
        if (reason !== 'below_hurdle') block(c, reason);
        else if (u.raw > u.hurdle) block(c, 'shortage');
        continue;
      }
      budget -= equity / k;
      if (pl.staff.prof >= 0) {
        const total = (promised.get(sk) ?? 0) + size * pl.staff.perCap;
        const local = Math.min(total, pl.staff.free - (pl.staff.pool ?? 0));
        promised.set(sk, local);
        if (total > local) peasantsUsed.set(c.state, (peasantsUsed.get(c.state) ?? 0) + total - local);
      }
      if (lender) roomLeft[lender.bank] -= lender.amt;
      const i = startSite(ctx, {
        state: c.state, type: c.type, owner: n, size, cost, equity, loan,
        bank: lender ? lender.bank : -1, rate: lender ? lender.rate : 0, priority: false, leg: c.leg, end: c.end,
      });
      ctx.reason({
        kind: 'invest', actor: { type: 'owners', id: n }, act: 'build',
        target: { type: 'building', id: c.type }, where: { state: c.state }, amount: size,
        because: [
          { factor: 'expected_return', value: u.ret }, { factor: 'hurdle', value: u.hurdle },
          { factor: 'investment_priority', value: it.score },
          { factor: 'profit_trend', value: u.trend }, { factor: 'open_sites', value: lim.open }, { factor: 'site_limit', value: lim.limit },
          ...(c.host !== undefined ? [{ factor: 'foreign_investment_in', value: tables.nations.rows[c.host]?.name ?? tables.nations.rows[c.host]?.id ?? String(c.host) }] : []),   // Trade League Foreign investment 3: a lower-ranked member
          { factor: 'build_years', value: u.T ?? 0 }, { factor: 'conf', value: conf },
          ...(pl.staff.prof >= 0 ? [{ factor: 'free_workers', value: pl.staff.free }] : []), ...(pl.newLine ? [{ factor: 'imports', value: pl.buys - pl.makes }] : []),
        ],
        site: i,
      });
      audit?.record(c, 'highest_priority', { site: i, size, equity, loan, ...lim, skipped: skipped - 1,
        score: it.score, variation: it.variation, nextScore: queue.find(x => x.c)?.score }, true);
      skipped = 0;
      if (c.leg === undefined && c.type !== rail.RAIL_TYPE) lim.open += 1;
      // Forecast (Raymond, 18 Dec 2026; forecast.js): the level just started counts as queued before the next candidate is valued,
      // so the rest see the lower forecast, as Victoria 3's list updates when you queue; items sharing a good are valued again
      const bk = c.book ?? cands.fc;   // the forecast book of the candidate's market (home, or the host's)
      if (bk && c.reprice) {
        bk.add(c.state, c.type, size);
        const changed = [...c.keys];
        for (const x of queue) if (x.c?.reprice && x.c.book === bk && changed.some((q) => x.c.keys.has(q))) {
          x.c.reprice();
          audit?.changed(x.c, x.ret);
          x.ret = x.c.perUnit.ret;
          x.score = (x.c.priority?.score ?? x.ret) * x.variation;
        }
        queue.sort(rank);
      }
      if (size < planned) {
        ctx.reason({
          kind: 'invest', actor: { type: 'owners', id: n }, act: 'shrink',
          target: { type: 'building', id: c.type }, where: { state: c.state }, amount: size,
          because: [{ factor: 'owners_cash', value: equity }],
        });
      }
    }
    audit?.finish();
    noteHold(ctx, n, blocked?.c ?? null, blocked?.why);
  }
}

const methodsByType = new WeakMap();
/**
 * methodsOf(tables, type) -> [{ id, recipe }] of the type's method mixes (core/pm.js: every gate-legal technique x power x
 * labour x secondary; a type without steps lists its techniques, tables order); [] without a methods table.
 */
function methodsOf(tables, type) {
  let m = methodsByType.get(tables);
  if (!m) { m = new Map(); methodsByType.set(tables, m); }
  let list = m.get(type);
  if (!list) {
    list = [];
    if (tables.methods) for (const p of legalMixes(tables, type)) {
      const id = idOf(tables, p), recipe = recipeById(tables, id);
      if (recipe) list.push({ id, recipe });
    }
    m.set(type, list);
  }
  return list;
}

/**
 * equipBill(tables, row, methodId, fromId) -> [{ g, id, q }] goods per level that retooling a building of type `row` to the
 * method buys (DEPEASANTING s.8). Technique: the methods table's equipment list when the technique has one, else
 * EQUIP_SHARE (50%) of the building's per-level material bill; none when the technique is the one already running (fromId).
 * Power, labour and secondary steps: the equipment of every step above the one running (from its default step when fromId
 * is absent), as the methodsteps table lists it; stepping down buys nothing.
 */
export function equipBill(tables, row, methodId, fromId) {
  const to = partsOf(tables, methodId), from = fromId != null ? partsOf(tables, fromId) : null;
  const tid = to?.technique ?? methodId;
  const list = [];
  if (!from || from.technique !== tid) {
    const mrow = tables.methods?.rows?.[tables.methods?.index?.get(tid)];
    const listed = Array.isArray(mrow?.equipment) && mrow.equipment.length ? mrow.equipment : null;
    const bill = row.build?.fullBill ? row.build.fullBill.map((m) => ({ id: m.good, q: m.qty })) : matPerUnit(tables, row);   // the whole bill, before it was split into fittings and construction points
    list.push(...(listed ?? bill.map((m) => ({ good: m.id, qty: m.q * INVEST.EQUIP_SHARE }))));
  }
  for (const g of stepGroupsOf(tables, row.id)) {
    const t = to?.[g] ? stepRow(tables, to[g]) : null;
    if (!t) continue;
    const f = from?.[g] ? stepRow(tables, from[g]) : null, f0 = f ? f.step : 0;
    for (const s of stepsOf(tables, row.id, g)) if (s.step > f0 && s.step <= t.step) list.push(...(s.equipment ?? []));
  }
  const sum = new Map();
  for (const m of list) sum.set(m.good, (sum.get(m.good) ?? 0) + m.qty);
  const out = [];
  for (const [good, qty] of sum) {
    const g = tables.goods.index.get(good);
    if (g !== undefined && qty > 0) out.push({ g, id: good, q: qty });
  }
  return out;
}

/** levelsByMethod(ctx, n) -> Map 'nation|type' -> { total levels, by: Map(recipe -> levels on it) }: the nation's know-how table. */
function levelsByMethod(ctx, n, hosted) {
  const { world, tables } = ctx, nat = world.states.nation, out = new Map();
  for (const bd of hosted) {
    if (bd.closed || bd.plot || !(bd.capacity > 0)) continue;
    if (nat[bd.state] !== n) continue;
    const key = `${nat[bd.state]}|${bd.type}`;
    let e = out.get(key);
    if (!e) out.set(key, e = { total: 0, by: new Map() });
    const r = recipeOf(tables, bd);
    e.total += bd.capacity;
    e.by.set(r, (e.by.get(r) ?? 0) + bd.capacity);
  }
  return out;
}

/** liveRetools(world) -> Set of building indices with a retool site under way. */
export function liveRetools(world) {
  const s = new Set();
  for (const site of world.sites ?? []) if (site.retool && isLive(site)) s.add(site.retool.b);
  return s;
}

/**
 * rampWeeks(world, tables, site) -> weeks of the learning ramp of a finished retool site: R = 3 + 9 x (1 - k) months,
 * k = the share of the building type's levels in the nation already on the method now (the retooled building itself counts
 * in the total, on its old method). Nothing is scripted: know-how is what the nation's buildings already run.
 */
function rampWeeks(world, tables, site) {
  const bd = world.buildings[site.retool.b];
  if (!bd) return 1;
  const n = world.states.nation[bd.state], rec = recipeById(tables, site.retool.method);
  let tot = bd.capacity, on = 0;
  for (const o of world.buildings) {
    if (o === bd || o.closed || o.plot || !(o.capacity > 0) || o.type !== bd.type || world.states.nation[o.state] !== n) continue;
    tot += o.capacity;
    if (recipeOf(tables, o) === rec) on += o.capacity;
  }
  return rampMonths(tot > 0 ? on / tot : 0) * 52 / 12;
}

/**
 * switchCandidates(ctx, n, need) -> candidates for nation n's production method switches, ranked in plan() with the
 * building projects (DEPEASANTING s.8). A private (owners') building with another open method: gain a year per level at
 * today's wages and prices (marginWeek, current vs alternative; owners do not foresee other switchers) over the cost
 * per level = the equipment bill at today's prices + the ramp's lost output (output 50% rising to 100% over R months
 * loses (1 - RAMP_START) / 2 of R months of the new method's output). ret = gain / cost; kept when it beats the rate
 * `need`. One candidate per building (its best method). Only fuel and secondary-group choices (pm.js priceSwitch; Raymond 18 Dec
 * 2026): every other step moves once, at the tech unlock (upgradeOnUnlock), so owners never flip a ladder back and forth on price.
 * The 8-week lock, a retool under way and a method the player set (bd.playerMethod) keep a building out.
 */
export function switchCandidates(ctx, n, need, owned = ctx.world.buildings.keys(), hosted = ctx.world.buildings) {
  const { world, tables } = ctx;
  if (!tables.methods?.rows?.length || !tables.techs) return [];
  if (HOOKS.privateInvest(world, n) === 0 || world.nations.econ?.[n] === 3) return [];
  const nG = world.dims.nGoods, out = [];
  let lv = null, busy = null;
  const open = new Map(), margins = new Map();   // per call: the type's mixes open to n; margin per (state, recipe)
  const marginOf = (s, r) => { const k = `${s}|${r.id}`; let v = margins.get(k); if (v === undefined) margins.set(k, v = marginWeek(world, tables, s, r)); return v; };
  for (const b of owned) {
    const bd = world.buildings[b];
    if (!ownersRetool(world, tables, n, bd)) continue;
    if (world.week < nextSwitchWeek(bd, b)) continue;   // each building's own lock, 8 weeks give or take 4 (no thundering herd)
    let alts = open.get(bd.type);
    if (!alts) open.set(bd.type, alts = methodsOf(tables, bd.type).filter((a) => !mixLock(world, tables, n, a.id)));
    if (alts.length < 2) continue;
    busy ??= liveRetools(world);
    if (busy.has(b)) continue;
    lv ??= levelsByMethod(ctx, n, hosted);
    const cur = recipeOf(tables, bd), curM = marginOf(bd.state, cur);
    const ent = lv.get(`${n}|${bd.type}`);
    let best = null;
    for (const a of alts) {
      if (a.recipe === cur || a.id === bd.method) continue;
      if (!priceSwitch(tables, bd.method, a.id)) continue;   // a ladder step waits for its tech unlock (upgradeOnUnlock)
      if (needsRiver(tables, a.id) && !hasRiver(tables, bd.state)) continue;   // a water wheel needs a river in the state
      const gain = (marginOf(bd.state, a.recipe) - curM) * 52;
      if (!(gain > 0)) continue;
      // Raymond 17 Dec 2026: a switch costs nothing and takes no time, so any gain pays; the owners take the best one
      const k = ent && ent.total > 0 ? (ent.by.get(a.recipe) ?? 0) / ent.total : 0;
      if (!best || gain > best.gain) best = { sw: true, ret: Infinity, b, alt: a, gain, lost: 0, k, levels: bd.capacity, bill: [], equipVal: 0 };
    }
    if (best) out.push(best);
  }
  return out;
}

/**
 * openingMethod(world, tables, n, type, s) -> the method a new building of `type` in state s of nation n opens on: of the mixes
 * open to n there (techs, gates, river), the one that earns most at this week's prices and wages; null without a methods table.
 * Opening is a decision point like a tech unlock (Raymond 18 Dec 2026): after it the building moves up only when a tech is learned.
 */
export function openingMethod(world, tables, n, type, s, open = null) {
  if (!tables.methods?.rows?.length) return null;
  const ok = open ? open(n, type) : null;
  let best = null, bestM = -Infinity;
  for (const a of methodsOf(tables, type)) {
    if (ok ? !ok.has(a.id) || (needsRiver(tables, a.id) && !hasRiver(tables, s)) : mixLock(world, tables, n, a.id, s)) continue;
    const m = marginWeek(world, tables, s, a.recipe);
    if (m > bestM) { best = a.id; bestM = m; }
  }
  return best;
}

/**
 * openMixes(world, tables) -> open(n, type): the Set of type's mix ids nation n may run anywhere (mixLock with no state), worked
 * out once per nation x type (speed, 19 Dec 2026). mixLock's river check comes last, so open here and the state's river test
 * give mixLock's answer for that state. Valid while no tech, law or principle changes: one caller's pass over the world.
 */
export function openMixes(world, tables) {
  const memo = new Map();
  return (n, type) => {
    const k = n + '|' + type;
    let ok = memo.get(k);
    if (!ok) memo.set(k, ok = new Set(methodsOf(tables, type).filter((a) => !mixLock(world, tables, n, a.id)).map((a) => a.id)));
    return ok;
  };
}

/** ownersRetool(world, tables, n, bd) -> building bd is nation n's owners' to retool: open, staffed capacity, not a plot, held or
 * ramping, not bank-held, not public, and no method the player set (bd.playerMethod: the owners keep it, as in Victoria 3). */
function ownersRetool(world, tables, n, bd) {
  if (bd.closed || bd.plot || bd.hold || bd.ramp || bd.bankHeld || !(bd.capacity > 0) || bd.playerMethod) return false;
  // the largest holder's owners set the method (design/ownership-investment.md), a foreign one too (foreign investment, politics/rank.js)
  if ((bd.ownerNation ?? world.states.nation[bd.state]) !== n || (bd.ownerType ?? HOLDER.OWNERS) !== HOLDER.OWNERS) return false;
  const row = tables.buildings?.rows[tables.buildings.index.get(bd.type)];
  return !!row && !row.public;
}

/**
 * upgradeOnUnlock(ctx, n, b, ids) -> the method building b moved to, or null. Called once when nation n learns a tech that
 * opens a step above b's method (research/automethods.js; Raymond 18 Dec 2026): ids are the legal mixes that step makes. The
 * owners take the one that earns most at this week's prices and wages, only if it beats the method in use; else b keeps its
 * method until the next tech in that group, or the player. Free and instant, like every switch; the 8-week lock does not apply.
 */
export function upgradeOnUnlock(ctx, n, b, ids, why = 'tech_unlock') {
  const { world, tables } = ctx, bd = world.buildings[b];
  if (!ids.length || HOOKS.privateInvest(world, n) === 0 || world.nations.econ?.[n] === 3) return null;
  if (!ownersRetool(world, tables, n, bd) || liveRetools(world).has(b)) return null;
  const cur = recipeOf(tables, bd), kE = eosMult(world, tables, bd);   // economy of scale (scale.js) scales goods, not staff
  let best = null, bestM = marginWeek(world, tables, bd.state, cur, itemPrice, itemPrice, kE);
  for (const id of ids) {
    const r = recipeById(tables, id);
    if (!r || r === cur) continue;
    const m = marginWeek(world, tables, bd.state, r, itemPrice, itemPrice, kE);
    if (m > bestM) { best = id; bestM = m; }
  }
  if (!best) return null;
  const gain = (bestM - marginWeek(world, tables, bd.state, cur, itemPrice, itemPrice, kE)) * 52;
  firms.switchNow(ctx, b, best);
  ctx.reason({ kind: 'invest', actor: { type: 'owners', id: n }, act: 'retool', target: { type: 'building', id: bd.type }, where: { state: bd.state }, amount: 0,
    because: [{ factor: why, value: 1 }, { factor: 'gain_year_per_level', value: gain }] });
  return best;
}

/**
 * nextSwitchWeek(bd, b) -> the first week the owners may switch building b again (Raymond 17 Dec 2026): METHOD_LOCK_WEEKS give or
 * take METHOD_LOCK_JITTER after its last switch, drawn per building and switch, so owners who see the same price move do not all
 * switch in the same month. A building never switched is first free in week 0 to 2 x JITTER, spreading the opening wave too.
 * A fixed hash, not the sim's random stream, so a run replays the same and other draws do not shift.
 */
export function nextSwitchWeek(bd, b) {
  const J = INVEST.METHOD_LOCK_JITTER, k = mix32(b * 2654435761 + (bd.methodWeek ?? -1) * 40503) % (2 * J + 1);
  return bd.methodWeek == null ? k : bd.methodWeek + INVEST.METHOD_LOCK_WEEKS - J + k;
}
const mix32 = (x) => { x = Math.imul(x ^ (x >>> 16), 0x45d9f3b); x = Math.imul(x ^ (x >>> 16), 0x45d9f3b); return (x ^ (x >>> 16)) >>> 0; };

/** fundSwitch(ctx, n, it, o): fund one switch candidate from the owners' pool, as a building project is funded (the pool
 * pays as far as it reaches, the shortfall is borrowed); no money or bank room -> it joins the unfunded queue. o = { budget, roomLeft, conf, unf, set }. */
function fundSwitch(ctx, n, it, o) {
  const { world } = ctx;
  if (!(it.equipVal > 0)) {   // free and instant (Raymond 17 Dec 2026): no money, no site
    const bd = world.buildings[it.b];
    firms.switchNow(ctx, it.b, it.alt.id);
    ctx.reason({ kind: 'invest', actor: { type: 'owners', id: n }, act: 'retool', target: { type: 'building', id: bd.type }, where: { state: bd.state }, amount: 0,
      because: [{ factor: 'gain_year_per_level', value: it.gain }, { factor: 'know_how', value: it.k }, { factor: 'conf', value: o.conf }] });
    return 'free_switch';
  }
  const mats = {};
  for (const m of it.bill) {
    const q = m.q * it.levels;
    mats[m.id] = q;
  }
  const cost = it.equipVal, h = world.states.nation[world.buildings[it.b].state], k = hostRate(world, n, h);   // a foreign-owned building: priced in the host's money
  let equity = Math.min(cost, Math.max(0, o.budget) * k), loan = cost - equity, lender = null;
  if (loan > EPS) {
    lender = findLender(ctx, h, loan, o.roomLeft);
    if (!lender) { o.unf(cost / k); return 'switch_unfunded'; }               // a switch is not shrunk: no bank room for the shortfall, it waits
  } else loan = 0;
  o.set(o.budget - equity / k);
  if (lender) o.roomLeft[lender.bank] -= lender.amt;
  const bd = world.buildings[it.b];
  const i = startRetool(ctx, { b: it.b, method: it.alt.id, owner: n, ownerType: HOLDER.OWNERS, mats, cost, equity, loan, bank: lender ? lender.bank : -1, rate: lender ? lender.rate : 0 });
  ctx.reason({ kind: 'invest', actor: { type: 'owners', id: n }, act: 'retool', target: { type: 'building', id: bd.type }, where: { state: bd.state }, amount: cost,
    because: [{ factor: 'expected_return', value: it.ret }, { factor: 'hurdle', value: hurdle(cheapestRate(ctx, n)) },
      { factor: 'gain_year_per_level', value: it.gain }, { factor: 'ramp_loss_per_level', value: it.lost }, { factor: 'know_how', value: it.k }, { factor: 'conf', value: o.conf }], site: i });
  return 'paid_switch';
}

/**
 * startRetool(ctx, { b, method, owner, ownerType, mats, cost, equity, loan, bank, rate }) -> site index. A method switch is a
 * project (DEPEASANTING s.8): a site on building b with the equipment bill `mats` ({ good id: qty }) to buy from the
 * market and no crews; shortages delay it. When the goods are in, the building takes the method and its learning ramp
 * starts (firms.finishRetool). The 8-week lock runs from the order. Shared by the owners' funding and the set_method command
 * (the state pays: ownerType TREASURY, equity pre-funds the bill).
 */
export function startRetool(ctx, spec) {
  const { world } = ctx, bd = world.buildings[spec.b];
  const i = startSite(ctx, { state: bd.state, type: bd.type, owner: spec.owner, ownerType: spec.ownerType, purpose: 'retool', size: bd.capacity,
    cost: spec.cost, equity: spec.equity ?? 0, loan: spec.loan ?? 0, bank: spec.bank ?? -1, rate: spec.rate, priority: false,
    retool: { b: spec.b, method: spec.method, mats: spec.mats } });
  bd.methodWeek = world.week;
  return i;
}

/** hasMoth(world, n) -> true when a building in a state of nation n has a mothballed level (owner answer E). */
function hasMoth(world, n, buildings) {
  const nat = world.states.nation;
  for (const bd of buildings) if (!bd.closed && !bd.plot && nat[bd.state] === n && !bd.hold && mothCap(bd) > 0) return true;
  return false;
}

/**
 * reopen(ctx, n, cands): month end, before the owners' plans (owner answer E of 16 Dec 2026; money.md s.7 "a
 * mothballed level ... can reopen"). Collapse stage 1 B4: reopening is not a gate. Each building in nation n's states with
 * a mothballed level that the player is not holding (bd.hold) reopens ONE level (firms.reopenLevel), whatever the return;
 * only the player idles levels now, so this clears old saves and the start data. The reason records the type's return
 * and hurdle when a candidate exists (info only). Staff are hired by the labour rules from next week.
 */
export function reopen(ctx, n, cands) {
  const { world } = ctx, nat = world.states.nation;
  const best = new Map();
  for (const c of cands ?? []) { const k = `${c.state}|${c.type}`; if (!best.has(k)) best.set(k, c); }   // sorted: best first
  for (let b = 0; b < world.buildings.length; b++) {
    const bd = world.buildings[b];
    if (bd.closed || bd.plot || nat[bd.state] !== n || bd.hold || !(mothCap(bd) > 0)) continue;
    const c = best.get(`${bd.state}|${bd.type}`);
    firms.reopenLevel(ctx, b, c ? [{ factor: 'expected_return', value: c.perUnit.ret }, { factor: 'hurdle', value: c.perUnit.hurdle }] : []);
  }
}

/**
 * startSite(ctx, { state, type, owner, size, cost, equity, loan, bank, priority }) -> site index.
 * Pushes the site record; owners' equity paid OWNERS[owner] -> SITE now; the loan is a credit line drawn weekly
 * (banks.newLoan kind 'site', principal grows with draws); crewWeeks and materials from the buildings table
 * (test model: buildLabourWeeks, buildIron x size); weeks = buildWeeks(crewWeeks).
 */
export function startSite(ctx, spec) {
  const { world, tables } = ctx;
  const row = typeRows(tables)[tables.buildings.index.get(spec.type)];
  // V3WAY s.5: a site of the full tables (not rail legs) is whole levels: one for private sites (planned at 1), the nearest
  // whole number (at least 1) for state works / queued items; cost, equity and loan scale with it
  if (!spec.retool && !isTestModel(row) && !(spec.leg >= 0) && spec.size > 0 && spec.size !== Math.max(1, Math.round(spec.size))) {
    const lv = Math.max(1, Math.round(spec.size)), k = lv / spec.size;
    spec = { ...spec, size: lv, cost: spec.cost * k, equity: (spec.equity ?? 0) * k, loan: (spec.loan ?? 0) * k };
  }
  // Power Bloc principles (consts.js PRINCIPLES): a port costs less (Internal trade), wagon yards and railways less (Construction), a university less (Advanced research):
  // the site's materials and points scale by what the nation's bloc gives (its money is already priced so: projectCost, the owners' candidates);
  // a method switch (retool) is not a build.
  const k = spec.retool ? 1 : buildMult(world, spec.type, spec.state);
  if (k < 1) spec = { ...spec, bloc: k };
  const i = world.sites.length;
  const mat = {}, got = {}, want = {}, gotWeek = {}, rt = spec.retool;   // rt: a method switch (equipment bill, no crews)
  if (rt) for (const id of Object.keys(rt.mats)) { mat[id] = rt.mats[id]; got[id] = 0; want[id] = 0; gotWeek[id] = 0; }
  else for (const mt of matPerUnit(tables, row)) { mat[mt.id] = mt.q * spec.size * (spec.bloc ?? 1); got[mt.id] = 0; want[mt.id] = 0; gotWeek[mt.id] = 0; }
  const cpu = rt ? 0 : crewPerUnit(row) * (spec.bloc ?? 1);
  const rate = projectRate(world, tables, spec.state);
  const site = {
    id: i, type: spec.type, state: spec.state, nation: world.states.nation[spec.state], owner: spec.owner,
    size: spec.size, cost: spec.cost, crewWeeks: cpu * spec.size, workDone: 0,
    mat, got, want, gotWeek, fb: {}, cpWk: 0, cpLast: 0, ownLast: 0, cpSector: 0, cpOwn: 0,   // fb: materials owed for fallback work; cp*: CP bought this week / last week from the sector, done by own crews
    rate, weeks: rt ? 1 : buildWeeks(cpu * spec.size, rate), age: 0, stall: 0, stuck: 0, cash: 0,
    loanId: -1, credit: 0, priority: !!spec.priority, done: false, abandoned: false,
  };
  if (rt) site.retool = { b: rt.b, method: rt.method };
  if (spec.leg !== undefined && spec.leg >= 0) { site.leg = spec.leg; site.end = spec.end ? 1 : 0; }   // P10 rail lines
  if (world.fiscal || spec.ownerType !== undefined) {        // P5-budget: who funds and owns it, and why
    site.ownerType = spec.ownerType ?? HOLDER.OWNERS;
    site.purpose = spec.purpose ?? 'private';
  }
  world.sites.push(site);
  if (spec.equity > 0) {
    if ((site.ownerType ?? HOLDER.OWNERS) === HOLDER.OWNERS) {
      ownersToSite(ctx, spec.owner, i, spec.equity);
    } else pay(world, site.ownerType, spec.owner, HOLDER.SITE, i, spec.equity);
  }
  if (spec.loan > 0 && spec.bank >= 0) {
    const rec = banks.newLoan(ctx, {
      bank: spec.bank, kind: 'site', bType: HOLDER.SITE, bId: i, principal: 0,
      rate: spec.rate ?? banks.loanRate(banks.bankRateOf(world, spec.bank), confOf(world, spec.bank), spec.bank !== site.nation),
    });
    if (rec) { site.loanId = rec.id; site.credit = spec.loan; }
  }
  setWant(ctx, site);
  return i;
}

/** setWant(ctx, site): materials follow work: cumulative target = mat x min(1, (workDone + this week's crews) / crewWeeks). */
function setWant(ctx, site) {
  const crewWk = site.crewWeeks > 0 ? siteRate(site) : 0;
  const frac = site.crewWeeks > 0 ? Math.min(1, (site.workDone + crewWk) / site.crewWeeks) : Math.min(1, (site.age + 1) / Math.max(1, site.weeks));
  const fb = site.fb;   // fallback crews' materials (timber, cloth) are owed in full once the work is done; the bill's fittings follow the work
  for (const id of Object.keys(site.mat)) {
    const f = fb?.[id] ?? 0;
    site.want[id] = Math.max(0, (site.mat[id] - f) * frac + f - site.got[id] - (site.skip?.[id] ?? 0));   // waived: never delivered for work done
  }
}

/**
 * postSiteBuys(ctx, book, s, g): clearing 2.iv(c). For every live site in state s wanting g: buyer HOLDER.SITE,
 * CLS.SITE, qty = want[g] capped by (cash + undrawn credit) / price, bid = the higher of the price and what the nation's
 * construction sector bids for g (its value added, construction.sectorBid), x 1.2 priority. At the price ceiling goods go to
 * the highest bid first: a site bidding only the price came after every building and got almost nothing, so the queue hung
 * (Raymond, 17 Dec 2026: sites bid what the sector bids, and share with it). The site still pays the clearing price.
 * The part of the order not covered by cash is drawn on the credit line first (no money, no purchase).
 */
/** sitesIn(ctx, s) -> indices of world.sites in state s, ascending (speed, 19 Dec 2026: clearing asks once per state x good;
 *  rebuilt when the sites list is replaced or grows). */
function sitesIn(ctx, s) {
  const sites = ctx.world.sites, sc = scratchOf(ctx);
  let x = sc.sitesByState;
  if (!x || x.sites !== sites || x.len !== sites.length) {
    const by = Array.from({ length: ctx.world.dims.nStates }, () => []);
    for (let i = 0; i < sites.length; i++) by[sites[i].state]?.push(i);
    x = sc.sitesByState = { sites, len: sites.length, by };
  }
  return x.by[s] ?? [];
}

// Reserve limited treasury cash only within this book. Settlement pays the
// actual fill at its clearing price, so waiting sites never park an advance.
function governmentOrder(world, site, want, price, reserved) {
  const n = site.owner;
  if (!world.fiscal?.worksAutoPause?.[n] || !(price > 0)) return want;
  const used = reserved.get(n) ?? 0;
  const qty = Math.min(want, (site.cash + Math.max(0, world.nations.treasury[n] - used)) / price);
  reserved.set(n, used + Math.max(0, qty * price - site.cash));
  return qty;
}

export function fundSitePurchase(ctx, i, cost) {
  const site = ctx.world.sites[i];
  if (cost > site.cash && stateFunded(ctx, site)) payShortfall(ctx, i, cost - site.cash);
}

export const siteQuantity = (want, cash, credit, committed, bid) => Math.min(want, Math.max(0, cash + credit - committed) / bid);

export function drawForAward(ctx, i, cost) {
  const site = ctx.world.sites[i];
  if (stateFunded(ctx, site)) return;
  const need = cost - site.cash;
  if (need > EPS && draw(ctx, i, need) + EPS < need) throw new Error('Site credit changed during clearing');
}

export function postSiteBuys(ctx, book, s, g, commitments = null) {
  const { world, tables } = ctx;
  const sites = world.sites;
  if (!sites?.length) return;
  const id = tables.goods.rows[g].id;
  const i0 = s * world.dims.nGoods + g, price = Math.max(world.markets.price[i0], world.markets.pe?.[i0] ?? 0);
  if (!(price > 0)) return;
  const bid = Math.max(price, sectorBid(world, s, g));
  const indices = sitesIn(ctx, s);
  if (!indices.length) return;
  const reserved = new Map();
  for (const i of indices) {
    const site = sites[i];
    if (!isLive(site)) continue;
    const w = site.want[id];
    if (!(w > EPS)) continue;
    const gov = stateFunded(ctx, site);   // a government site: the treasury pays what its cash is short of, at this week's price
    // review 18 Dec 2026: budgeted at its own bid, the most it can pay (the clearing price is never above it), so it can't overdraw
    const b = bid * (site.priority ? INVEST.PRIORITY_BID : 1);
    const credit = commitments && site.credit > 0 && !loanById(ctx, site.loanId) ? 0 : site.credit;
    const qty = gov ? governmentOrder(world, site, w, b, reserved) :
      siteQuantity(w, site.cash, credit, commitments?.[i] ?? 0, b);
    if (!gov && commitments && qty > EPS) {
      commitments[i] += qty * b;
      book.addBuyAt(HOLDER.SITE, i, qty, b, CLS.SITE, -1, -1, -1);
      continue;
    }
    if (!(qty > EPS)) continue;
    const short = qty * b - site.cash;
    if (!gov && short > 0) draw(ctx, i, short);
    const q = gov ? qty : Math.min(qty, Math.max(0, site.cash) / b);
    book.addBuyAt(HOLDER.SITE, i, q, b, CLS.SITE, -1, -1, -1);
  }
}

/**
 * sitePace(site) -> share of its weekly rate a site works: the 50% throughput rule (production.MIN_THROUGHPUT, Victoria 3's
 * shortage penalty; Raymond, 17 Dec 2026): a shortage of materials costs at most half the pace, it never stops the work.
 * = MIN_THROUGHPUT + (1 - MIN_THROUGHPUT) x matFill, matFill = the lowest delivered share of last week's material orders (1 with none).
 * Replaces the stage 1 gate (work waited for materials), which left sites at 10% for good while timber and tools were short.
 */
export function sitePace(site) {
  return MIN_THROUGHPUT + (1 - MIN_THROUGHPUT) * Math.min(1, Math.max(0, site.matFill ?? 1));
}

export function affordablePoints(site, plan, price) {
  return price > 0 ? Math.min(plan, Math.max(0, site.cash + site.credit) / price) : plan;
}

/** hostRate(world, n, h) -> what one unit of n's money buys of h's through the exchange (fxRate less FX_FEE; 1 at home). */
export const hostRate = (world, n, h) => (n === h ? 1 : fxRate(world, n, h) * (1 - FX_FEE));

/**
 * ownersToSite(ctx, n, i, amount) -> paid: owners' pool n pays site i `amount` in the site's money, at most what the pool holds; a site abroad
 * (foreign investment, politics/rank.js) is paid through the exchange (payAcross: n's money in, the host's out, less the fee).
 */
export function ownersToSite(ctx, n, i, amount) {
  const { world } = ctx, k = hostRate(world, n, world.sites[i].nation);
  const from = Math.min(amount / k, Math.max(0, world.nations.ownersCash[n]));
  if (!(from > 0)) return 0;
  if (k === 1) { pay(world, HOLDER.OWNERS, n, HOLDER.SITE, i, from); return from; }
  return payAcross(ctx, HOLDER.OWNERS, n, HOLDER.SITE, i, from);
}

/**
 * siteSpeed(world, s) -> V3's state_construction_mult on the weekly construction progress in state s: turmoil (politics.buildMult),
 * the Construction principle and a Bureaucracy surplus. A point bought does this much work (progress()).
 */
export function siteSpeed(world, s) {
  const n = world.states?.nation?.[s];
  return (world.politics?.buildMult?.[s] ?? 1) * (1 + (world.diplo?.blocs?.length && n != null ? principleFx(world, n, 'buildSpeed') : 0))
    * (n != null ? buildMultOf(world, n) : 1);
}

/** sitePlan(world, tables, site) -> construction points the site orders this week: the weekly rate x sitePace, at most what finishes it
 *  (what is left / siteSpeed: under a penalty an order of only what is left would leave a sliver every week and never finish). */
export function sitePlan(world, tables, site) {
  if (!(site.crewWeeks > 0) || site.retool) return 0;
  const remaining = Math.max(0, site.crewWeeks - site.workDone);
  const k = siteSpeed(world, site.state);
  return Math.min(projectRate(world, tables, site.state) * sitePace(site), k > 0 ? remaining / k : remaining);
}

// Queue position is independent of the price premium on priority bids.
export function siteOrder(a, b) {
  return (b.front ?? 0) - (a.front ?? 0) || Number(!!b.priority) - Number(!!a.priority);
}

/**
 * postSiteServiceBuys(ctx, book, states, price): the clearing of construction points (CP) for a nation (services.clearConstruction;
 * states = its states, or one state number). Every live site in those states posts a buy of its week's CP at the service
 * price (x 1.2 for a priority site), as postSiteBuys does for goods. What the pool cannot give it waits for a later week:
 * sites have no crews of their own (Raymond, 17 Dec 2026: points are national and fill the queue top down).
 * site.cpAsk = the CP it planned, site.cpPost = the CP it could pay for and posted.
 */
export function postSiteServiceBuys(ctx, book, states, price) {
  const { world, tables } = ctx;
  const sites = world.sites;
  if (!sites?.length) return;
  const ss = Array.isArray(states) ? states : [states];
  if (!(price >= 0)) return;
  const reserved = new Map(), ordered = [];
  for (let i = 0; i < sites.length; i++) {
    if (ss.includes(sites[i].state) && isLive(sites[i])) ordered.push(i);
  }
  // Reserve scarce cash in the same priority order as the point allocator.
  ordered.sort((a, b) => siteOrder(sites[a], sites[b]));
  for (const i of ordered) {
    const site = sites[i];
    site.rate = projectRate(world, tables, site.state);
    site.weeks = buildWeeks(site.crewWeeks, site.rate);
    const w = sitePlan(world, tables, site);
    site.cpAsk = w; site.cpPost = 0;
    if (!(w > EPS)) continue;
    const gov = stateFunded(ctx, site);   // a government site: the treasury pays what its cash is short of, at this week's price
    const qty = gov ? governmentOrder(world, site, w, price, reserved) : affordablePoints(site, w, price);
    site.cpPost = qty;
    if (!(qty > EPS)) continue;
    const short = qty * price - site.cash;
    if (!gov && short > 0) draw(ctx, i, short);
    const q = !gov && price > 0 ? Math.min(qty, Math.max(0, site.cash) / price) : qty;
    if (q > EPS) book.addBuyAt(HOLDER.SITE, i, q, price * (site.priority ? INVEST.PRIORITY_BID : 1), CLS.SITE, -1, -1, -1);
  }
}

/**
 * queueSiteService(world, book, share): after clearBook on a construction book, the CP the sites got together are handed out
 * again in queue order (Raymond, 17 Dec 2026: faster, not wider): priority sites first, then the oldest (world.sites order),
 * each filled in full before the next gets any. share (the Economic system law's guaranteed state share of construction,
 * FX.stateBuild; laws-interest-groups.md, Victoria 3): government sites (statebuild.isStateSite) get that share of the points
 * in their own queue order, private sites the rest in theirs, and what either side cannot use goes to the other. share null
 * (no law in force): one queue by age. Sellers, other buyers and the total are unchanged, so goods and money still balance.
 */
export function queueSiteService(world, book, share = null) {
  const { bType, bId, bQty, bGot } = book;
  const idx = [];
  let got = 0, want = 0;
  for (let i = 0; i < book.nBuy; i++) {
    if (bType[i] !== HOLDER.SITE) continue;
    idx.push(i); got += bGot[i]; want += bQty[i];
  }
  if (idx.length < 2 || !(got < want - EPS)) return;
  const sites = world.sites;
  idx.sort((a, b) => siteOrder(sites[bId[a]], sites[bId[b]]) || bId[a] - bId[b]);
  const fill = (list, n) => { for (const i of list) { const q = Math.min(bQty[i], n); bGot[i] = q; n -= q; } };
  if (share == null) { fill(idx, got); return; }
  const gov = idx.filter((i) => isStateSite(sites[bId[i]])), priv = idx.filter((i) => !isStateSite(sites[bId[i]]));
  const gW = gov.reduce((a, i) => a + bQty[i], 0), pW = priv.reduce((a, i) => a + bQty[i], 0);
  let g = Math.min(gW, Math.max(0, Math.min(1, share)) * got), p = Math.min(pW, got - g);
  g = Math.min(gW, got - p);   // what private sites leave goes to the government's
  fill(gov, g); fill(priv, p);
}

/**
 * noteSitePay(ctx, i, cost, g = -1): money site i paid this week for construction points or materials (paid: since it
 * started); g >= 0: a good it bought for itself (payWkG by good id: the construction queue's Goods for Construction).
 */
export function noteSitePay(ctx, i, cost, g = -1) {
  const site = ctx.world.sites[i];
  if (!site || !(cost > 0)) return;
  site.paid = (site.paid ?? 0) + cost;
  site.payWk = (site.payWk ?? 0) + cost;
  if (g >= 0) { const id = ctx.tables.goods.rows[g].id; (site.payWkG ??= {})[id] = (site.payWkG[id] ?? 0) + cost; }
}

/** noteSiteService(ctx, i, units): the SITE branch of a service settlement: CP bought by site i (progress adds them to workDone). */
export function noteSiteService(ctx, i, units) {
  const site = ctx.world.sites[i];
  site.cpWk = (site.cpWk ?? 0) + units;
}

/**
 * noteSiteBuy(ctx, i, g, units): the SITE branch of clearing.settleBook (contract s.2): units bought by site i are
 * used at the cell by settleBook (flows.used) and booked here to site.got / gotWeek. (Contract addition: the hook
 * settleBook calls; wiring it is part of integration.)
 */
export function noteSiteBuy(ctx, i, g, units) {
  const site = ctx.world.sites[i];
  const id = ctx.tables.goods.rows[g].id;
  if (!(id in site.got)) return;
  site.got[id] += units;
  site.gotWeek[id] += units;
}

// A site uses the current local price of each outstanding input. Only real
// deliveries enter got[]. A missing delivery never independently blocks handover.
export function siteShortages(world, tables, site) {
  return Object.keys(site.mat).filter(id => site.mat[id] - site.got[id] - (site.skip?.[id] ?? 0) > EPS
    && goodShortage(world, tables, site.state, tables.goods.index.get(id)));
}

/** Stage 7.2. Work the construction points bought (short materials slow the pace, sitePace), and finish when the required points have been earned. */
export function progress(ctx) {
  const { world, tables } = ctx;
  // Keep this week's receipts independently of the live queue. Finishing,
  // cancellation and year-end compaction must not erase purchases.
  const receipts = [];
  if (world.invest) world.invest.constructionReceipts = receipts;
  const sites = world.sites;
  const nG = world.dims.nGoods;
  for (let i = 0; i < sites.length; i++) {
    const site = sites[i];
    if (!isLive(site)) continue;
    const s = site.state, n = site.owner;
    site.age += 1;
    const wage = crewWage(world, tables, s);
    // Owners top up an overrun when their pool holds 10x the shortfall (test model progress()).
    const cpk = serviceOf(tables) >= 0 ? cpPrice(world, tables, s) : 0;
    let left = Math.max(0, site.crewWeeks - site.workDone) * (cpk > 0 ? cpk : wage);   // points are paid at their price (goods only)
    for (const id of Object.keys(site.mat)) {
      left += Math.max(0, site.mat[id] - site.got[id] - (site.skip?.[id] ?? 0)) * world.markets.price[s * nG + tables.goods.index.get(id)];
    }
    const shortfall = left * TOPUP_MARGIN - site.cash - site.credit;
    const ownersSite = !site.foreclosed && (site.ownerType ?? HOLDER.OWNERS) === HOLDER.OWNERS;   // a foreclosed site is the bank's: no owner top-up. P5-budget: treasury sites are funded at 6.3b
    if (ownersSite && shortfall > 0 && world.nations.ownersCash[n] * hostRate(world, n, site.nation) > INVEST.TOPUP_COVER * shortfall) {
      ownersToSite(ctx, n, i, shortfall);
    }
    const remaining = Math.max(0, site.crewWeeks - site.workDone);
    // Construction points bought from the nation's sectors this week are the only work done (Raymond, 17 Dec 2026: no
    // own crews; points are national and fill the queue top down, so a site past the pool's reach waits). Short materials
    // slow the site through sitePace (the 50% rule) when it posts; they do not stop it.
    // state_turmoil: construction speed x 0.67 / 0.5 / 0.25 at turmoil 25 / 50 / 75 (the points are still paid for; politics.buildMult)
    const bought = Math.min((site.cpWk ?? 0) * siteSpeed(world, s), remaining);   // x state_construction_mult (siteSpeed)
    site.cpWk = 0;
    if (bought > 0) {
      site.workDone = Math.min(site.crewWeeks, site.workDone + bought);
      site.cpSector = (site.cpSector ?? 0) + bought;
    }
    site.cpLast = bought;
    site.ownLast = 0;
    site.payLast = site.payWk ?? 0;   // paid this week (noteSitePay), shown by the construction queue
    site.payWk = 0;
    site.payLastG = site.payWkG ?? null; site.payWkG = null;   // of which its own goods, by good id
    if (site.payLast > 0) receipts.push({ state: s, ownerType: site.ownerType, purpose: site.purpose,
      payLast: site.payLast, payLastG: site.payLastG });
    let arrived = false, fill = 1;
    for (const id of Object.keys(site.gotWeek)) {
      if (site.gotWeek[id] > EPS) arrived = true;
      if (site.want[id] > EPS) fill = Math.min(fill, site.gotWeek[id] / site.want[id]);   // want = what it ordered this week
      site.gotWeek[id] = 0;
    }
    if (!site.retool) {
      site.matFill = fill;
      // 50% rule: materials for work already done that never arrived are waived, not owed later (a building short of an input
      // does not make up the lost input either). Method switches still need their whole equipment bill.
      const done = site.crewWeeks > 0 ? Math.min(1, site.workDone / site.crewWeeks) : 0;
      for (const id of Object.keys(site.mat)) {
        const f = site.fb?.[id] ?? 0, gap = (site.mat[id] - f) * done - site.got[id];
        if (gap > (site.skip?.[id] ?? 0) + EPS) (site.skip ??= {})[id] = gap;
      }
    }
    // Stall: cash + credit cannot pay the week's construction points (a private site; the treasury always pays).
    const stalled = (site.cpAsk ?? 0) > EPS && (site.cpPost ?? 0) < (site.cpAsk ?? 0) - EPS;
    if (stalled !== (site.stall === 1)) {
      site.stall = stalled ? 1 : 0;
      ctx.reason({ kind: 'invest', actor: { type: 'owners', id: n }, act: stalled ? 'stall' : 'resume',
        target: { type: 'site', id: i }, amount: site.workDone / Math.max(EPS, site.crewWeeks) });
    }
    // A site that asked the pool for points and got none is waiting its turn in the queue, not stuck.
    const queued = (site.cpPost ?? 0) > EPS;
    site.cpPostLast = site.cpPost ?? 0;   // the CP it posted this week (0: its materials or cash held it, not the pool)
    site.cpAsk = 0; site.cpPost = 0;
    const idle = site.retool ? !arrived : site.workDone + EPS < site.crewWeeks && !(bought > EPS) && !arrived && !queued;   // a retool waits on its goods
    site.stuck = idle ? site.stuck + 1 : 0;
    // 17 Dec 2026: a stalled site is never abandoned. With a loan owed the bank takes it over (firms.foreclose; a method
    // switch only pays its cash to the bank and keeps waiting); with none it waits. Once per stall: stuck restarts at 0.
    if (site.stuck >= INVEST.STUCK_WEEKS) {
      site.stuck = 0;
      firms.foreclose(ctx, i, [{ factor: stalled ? 'no_cash' : 'no_progress', value: INVEST.STUCK_WEEKS }]);
    }
    if (site.foreclosed) {   // the bank funds what the site still needs on its own loan (draw() pays crews and materials from the line)
      const need = left * TOPUP_MARGIN - site.cash - site.credit;
      if (need > 0) site.credit += need;
    }
    // Levels are built one by one (Raymond, 17 Dec 2026): each level whose share of the work is done opens
    // and runs now; the last one opens below with the loan and cash. Not for method switches, railway track (laid on its
    // leg as a whole) or a site the bank has taken over.
    if (!site.retool && !site.foreclosed && site.type !== rail.RAIL_TYPE && !(site.leg >= 0) && site.size > 1) {
      const all = site.sizeAll ?? site.size;
      const share = Math.min(1, site.workDone / site.crewWeeks);
      const k = Math.min(Math.floor(all * share + 1e-9), all - 1) - (all - site.size);
      if (k > 0) {
        const b = firms.openLevels(ctx, i, k);
        ctx.reason({ kind: 'invest', actor: { type: 'owners', id: n }, act: 'finish', target: { type: 'site', id: i }, amount: k, building: b });
      }
    }
    const equipped = !site.retool || Object.keys(site.mat).every((id) => site.got[id] >= DONE_SHARE * site.mat[id] - EPS);
    if (equipped && site.workDone + EPS >= site.crewWeeks && (site.crewWeeks > 0 || site.age >= site.weeks)) {
      if (site.retool) {
        const R = rampWeeks(world, tables, site);
        if (firms.finishRetool(ctx, i, R)) ctx.reason({ kind: 'invest', actor: { type: 'owners', id: n }, act: 'method', target: { type: 'building', id: site.type }, where: { state: s }, amount: R / (52 / 12) });
        continue;
      }
      const b = firms.openVintage(ctx, i);
      site.done = true;
      ctx.reason({ kind: 'invest', actor: { type: 'owners', id: n }, act: 'finish', target: { type: 'site', id: i }, amount: site.size, building: b });
      if (site.foreclosed) firms.sellHeld(ctx, b);   // the finished levels opened as a bank-held share (firms.addLevels); the bank sells it when investors pay the price (retried every month end)
      continue;
    }
    setWant(ctx, site);
  }
}

/** updatePipeline(ctx): stage 7.4. invest.pipeline (state x good, output a week of live sites), invest.coming, invest.owed. */
export function updatePipeline(ctx) {
  const { world, tables } = ctx;
  const inv = world.invest;
  const { nStates: nS, nGoods: nG } = world.dims;
  const { cur, bld, nI } = outputNow(ctx);
  for (let s = 0; s < nS; s++) {
    for (let g = 0; g < nG; g++) {
      const c = cur[s * nI + g], b = bld[s * nI + g];
      inv.pipeline[s * nG + g] = b;
      inv.coming[s * nG + g] = b > 0 ? (c > 0 ? b / c : 1) : 0;
    }
  }
  inv.owed.fill(0);
  for (const site of world.sites) {
    if (!isLive(site)) continue;
    for (const id of Object.keys(site.mat)) {
      const g = tables.goods.index.get(id);
      inv.owed[site.owner * nG + g] += Math.max(0, site.mat[id] - site.got[id] - (site.skip?.[id] ?? 0));
    }
  }
}

/** compactSites(ctx): year end. Drops done sites with no cash and no loan; remaps credit.loans bId of SITE borrowers. */
export function compactSites(ctx) {
  const { world } = ctx;
  const sites = world.sites;
  const loans = world.credit?.loans ?? [];
  const hasLoan = new Uint8Array(sites.length);
  for (const l of loans) if (l.bType === HOLDER.SITE && l.bId >= 0 && l.bId < sites.length) hasLoan[l.bId] = 1;
  const map = new Int32Array(sites.length).fill(-1);
  const kept = [];
  for (let i = 0; i < sites.length; i++) {
    const site = sites[i];
    if (!isLive(site) && !hasLoan[i] && Math.abs(site.cash) <= EPS) continue;
    map[i] = kept.length;
    site.id = kept.length;
    kept.push(site);
  }
  if (kept.length === sites.length) return;
  for (const l of loans) if (l.bType === HOLDER.SITE) l.bId = map[l.bId];
  world.sites = kept;
  if (ctx.scratch) ctx.scratch.invLoans = null;
}
