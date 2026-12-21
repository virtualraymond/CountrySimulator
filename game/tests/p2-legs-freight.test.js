import { economyFixture } from './economy-fixture.js';
// Phase 2 package A: legs and freight services (core/trade/legs.js, services.floorMult), per core/trade/CONTRACTS.md.
// Light checks: the formulas match world.md s.1 / markets.md s.3 worked numbers.
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadTables, DEFAULT_TABLES_URL } from '../data/load.js';
import { createWorld, makeBuilding } from '../core/state.js';
import * as legs from '../core/trade/legs.js';
import * as services from '../core/services.js';
import { tradeSnapshot } from '../worker/snapshot.js';

const MAPS = new URL('../maps/', import.meta.url);
const AURELITH = new URL('../data/aurelith/', import.meta.url);
const close = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps * Math.max(1, Math.abs(b)), `${a} != ${b}`);
const tbl = (rows) => ({ rows, index: new Map(rows.map((r, i) => [r.id, i])) });
const { ROAD, RIVER, RAIL, COAST, SEA } = legs.MODE;

test('shared path classes have equal costs and exclude local and self-propelled goods', () => {
  for (const cls of Object.values(legs.CLS)) {
    const shared = legs.pathClass(cls);
    if (cls === legs.CLS.SELF || cls === legs.CLS.LOCAL) assert.equal(shared, cls);
    else assert.deepEqual(legs.CLASS_MODE[shared], legs.CLASS_MODE[cls]);
  }
});

// Worked example 3 chain: d (Highlands) - w (Hills) - o (Plains) - j, all freight services at 0.60.
// j and p are ports one sea hop apart; nation nb (state p) has par 2.
function chain() {
  const tables = {
    goods: tbl([{ id: 'grain', basePrice: 2, bulk: 1 }]),
    states: tbl([
      { id: 'd', nation: 'na' }, { id: 'w', nation: 'na' }, { id: 'o', nation: 'na' },
      { id: 'j', nation: 'na', seaZone: 'Z1', harbour: 2 }, { id: 'p', nation: 'nb', seaZone: 'Z2', harbour: 2 },
    ]),
    nations: tbl([{ id: 'na' }, { id: 'nb' }]),
    services: tbl([{ id: 'haulage', basePrice: 0.6 }, { id: 'railfreight', basePrice: 0.6 }, { id: 'shipping', basePrice: 0.6 }]),
    legs: tbl([
      { id: 'd-w', from: 'd', to: 'w', terrain: 'Highlands', roadFactor: 2.5, railFactor: 3, pass: false, river: null, railLevels: 1 },
      { id: 'w-o', from: 'w', to: 'o', terrain: 'Hills', roadFactor: 1.5, railFactor: 1.7, pass: false, river: null, railLevels: 1 },
      { id: 'o-j', from: 'o', to: 'j', terrain: 'Plains', roadFactor: 1, railFactor: 1, pass: false, river: 'X (navigable)', railLevels: 1 },
    ]),
  };
  const world = createWorld(tables);
  world.nations.par = Float64Array.from([1, 2]);
  world.buildings.push(makeBuilding(tables, { id: 'j:port', type: 'port', state: 3, capacity: 1, method: null }));
  world.buildings.push(makeBuilding(tables, { id: 'p:port', type: 'port', state: 4, capacity: 2, method: null }));
  legs.initLegs(world, tables);
  return { tables, world };
}

test('trade snapshots recheck ports between weeks and keep occupied closed ports visible', () => {
  const sim = chain(), { world, tables } = sim;
  world.trade = { routes: [] };
  const snapshot = () => tradeSnapshot(sim).ports.map(({s, cap}) => [s, cap]);
  assert.deepEqual(snapshot(), [[3, Infinity], [4, Infinity]]);
  world.buildings[0].closed = true;
  world.legs.portUsed[3] = 1;
  assert.deepEqual(snapshot(), [[3, 0], [4, Infinity]]);
  world.legs.portUsed[3] = 0;
  assert.deepEqual(snapshot(), [[4, legs.legCapacity(world, tables, 4, COAST)]]);
  world.buildings[0].closed = false;
  assert.deepEqual(snapshot(), [[3, Infinity], [4, Infinity]]);
});

