// World state: plain data, structure-of-arrays, no methods, no DOM.
// Per state x good numbers live in Float64Array of length nStates * nGoods, at(s, g) = s * nGoods + g.
// Everything in `world` is saved; tables are not (they are reloaded and checked by hash).

import { hashValue } from './hash.js';
import { initTrade, seedPipeline, initTraderStocks } from './trade/traders.js';
import { applyTradeLaw, TARIFF_LAW_IDS } from './trade/tariffs.js';
import { initBook } from './trade/book.js';
import { initCards } from './events/cards.js';
import { initShape as initPeople } from './stages/labour.js';
import { initShape as initPopShape } from './stages/population.js';
import { ensureReserves } from './map/reserves.js';
import { addHeld, addStore } from './market/stocks.js';
import { initStocks, initPlotStocks } from './production.js';
import { initOverseas, OVERSEAS } from './trade/overseas.js';
import { initHarvest, loadStartHarvest } from './events/harvest.js';
import { labourParams, P10, lamOfWl, wlOfLam } from './labour/params.js';
import { linesOf, stateBw, expectedWeek, workers } from './labour/market.js';
import { sumPlots } from './labour/plots.js';
import { canonical, defaultsOn } from './pm.js';
import { initConstructionBase } from './finance/construction.js';

export const STATE_SHAPE_VERSION = 1; // bump together with a save migration (saves/migrations.js)
export const START_YEAR = 1836;

// Calendar: 52 weeks a year, months of 4-4-5 weeks per quarter. Week 0 = first week of Jan 1836.
export const MONTH_WEEKS = [4, 4, 5, 4, 4, 5, 4, 4, 5, 4, 4, 5];
const MONTH_START = MONTH_WEEKS.reduce((a, w, i) => (a.push(i ? a[i - 1] + MONTH_WEEKS[i - 1] : 0), a), []);

export function dateOf(week, startYear = START_YEAR) {
  const year = startYear + Math.floor(week / 52);
  const weekOfYear = week % 52;
  let month = 11;
  while (MONTH_START[month] > weekOfYear) month--;
  const weekOfMonth = weekOfYear - MONTH_START[month];
  return { week, year, month, weekOfYear, weekOfMonth, monthEnd: weekOfMonth === MONTH_WEEKS[month] - 1 };
}

/**
 * par0Of(tables, n) -> the nation's 1836 gold value of one unit of its currency (nations row `par0`, P8-map s.4.1;
 * 1 without one, so test maps keep their numbers). Fixed for the game: local base prices = base ÷ par0 (P8 s.8.4).
 */
export function par0Of(tables, n) {
  const v = tables.nations.rows[n]?.par0;
  return typeof v === 'number' && v > 0 ? v : 1;
}

/**
 * baseOf(world, tables, s, g) -> the local base price of good g in state s (markets.base, P8-map s.8.4): the goods
 * row basePrice ÷ par0 of the state's nation. Worlds from before markets.base existed read the goods row.
 */
export function baseOf(world, tables, s, g) {
  const b = world.markets.base;
  return b ? b[s * world.dims.nGoods + g] : (tables.goods.rows[g].basePrice ?? 1);
}

/** Index of a (state, good) pair in the per-state x good arrays. */
export const at = (world, s, g) => s * world.dims.nGoods + g;

/** Economic system law steps (laws.md group economic_system), stored per nation in nations.econ. */
export const ECON = Object.freeze({ TRADITIONAL: 0, MARKET: 1, MIXED: 2, PLANNED: 3 });
const ECON_IDS = ['economic_system.traditional_order', 'economic_system.market_economy',
  'economic_system.mixed_economy', 'economic_system.planned_economy'];

/**
 * listServices(tables) -> [{ id, basePrice, good }]
 * The service axis of world.services. Full tables: the `services` table rows (good = -1).
 * Test model (no services table): goods rows with kind 'freight' or 'service' (good = their goods index;
 * those goods cells are never cleared, stocked or made: services.js owns them).
 */
export function listServices(tables) {
  if (tables.services) return tables.services.rows.map((r) => ({ id: r.id, basePrice: r.basePrice ?? null, good: -1 }));
  const out = [];
  tables.goods.rows.forEach((r, g) => {
    if (r.kind === 'freight' || r.kind === 'service') out.push({ id: r.id, basePrice: r.basePrice ?? null, good: g });
  });
  return out;
}

