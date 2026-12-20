// Phase 2 review follow-up fixes (REVIEW-P2.md "Open" 1-6): one small check per fix. Light validation: the maths
// matches the rule, goods and money are conserved.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createWorld, at } from '../core/state.js';
import { Book } from '../core/market/clearing.js';
import * as traders from '../core/trade/traders.js';
import * as tariffs from '../core/trade/tariffs.js';
import * as ov from '../core/trade/overseas.js';
import { MODE, CLS, freightUnits, ports } from '../core/trade/legs.js';
import { loadScenarioFile, runScenarioSpec } from '../tools/scenario.js';

const close = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps * Math.max(1, Math.abs(b)), `${a} != ${b}`);
const tbl = (rows) => ({ rows, index: new Map(rows.map((r, i) => [r.id, i])) });
const GRAIN = 1;

function makeTables() {
  return {
    goods: tbl([
      { id: 'haulage', kind: 'freight', basePrice: 2, bulk: null, bulkClass: 'local', spoilWeek: 1 },
      { id: 'grain', kind: 'good', basePrice: 10, bulk: 1, bulkClass: 'bulk', spoilWeek: 0.02 },
    ]),
    states: tbl([{ id: 'a0', nation: 'na' }, { id: 'a1', nation: 'na' }, { id: 'a2', nation: 'na' }]),
    nations: tbl([{ id: 'na', ownersCash: 100000 }]),
    legs: tbl([
      { id: 'a0-a1', from: 'a0', to: 'a1', length: 1, terrain: 1, modes: ['road'] },
      { id: 'a1-a2', from: 'a1', to: 'a2', length: 1, terrain: 1, modes: ['road'] },
    ]),
  };
}
const ctxOf = (tables, world) => ({ tables, world, scratch: {}, reasons: [], reason(r) { this.reasons.push(r); }, alert() {} });
const roadRoute = (extra) => ({ key: 'na:a0>a2:grain', nation: 0, good: GRAIN, src: 0, dst: 2, legs: [0, 1], dir: [1, 1],
  modes: [MODE.ROAD, MODE.ROAD], sea: null, flow: 10, target: 10, order: 0, waiting: 0, bought: 0, fill: [0, 0],
  guaranteed: -1, age: 3, blocked: null, kept: 1, noted: 10, tariff: 0, subsidy: 0, border: 0, costUnit: 0,
  srcPrice: 0, seaUnits: 0, carry: null, ...extra });
const total = (world) => { let t = 0; for (let i = 0; i < world.stocks.qty.length; i++) t += world.stocks.qty[i] + world.stocks.inTransit[i]; return t; };

// Raymond, 17 Dec 2026: the carry cap is gone. A route asks freight for all its waiting goods; a cap from an old save is ignored.
test('fix 1 (replaced): no carry cap: freight is asked for every waiting unit and the target flow is not capped', () => {
  const tables = makeTables(), world = createWorld(tables), ctx = ctxOf(tables, world);
  world.week = 5;
  world.markets.pe[at(world, 2, GRAIN)] = 40;                    // a wide gap: the plan is not held at the old cap
  world.markets.flowAvg[at(world, 0, GRAIN)] = 100; world.markets.flowAvg[at(world, 2, GRAIN)] = 100;
  traders.addTraderHeld(world, 0, 0, GRAIN, 1400);                // a long source shelf
  const route = roadRoute({ waiting: 100, carry: 8 });
  world.trade.routes.push(route);
  world.stocks.qty[at(world, 0, GRAIN)] += 100;                  // the waiting goods sit in the source stock
  traders.planFlows(ctx);
  assert.ok(route.target > 8, `target ${route.target} is not held at the old cap`); close(route.order, Math.max(0, route.flow - 100));   // the order is the flow less the pile
  close(route.unpaid, 0);                                        // every waiting unit gets freight asked
  const book = new Book();
  book.reset(0, 0, true);
  traders.postFreightBuys(ctx, book, 0, 0);                      // haulage in a0, leg 0
  const units = traders.legUnits({ length: [1], road: [1], rail: [NaN], river: [0] }, 0, MODE.ROAD, 1, 1, CLS.BULK);
  assert.equal(book.nBuy, 1); close(book.bQty[0], 100 * units);
  traders.noteBuy(ctx, 0, 0, 100 * units, 100 * units, 1, true);
  traders.noteBuy(ctx, 0, 1, 100 * units, 100 * units, 1, true);
  const t0 = total(world);
  world.services.supply.fill(1e9);                               // the haulage market had spare offer (audit T3)
  traders.dispatch(ctx);
  close(route.waiting, 0); close(world.stocks.inTransit[at(world, 2, GRAIN)], 100);
  close(total(world), t0);                                       // goods conserved
  assert.equal(route.carry, null);                               // the old cap is cleared
});

