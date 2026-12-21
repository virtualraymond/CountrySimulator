import { economyFixture } from './economy-fixture.js';
// Phase 1 package D: services (core/services.js), per core/market/CONTRACTS.md s.2 step 4, s.5, s.6.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadTables, DEFAULT_TABLES_URL } from '../data/load.js';
import { createWorld } from '../core/state.js';
import { createSim, runWeek } from '../core/tick.js';
import { createLedger, PHASE1_CHECKS } from '../core/ledger.js';
import { moneyTotal } from '../core/money.js';
import { Book } from '../core/market/clearing.js';
import { WAGE_ANCHOR_MONTH, wageWeek } from '../core/households_stub.js';
import * as services from '../core/services.js';

const MAPS = new URL('../maps/', import.meta.url);
const close = (a, b, eps = 1e-12) => assert.ok(Math.abs(a - b) <= eps * Math.max(1, Math.abs(b)), `${a} vs ${b}`);

// Small hand-made tables (rows + index), so these tests do not depend on other packages' stubs.
const tbl = (rows) => ({ rows, index: new Map(rows.map((r, i) => [r.id, i])) });
function fullTables({ professions = true } = {}) {
  return {
    goods: tbl([{ id: 'grain', basePrice: 2 }]),
    states: tbl([{ id: 'sa', nation: 'na' }, { id: 'sb', nation: 'na', wageWeek: 0.5 }]),
    nations: tbl([{ id: 'na' }]),
    services: tbl([
      { id: 'haulage', basePrice: 0.6 }, { id: 'other', basePrice: 1 },
      { id: 'lodging', basePrice: 0.3 }, { id: 'service', basePrice: null },
    ]),
    ...(professions ? { professions: tbl([{ id: 'farmhands', wageMultiplier: 1 }, { id: 'servants', wageMultiplier: 0.9 }]) } : {}),
  };
}
function ctxOf(tables) {
  const world = createWorld(tables);
  const reasons = [];
  return { tables, world, scratch: {}, reasons, reason: (r) => reasons.push(r), alert: () => {} };
}

test('service axis helpers: serviceIndex, floorMult (freight 0.7, else 0.25), test-model service goods mask', async () => {
  const t = fullTables();
  assert.equal(services.serviceIndex(t, 'service'), 3);
  assert.equal(services.serviceIndex(t, 'haulage'), 0);
  assert.equal(services.serviceIndex(t, 'nope'), -1);
  assert.equal(services.floorMult(t, 0), 0.7);
  assert.equal(services.floorMult(t, 1), 0.25);
  const { tables } = await loadTables([new URL('testmodel/', MAPS), economyFixture('chain')]);
  const mask = services.isServiceGood(tables);
  assert.deepEqual([...mask], tables.goods.rows.map((r) => (r.kind === 'freight' ? 1 : 0)));
  for (const id of ['haulage', 'railfreight', 'shipping']) assert.equal(services.floorMult(tables, services.serviceIndex(tables, id)), 0.7);
});

test('initBases: domestic service priced from the Servants wage; table bases untouched', () => {
  const { world, tables } = ctxOf(fullTables());
  services.initBases(world, tables);
  const sv = world.services, nK = 4, k = 3;
  // P4-labour s.1: tables without methods follow the test-model rule (servants 0.9 x the state's wageWeek, else the anchor)
  for (let s = 0; s < 2; s++) {
    const servantWeek = (tables.states.rows[s].wageWeek ?? WAGE_ANCHOR_MONTH * 12 / 52) * 0.9;
    close(sv.base[s * nK + k], servantWeek / services.SERVANT_OUT_WEEK);
    assert.equal(sv.price[s * nK + k], sv.base[s * nK + k]);
    assert.equal(sv.lastPrice[s * nK + k], sv.base[s * nK + k]);
    assert.deepEqual([0, 1, 2].map((j) => sv.base[s * nK + j]), [0.6, 1, 0.3]);
  }
  // No professions table (test-model style): the state's own wageWeek, else the anchor.
  const b = ctxOf(fullTables({ professions: false }));
  services.initBases(b.world, b.tables);
  close(b.world.services.base[0 * nK + k], WAGE_ANCHOR_MONTH * 12 / 52);
  assert.equal(b.world.services.base[1 * nK + k], 0.5);
  assert.equal(wageWeek(b.world, b.tables, 1, -1), 0.5);
});

test('recordService: supply, demand, sold = sum of bGot, fill; fill 1 when nothing was ordered', () => {
  const { world } = ctxOf(fullTables());
  const book = new Book(2);
  book.reset(1, 2, true);
  book.addSell({ type: 1, id: 0, qty: 30 });
  const a = book.addBuy({ type: 2, id: 1, qty: 20, bid: 1, cls: 2 });
  const c = book.addBuy({ type: 1, id: 0, qty: 30, bid: 1, cls: 3 });
  const d = book.addBuy({ type: 3, id: 0, qty: 10, bid: 1, cls: 1 }); // grows the book past its capacity
  book.bGot[a] = 10; book.bGot[c] = 15; book.bGot[d] = 5;
  services.recordService(world, book, 1, 2);
  const i = services.atS(world, 1, 2), sv = world.services;
  assert.deepEqual([sv.supply[i], sv.demand[i], sv.sold[i], sv.fill[i]], [30, 60, 30, 0.5]);
  book.reset(0, 1, true);
  services.recordService(world, book, 0, 1);
  const j = services.atS(world, 0, 1);
  assert.deepEqual([sv.supply[j], sv.demand[j], sv.sold[j], sv.fill[j]], [0, 0, 0, 1]);
});

