// Source search by volume (design/markets-trade.md, Raymond 18 Dec 2026): every state in reach is a candidate; beyond the
// KEEP cheapest, sources are added cheapest first until their spare goods cover the destination's import need, so cheap
// sources with no stock cannot hide a dearer one that has the volume.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadTables } from '../data/load.js';
import { dateOf, at } from '../core/state.js';
import { createSim, runWeek } from '../core/tick.js';
import * as traders from '../core/trade/traders.js';

const MAPS = new URL('../maps/', import.meta.url);
const { tables: T5 } = await loadTables([new URL('testmodel/', MAPS), new URL('test5/', MAPS)]);

function ctxOf(sim) {
  return { world: sim.world, tables: sim.tables, rng: sim.rng, date: dateOf(sim.world.week, sim.world.startYear), scratch: {},
    alerts: [], issue() {}, reason() {}, alert() {} };
}

/** search(stockAt) -> the sources kept into state 0 for grain, with the cheapest sources empty and `stockAt` long. */
function search(stockAt) {
  const sim = createSim({ tables: T5, tablesHash: 'h', seed: '1', startYear: 1836 });
  for (let w = 0; w < 4; w++) runWeek(sim);
  const { world, tables } = sim, nS = world.dims.nStates, g = tables.goods.index.get('grain'), m = world.markets, d = 0;
  const gid = 'grain';
  for (const b of world.buildings) { if (b.held) b.held[gid] = 0; if (b.outAvg) b.outAvg[gid] = 0; }
  world.trade.held.fill(0);
  world.trade.routes = []; world.trade.lots = [];
  for (let s = 0; s < nS; s++) {
    const i = at(world, s, g);
    m.flowAvg[i] = s === d ? 100 : 0;
    m.pe[i] = m.base[i] * (s === d ? 50 : 1 + s);   // source s costs more the higher its index
  }
  traders.addTraderHeld(world, 0, stockAt, g, 5000);   // 625 a week over the horizon: covers the need of 100 alone
  world.week = 8;
  traders.findRoutes(ctxOf(sim));
  return { kept: world.trade.routes.filter((r) => r.dst === d && r.good === g && r.kept).map((r) => r.src), nS };
}

test('the source with the volume is kept even when cheaper empty sources fill the usual three', () => {
  const { kept, nS } = search(4);   // the dearest state holds all the grain
  assert.ok(nS >= 5, 'the map has more candidate sources than KEEP');
  assert.ok(kept.length > traders.TRADE.KEEP && kept.includes(4), `sources kept: ${kept}`);
});

test('when the cheap sources have the volume, no dearer source is added', () => {
  const { kept } = search(1);       // the cheapest state holds the grain
  assert.ok(kept.length <= traders.TRADE.KEEP, `sources kept: ${kept}`);
  assert.ok(kept.includes(1) && !kept.includes(4), `sources kept: ${kept}`);
});