test('leg graph: Aurelith 145 legs, 12 navigable river legs (map.md 4 + map_edits.md 8, P8-map), CSR both directions', async () => {
  const { tables } = await loadTables([DEFAULT_TABLES_URL, AURELITH]);
  const G = legs.legGraph(tables);
  assert.equal(G.n, 145);
  assert.equal(G.adjLeg.length, 290);
  assert.equal(G.adjStart[G.adjStart.length - 1], 290);
  assert.equal([...G.river].filter((x) => x !== 0).length, 12);
  assert.equal(G.river[tables.legs.index.get('tirlunith-yorvalia')], -1);   // downstream toward the mouth Tirlunith
  assert.equal(legs.legGraph(tables), G);                                     // cached
});

test('freight cost: worked example 3 (road 3.00, rail 0.4275, 86% fall) and a full rail leg stays the choice', () => {
  const { tables, world } = chain();
  const road = legs.legCost(world, tables, 0, ROAD, 0, 1, legs.CLS.BULK) + legs.legCost(world, tables, 1, ROAD, 1, 1, legs.CLS.BULK)
    + legs.legCost(world, tables, 2, ROAD, 2, 1, legs.CLS.BULK);
  const rail = legs.legCost(world, tables, 0, RAIL, 0, 1, legs.CLS.BULK) + legs.legCost(world, tables, 1, RAIL, 1, 1, legs.CLS.BULK)
    + legs.legCost(world, tables, 2, RAIL, 2, 1, legs.CLS.BULK);
  close(road, 0.3);
  close(rail, 0.07125 * 0.6);
  close(1 - rail / road, 0.8575);
  // river 0.025 down (from -> to), 0.040 up; no canal; capacity per mode
  close(legs.legCost(world, tables, 2, RIVER, 2, 1, legs.CLS.BULK), 0.025 * 0.6);
  close(legs.legCost(world, tables, 2, RIVER, 3, 1, legs.CLS.BULK), 0.040 * 0.6);
  assert.equal(legs.legCost(world, tables, 0, legs.MODE.CANAL, 0, 1, legs.CLS.BULK), Infinity);
  assert.equal(legs.legCapacity(world, tables, 0, RAIL), 1000);
  assert.equal(legs.legCapacity(world, tables, 2, RIVER), 400);
  assert.equal(legs.legCapacity(world, tables, 3, COAST), Infinity);         // port state j, 1 level: a port's limit is its shipping (18 Dec 2026)
  const P = legs.cheapestPaths(world, tables, legs.CLS.BULK);
  close(P.cost[0 * 5 + 3], 0.0375 * 0.6 + 0.02125 * 0.6 + 0.0125 * 0.6);    // all rail (river 0.025 > rail 0.0125)
  const path = legs.pathOf(P, 5, 0, 3, tables);
  assert.deepEqual(path.modes, [RAIL, RAIL, RAIL]);
  assert.deepEqual(path.dir, [1, 1, 1]);
  world.legs.full[0 * 6 + RAIL] = 1;                                          // highland rail full last week
  const Q = legs.cheapestPaths(world, tables, legs.CLS.BULK);
  // Integration change: a full mode stays the search's choice; allocateCapacity sends the overflow by road and the
  // traders buy that part from haulage (no monthly flip-flop between rail and road at capacity).
  close(Q.cost[0 * 5 + 3], 0.0375 * 0.6 + 0.02125 * 0.6 + 0.0125 * 0.6);
  world.legs.closed[1] = 1;
  assert.equal(legs.cheapestPaths(world, tables, legs.CLS.BULK).cost[0 * 5 + 3], Infinity);
});