test('updateServicePrice: price = the book\'s p*, pe half way, lastPrice; band +1 rationed, -1 nothing sold; reasons only when the band changes', () => {
  const ctx = ctxOf(fullTables());
  const { world, reasons } = ctx;
  const sv = world.services;
  const bookOf = (pStar, rationed = 0, sellTotal = 0, soldTotal = 0) => Object.assign(new Book(), { pStar, rationed, sellTotal, soldTotal });
  const at0 = (s, k) => services.atS(world, s, k);

  // Normal step: the price goes straight to p*, pe moves half way.
  const i = at0(0, 1), pe0 = sv.pe[i], p0 = sv.price[i];
  services.updateServicePrice(ctx, 0, 1, null, bookOf(1.15, 0, 100, 80));
  assert.equal(sv.lastPrice[i], p0);
  close(sv.price[i], 1.15);
  close(sv.pe[i], pe0 + 0.5 * (1.15 - pe0));
  assert.equal(sv.band[i], 0);
  assert.equal(reasons.length, 0);

  // Freight with spare capacity and nothing sold: band -1, one 'floor' reason.
  const h = at0(1, 0);
  services.updateServicePrice(ctx, 1, 0, null, bookOf(0.6 * 0.7, 0, 50, 0));
  close(sv.price[h], 0.6 * 0.7);
  assert.equal(sv.band[h], -1);
  assert.equal(reasons.length, 1);
  assert.equal(reasons[0].kind, 'price'); assert.equal(reasons[0].act, 'floor');
  assert.deepEqual(reasons[0].actor, { type: 'state', id: 'sb' }); assert.deepEqual(reasons[0].target, { type: 'service', id: 'haulage' });
  services.updateServicePrice(ctx, 1, 0, null, bookOf(0.6 * 0.7, 0, 50, 0));
  assert.equal(reasons.length, 1, 'no repeat while the band holds');

  // Lodging rationed: band +1, a 'ceiling' reason; then back to normal.
  const l = at0(0, 2);
  services.updateServicePrice(ctx, 0, 2, null, bookOf(0.6, 3, 0, 40));
  assert.equal(sv.band[l], 1);
  assert.equal(reasons.at(-1).act, 'ceiling');
  const n = reasons.length;
  services.updateServicePrice(ctx, 0, 2, null, bookOf(0.4, 0, 40, 40));
  assert.equal(sv.band[l], 0);
  assert.equal(reasons.length, n + 1);
  assert.equal(reasons.at(-1).act, 'normal');
});

test('clearServices: every state x service cleared; empty books leave prices, money and goods untouched', () => {
  const ctx = ctxOf(fullTables());
  const { world } = ctx;
  services.initBases(world, ctx.tables);
  const price = Float64Array.from(world.services.price), money = moneyTotal(world);
  world.services.fill.fill(NaN); world.services.demand.fill(7);
  const stock = Float64Array.from(world.stocks.qty);
  services.clearServices(ctx, new Book());
  assert.deepEqual([...world.services.fill], Array(8).fill(1));
  assert.deepEqual([...world.services.demand], Array(8).fill(0));
  assert.deepEqual([...world.services.lastPrice], [...price]);
  assert.deepEqual([...world.services.price], [...price]);
  assert.equal(moneyTotal(world), money);
  assert.deepEqual([...world.stocks.qty], [...stock]);
  assert.equal(ctx.reasons.length, 0);
});

for (const [name, sources] of [
  ['testmodel + chain', ['testmodel/', economyFixture('chain')]],
  ['full tables + network', [DEFAULT_TABLES_URL, economyFixture('network')]],
]) {
  test(`whole tick (${name}): services run in the clearing stage with PHASE1_CHECKS, 12 weeks, no breaks`, async () => {
    const { tables, hash } = await loadTables(sources.map((u) => (u instanceof URL ? u : new URL(u, MAPS))));
    const sim = createSim({ tables, tablesHash: hash, seed: 1, finance: false });
    const ledger = createLedger(PHASE1_CHECKS);
    for (let w = 0; w < 12; w++) assert.deepEqual(runWeek(sim, { ledger }).breaks, []);
    const sv = sim.world.services, list = services.listServices(tables);
    assert.equal(sv.price.length, sim.world.dims.nStates * list.length);
    for (let i = 0; i < sv.price.length; i++) {
      assert.ok(Number.isFinite(sv.price[i]) && sv.price[i] > 0);
      assert.ok(sv.fill[i] >= 0 && sv.fill[i] <= 1);
    }
    const dom = services.serviceIndex(tables, 'service');
    if (dom >= 0) close(sv.base[dom], WAGE_ANCHOR_MONTH * 12 / 52 * 0.9); // week-0 initBases ran (Servants 0.9x)
    // Test-model service goods keep their goods cells untouched (price = base, stock 0).
    const mask = services.isServiceGood(tables);
    for (let s = 0; s < sim.world.dims.nStates; s++) {
      for (let g = 0; g < mask.length; g++) {
        if (!mask[g]) continue;
        const c = s * sim.world.dims.nGoods + g;
        assert.equal(sim.world.markets.price[c], tables.goods.rows[g].basePrice ?? 1);
        assert.equal(sim.world.stocks.qty[c], 0);
      }
    }
  });
}
