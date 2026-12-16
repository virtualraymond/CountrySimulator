// World state: plain data, structure-of-arrays, no methods, no DOM.
// Per state x good numbers live in Float64Array of length nStates * nGoods, at(s, g) = s * nGoods + g.
// Everything in `world` is saved; tables are not (they are reloaded and checked by hash).

import { hashValue } from './hash.js';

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

/**
 * createWorld(tables, { startYear }) -> world
 * Needs tables.goods (main tables) and tables.states, tables.nations (map source).
 * states rows: { id, nation: <nation id>, ... };  goods rows: { id, basePrice?, ... }.
 */
export function createWorld(tables, { startYear = START_YEAR } = {}) {
  for (const t of ['goods', 'states', 'nations']) {
    if (!tables[t]) throw new Error(`createWorld: missing table "${t}"`);
  }
  const nGoods = tables.goods.rows.length;
  const nStates = tables.states.rows.length;
  const nNations = tables.nations.rows.length;
  const cells = nStates * nGoods;
  const f64 = () => new Float64Array(cells);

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

  return {
    shapeVersion: STATE_SHAPE_VERSION,
    startYear,
    week: 0,                         // absolute week counter; date = dateOf(week, startYear)
    dims: { nStates, nNations, nGoods },
    continent: {},                   // continent-wide items (overseas prices, gold timeline) - Phase 2/3
    alerts: [],                      // { week, kind, ... } for the alerts strip; drained into snapshots
    states: { nation: stateNation }, // per state; more SoA fields added by owning packages
    nations: { treasury: new Float64Array(nNations) }, // per nation; placeholder
    markets: {                       // per state x good
      price,
      lastPrice: Float64Array.from(price),
      supply: f64(), demand: f64(), fill: f64(),
    },
    stocks: { qty: f64(), inTransit: f64() }, // per state x good; inTransit = goods on legs (Phase 2)
    flows: { made: f64(), used: f64() },      // this week's totals, zeroed at tick start; read by ledger
    banks: [],      // Phase 3: { id, nation, gold, loans, deposits, cbDebt, capital } with running totals
    firms: [],      // Phase 1/3: { id, sector, state, vintage, owner, cash, debt }
    buildings: [],  // Phase 1: { id, type, state, level, method, firm }
    households: {}, // Phase 4: per state x profession SoA
  };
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
