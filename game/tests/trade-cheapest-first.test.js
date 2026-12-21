import { economyFixture } from './economy-fixture.js';
// Import need to the cheapest sources first (design/markets-trade.md, 18 Dec 2026): a destination's import need goes to its
// routes in booking order (margin over landed cost), each up to its source's spare goods, so a cheaper source with spare
// displaces dearer incumbents within weeks; sources landing within the minimum margin share it steadily by spare.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadTables } from '../data/load.js';
import { dateOf, at } from '../core/state.js';
import { createSim, runWeek } from '../core/tick.js';
import * as traders from '../core/trade/traders.js';

const MAPS = new URL('../maps/', import.meta.url);
const { tables: T5 } = await loadTables([new URL('testmodel/', MAPS), economyFixture('chain')]);

function ctxOf(sim) {
  return { world: sim.world, tables: sim.tables, rng: sim.rng, date: dateOf(sim.world.week, sim.world.startYear), scratch: {},
    alerts: [], issue() {}, reason() {}, alert() {} };
}

/** setup(priceOf, stockAt) -> grain into state 0 (need 100 a week) from sources priced priceOf(s) x base, stocked 5000 each. */
function setup(priceOf, stockAt) {
  const sim = createSim({ tables: T5, tablesHash: 'h', seed: '1', startYear: 1836 });
  for (let w = 0; w < 4; w++) runWeek(sim);
  const { world, tables } = sim, nS = world.dims.nStates, g = tables.goods.index.get('grain'), m = world.markets, d = 0;
  for (const b of world.buildings) { if (b.held) b.held.grain = 0; if (b.outAvg) b.outAvg.grain = 0; b.idleSales = 0; }   // spare = the traders' stock only
  world.trade.held.fill(0);
  world.trade.routes = []; world.trade.lots = [];
  for (let s = 0; s < nS; s++) {
    const i = at(world, s, g);
    m.flowAvg[i] = s === d ? 100 : 0;
    m.pe[i] = m.base[i] * (s === d ? 1.75 : priceOf(s));
  }
  for (const s of stockAt) traders.addTraderHeld(world, 0, s, g, 5000);
  world.week = 8;
  traders.findRoutes(ctxOf(sim));
  const routes = world.trade.routes.filter((r) => r.dst === d && r.good === g && r.kept);
  return { sim, world, routes, bySrc: (s) => routes.find((r) => r.src === s) };
}
/** week(sim): plan one week; goods are taken off the shelves elsewhere, so nothing ships here. */
function week(sim) { for (const r of sim.world.trade.routes) r.shipped = 0; traders.planFlows(ctxOf(sim)); }

test('a cheaper source with spare displaces the dearer incumbent within weeks', () => {
  const { sim, routes, bySrc } = setup((s) => 0.5 + 0.2 * s, [1, 3]);
  const cheap = bySrc(1), dear = bySrc(3);
  assert.ok(cheap && dear && cheap.landed < dear.landed, `routes: ${routes.map((r) => r.src)}`);
  dear.anchor = 100; dear.avg = 100; cheap.anchor = 0; cheap.avg = 0;   // the incumbent carries the whole need
  for (let w = 0; w < 13; w++) week(sim);
  assert.ok(cheap.anchor > 95, `cheap source anchor ${cheap.anchor}`);
  assert.ok(dear.anchor < 5, `dear incumbent anchor ${dear.anchor}`);
});

test('a cheap source short of spare takes what it has; the next cheapest takes the rest', () => {
  const { sim, world, bySrc } = setup((s) => 0.5 + 0.2 * s, [1, 3]);
  const cheap = bySrc(1), dear = bySrc(3), g = cheap.good;
  traders.takeTraderHeld(world, 0, 1, g, 5000 - 240);   // 240 / 8 = 30 a week spare
  for (let w = 0; w < 20; w++) week(sim);
  assert.ok(Math.abs(cheap.anchor - 30) < 2, `cheap anchor ${cheap.anchor}`);
  assert.ok(Math.abs(dear.anchor - 70) < 2, `dear anchor ${dear.anchor}`);
});

