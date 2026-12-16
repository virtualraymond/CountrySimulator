// Phase 1 package D: services (core/services.js), per core/market/CONTRACTS.md s.2 step 4, s.5, s.6.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadTables, DEFAULT_TABLES_URL } from '../data/load.js';
import { createWorld } from '../core/state.js';
import { createSim, runWeek } from '../core/tick.js';
import { createLedger, PHASE1_CHECKS } from '../core/ledger.js';
import { moneyTotal } from '../core/money.js';
import { Book, PRICE, targetPrice, nextPrice } from '../core/market/clearing.js';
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
      { id: 'haulage', basePrice: 0.6 }, { id: 'shoptrade', basePrice: 1 },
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
  assert.equal(services.floorMult(t, 1), PRICE.FLOOR);
  const { tables } = await loadTables([new URL('testmodel/', MAPS), new URL('test5/', MAPS)]);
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

test('updateServicePrice: the goods rule with the service floor; lastPrice; reasons only when the band changes', () => {
  const ctx = ctxOf(fullTables());
  const { world, reasons } = ctx;
  const sv = world.services;
  const set = (s, k, buy, sell) => { const i = services.atS(world, s, k); sv.demand[i] = buy; sv.supply[i] = sell; return i; };

  // Normal step: half-way to the target (buy 120, sell 100 -> target base x 1.15).
  const i = set(0, 1, 120, 100);
  services.updateServicePrice(ctx, 0, 1);
  assert.equal(sv.lastPrice[i], 1);
  close(sv.price[i], nextPrice(1, targetPrice(1, 120, 100), 1));
  close(sv.price[i], 1.075);
  assert.equal(sv.band[i], 0);
  assert.equal(reasons.length, 0);

  // Freight with no buyers: sinks to 0.7 x base (never the goods floor 0.25), one 'floor' reason.
  const h = set(1, 0, 0, 50);
  for (let w = 0; w < 30; w++) services.updateServicePrice(ctx, 1, 0);
  close(sv.price[h], 0.6 * 0.7);
  assert.equal(sv.band[h], -1);
  assert.equal(reasons.length, 1);
  assert.deepEqual(reasons[0], {
    kind: 'price', actor: { type: 'state', id: 'sb' }, act: 'floor', target: { type: 'service', id: 'haulage' },
    amount: sv.price[h], because: [{ factor: 'buy', value: 0 }, { factor: 'sell', value: 50 }],
  });

  // Shop trade with no buyers uses the goods floor 0.25 x base.
  const st = set(1, 1, 0, 50);
  for (let w = 0; w < 30; w++) services.updateServicePrice(ctx, 1, 1);
  assert.equal(sv.price[st], 0.25);
  assert.equal(reasons.at(-1).act, 'floor');

  // Lodging with no sellers: rises to exactly 1.75 x base (so clearBook's ceiling test is exact), then back.
  const l = set(0, 2, 40, 0);
  for (let w = 0; w < 30; w++) services.updateServicePrice(ctx, 0, 2);
  assert.equal(sv.price[l], 0.3 * 1.75);
  assert.equal(sv.band[l], 1);
  assert.equal(reasons.at(-1).act, 'ceiling');
  const n = reasons.length;
  set(0, 2, 40, 40);
  services.updateServicePrice(ctx, 0, 2);
  assert.equal(sv.band[l], 0);
  assert.equal(reasons.length, n + 1);
  assert.equal(reasons.at(-1).act, 'normal');

  // Both sides zero: price unchanged, no reason.
  const z = set(0, 3, 0, 0);
  const before = sv.price[z];
  services.updateServicePrice(ctx, 0, 3);
  assert.equal(sv.price[z], before);
  assert.equal(reasons.length, n + 1);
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
  ['testmodel + test5', ['testmodel/', 'test5/']],
  ['full tables + mid12', [DEFAULT_TABLES_URL, 'mid12/']],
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