/** levelsOf(built) -> the whole levels a building of that built size has: max(1, ceil(built - 1e-6)) (V3WAY s.5). */
export const levelsOf = (built) => Math.max(1, Math.ceil(built - 1e-6));

/**
 * upgradeLevels(world): saves made before whole levels: every building but plots gets `levels` (V3WAY s.5).
 * Returns how many it set.
 */
export function upgradeLevels(world) {
  let n = 0;
  for (const bd of world.buildings ?? []) {
    if (bd.plot || typeof bd.levels === 'number') continue;
    bd.levels = levelsOf(Math.max(bd.built ?? 0, bd.capacity ?? 0)); n++;
  }
  return n;
}

/**
 * makeBuilding(tables, { id, type, state, capacity, method }) -> building record (plain data, saved).
 * type: buildings id; state: dense state index; capacity: levels (full tables) or jobs (test model).
 * method: methods id; default = the type's start method with the lowest order, or null (test model:
 * one implicit recipe per building type).
 */
export function makeBuilding(tables, { id, type, state, capacity, method }) {
  if (method === undefined) {
    const ms = tables.methods ? tables.methods.rows.filter((m) => m.building === type) : [];
    const start = ms.filter((m) => m.start).sort((a, b) => a.order - b.order)[0] ?? ms.sort((a, b) => a.order - b.order)[0];
    method = start ? start.id : null;
  } else if (typeof method === 'string' && tables.methodsteps) method = canonical(tables, method) ?? method;   // an id of before the rework -> its technique + steps
  return {
    id, type, method, state,
    capacity,          // current capacity (float; changes only by construction and downsizing)
    built: capacity,   // built capacity (levels as built; no wear, so it follows capacity)
    levels: levelsOf(capacity), // whole levels built (V3WAY s.5); capacity (float, <= levels) is the size in use; plots have none
    run: 1,            // planned run rate 0..1 this week (production.plan); idle share = 1 - run
    cash: 0,           // working cash: revenue in, wages / inputs out; settled with owners weekly
    held: {},          // this building's SHELF: what it made and did not sell, by good id -> qty (part of world.stocks.qty)
    outAvg: {},        // normal weekly output per good id: 13-week average of the units it added to its shelf
    soldAvg: {},       // normal weekly sales per good id: 13-week average of what it sold; its ask reads it (none: starts at outAvg)
    inStock: {},       // INPUT stock per good id (about 4 weeks of use; world.stocks.inQty); output is limited by it
    inFill: [],        // last fill share per recipe input slot (used for inputs cleared after the output)
    short: false,      // input factor below 0.95 last week (reason records on change only)
    emptyMonths: 0,    // consecutive months with empty levels (auto-downsize, firms.monthStep)
    sales: null,       // average weekly sales of the main output (production glut rule); null = no week yet
    runNoted: 1,       // run rate at the last 'produce' cut/raise reason (reasons on moves of 0.05 or more)
    coverMonth: 0, lossMonth: 0, // owners' covers and the covered weeks' losses so far this month (reason at month end)
    acct: { made: 0, sold: 0, mainSold: 0, revenue: 0, wages: 0, inputs: 0, profit: 0, dividend: 0, retained: 0, svc: 0 }, // this week's account (reset by production.beginWeek; P10 dividend / retained / svc)
  };
}

/**
 * Mothballed levels (owner answer E of 16 Dec 2026; capital.md s.2.4 "owners mothball one level", money.md s.7 "a
 * mothballed level ... can reopen"). building.moth = capacity units mothballed (absent = 0; set only once a level is
 * mothballed, so saves and hashes of buildings that never lost 26 weeks are unchanged); building.mothballed = every
 * level mothballed (run 0, no staff; the old whole-building flag, kept for screens and old saves). Mothballed levels
 * are inside capacity (they are idle: no staff), run 0 on them, and out of K (open capacity)
 * wherever a type's return or its run per unit is measured.
 * mothCap(bd) -> mothballed capacity in [0, capacity]; openCap(bd) -> capacity - mothCap (the levels that may run).
 */
