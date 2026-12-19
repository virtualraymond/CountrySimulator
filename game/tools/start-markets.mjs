#!/usr/bin/env node
// Settle the 1836 start's markets on the start as written (design/economy-arc.md: the start is not converged; only
// prices, stocks and debts settle). The warm-up freezes prices, stocks and the trade pipeline, but the start steps after
// it (start-chain, start-staff, start-trim) and the peasant spread by arable land change who makes and who buys, so the
// frozen markets no longer fit: cloth opened at its price cap where the peasants are (Elelard, 3.7x the average).
// Run after start-trim and before start-taxes; it can be rerun alone after any change to the start's buildings or people.
//   node tools/start-markets.mjs [--weeks 26] [--dry]
// The written start runs as the game does (seed 1), with the buildings, the people and the budgets held: investment,
// population, politics and the AI do nothing, harvests are at quality 1 and overseas prices at reference. Production,
// hiring, trade and freight, the markets and households run, so goods find their buyers and traders open the routes the
// spread needs. Then only the market side is written back: each market's price, last price and last order book, state
// stores and traders' goods (startMarkets), service prices, each start building's goods and sales memory
// (startBuildings held, sales), the routes' weekly shipments and waiting goods (startFlows) and lots in transit (startLots).
// Buildings, people, money and debts are kept as written.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { loadTables } from '../data/load.js';
import { createSim, runWeek, STAGES } from '../core/tick.js';
import { isRegionEnd, regionOf } from '../core/trade/traders.js';
import { ruleSetStartOnly } from './start-guard.mjs';

const GAME = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
ruleSetStartOnly(GAME, 'start-markets');
const DIR = path.join(GAME, 'data/aurelith');
const DRY = process.argv.includes('--dry');
const wi = process.argv.indexOf('--weeks');
const WEEKS = wi > 0 ? Number(process.argv[wi + 1]) : 26;
const HELD = ['investment', 'population', 'politics', 'ai'];
const sig = (x) => +x.toPrecision(6);

const { tables, hash } = await loadTables([pathToFileURL(path.join(GAME, 'data/tables/')), pathToFileURL(DIR + path.sep)]);
const sim = createSim({ tables, tablesHash: hash, seed: '1', startYear: 1836 });
const world = sim.world, m = world.markets;
const nS = world.dims.nStates, nG = world.dims.nGoods, nN = world.dims.nNations;
const sid = (s) => tables.states.rows[s].id, gid = (g) => tables.goods.rows[g].id, nid = (n) => tables.nations.rows[n].id;
if (world.harvest) world.harvest.on = 0;
const stages = STAGES.map((s) => (HELD.includes(s.id) ? { ...s, run() {} } : s));

// markets at the price ceiling (band +1) by good, after a week of the game
const atCap = () => {
  const by = new Map();
  for (let i = 0; i < m.band.length; i++) if (m.band[i] > 0) { const g = gid(i % nG); by.set(g, (by.get(g) ?? 0) + 1); }
  return [...by].sort((a, b) => b[1] - a[1]);
};
const show = (c) => `${c.reduce((a, [, k]) => a + k, 0)} (${c.slice(0, 8).map(([g, k]) => `${g} ${k}`).join(', ')})`;
runWeek(sim, { stages });
if (world.continent.overseas) world.continent.overseas.cycleOn = 0;
console.log(`start-markets: markets at the price cap after week 1 of the old start: ${show(atCap())}`);
for (let k = 1; k < WEEKS; k++) runWeek(sim, { stages });
console.log(`start-markets: after ${WEEKS} settling weeks: ${show(atCap())}`);

// (1) startMarkets: goods (price, last price, last order book, stores, traders' goods) and services (price, last price)
const startMarkets = [];
for (let s = 0; s < nS; s++) for (let g = 0; g < nG; g++) {
  const i = s * nG + g, row = { id: `${sid(s)}:${gid(g)}`, price: sig(m.price[i]), lastPrice: sig(m.lastPrice[i]) };
  for (const k of ['supply', 'demand', 'buyLocal']) if (m[k]?.[i] > 0) row[k] = sig(m[k][i]);
  for (const k of ['fill', 'hhFill']) if (m[k] && m[k][i] < 1) row[k] = sig(m[k][i]);
  if (world.stocks.store[i] > 0) row.store = sig(world.stocks.store[i]);
  const th = {};
  for (let n = 0; n < nN; n++) { const q = world.trade.held[(n * nS + s) * nG + g]; if (q > 0) th[nid(n)] = sig(q); }
  if (Object.keys(th).length) row.traderHeld = th;
  startMarkets.push(row);
}
const svcIds = tables.services.rows.map((r) => r.id), nK = svcIds.length, sv = world.services;
// only the services the start already prices (construction is not one: it opens at its wage-priced base)
const oldIds = new Set(JSON.parse(fs.readFileSync(path.join(DIR, 'startMarkets.json'), 'utf8')).rows.map((r) => r.id));
for (let s = 0; s < nS; s++) for (let k = 0; k < nK; k++) if (oldIds.has(`${sid(s)}:${svcIds[k]}`)) startMarkets.push({ id: `${sid(s)}:${svcIds[k]}`, price: sig(sv.price[s * nK + k]), lastPrice: sig(sv.lastPrice[s * nK + k]) });