test('investment cost rows keep the original edge prices and match bounded paths in any source order', () => {
  const { tables, world } = chain();
  for (const hops of [1, 8]) {
    const all = legs.cheapestPaths(world, tables, legs.CLS.BULK, hops);
    const row = legs.freightCostRows(world, tables, legs.CLS.BULK, hops);
    world.nations.par[0] *= 2;
    world.services.price.fill(10);
    for (const s of [4, 0, 3, 1, 2, 4]) assert.deepEqual(row(s), all.cost.slice(s * 5, s * 5 + 5));
    assert.notEqual(legs.freightCostRows(world, tables, legs.CLS.BULK, hops)(3)[4], row(3)[4]);
  }
});

test('sea hop: coast + 1 sail week + coast = 0.036 units; cost converted to the destination currency', () => {
  const { tables, world } = chain();
  const P = legs.cheapestPaths(world, tables, legs.CLS.BULK);
  // j (par 1) -> p (par 2): 0.015 + 0.006 at j's price, 0.15 at p's price (in p's money), summed in gold / par[p].
  close(P.cost[3 * 5 + 4], ((0.015 + 0.006) * 0.6 * 1 + 0.015 * 0.6 * 2) / 2);
  const path = legs.pathOf(P, 5, 3, 4, tables);
  assert.deepEqual(path.modes, [COAST, SEA, COAST]);
  assert.deepEqual(path.legs, [3, -1, 4]);
  assert.deepEqual(path.buyAt, [3, 3, 4]);
});

test('capacity: over a rail level the same share each, rest by road; port cuts the order; reasons on change', () => {
  const { tables, world } = chain();
  const reasons = [];
  const routes = [
    { legs: [0], modes: [RAIL], order: 900 },
    { legs: [0], modes: [RAIL], order: 600 },
    { legs: [3, -1, 4], modes: [COAST, SEA, COAST], order: 500 },        // j has a port: no goods cap
  ];
  legs.allocateCapacity(world, tables, routes, (r) => reasons.push(r));
  close(routes[0].legShare[0], 1000 / 1500);
  close(world.legs.used[0 * 6 + RAIL], 1000);
  close(world.legs.used[0 * 6 + ROAD], 500);
  assert.equal(world.legs.full[0 * 6 + RAIL], 1);
  close(routes[2].order, 500);
  assert.equal(world.legs.portFull[3], 0);
  assert.deepEqual(reasons.map((r) => [r.actor.id, r.act, r.target.id, r.amount]), [['d-w', 'full', 'rail', 500]]);
  routes[0].order = 10; routes[1].order = 10; routes[2].order = 10;
  reasons.length = 0;
  legs.allocateCapacity(world, tables, routes, (r) => reasons.push(r));
  assert.deepEqual(reasons.map((r) => r.act), ['free']);
  assert.equal(routes[0].legMode[0], RAIL);
});

test('freight floor at running cost: test5 wagons 6.923 / 4.615 per unit / base 2 = 0.75; floorMult reads it', async () => {
  const { tables } = await loadTables([new URL('testmodel/', MAPS), economyFixture('chain')]);
  const world = createWorld(tables);
  legs.initLegs(world, tables);
  const k = services.serviceIndex(tables, 'haulage'), kr = services.serviceIndex(tables, 'railfreight');
  assert.equal(services.floorMult(tables, k, world, 0), 0.7);                 // before the first month end
  legs.monthEnd({ world, tables });
  const s = tables.states.index.get('t5_a0');
  close(legs.runningCostFloor(world, tables, s, k), (6.923076923076923 / 4.615384615384616) / 2);
  close(services.floorMult(tables, k, world, s), 0.75);
  assert.equal(services.floorMult(tables, kr, world, s), legs.runningCostFloor(world, tables, s, kr));
  assert.equal(services.floorMult(tables, k), 0.7);                           // Phase 1 call unchanged
});