export function mothCap(bd) {
  const K = bd.capacity > 0 ? bd.capacity : 0;
  if (bd.mothballed) return K;
  const m = bd.moth > 0 ? bd.moth : 0;
  return m < K ? m : K;
}
export const openCap = (bd) => (bd.capacity > 0 ? bd.capacity : 0) - mothCap(bd);

/**
 * createWorld(tables, { startYear }) -> world
 * Needs tables.goods (main tables) and tables.states, tables.nations (map source).
 * states rows: { id, nation: <nation id>, pop?, hhCash?, wageWeek?, ... };  goods rows: { id, basePrice?, ... }.
 * nations rows: { id, ownersCash?, treasury?, economicSystem? (a laws id) }.
 * Optional: tables.services, tables.professions, tables.startBuildings ({ id, state, type, jobs|levels, method? }).
 */
export function createWorld(tables, { startYear = START_YEAR } = {}) {
  for (const t of ['goods', 'states', 'nations']) {
    if (!tables[t]) throw new Error(`createWorld: missing table "${t}"`);
  }
  const nGoods = tables.goods.rows.length;
  const nStates = tables.states.rows.length;
  const nNations = tables.nations.rows.length;
  const services = listServices(tables);
  const nServices = services.length; // not in dims (dims stay { nStates, nNations, nGoods }); services.js derives it
  const cells = nStates * nGoods;
  const f64 = () => new Float64Array(cells);
  const s64 = () => new Float64Array(nStates * nServices);

  const stateNation = new Int32Array(nStates);
  tables.states.rows.forEach((row, s) => {
    const n = tables.nations.index.get(row.nation);
    if (n === undefined) throw new Error(`createWorld: state "${row.id}" has unknown nation "${row.nation}"`);
    stateNation[s] = n;
  });

  // P8-start s.7 / s.8.4: local base prices = goods base ÷ par0 of the state's nation (par0 = 1 without the column:
  // test maps unchanged). Prices start at the local base; the start tables (startMarkets) overwrite them below.
  const par0 = new Float64Array(nNations);
  for (let n = 0; n < nNations; n++) par0[n] = par0Of(tables, n);
  const base = f64();
  tables.goods.rows.forEach((g, gi) => {
    for (let s = 0; s < nStates; s++) base[s * nGoods + gi] = (g.basePrice ?? 1) / par0[stateNation[s]];
  });
  const price = Float64Array.from(base);

  // Services: base per state (null base = priced from wages; services.js fills it, 1 until then). A fixed table base
  // is local too (÷ par0, P8 s.8.4).
  const sBase = s64();
  services.forEach((sv, k) => {
    for (let s = 0; s < nStates; s++) sBase[s * nServices + k] = sv.basePrice != null ? sv.basePrice / par0[stateNation[s]] : 1;
  });

  const econ = new Int8Array(nNations).fill(ECON.MARKET);
  const ownersCash = new Float64Array(nNations), treasury = new Float64Array(nNations);
  tables.nations.rows.forEach((r, n) => {
    const e = ECON_IDS.indexOf(r.economicSystem);
    if (e >= 0) econ[n] = e;
    ownersCash[n] = r.ownersCash ?? 0;
    treasury[n] = typeof r.treasury === 'number' ? r.treasury : 0;
  });

  // Household money holders: one per state x profession (group g = s x nProf + p; specs/INDEX.md wave 0). The
  // Phase 1 stand-in keeps each state's money in its pool group s x nProf (households_stub.poolOf).
  const nProf = Math.max(1, tables.professions?.rows?.length ?? 0);
  const hhCash = new Float64Array(nStates * nProf), hhPop = new Float64Array(nStates);
  tables.states.rows.forEach((r, s) => { hhCash[s * nProf] = r.hhCash ?? 0; hhPop[s] = r.pop ?? 0; });

  const buildings = (tables.startBuildings?.rows ?? []).map((r) => {
    const s = tables.states.index.get(r.state);
    if (s === undefined) throw new Error(`createWorld: start building "${r.id}" has unknown state "${r.state}"`);
    const bd = makeBuilding(tables, { id: r.id, type: r.type, state: s, capacity: r.levels ?? r.jobs ?? 1, method: r.method });
    if (r.foundingLevels > 0) bd.foundingLevels = r.foundingLevels;
    if (typeof bd.method === 'string' && tables.methodsteps) bd.method = defaultsOn(tables, bd.method);   // step groups on by default (luxury furniture)
    // frozen start (P8-start s.6.4): built, working cash, average sales; held goods are set below (stock helpers)
    if (typeof r.built === 'number') { bd.built = r.built; bd.levels = levelsOf(Math.max(r.built, bd.capacity)); }
    if (typeof r.cash === 'number') bd.cash = r.cash;
    if (typeof r.sales === 'number') bd.sales = r.sales;
    // owner answer J (16 Dec 2026): a service building's sales EMA from stage A (the service glut rule reads it in week 0)
    if (typeof r.svcSales === 'number') bd.svcSales = r.svcSales;
    // owner Q8 (16 Dec 2026): the warm-up's stage A mothballs losing buildings; the frozen row carries it (firms.initFirm keeps it)
    // owner answer E (16 Dec 2026): mothballing is per level; `moth` = the mothballed levels, `mothballed` = all of them
    if (typeof r.moth === 'number' && r.moth > 0) bd.moth = r.moth;
    if (r.mothballed === true) { bd.mothballed = true; bd.run = 0; }
    if (typeof r.lossWeeks === 'number' && r.lossWeeks > 0) bd.lossWeeks = r.lossWeeks;
    return bd;
  });

  const world = {
    shapeVersion: STATE_SHAPE_VERSION,
    startYear,
    week: 0,                         // absolute week counter; date = dateOf(week, startYear)
    dims: { nStates, nNations, nGoods },
    continent: {},                   // continent-wide items (overseas prices, gold timeline) - Phase 2/3
    alerts: [],                      // { week, kind, ... } for the alerts strip; drained into snapshots
    states: {                        // per state; more SoA fields added by owning packages
      nation: stateNation,
      // P8-start s.7: farm fertility, base from the states row (fertility, test model farmYield); land works add to it
      // later (cap 1.6). Production reads it.
      fertility: Float64Array.from(tables.states.rows, (r) => r.farmYield ?? r.fertility ?? 1),
    },
    nations: {                       // per nation
      treasury,                      // state stores and (Phase 5) taxes
      ownersCash,                    // Phase 1 owners' pool: building profits in, owners' spending out
      par0,                          // P8-start: 1836 gold value of a currency unit (fixed; local base = base ÷ par0)
      econ,                          // Economic system law step (ECON); rationing reads it
      planOrder: Array(nNations).fill(null), // Planned economy: null = default priority list (rationing.js)
      decrees: [],                   // Traditional order standing decrees: { nation, good: id, buildingType: id }
      storeOrders: [],               // standing treasury buy orders: { nation, state, good: ids, qtyWeek } (core/stores.js)
    },
    markets: {                       // per state x good
      base,                          // local base price (P8 s.8.4): goods basePrice ÷ par0[nation]; never changes
      price,
      lastPrice: Float64Array.from(price),
      pe: Float64Array.from(price),  // expected price: pe += 0.5 (price - pe) each week; every decision reads it (18 Dec 2026)
      flowAvg: f64(),                // normal sales: 13-week average of units sold (and wanted, when rationed); traders' price estimate
      supply: f64(), demand: f64(),  // this week's sell and buy orders (quantities)
      fill: f64(),                   // share of buy orders filled this week (0..1)
      band: new Int8Array(cells),    // -1 at the floor, +1 at the ceiling, 0 between (for reasons / badges)
      hhFill: f64(),                 // households' fill share this week (Phase 4 famine reads it)
      buyLocal: f64(),               // this week's buy orders of the state's own buyers (not traders buying to ship
                                     // out): what the state wants to buy (owner rule 2 of 16 Dec 2026, new lines)
    },
    stocks: {                        // per state x good; qty = sum of buildings' held + store
      qty: f64(), inTransit: f64(),  // inTransit = goods on legs (Phase 2)
      inQty: f64(),                  // goods in buildings' INPUT stocks (building.inStock); the goods ledger counts them with qty
      store: f64(),                  // state stores owned by the treasury (crown / army stores)
    },
    flows: {                         // this week's totals, zeroed at tick start; spoiled stays zero for save compatibility
      made: f64(), used: f64(), spoiled: f64(),
      treasuryDepositLoss: new Float64Array(nNations), // one-off loss outside budget spending
      treasuryOut: new Float64Array(nNations), // treasury spending this week, redemptions excluded (money.pay; P6 feed, P7)
      subsist: new Float64Array(nNations),     // subsistence income this week, new money (money.issueSubsistence)
    },
    mods: { output: f64().fill(1) }, // per state x good output multiplier (harvest shocks, scenarios)
    services: {                      // per state x service (listServices order); never stored
      base: sBase, price: Float64Array.from(sBase), lastPrice: Float64Array.from(sBase), pe: Float64Array.from(sBase),
      supply: s64(), demand: s64(), sold: s64(), fill: s64(),
      band: new Int8Array(nStates * nServices),
    },
    banks: [],      // Phase 3: { id, nation, gold, loans, deposits, cbDebt, capital } with running totals
    firms: [],      // Phase 3: { id, sector, state, vintage, owner, cash, debt }
    buildings,      // Phase 1: makeBuilding records, dense order = run order
    households: {   // Phase 1 stand-in (households_stub.js); Phase 4 (P4-labour) replaces. Money per group (G = nS x nProf)
      pop: hhPop,                        // people per state (thousands; test maps: workers)
      cash: hhCash,                      // per group g = s x nProf + p (HOLDER.HOUSEHOLDS id); stand-in: pool group s x nProf
      budget: new Float64Array(nStates * nProf), // this week's spending budget per group (set before clearing)
    },
    setup: { player: -1, difficulty: 1 }, // player nation (-1 = none: every nation is AI) and difficulty (R10; progress_setup)
  };
  ensureReserves(world, tables);     // P8: states.reserve / reserve0 on maps with deposit reserves (s.7, s.8.3)
  applyStartGoods(world, tables);    // P8-start s.7: frozen held goods, stores and prices (no-op without start tables)
  initStocks(world, tables);         // stock market (18 Dec 2026): shelves at normal cover, input stocks of 4 weeks, normal sales
  // Phase 2 (core/trade/CONTRACTS.md s.5): world.trade, world.legs, nations tariff / par / goldNet, flows shippedIn /
  // shippedOut, services.floor. Trade sectors' start cash is moved out of ownersCash (money unchanged).
  initTrade(world, tables);
  applyStartTrade(world, tables);    // P8-start s.7: frozen nations' cash, traders' cash and held goods, overseas
  initTraderStocks(world, tables);   // stock market: importers' shelves at normal cover of their start routes (18 Dec 2026)
  initBook(world);                   // bilateral trade book (R15; core/trade/book.js)
  initCards(world);                  // event card store world.events (R9; core/events/cards.js)
  initPeople(world, tables);         // P4-labour shape (stub: façade stand-in data; specs/INDEX.md s.2 init order)
  initPlotStocks(world, tables);     // the plots (made by initPeople) start with shelves at normal cover, as initStocks does
  applyStartHouseholds(world, tables); // P8-start s.7: frozen per-group cash, wages, spending reference
  initPopShape(world, tables);       // P4-population shape (stub: nothing)
  initHarvest(world, tables);        // P8 events (Q7): harvest quality, weather runs, blights, disasters
  loadStartHarvest(world, tables);   // a settled start: the harvest year in force at the freeze, until the next April
  initConstructionBase(world, tables); // construction points: base price from the start wages (specs/CONSTRUCTION-SECTOR.md s.2)
  return world;
}

