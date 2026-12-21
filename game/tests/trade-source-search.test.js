import { economyFixture } from './economy-fixture.js';
// Source search by volume (design/markets-trade.md, Raymond 18 Dec 2026): every state in reach is a candidate; beyond the
// KEEP cheapest, sources are added cheapest first until their spare goods cover the destination's import need, so cheap
// sources with no stock cannot hide a dearer one that has the volume.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadTables } from '../data/load.js';
import { makeEnvelope, openEnvelope } from '../saves/envelope.js';
import { relayOffers } from '../core/trade/legs.js';
import { dateOf, at, hashWorld } from '../core/state.js';
import { createSim, runWeek } from '../core/tick.js';
import * as traders from '../core/trade/traders.js';

const MAPS = new URL('../maps/', import.meta.url);
const { tables: T5 } = await loadTables([new URL('testmodel/', MAPS), economyFixture('chain')]);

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
  // Empty sources must also lack idle capacity that can fill a new export order.
  for (const b of world.buildings) { b.idleSales = 0; if (b.held) b.held[gid] = 0; if (b.outAvg) b.outAvg[gid] = 0; }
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

test('network relay respects broken links, competing offers and actual ports', () => {
  const graph = { start: [0,1,2,2,2], to: [1,2], leg: [7,9], eMode: [0,0],
    eCost: [1,1], ports: [[2,3]], sail: [,,[1],[1]], coastIn: [0,0,1,1] };
  const goods = [{ g: 2, graph: 0, ask: [1,5,Infinity,Infinity], bulk: 1, bid: [0,0,0,1] }];
  const packet = { n: 4, graphs: [graph], keep: 1, maxLand: 2, first: 0, stride: 1, goods };
  assert.deepEqual([...relayOffers(packet)], [2,3,0,3, -1,5,2, 9,0,1, 7,0,0]);
  graph.eMode[0] = -1;
  assert.deepEqual([...relayOffers(packet)], [2,3,1,2, -1,5,2, 9,0,1]);
  graph.sail = [];
  assert.equal(relayOffers(packet).length, 0);
});

test('foreign offers cannot bury a domestic sailing before duties are compared', () => {
  const graph = { start: [0,0,0,0], to: [], leg: [], eMode: [], eCost: [],
    ports: [[0,1,2]], sail: [[1],[1],[1]], coastIn: [0,0,0],
    nation: [0,1,1], domestic: [[0],[1,2]], homeSail: [[[0,1]],[[1,1]],[[1,1]]] };
  const goods = [{ g: 0, graph: 0, ask: [1,2,Infinity], bulk: 1, bid: [0,0,4] }];
  const packet = { n: 3, graphs: [graph], keep: 1, maxLand: 0, first: 0, stride: 1, goods };
  assert.deepEqual([...relayOffers(packet)], [0,2,0,1,-1,5,0, 0,2,1,1,-1,5,1]);
});

test('network pools only common freight, splits a partial load and pays once', () => {
  const sim = createSim({ tables: T5, tablesHash: 'h', seed: '1', network: true });
  const ctx = ctxOf(sim), w = sim.world, n = w.states.nation[0];
  const routes = w.trade.routes = [1, 1, -1].map((dir,i) => ({
    nation: n, src: 0, waiting: i + 1, legs: [2], modes: [0], dir: [dir], fill: [0],
  }));
  ctx.scratch.routeIndex = { routes, n: 3, freight: [[0,0,1,1, 1,64,1,1, 2,128,1,1]] };
  const bids = [];
  traders.postFreightBuys(ctx, { addBuyAt: (...args) => bids.push(args) }, 0, 0);
  assert.deepEqual(bids.map(b => b[2]), [3,3]);
  traders.noteBuy(ctx, n, bids[0][7], 3, 1.5, 9, true, 0);
  assert.deepEqual(routes.map(r => r.fill[0]), [0.5,0.5,0]);
  assert.equal(ctx.scratch.tradeSpent[n], 9);
  assert.deepEqual(routes.map(r => r.waiting), [1,2,3]);
});

test('freight groups separate payers, modes and physical legs, including overseas fees', () => {
  const sim = createSim({ tables: T5, tablesHash: 'h', seed: '1', network: true });
  const ctx = ctxOf(sim), w = sim.world;
  const routes = w.trade.routes = [[0,0,2], [1,0,2], [0,1,2], [0,0,3], [0,0,2], [0], [1]].map(([nation, mode, leg]) => ({
    nation, src: 0, waiting: 1, legs: leg == null ? [] : [leg],
    modes: mode == null ? [] : [mode], dir: leg == null ? [] : [1], fill: [0],
  }));
  const freight = [routes.flatMap((_, i) => [i, i * 64, 1, 1])];
  ctx.scratch.routeIndex = { routes, n: routes.length, freight };
  const bids = [];
  traders.postFreightBuys(ctx, { addBuyAt: (...args) => bids.push(args) }, 0, 0);
  assert.deepEqual(bids.map(b => b[2]), [2,1,1,1,1,1]);
  assert.deepEqual(ctx.scratch.freightPools, [[0, 256]]);
});

test('network saves the mode and settles in the same order across worker counts', () => {
  const create = () => createSim({ tables: T5, tablesHash: 'h', seed: '1', network: true });
  const a = create(), b = create();
  let count = 0;
  for (let i = 0; i < 9; i++) {
    const packet = traders.offerPacket(b);
    const offers = packet && traders.splitOffers(packet, 3).reverse().map(({ packet, transfer }) =>
      relayOffers(structuredClone(packet, { transfer })));
    if (offers) for (const chunk of offers) count += chunk.length;
    runWeek(a); runWeek(b, { offers });
  }
  assert.ok(count > 0);
  assert.equal(hashWorld(a.world), hashWorld(b.world));
  const { sim } = openEnvelope(makeEnvelope(a), { tables: T5, tablesHash: 'h' });
  assert.equal(sim.world.trade.network, true);
});