test('fix 2: waiting goods on a newly blocked route return to the trader in the source state and are offered there', () => {
  const tables = makeTables(), world = createWorld(tables), ctx = ctxOf(tables, world);
  world.week = 5;
  const route = roadRoute({ waiting: 30 });
  world.trade.routes.push(route);
  world.stocks.qty[at(world, 0, GRAIN)] = 30;
  world.legs.closed[1] = 1;                                      // closed leg -> blocked 'closed_leg'
  traders.planFlows(ctx);
  assert.equal(route.blocked, 'closed_leg');
  assert.equal(route.waiting, 0); assert.equal(route.flow, 0); assert.equal(route.order, 0);
  close(world.trade.held[(0 * 3 + 0) * 2 + GRAIN], 30);          // trader's held stock at the source
  close(world.stocks.qty[at(world, 0, GRAIN)], 30);              // same cell: stock-owners still holds
  assert.ok(ctx.reasons.some((r) => r.act === 'unship' && r.amount === 30));
  traders.dispatch(ctx);
  assert.equal(world.trade.lots.length, 0);                      // nothing crosses the block
  const book = new Book();
  book.reset(0, GRAIN, false);
  traders.postSells(ctx, book, 0, GRAIN);                        // sold back at the local price this week
  assert.equal(book.nSell, 1); close(book.sQty[0], 30);
});

// Historical case ID below. Current rule: fix 3: goods traders own (held and waiting) and unpaid balances are conserved.
test('fix 3: goods traders own (held and waiting) spoil at the store rate', () => {
  const tables = makeTables(), world = createWorld(tables), ctx = ctxOf(tables, world);
  traders.addTraderHeld(world, 0, 2, GRAIN, 100);
  const route = roadRoute({ waiting: 50, unpaid: 10 });
  world.trade.routes.push(route);
  world.stocks.qty[at(world, 0, GRAIN)] += 50;
  const t0 = total(world);
  traders.spoilHeld(ctx);
  close(world.trade.held[(0 * 3 + 2) * 2 + GRAIN], 100); close(world.stocks.qty[at(world, 2, GRAIN)], 100);
  close(route.waiting, 50); close(route.unpaid, 10); close(world.stocks.qty[at(world, 0, GRAIN)], 50);
  close(world.flows.spoiled[at(world, 2, GRAIN)], 0); close(world.flows.spoiled[at(world, 0, GRAIN)], 0);
  close(total(world), t0); close(world.flows.used[at(world, 0, GRAIN)] + world.flows.used[at(world, 2, GRAIN)], 0);
});

test('fix 4: landedCost grosses the fee up as settleBook charges it (divide by 1 - fee)', () => {
  const rate = 0.5, r = tariffs.landedCost({ srcPrice: 8, freight: { before: 2, after: 0 }, rateSrcToDst: rate, tariff: 0 });
  close(r.border, 10 * rate / (1 - tariffs.FX_FEE));
  // paying `border` (dst money) across the border delivers exactly the source value: (1 - fee) x border / rate = 10
  close((1 - tariffs.FX_FEE) * r.border / rate, 10, 1e-12);
});

test('fix 5: one steam rule for coast and sea freight (port method id without "sail")', () => {
  const graph = { length: [1], road: [1], rail: [NaN], river: [0] };
  close(traders.legUnits(graph, 0, MODE.COAST, 1, 1, CLS.BULK), freightUnits(1, CLS.BULK, MODE.COAST));
  close(traders.legUnits(graph, 0, MODE.COAST, 1, 1, CLS.BULK, true), freightUnits(1, CLS.BULK, MODE.COAST, { steam: true }));
  close(traders.legUnits(graph, 0, MODE.SEA, 1, 1, CLS.BULK, true),
    freightUnits(1, CLS.BULK, MODE.SEA, { sailWeeks: 1, steam: true }));
  const tables = {
    goods: tbl([{ id: 'grain', basePrice: 2 }, { id: 'shipping', kind: 'freight', basePrice: 1 }]),
    nations: tbl([{ id: 'n0' }]),
    states: tbl([{ id: 's0', nation: 'n0', seaZone: 'west' }]),
    buildings: tbl([{ id: 'port', output: 'shipping', outPerJobWeek: 40 }]),
    overseas_regions: tbl([{ id: 'old', sailWeeks: { west: 4 }, trade: [] }]),
  };
  const world = { dims: { nStates: 1, nNations: 1, nGoods: 2 }, buildings: [{ id: 'p', type: 'port', state: 0, capacity: 1, method: 'sail_ships' }] };
  assert.equal(ov.seaRoute(world, tables, 0, 0).steam, false);
  world.buildings[0].method = 'steam_ships';
  assert.equal(ports(world, tables).steam[0], 1);
  assert.equal(ov.seaRoute(world, tables, 0, 0).steam, true);    // same answer as legs.legCost's port rule
});

test('fix 6: p2_overseas_flood passes within one year, ledger held', async () => {
  const spec = await loadScenarioFile('p2_overseas_flood');
  const r = await runScenarioSpec(spec, { years: 1 });
  assert.equal(r.error, null);
  assert.equal(r.ledger.ok, true);
  assert.deepEqual(r.expectations.filter((e) => !e.pass).map((e) => e.name ?? e.text), []);
});