// (2) startBuildings: each written building's goods and sales memory (by id; buildings, staff and cash as written)
const byId = new Map(world.buildings.filter((bd) => !bd.plot).map((bd) => [bd.id, bd]));
const SB = JSON.parse(fs.readFileSync(path.join(DIR, 'startBuildings.json'), 'utf8'));
let missing = 0;
for (const r of SB.rows) {
  const bd = byId.get(r.id);
  if (!bd) { missing++; continue; }
  const held = {};
  for (const [k, v] of Object.entries(bd.held)) if (v > 0) held[k] = sig(v);
  r.held = held;
  if (bd.sales != null) r.sales = sig(Math.max(0, bd.sales));
}
if (missing) throw new Error(`start-markets: ${missing} start buildings not found in the world`);

// (3) startFlows (route shipments and goods waiting for freight) and startLots (lots in transit)
const endId = (x) => (isRegionEnd(x) ? tables.overseas_regions.rows[regionOf(x)].id : sid(x));
const flows = new Map();
// qtyWeek is what the route really ships (route.avg, its smoothed shipments): the game reads a start route as running at it
// for a long time (seedRoutes) and stocks importers' shelves to cover it (initTraderStocks); route.flow is the route's wish
// before the traders' cash limit and runs far past it.
for (const r of world.trade.routes) {
  const wait = r.waiting > 0 && !isRegionEnd(r.src) ? r.waiting : 0;
  const ships = r.avg ?? r.flow;
  if (!(ships > 0) && !(wait > 0)) continue;
  const id = `${endId(r.src)}>${endId(r.dst)}:${gid(r.good)}`;
  const f = flows.get(id) ?? { q: 0, wait: 0 };
  f.q += ships > 0 ? ships : 0; f.wait += wait;
  flows.set(id, f);
}
const startFlows = [...flows].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
  .map(([id, f]) => ({ id, qtyWeek: sig(f.q), ...(f.wait > 0 ? { waiting: sig(f.wait) } : {}) }));
const lotAgg = new Map();
for (const lot of world.trade.lots) {
  if (!(lot.qty > 0)) continue;
  const route = `${endId(lot.src)}>${endId(lot.dst)}:${gid(lot.good)}`, weeksLeft = Math.max(0, lot.arrive - world.week);
  const id = `${route}|${nid(lot.nation)}|${weeksLeft}`;
  const a = lotAgg.get(id) ?? { id, route, nation: nid(lot.nation), qty: 0, weeksLeft, cost: 0 };
  a.qty += lot.qty; a.cost += lot.qty * (lot.unitCost ?? 0);
  lotAgg.set(id, a);
}
const startLots = [...lotAgg.values()].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
  .map((a) => ({ id: a.id, route: a.route, nation: a.nation, qty: sig(a.qty), weeksLeft: a.weeksLeft, unitCost: sig(a.cost / a.qty) }));

// write each table in the start files' layout: one row a line
const write = (name, rows, src = null) => {
  const file = path.join(DIR, `${name}.json`);
  const old = src ?? JSON.parse(fs.readFileSync(file, 'utf8'));
  const head = { table: old.table, schemaVersion: old.schemaVersion, generatedBy: old.generatedBy };
  const crlf = fs.readFileSync(file, 'utf8').includes('\r\n');
  let out = JSON.stringify(head, null, 2).replace(/\n}$/, ',\n  "rows": [\n') + rows.map((r) => '    ' + JSON.stringify(r)).join(',\n') + '\n  ]\n}\n';
  if (crlf) out = out.replace(/\n/g, '\r\n');
  fs.writeFileSync(file, out);
};
console.log(`start-markets: ${startMarkets.length} market rows, ${SB.rows.length} buildings, ${startFlows.length} flows, ${startLots.length} lots${DRY ? ' (dry: nothing written)' : ''}`);
if (!DRY) {
  write('startMarkets', startMarkets);
  write('startBuildings', SB.rows, SB);
  write('startFlows', startFlows);
  write('startLots', startLots);
  console.log('start-markets: wrote startMarkets, startBuildings, startFlows and startLots');
}
