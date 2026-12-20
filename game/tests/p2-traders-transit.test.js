// Phase 2 package B (traders and transit): formula checks on a small hand-built world (light validation:
// the maths matches the contract, goods and money are conserved).
import test from 'node:test';
import assert from 'node:assert/strict';
import { createWorld, at } from '../core/state.js';
import { Book, clearUniform } from '../core/market/clearing.js';
import { CLS as BUYER } from '../core/market/rationing.js';
import { HOLDER } from '../core/money.js';
import { finiteNumbers, stockOwnership } from '../core/ledger.js';
import * as traders from '../core/trade/traders.js';
import { MODE, CLS } from '../core/trade/legs.js';

const close = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps * Math.max(1, Math.abs(b)), `${a} != ${b}`);
const tbl = (rows) => ({ rows, index: new Map(rows.map((r, i) => [r.id, i])) });

test('indexed trader offers preserve order and update empty shelves with inflow history', () => {
  const run = indexed => {
    const trade = {
      held: Float64Array.of(2, 0, 0, 0, 4, 0), landed: Float64Array.of(0, 1, 0, 0, 0, 0),
      inAvg: Float64Array.of(0, 0, 0, 2, 0, 0), soldAvg: new Float64Array(6).fill(-1),
      routes: [{ nation: 2, dst: 0, good: 1, avg: 3 }],
    };
    const ctx = { world: { trade, dims: { nStates: 1, nGoods: 2, nNations: 3 } }, scratch: {} };
    const offers = [], book = { addSellAt: (...args) => offers.push(args) };
    if (indexed) ctx.scratch.traderSellers = traders.indexSellers(ctx);
    for (const g of [1, 0]) traders.postSells(ctx, book, 0, g);
    return { offers, trade };
  };
  assert.deepEqual(run(true), run(false));
});

test('seller index preserves nation order across 32-bit boundaries and planned-only cells', () => {
  const dims = { nStates: 1, nGoods: 2, nNations: 35 };
  const trade = { held: new Float64Array(70), inAvg: new Float64Array(70), landed: new Float64Array(70),
    soldAvg: new Float64Array(70).fill(-1),
    routes: [2, 3].map(avg => ({ nation: 31, dst: 0, good: 1, avg })) };
  for (const k of [0, 31, 32, 62, 69]) trade.held[k] = 1;
  trade.inAvg[64] = 2;
  trade.landed[33] = 1;
  const ctx = { world: { trade, dims }, scratch: {} };
  const index = ctx.scratch.traderSellers = traders.indexSellers(ctx);
  assert.deepEqual(index, [[0, 16, 31, 32], [15, 16, 31, 34]]);
  traders.postSells(ctx, { addSellAt() {} }, 0, 1);
  assert.equal(trade.soldAvg[63], 5);
});

test('weekly seller index follows new arrivals, empty shelves and restored saves', () => {
  const dims = { nStates: 1, nGoods: 1, nNations: 65 };
  const trade = { held: new Float64Array(65), inAvg: new Float64Array(65), landed: new Float64Array(65), routes: [] };
  const world = { trade, dims, week: 1, stocks: { qty: new Float64Array(1) } };
  const index = () => traders.indexSellers({ world, scratch: {} })[0];
  trade.held[0] = 3;
  assert.deepEqual(index(), [0]);
  world.week++;
  traders.addTraderHeld(world, 64, 0, 0, 5);
  trade.held[0] = 0;
  assert.deepEqual(index(), [64]);
  world.week++;
  world.trade = structuredClone(trade);
  world.trade.inAvg[31] = 1;
  assert.deepEqual(index(), [31, 64]);
});

// Historical case ID below. Current rule: seller indexing preserves remaining goods after sales.
test('indexed spoilage uses remaining stock after sales and drops its index', () => {
  const run = indexed => {
    const tables = makeTables(), world = bareWorld(tables), ctx = ctxOf(tables, world);
    traders.addTraderHeld(world, 1, 2, GRAIN, 10);
    if (indexed) traders.indexSellers(ctx);
    traders.takeTraderHeld(world, 1, 2, GRAIN, 3);
    traders.spoilHeld(ctx);
    traders.addTraderHeld(world, 0, 1, GRAIN, 5);
    traders.spoilHeld(ctx);
    return [world.trade.held, world.stocks.qty, world.flows.spoiled, world.flows.used];
  };
  assert.deepEqual(run(true), run(false));
});