// ---- P8-start s.7: the frozen 1836 start (tables written by tools/warmup.js). Each step is a no-op without its
// table, so test maps and the warm-up's stage A (seed tables) are unchanged. Money and goods are set before the first
// week (no ledger yet); every unit of stock gets its owner through the stock helpers.

const splitId = (id) => { const k = String(id).lastIndexOf(':'); return [String(id).slice(0, k), String(id).slice(k + 1)]; };

/** startBuildings.held, startMarkets price / lastPrice / store (goods) and price / lastPrice (services). */
function applyStartGoods(world, tables) {
  const nG = world.dims.nGoods, sb = tables.startBuildings?.rows ?? [];
  sb.forEach((r, b) => {
    for (const [gid, q] of Object.entries(r.held ?? {})) {
      const g = tables.goods.index.get(gid);
      if (g === undefined) throw new Error(`createWorld: start building "${r.id}" holds unknown good "${gid}"`);
      addHeld(world, tables, world.buildings[b], g, q);
    }
  });
  const sm = tables.startMarkets?.rows;
  if (!sm) return;
  const svc = listServices(tables), nK = svc.length;
  const kOf = new Map(svc.map((x, k) => [x.id, k]));
  for (const r of sm) {
    const [sid, xid] = splitId(r.id);
    const s = tables.states.index.get(sid);
    if (s === undefined) throw new Error(`createWorld: startMarkets "${r.id}": unknown state`);
    const g = tables.goods.index.get(xid);
    if (g !== undefined && svc[kOf.get(xid)]?.good !== g) {
      const i = s * nG + g;
      world.markets.price[i] = r.price;
      world.markets.lastPrice[i] = r.lastPrice ?? r.price;
      world.markets.pe[i] = r.price;
      // stage A's last order book (warm-up freeze): week 0 reads last week's market as it was, not an empty one
      for (const k of ['supply', 'demand', 'buyLocal']) if (r[k] != null && world.markets[k]) world.markets[k][i] = r[k];
      for (const k of ['fill', 'hhFill']) if (world.markets[k]) world.markets[k][i] = r[k] ?? 1;   // written only when under 1
      addStore(world, s, g, r.store ?? 0);
      continue;
    }
    const k = kOf.get(xid);
    if (k === undefined) throw new Error(`createWorld: startMarkets "${r.id}": unknown good or service`);
    world.services.price[s * nK + k] = r.price;
    world.services.lastPrice[s * nK + k] = r.lastPrice ?? r.price;
    world.services.pe[s * nK + k] = r.price;
    world.services.frozen = 1;       // services.initBases keeps these prices (sets the wage-priced bases only)
  }
}

