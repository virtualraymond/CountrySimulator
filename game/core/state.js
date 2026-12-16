// World state: plain data, structure-of-arrays, no methods, no DOM.
// Per state x good numbers live in Float64Array of length nStates * nGoods, at(s, g) = s * nGoods + g.
// Everything in `world` is saved; tables are not (they are reloaded and checked by hash).

import { hashValue } from './hash.js';
import { initTrade } from './trade/traders.js';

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
  }
  return {
    id, type, method, state,
    capacity,          // current capacity (float; idle decay lowers it)
    built: capacity,   // capacity when built / last repaired (scrap rule: below 40% of this)
    run: 1,            // planned run rate 0..1 this week (production.plan); idle share = 1 - run decays
    cash: 0,           // working cash: revenue in, wages / inputs / upkeep out; settled with owners weekly
    held: {},          // unsold stock owned by this building, by good id -> qty (part of world.stocks.qty)
    inFill: [],        // last fill share per recipe input slot (used for inputs cleared after the output)
    short: false,      // input factor below 0.95 last week (reason records on change only)
    decayMonth: 0,     // capacity lost to idle decay so far this month (reason at month end, then 0)
    sales: null,       // average weekly sales of the main output (production glut rule); null = no week yet
    runNoted: 1,       // run rate at the last 'produce' cut/raise reason (reasons on moves of 0.05 or more)
    coverMonth: 0, lossMonth: 0, // owners' covers and the covered weeks' losses so far this month (reason at month end)
    acct: { made: 0, sold: 0, mainSold: 0, revenue: 0, wages: 0, inputs: 0, upkeep: 0, profit: 0 }, // this week's account (reset by production.beginWeek)
  };
}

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

  const price = f64();
  tables.goods.rows.forEach((g, gi) => {
    for (let s = 0; s < nStates; s++) price[s * nGoods + gi] = g.basePrice ?? 1;
  });

  // Services: base per state (null base = priced from wages; services.js fills it, 1 until then).
  const sBase = s64();
  services.forEach((sv, k) => { for (let s = 0; s < nStates; s++) sBase[s * nServices + k] = sv.basePrice ?? 1; });

  const econ = new Int8Array(nNations).fill(ECON.MARKET);
  const ownersCash = new Float64Array(nNations), treasury = new Float64Array(nNations);
  tables.nations.rows.forEach((r, n) => {
    const e = ECON_IDS.indexOf(r.economicSystem);
    if (e >= 0) econ[n] = e;
    ownersCash[n] = r.ownersCash ?? 0;
    treasury[n] = typeof r.treasury === 'number' ? r.treasury : 0;
  });

  const hhCash = new Float64Array(nStates), hhPop = new Float64Array(nStates);
  tables.states.rows.forEach((r, s) => { hhCash[s] = r.hhCash ?? 0; hhPop[s] = r.pop ?? 0; });

  const buildings = (tables.startBuildings?.rows ?? []).map((r) => {
    const s = tables.states.index.get(r.state);
    if (s === undefined) throw new Error(`createWorld: start building "${r.id}" has unknown state "${r.state}"`);
    return makeBuilding(tables, { id: r.id, type: r.type, state: s, capacity: r.levels ?? r.jobs ?? 1, method: r.method });
  });

  const world = {
    shapeVersion: STATE_SHAPE_VERSION,
    startYear,
    week: 0,                         // absolute week counter; date = dateOf(week, startYear)
    dims: { nStates, nNations, nGoods },
    continent: {},                   // continent-wide items (overseas prices, gold timeline) - Phase 2/3
    alerts: [],                      // { week, kind, ... } for the alerts strip; drained into snapshots
    states: { nation: stateNation }, // per state; more SoA fields added by owning packages
    nations: {                       // per nation
      treasury,                      // state stores and (Phase 5) taxes
      ownersCash,                    // Phase 1 owners' pool: building profits in, owners' spending out
      econ,                          // Economic system law step (ECON); rationing reads it
      planOrder: Array(nNations).fill(null), // Planned economy: null = default priority list (rationing.js)
      decrees: [],                   // Traditional order standing decrees: { nation, good: id, buildingType: id }
      storeOrders: [],               // standing treasury buy orders: { nation, state, good: ids, qtyWeek } (core/stores.js)
    },
    markets: {                       // per state x good
      price,
      lastPrice: Float64Array.from(price),
      supply: f64(), demand: f64(),  // this week's sell and buy orders (quantities)
      fill: f64(),                   // share of buy orders filled this week (0..1)
      band: new Int8Array(cells),    // -1 at the floor, +1 at the ceiling, 0 between (for reasons / badges)
      hhFill: f64(),                 // households' fill share this week (Phase 4 famine reads it)
    },
    stocks: {                        // per state x good; qty = sum of buildings' held + store
      qty: f64(), inTransit: f64(),  // inTransit = goods on legs (Phase 2)
      store: f64(),                  // state stores owned by the treasury (crown / army stores)
    },
    flows: { made: f64(), used: f64(), spoiled: f64() }, // this week's totals, zeroed at tick start; spoiled is part of used
    mods: { output: f64().fill(1) }, // per state x good output multiplier (harvest shocks, scenarios)
    services: {                      // per state x service (listServices order); never stored
      base: sBase, price: Float64Array.from(sBase), lastPrice: Float64Array.from(sBase),
      supply: s64(), demand: s64(), sold: s64(), fill: s64(),
      band: new Int8Array(nStates * nServices),
    },
    banks: [],      // Phase 3: { id, nation, gold, loans, deposits, cbDebt, capital } with running totals
    firms: [],      // Phase 3: { id, sector, state, vintage, owner, cash, debt }
    buildings,      // Phase 1: makeBuilding records, dense order = run order
    households: {   // Phase 1 stand-in (households_stub.js): one pool per state; Phase 4 replaces
      pop: hhPop, cash: hhCash,
      budget: new Float64Array(nStates), // this week's spending budget (set before clearing)
    },
  };
  // Phase 2 (core/trade/CONTRACTS.md s.5): world.trade, world.legs, nations tariff / par / goldNet, flows shippedIn /
  // shippedOut, services.floor. Trade sectors' start cash is moved out of ownersCash (money unchanged).
  initTrade(world, tables);
  return world;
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