function makeTables() {
  return {
    goods: tbl([
      { id: 'haulage', kind: 'freight', basePrice: 2, bulk: null, bulkClass: 'local', spoilWeek: 1 },
      { id: 'grain', kind: 'good', basePrice: 10, bulk: 1, bulkClass: 'bulk', spoilWeek: 0.02 },
    ]),
    states: tbl([{ id: 'a0', nation: 'na' }, { id: 'a1', nation: 'na' }, { id: 'a2', nation: 'na' }]),
    nations: tbl([{ id: 'na', ownersCash: 1000 }, { id: 'nb', ownersCash: 500, traderCash: 20 }]),
    legs: tbl([
      { id: 'a0-a1', from: 'a0', to: 'a1', length: 1, terrain: 1, modes: ['road'] },
      { id: 'a1-a2', from: 'a1', to: 'a2', length: 1, terrain: 1, modes: ['road'] },
    ]),
  };
}

function bareWorld(tables) {
  const world = createWorld(tables);
  const { nStates, nNations, nGoods } = world.dims;
  world.trade = {
    held: new Float64Array(nNations * nStates * nGoods), routes: [], lots: [], exceptions: [], overrides: [],
    noCash: new Uint8Array(nNations), moneyIn: new Float64Array(nNations), moneyOut: new Float64Array(nNations),
    weekIn: new Float64Array(nNations), weekOut: new Float64Array(nNations) };
  world.flows.shippedOut = new Float64Array(nStates * nGoods);
  world.flows.shippedIn = new Float64Array(nStates * nGoods);
  return world;
}
const ctxOf = (tables, world) => ({ tables, world, scratch: {}, reasons: [], reason(r) { this.reasons.push(r); }, alert() {} });
const GRAIN = 1;

test('equal quotes keep state order and extend beyond KEEP to cover demand', () => {
  const tables = makeTables();
  tables.states = tbl(Array.from({ length: 7 }, (_, i) => ({ id: 'a' + i, nation: 'na' })));
  tables.legs = tbl(Array.from({ length: 6 }, (_, i) => ({
    id: 'a' + i + '-a6', from: 'a' + i, to: 'a6', length: 1, terrain: 1, modes: ['road'],
  })));
  const world = bareWorld(tables);
  for (let i = 0; i < 6; i++) world.markets.pe[at(world, i, GRAIN)] = i === 5 ? 2 : 1;
  world.markets.pe[at(world, 6, GRAIN)] = 100;
  world.markets.flowAvg[at(world, 6, GRAIN)] = 1;
  traders.addTraderHeld(world, 0, 5, GRAIN, 100);
  traders.findRoutes(ctxOf(tables, world));
  const suppliers = world.trade.routes.filter(r => r.dst === 6 && r.good === GRAIN);
  assert.deepEqual(suppliers.map(r => r.src), [0, 1, 2, 5]);
});

test('a foreign bloc only discounts freight for its own traders', () => {
  const quote = leader => {
    const tables = makeTables(), world = bareWorld(tables);
    if (leader !== null) world.diplo = {
      blocs: [{ leader, principles: { external_trade: 1 } }],
      union: leader === 0 ? [0, 0] : [-1, 1],
    };
    world.markets.pe[at(world, 0, GRAIN)] = 1;
    world.markets.pe[at(world, 2, GRAIN)] = 100;
    traders.findRoutes(ctxOf(tables, world));
    return world.trade.routes.find(r => r.src === 0 && r.dst === 2);
  };
  const base = quote(null);
  assert.ok(base.freightUnit > 0);
  assert.deepEqual(quote(1), base);
  close(quote(0).freightUnit, base.freightUnit / 1.25);
});