/** startNations (owners', treasury, traders' cash), startMarkets traderHeld, startOverseas. After initTrade. */
function applyStartTrade(world, tables) {
  const sn = tables.startNations?.rows;
  if (sn) {
    for (const r of sn) {
      const n = tables.nations.index.get(r.id);
      if (n === undefined) throw new Error(`createWorld: startNations "${r.id}": unknown nation`);
      // a start row's traderCash (the old trade purse) is the owners' too: one pot (markets-trade.md, 18 Dec 2026)
      world.nations.ownersCash[n] = (r.ownersCash ?? 0) + (r.traderCash ?? 0);
      world.nations.treasury[n] = r.treasury ?? 0;
      // owner answer W2 (a) of 16 Dec 2026: the tariff law the stage A Treasury desk left (warm-up freeze)
      if (r.tariff != null && TARIFF_LAW_IDS.includes(r.tariff)) applyTradeLaw(world, n, TARIFF_LAW_IDS.indexOf(r.tariff), true);
    }
  }
  const nG = world.dims.nGoods, nS = world.dims.nStates;
  for (const r of tables.startMarkets?.rows ?? []) {
    if (!r.traderHeld) continue;
    const [sid, gid] = splitId(r.id);
    const s = tables.states.index.get(sid), g = tables.goods.index.get(gid);
    for (const [nid, q] of Object.entries(r.traderHeld)) {
      const n = tables.nations.index.get(nid);
      if (n === undefined || !(q > 0)) continue;
      world.trade.held[(n * nS + s) * nG + g] += q;
      world.stocks.qty[s * nG + g] += q;
    }
  }
  const so = tables.startOverseas?.rows;
  if (so && tables.overseas_regions) {
    initOverseas(world, tables, new Float64Array(nG));   // shape and sides from the regions table; values below
    const o = world.continent.overseas, ri = new Map(tables.overseas_regions.rows.map((x, i) => [x.id, i]));
    o.purse.fill(0); o.normalPurse.fill(0);
    for (const r of so) {               // rows '<region>' (purse) and '<region>:<good>' (pool, price, normal)
      const id = String(r.id), k = id.indexOf(':');
      const R = ri.get(k < 0 ? id : id.slice(0, k));
      if (R === undefined) throw new Error(`createWorld: startOverseas "${id}": unknown region`);
      if (k < 0) { o.purse[R] = r.purse ?? 0; o.normalPurse[R] = r.normalPurse ?? r.purse ?? 0; continue; }
      const g = tables.goods.index.get(id.slice(k + 1));
      if (g === undefined) throw new Error(`createWorld: startOverseas "${id}": unknown good`);
      const i = R * nG + g;
      o.pool[i] = r.pool ?? 0; o.price[i] = r.price ?? o.price[i]; o.normal[i] = r.normal ?? 0;
      const ring = o.side[i] > 0 ? o.shipped : o.bought;
      ring.fill(o.normal[i] / OVERSEAS.RING, i * OVERSEAS.RING, (i + 1) * OVERSEAS.RING);
    }
  }
  seedPipeline(world, tables);       // route waiting (startFlows) and lots in transit (startLots): goods only, no money
}