test('a source whose producers idle staff for lack of buyers has that output to spare', () => {
  const { sim, world, bySrc } = setup((s) => 0.5 + 0.2 * s, [1, 3]);
  const cheap = bySrc(1), dear = bySrc(3), g = cheap.good;
  traders.takeTraderHeld(world, 0, 1, g, 5000 - 240);   // stock spare: 30 a week
  const farm = world.buildings.find((b) => b.state === 1 && !b.plot && b.outAvg && 'grain' in b.outAvg);
  assert.ok(farm, 'a grain maker in the cheap source');
  for (let w = 0; w < 20; w++) { farm.idleSales = 1; week(sim); }
  assert.ok(cheap.anchor > 35, `cheap anchor ${cheap.anchor} takes more than its stock spare`);
  assert.ok(dear.anchor < 65, `dear anchor ${dear.anchor}`);
});

test('two sources landing within the minimum margin share the need steadily', () => {
  const { sim, bySrc } = setup(() => 0.6, [1, 2]);
  const a = bySrc(1), b = bySrc(2);
  week(sim);
  assert.ok(Math.abs(a.landed / b.landed - 1) < traders.TRADE.MIN_MARGIN, `landed ${a.landed} ${b.landed}`);
  for (let w = 0; w < 20; w++) week(sim);
  const before = [a.anchor, b.anchor];
  week(sim);
  assert.ok(a.anchor > 40 && b.anchor > 40, `anchors ${a.anchor} ${b.anchor}`);
  assert.ok(Math.abs(a.anchor - before[0]) < 1 && Math.abs(b.anchor - before[1]) < 1, 'no flip-flop week to week');
});

test('first exporter: a need no source has spare for becomes export orders where a maker could be built (19 Dec 2026, as Victoria 3 seeds world-market demand)', () => {
  const { sim, world, routes } = setup((s) => 0.5 + 0.2 * s, []);   // no stock, no output anywhere: no source has spare
  const g = routes[0].good, m = world.markets;
  assert.ok(routes.length >= 2, `kept routes: ${routes.length}`);
  m.localWanted[at(world, 0, g)] = m.buyLocal[at(world, 0, g)] = 100;   // the destination's own buyers want 100 a week
  for (let w = 0; w < 13; w++) week(sim);
  for (const r of routes) {
    assert.ok(r.seedFlow > 0 && r.seedFlow <= r.order && r.seedFlow <= r.anchor);
  }
  const seeded = routes.reduce((a, r) => a + r.firstOrder, 0);
  assert.ok(Math.abs(seeded - 100) < 1e-6, `first-exporter orders ${seeded}`);
  for (const r of routes) assert.ok(r.anchor > 0 && r.order > 0, `route from ${r.src}: anchor ${r.anchor}, order ${r.order}`);
  // a need that is only other traders' orders seeds nothing: an unfilled export order never seeds another
  m.localWanted[at(world, 0, g)] = 0; // buyers still order 100 but cannot pay this price
  week(sim);
  assert.equal(routes.reduce((a, r) => a + r.firstOrder, 0), 0);
  assert.ok(routes.some(r => r.seedFlow > 0), 'the seeded part decays with the anchor');
  m.buyLocal[at(world, 0, g)] = 0;
  week(sim);
  assert.equal(routes.reduce((a, r) => a + r.firstOrder, 0), 0);
});

test('import needs retain actual onward trade and exclude only eligible unfilled first exports after a route closes', () => {
  const { sim, world, routes } = setup((s) => 0.5 + 0.2 * s, [1]);
  const i = at(world, 0, routes[0].good), m = world.markets;
  m.exportAvg[i] = 80;
  m.seedWaitAvg[i] = 30;
  // Of 100, local buyers need 20 and onward trade needs 50. The first quarter step is 17.5.
  week(sim);
  assert.equal(routes.reduce((sum, r) => sum + r.anchor, 0), 17.5);
});

test('a source reserves local use from the same weeks as its eligible exports', () => {
  const { sim, world, bySrc } = setup((s) => 0.5 + 0.2 * s, [3]);
  const cheap = bySrc(1), i = at(world, 1, cheap.good), m = world.markets;
  world.buildings.find(b => b.state === 1 && b.outAvg && 'grain' in b.outAvg).outAvg.grain = 90;
  m.flowAvg[i] = 100;
  m.exportAvg[i] = 40;
  cheap.avg = 0;
  week(sim);
  assert.equal(cheap.anchor, 7.5); // 90 made less 60 used locally leaves 30, first quarter step
});