test('stock checks count every nation and flag corrupt cells among empty shelves', () => {
  const tables = makeTables(), world = bareWorld(tables);
  const i = at(world, 2, GRAIN), j = world.stocks.qty.length + i;
  world.trade.held[i] = 2;
  world.trade.held[j] = 3;
  world.stocks.qty[i] = 5;
  assert.deepEqual(stockOwnership.end(world, tables), []);
  for (const value of [-1, NaN]) {
    world.trade.held[j] = value;
    const errors = stockOwnership.end(world, tables);
    assert.equal(errors.length, 1);
    assert.equal(errors[0].holder, 'state:a2 good:grain');
    assert.equal(errors[0].expected, 2 + value);
  }
  world.trade.held[j] = Infinity;
  assert.ok(finiteNumbers.end(world, tables).some(e => e.holder.startsWith('trade.held ') && e.actual === Infinity));
});

test('goods sharing a freight search keep independent route paths and recheck closures', () => {
  const tables = makeTables();
  tables.goods = tbl([...tables.goods.rows, { ...tables.goods.rows[GRAIN], id: 'rice' }]);
  const world = bareWorld(tables), ctx = ctxOf(tables, world);
  for (const g of [GRAIN, 2]) {
    world.markets.pe[at(world, 0, g)] = 1;
    world.markets.pe[at(world, 2, g)] = 100;
  }
  traders.findRoutes(ctx);
  const pair = world.trade.routes.filter(r => r.src === 0 && r.dst === 2);
  assert.equal(pair.length, 2);
  for (const field of ['legs', 'dir', 'modes']) {
    assert.deepEqual(pair[0][field], pair[1][field]);
    assert.notEqual(pair[0][field], pair[1][field]);
  }
  world.legs.closed[0] = 1;
  traders.findRoutes(ctx);
  assert.ok(pair.every(r => !r.kept));
});

test('freight reuses only current quotes and reprices after the source price changes', () => {
  const tables = makeTables(), world = bareWorld(tables), ctx = ctxOf(tables, world);
  traders.initTrade(world, tables);
  const src = at(world, 0, GRAIN);
  world.markets.pe[src] = 1;
  world.markets.pe[at(world, 2, GRAIN)] = 100;
  traders.runFreight(ctx);
  const r = world.trade.routes.find(r => r.src === 0 && r.dst === 2);
  assert.equal(r.srcPrice, 1);
  const landed = r.landed;
  world.week++;
  world.markets.pe[src] = 2;
  ctx.scratch = {};
  traders.runFreight(ctx);
  assert.equal(r.srcPrice, 2);
  assert.ok(r.landed > landed);
});

test('an eight-week transfer closes the landed price gap when both grain markets clear again', () => {
  const tables = makeTables(), world = bareWorld(tables), ctx = ctxOf(tables, world);
  const route = { key: 'na:a0>a2:grain', nation: 0, good: GRAIN, src: 0, dst: 2, legs: [0, 1], dir: [1, 1],
    modes: [MODE.ROAD, MODE.ROAD], sea: null, flow: 0, waiting: 0, fill: [0, 0], age: 3, kept: 1 };
  world.trade.routes.push(route);
  function price(s, kept) {
    const book = new Book();
    book.reset(s, GRAIN, false);
    book.addSellAt(HOLDER.BUILDING, 0, kept + 10, -1, 10, 0);
    book.addBuyAt(HOLDER.BUILDING, 1, 10, 100, BUYER.BUILDING, -1, 0, 0);
    clearUniform(ctx, book, { base: 10, cover: 13, eta: 4 });
    close(book.soldTotal, 10);
    return book.pStar;
  }
  // Both states produce what they consume. Only the one-off stock imbalance needs moving.
  for (const [s, grain] of [[0, 130], [2, 5]]) {
    world.buildings.push({ state: s, held: { grain }, outAvg: { grain: 10 } });
    const i = at(world, s, GRAIN);
    world.markets.flowAvg[i] = 10;
    world.markets.pe[i] = price(s, grain);
  }
  traders.planFlows(ctx);
  const moved = 8 * (route.target - route.anchor);
  assert.ok(moved > 0 && moved < 130);
  const rise = price(0, 130 - moved) - world.markets.pe[at(world, 0, GRAIN)];
  close(price(2, 5 + moved), route.landed + route.conv * rise, 1e-6);
});