/** startHouseholds: per (state x profession) group cash, wage, spending reference (after initPeople set the shape). */
function applyStartHouseholds(world, tables) {
  const sh = tables.startHouseholds?.rows;
  if (!sh || !world.labour?.wage) return;
  const H = world.households, L = world.labour, nP = H.cash.length / world.dims.nStates;
  const ids = L.profIds ?? [];
  let wages = false, plots = false;
  for (const r of sh) {
    const [sid, pid] = splitId(r.id);
    const s = tables.states.index.get(sid), p = ids.indexOf(pid);
    if (s === undefined || p < 0) throw new Error(`createWorld: startHouseholds "${r.id}": unknown state or profession`);
    const g = s * nP + p;
    if (typeof r.cash === 'number') H.cash[g] = r.cash;
    if (typeof r.wage === 'number') { L.wage[g] = r.wage; L.wageMonth[g] = r.wage; L.noted[g] = r.wage; }
    if (typeof r.spendRef === 'number') H.spendRef[g] = r.spendRef;
    if (typeof r.wage === 'number') wages = true;
    // P10 s.3.2: wealth level. wlV3: in V3 points (19 Dec 2026); wl: an older file's 99 levels a quarter basket each, converted
    const wl = typeof r.wlV3 === 'number' ? r.wlV3 : typeof r.wl === 'number' ? Math.floor(wlOfLam(r.wl / (P10.WL_MAX / 4)) + 1e-9) : null;
    if (wl !== null && H.wl) { H.wl[g] = Math.max(1, wl); H.lvlNote[g] = Math.floor(lamOfWl(wl)); }
    if (typeof r.incE === 'number' && H.incE) H.incE[g] = r.incE;
    // a settled start's income memory (tools/start-settle.mjs): this month's income so far and last month's, as the run left them
    if (typeof r.incAcc === 'number') H.incomeAcc[g] = r.incAcc;
    if (typeof r.incLast === 'number') H.incomeLast[g] = r.incLast;
    if (typeof r.onPlot === 'number' && H.onPlot) { H.onPlot[g] = r.onPlot; plots = true; }
  }
  // P10 s.8: the start pass (labour init) ran before the frozen plot workers were set: jobless = W - employed - on a plot
  if (plots) {
    const LP = labourParams(tables);
    for (let s = 0; s < world.dims.nStates; s++) {
      let job = 0;
      for (let p = 0; p < nP; p++) if (LP.WP[p]) job += Math.max(0, workers(world, LP, s, p) - H.employed[s * nP + p] - H.onPlot[s * nP + p]);
      H.jobless[s] = job;
    }
    sumPlots(world, nP);
  }
  // P10 s.3.1: buildings without a frozen wage take bw (and the expected week) from the frozen state wages
  if (wages && world.labour.p10) {
    const LP = labourParams(tables), given = new Set((tables.startBuildings?.rows ?? []).filter((r) => typeof r.wage === 'number').map((r) => r.id));
    for (const bd of world.buildings) {
      if (bd.plot || given.has(bd.id) || !Array.isArray(bd.emp)) continue;
      const lines = linesOf(tables, LP, bd);
      bd.wage = stateBw(world, LP, lines, bd.state);
      const e = expectedWeek(world, tables, bd, lines, bd.wage);
      bd.revE = e.rev; bd.costE = e.cost;
    }
  }
}

/**
 * Deterministic hash of the world (for determinism and save round-trip checks).
 * world.alerts is left out: the worker host drains it into snapshots every week and the harness does not,
 * so including it would make the same run hash differently in the worker and in Node.
 */
export function hashWorld(world) {
  const { alerts, ...rest } = world;
  return hashValue(rest);
}
