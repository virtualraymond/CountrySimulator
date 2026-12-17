// Phase 2 package B (traders and transit): formula checks on a small hand-built world (light validation:
// the maths matches the contract, goods and money are conserved).
import test from 'node:test';
import assert from 'node:assert/strict';
import { createWorld, at } from '../core/state.js';
import { Book } from '../core/market/clearing.js';
import { HOLDER } from '../core/money.js';
import * as traders from '../core/trade/traders.js';
import { MODE, CLS } from '../core/trade/legs.js';

const close = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps * Math.max(1, Math.abs(b)), `${a} != ${b}`);
const tbl = (rows) => ({ rows, index: new Map(rows.map((r, i) => [r.id, i])) });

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
  world.trade = { cash: new Float64Array(nNations), startCash: new Float64Array(nNations),
    held: new Float64Array(nNations * nStates * nGoods), routes: [], lots: [], exceptions: [], overrides: [],
    noCash: new Uint8Array(nNations), boughtWeek: new Float64Array(nNations) };
  world.flows.shippedOut = new Float64Array(nStates * nGoods);
  world.flows.shippedIn = new Float64Array(nStates * nGoods);
  return world;
}
const ctxOf = (tables, world) => ({ tables, world, scratch: {}, reasons: [], reason(r) { this.reasons.push(r); }, alert() {} });
const GRAIN = 1;

test('initTrade moves start cash out of owners (10% or traderCash), money unchanged', () => {
  const tables = makeTables();
  const world = createWorld(tables);              // createWorld calls traders.initTrade (integration)
  close(world.trade.cash[0], 100); close(world.nations.ownersCash[0], 900);
  close(world.trade.cash[1], 20); close(world.nations.ownersCash[1], 480);
  close(world.trade.startCash[0], 100);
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

test('transit: spoilage at the destination cell, arrival into trader held, goods conserved', () => {
  const tables = makeTables(), world = bareWorld(tables), ctx = ctxOf(tables, world);
  const cell = at(world, 2, GRAIN);
  world.trade.lots.push({ route: 'k', nation: 0, good: GRAIN, src: 0, dst: 2, qty: 100, arrive: 1, unitCost: 11 });
  world.stocks.inTransit[cell] = 100;
  assert.equal(traders.transitTotals(world)[cell], 100);
  world.week = 1;
  const before = world.stocks.qty[cell] + world.stocks.inTransit[cell];
  traders.spoilTransit(ctx);
  close(world.trade.lots[0].qty, 98); close(world.flows.spoiled[cell], 2); close(world.flows.used[cell], 2);
  traders.arrive(ctx);
  assert.equal(world.trade.lots.length, 0);
  close(world.stocks.inTransit[cell], 0); close(world.stocks.qty[cell], 98);
  close(world.trade.held[(0 * 3 + 2) * 2 + GRAIN], 98);
  close(world.stocks.qty[cell] + world.stocks.inTransit[cell], before - world.flows.used[cell]);
});

test('buy at source, ship by the worst freight fill, lot arrives after transitWeeks', () => {
  const tables = makeTables(), world = bareWorld(tables), ctx = ctxOf(tables, world);
  world.week = 5;
  const route = { key: 'na:a0>a2:grain', nation: 0, good: GRAIN, src: 0, dst: 2, legs: [0, 1], dir: [1, 1],
    modes: [MODE.ROAD, MODE.ROAD], sea: null, flow: 10, order: 10, waiting: 0, bought: 0, fill: [0, 0],
    guaranteed: -1, tariff: 0, subsidy: 0, border: 0, costUnit: 11.5, srcPrice: 10, seaUnits: 0 };
  world.trade.routes.push(route);
  // Goods book: the trader's order is posted in the source state with the destination's price as its bid.
  const book = new Book();
  book.reset(0, GRAIN, false);
  traders.postBuys(ctx, book, 0, GRAIN);
  assert.equal(book.nBuy, 1); assert.equal(book.bType[0], HOLDER.TRADER); assert.equal(book.bQty[0], 10);
  close(book.bBid[0], world.markets.price[at(world, 2, GRAIN)]);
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
  close(route.waiting, 5);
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
  world.nations.ownersCash[0] += world.trade.cash[0]; world.trade.cash[0] = 0;
  traders.planFlows(ctx);
  assert.equal(route.order, 0); close(route.unpaid, 10);
  assert.equal(world.trade.noCash[0], 1);
  const book = new Book();
  book.reset(0, 0, true);
  traders.postFreightBuys(ctx, book, 0, 0);
  assert.equal(book.nBuy, 0);                                    // no freight bought without money
  traders.dispatch(ctx);
  assert.equal(route.waiting, 10); assert.equal(world.trade.lots.length, 0);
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
  close(traders.legUnits(graph, 0, MODE.ROAD, 1, 1, CLS.BULK), 3);            // 1 x 2 x 1.5 x 1.00
  close(traders.legUnits(graph, 0, MODE.RIVER, 1, 1, CLS.BULK), 0.75);        // downstream 0.25
  close(traders.legUnits(graph, 0, MODE.RIVER, -1, 1, CLS.BULK), 1.2);        // upstream 0.40
  assert.equal(traders.legUnits(graph, 0, MODE.RAIL, 1, 1, CLS.BULK), Infinity);
  close(traders.seaUnitsOf(1, CLS.BULK, { sailWeeks: 4, steam: false }), 0.15 + 0.24);
  close(traders.excessCash(1000, 100, 50), 600);      // keep max(100, 8 x 50)
  close(traders.excessCash(150, 200, 0), 0);
  // market audit T2 (16 Dec 2026): the slope on the side the route adds to (was 0.75 x 10 / min = 0.15 either way)
  close(traders.marketSlope(10, 100, 50), 0.3);        // landed goods on the short sell side: K x base x buy / sell^2
  close(traders.marketSlope(10, 100, 50, true), 0.15); // orders on the long buy side: K x base / sell
});