test('initTrade makes no purse: the owners keep their cash (one pot, markets-trade.md)', () => {
  const tables = makeTables();
  const world = createWorld(tables);              // createWorld calls traders.initTrade (integration)
  assert.equal(world.trade.cash, undefined);
  close(world.nations.ownersCash[0], 1000); close(world.nations.ownersCash[1], 500);
  assert.equal(world.trade.held.length, 2 * 3 * 2);
  assert.equal(world.flows.shippedIn.length, 3 * 2);
});

test('trader held stock keeps stocks.qty in step; overselling throws', () => {
  const tables = makeTables(), world = bareWorld(tables);
  traders.addTraderHeld(world, 1, 2, GRAIN, 7);
  assert.equal(world.stocks.qty[at(world, 2, GRAIN)], 7);
  traders.takeTraderHeld(world, 1, 2, GRAIN, 3);
  assert.equal(world.stocks.qty[at(world, 2, GRAIN)], 4);
  assert.throws(() => traders.takeTraderHeld(world, 1, 2, GRAIN, 5));
});

// Historical case ID below. Current rule: transit delivers the entire shipment without consumption.
test('transit: spoilage at the destination cell, arrival into trader held, goods conserved', () => {
  const tables = makeTables(), world = bareWorld(tables), ctx = ctxOf(tables, world);
  const cell = at(world, 2, GRAIN);
  world.trade.lots.push({ route: 'k', nation: 0, good: GRAIN, src: 0, dst: 2, qty: 100, arrive: 1, unitCost: 11 });
  world.stocks.inTransit[cell] = 100;
  assert.equal(traders.transitTotals(world)[cell], 100);
  world.week = 1;
  const before = world.stocks.qty[cell] + world.stocks.inTransit[cell];
  traders.spoilTransit(ctx);
  close(world.trade.lots[0].qty, 100); close(world.flows.spoiled[cell], 0); close(world.flows.used[cell], 0);
  traders.arrive(ctx);
  assert.equal(world.trade.lots.length, 0);
  close(world.stocks.inTransit[cell], 0); close(world.stocks.qty[cell], 100);
  close(world.trade.held[(0 * 3 + 2) * 2 + GRAIN], 100);
  close(world.stocks.qty[cell] + world.stocks.inTransit[cell], before - world.flows.used[cell]);
});

test('buy at source, ship by the worst freight fill, lot arrives after transitWeeks', () => {
  const tables = makeTables(), world = bareWorld(tables), ctx = ctxOf(tables, world);
  world.week = 5;
  const route = { key: 'na:a0>a2:grain', nation: 0, good: GRAIN, src: 0, dst: 2, legs: [0, 1], dir: [1, 1],
    modes: [MODE.ROAD, MODE.ROAD], sea: null, flow: 10, order: 10, waiting: 0, bought: 0, fill: [0, 0],
    guaranteed: -1, tariff: 0, subsidy: 0, border: 0, costUnit: 11.5, srcPrice: 10, seaUnits: 0,
    conv: 1.03, landed: 1.5 + 1.03 * 10 };   // landed = freight 1.5 + conv x the source price
  world.trade.routes.push(route);
  // Goods book: the trader's order is posted in the source state; its bid is what the destination is expected to pay (pe)
  // less the freight, in the source's money, over conv (the minimum margin left in).
  const book = new Book();
  book.reset(0, GRAIN, false);
  traders.postBuys(ctx, book, 0, GRAIN);
  assert.equal(book.nBuy, 1); assert.equal(book.bType[0], HOLDER.TRADER); assert.equal(book.bQty[0], 10);
  close(book.bBid[0], (world.markets.pe[at(world, 2, GRAIN)] - 1.5) / 1.03);
  // settleBook took 10 out of a building's held (stocks.qty -10); noteBuy keeps them in the source stock.
  world.stocks.qty[at(world, 0, GRAIN)] = 0;
  traders.noteBuy(ctx, 0, 0, 10, 10, 100, false);
  assert.equal(route.waiting, 10); assert.equal(world.stocks.qty[at(world, 0, GRAIN)], 10);
  close(ctx.scratch.tradeSpent[0], 100);
  // Freight: leg 0 fully bought, leg 1 half -> half the waiting goods ship.
  traders.noteBuy(ctx, 0, 0 * 32 + 0, 10, 10, 20, true);
  traders.noteBuy(ctx, 0, 0 * 32 + 1, 10, 5, 10, true);
  assert.deepEqual(route.fill, [1, 0.5]);
  const total = () => { let t = 0; for (let i = 0; i < world.stocks.qty.length; i++) t += world.stocks.qty[i] + world.stocks.inTransit[i]; return t; };
  const t0 = total();
  traders.dispatch(ctx);
  close(route.waiting, 5); close(route.freightWait, 5);
  close(world.flows.shippedOut[at(world, 0, GRAIN)], 5); close(world.flows.shippedIn[at(world, 2, GRAIN)], 5);
  close(world.stocks.inTransit[at(world, 2, GRAIN)], 5); close(world.stocks.qty[at(world, 0, GRAIN)], 5);
  close(total(), t0);                                           // goods conserved: made - used = 0 this week
  const lot = world.trade.lots[0];
  assert.equal(lot.qty, 5); assert.equal(lot.arrive, 5 + 2); assert.equal(lot.unitCost, 11.5);   // road: 1 week a leg
});

test('no cash: goods carried over buy no freight and stay waiting (R4 rule 6; review fix)', () => {
  const tables = makeTables(), world = createWorld(tables), ctx = ctxOf(tables, world);
  world.week = 5;
  const route = { key: 'na:a0>a2:grain', nation: 0, good: GRAIN, src: 0, dst: 2, legs: [0, 1], dir: [1, 1],
    modes: [MODE.ROAD, MODE.ROAD], sea: null, flow: 10, target: 10, order: 0, waiting: 10, bought: 0, fill: [0, 0],
    guaranteed: -1, age: 3, blocked: null, kept: 1, noted: 10, tariff: 0, subsidy: 0, border: 0, costUnit: 0,
    srcPrice: 0, seaUnits: 0 };
  world.trade.routes.push(route);
  world.stocks.qty[at(world, 0, GRAIN)] = 10;                    // the waiting goods sit in the source stock
  world.nations.treasury[0] += world.nations.ownersCash[0]; world.nations.ownersCash[0] = 0;   // owners hold nothing
  traders.planFlows(ctx);
  assert.equal(route.order, 0); close(route.unpaid, 10);
  assert.equal(world.trade.noCash[0], 1);
  const book = new Book();
  book.reset(0, 0, true);
  traders.postFreightBuys(ctx, book, 0, 0);
  assert.equal(book.nBuy, 0);                                    // no freight bought without money
  traders.dispatch(ctx);
  assert.equal(route.waiting, 10); assert.equal(world.trade.lots.length, 0);
  assert.equal(route.freightWait, 0, "unpaid transport is not missing freight capacity");
});

test('landed goods are offered in full by their trader (tag -3)', () => {
  const tables = makeTables(), world = bareWorld(tables), ctx = ctxOf(tables, world);
  traders.addTraderHeld(world, 1, 0, GRAIN, 12);
  const book = new Book();
  book.reset(0, GRAIN, false);
  traders.postSells(ctx, book, 0, GRAIN);
  assert.equal(book.nSell, 1); assert.equal(book.sQty[0], 12); assert.equal(book.sTag[0], -3); assert.equal(book.sId[0], 1);
});

test('pure helpers: freight units per leg, sea units, cash payout', () => {
  const graph = { length: Float64Array.of(2), road: Float64Array.of(1.5), rail: Float64Array.of(NaN), river: Int8Array.of(1) };
  close(traders.legUnits(graph, 0, MODE.ROAD, 1, 1, CLS.BULK), 0.3);          // 1 x 2 x 1.5 x 0.100
  close(traders.legUnits(graph, 0, MODE.RIVER, 1, 1, CLS.BULK), 0.075);       // downstream 0.025
  close(traders.legUnits(graph, 0, MODE.RIVER, -1, 1, CLS.BULK), 0.12);       // upstream 0.040
  assert.equal(traders.legUnits(graph, 0, MODE.RAIL, 1, 1, CLS.BULK), Infinity);
  close(traders.seaUnitsOf(1, CLS.BULK, { sailWeeks: 4, steam: false }), 0.015 + 0.024);
});
