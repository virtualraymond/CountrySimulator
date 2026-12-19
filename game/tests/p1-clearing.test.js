// Package A (Phase 1): state market clearing and stocks. Contract: core/market/CONTRACTS.md s.2-4, s.6.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadTables } from '../data/load.js';
import { createWorld, at } from '../core/state.js';
import { HOLDER, moneyTotal } from '../core/money.js';
import { CLS } from '../core/market/rationing.js';
import {
  Book, clearingOrder, clearBook, clearUniform, settleBook, recordMarket, updatePrice, bandOf,
} from '../core/market/clearing.js';
import * as stocks from '../core/market/stocks.js';
import { createSim, runWeek } from '../core/tick.js';
import { createLedger, PHASE1_CHECKS } from '../core/ledger.js';

const MAPS = new URL('../maps/', import.meta.url);
const TEST5 = [new URL('testmodel/', MAPS), new URL('test5/', MAPS)];
const MID12 = [new URL('testmodel/', MAPS), new URL('mid12/', MAPS)];
const FULL = [new URL('../data/tables/', import.meta.url)];

async function setup() {
  const { tables, hash } = await loadTables(TEST5);
  const world = createWorld(tables);
  const reasons = [];
  const ctx = { tables, world, scratch: {}, reason: (r) => reasons.push(r), alert: () => {} };
  const G = (id) => tables.goods.index.get(id);
  return { tables, hash, world, ctx, reasons, G };
}
const sum = (a, n) => { let t = 0; for (let i = 0; i < n; i++) t += a[i]; return t; };
const close = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps * Math.max(1, Math.abs(a), Math.abs(b)), `${a} != ${b}`);

test('clearingOrder: inputs before outputs, services left out, cached, every good once', async () => {
  const { tables, G } = await setup();
  const o = [...clearingOrder(tables)];
  assert.ok(o.indexOf(G('cotton')) < o.indexOf(G('cloth')));
  for (const id of ['haulage', 'railfreight', 'shipping']) assert.ok(!o.includes(G(id)), id);
  assert.equal(new Set(o).size, o.length);
  assert.equal(o.length, tables.goods.rows.length - 3);
  assert.equal(clearingOrder(tables), clearingOrder(tables));

  const { tables: full } = await loadTables(FULL);
  const fo = [...clearingOrder(full)];
  assert.equal(new Set(fo).size, full.goods.rows.length);
  const pos = new Map(fo.map((g, k) => [g, k]));
  // Every edge input -> output runs forward in the order, unless it closes a cycle (the input is itself made,
  // through some chain, from that output): only such back edges may run backward.
  const nG = full.goods.rows.length, uses = Array.from({ length: nG }, () => new Set()); // output -> inputs
  const edges = [];
  for (const m of full.methods.rows) for (const out of m.outputs) for (const inp of m.inputs) {
    const a = full.goods.index.get(inp.good), b = full.goods.index.get(out.good);
    if (a === undefined || b === undefined) continue;
    uses[b].add(a); edges.push([a, b]);
  }
  const madeFrom = (x, y) => { // is y reachable from x through inputs?
    const seen = new Uint8Array(nG), st = [x];
    while (st.length) { const v = st.pop(); if (v === y) return true; if (seen[v]) continue; seen[v] = 1; st.push(...uses[v]); }
    return false;
  };
  let back = 0;
  for (const [a, b] of edges) {
    if (pos.get(a) < pos.get(b)) continue;
    back++;
    assert.ok(madeFrom(a, b), `${full.goods.rows[a].id} -> ${full.goods.rows[b].id} runs backward but is on no cycle`);
  }
  assert.ok(back < edges.length / 4, `back ${back} of ${edges.length}`);
});

test('clearingOrder: a cycle is broken at the back edge met first in row order; ties keep row order', () => {
  const rows = ['ore', 'coal', 'tools', 'steel', 'bread'].map((id) => ({ id }));
  const goods = { rows, index: new Map(rows.map((r, i) => [r.id, i])) };
  const methods = { rows: [
    { outputs: [{ good: 'coal' }], inputs: [{ good: 'tools' }] },
    { outputs: [{ good: 'tools' }], inputs: [{ good: 'steel' }] },
    { outputs: [{ good: 'steel' }], inputs: [{ good: 'coal' }, { good: 'ore' }] },
  ] };
  // DFS from coal: coal -> tools -> steel -> coal (back edge, ignored) -> ore. depth: ore 0, bread 0, steel 1, tools 2, coal 3.
  const order = [...clearingOrder({ goods, methods })].map((g) => rows[g].id);
  assert.deepEqual(order, ['ore', 'bread', 'steel', 'tools', 'coal']);
});

function book3() {
  const b = new Book(2);
  b.reset(0, 0, false);
  return b;
}

test('clearBook: buy <= sell fills buyers, sellers pro rata to offer', async () => {
  const { ctx } = await setup();
  const b = book3();
  b.addSell({ type: HOLDER.BUILDING, id: 0, qty: 30 });
  b.addSell({ type: HOLDER.BUILDING, id: 1, qty: 10 });
  b.addBuy({ type: HOLDER.HOUSEHOLDS, id: 0, qty: 12, bid: 1, cls: CLS.HH });
  b.addBuy({ type: HOLDER.BUILDING, id: 2, qty: 8, bid: 1, cls: CLS.BUILDING });
  b.addBuy({ type: HOLDER.OWNERS, id: 0, qty: 0, bid: 1, cls: CLS.ELITE }); // ignored (qty 0)
  clearBook(ctx, b, { price: 10, base: 10 });
  assert.deepEqual([...b.bGot.subarray(0, b.nBuy)], [12, 8]);
  close(b.sGot[0], 15); close(b.sGot[1], 5);
});

test('clearBook: buy > sell below the ceiling: sellers sell all, buyers pro rata', async () => {
  const { ctx } = await setup();
  const b = book3();
  b.addSell({ type: HOLDER.BUILDING, id: 0, qty: 10 });
  b.addBuy({ type: HOLDER.HOUSEHOLDS, id: 0, qty: 30, bid: 1, cls: CLS.HH });
  b.addBuy({ type: HOLDER.BUILDING, id: 2, qty: 10, bid: 1, cls: CLS.BUILDING });
  clearBook(ctx, b, { price: 17.49, base: 10 });
  close(b.bGot[0], 7.5); close(b.bGot[1], 2.5); assert.equal(b.sGot[0], 10);
});

test('clearBook (fixed price, construction points): sellers sell all, buyers pro rata; nothing offered gives 0', async () => {
  const { ctx } = await setup();
  const b = book3();
  b.addSell({ type: HOLDER.BUILDING, id: 0, qty: 6 });
  b.addSell({ type: HOLDER.BUILDING, id: 1, qty: 4 });
  b.addBuy({ type: HOLDER.HOUSEHOLDS, id: 0, qty: 30, bid: 1, cls: CLS.HH });
  b.addBuy({ type: HOLDER.BUILDING, id: 2, qty: 10, bid: 1, cls: CLS.BUILDING });
  const base = 10, price = base;
  clearBook(ctx, b, { price, base });
  close(b.bGot[0] + b.bGot[1], 10);
  close(b.bGot[0], 7.5); close(b.bGot[1], 2.5);
  assert.equal(b.sGot[0], 6); assert.equal(b.sGot[1], 4);

  const e = book3();
  e.addBuy({ type: HOLDER.HOUSEHOLDS, id: 0, qty: 5, bid: 1, cls: CLS.HH });
  e.bGot[0] = 99;
  clearBook(ctx, e, { price, base });
  assert.equal(e.bGot[0], 0);
});

test('settleBook: buyers pay price x got split over sellers; goods leave held; used or store; money conserved', async () => {
  const { world, tables, ctx, G } = await setup();
  const g = G('grain'), s = world.buildings[0].state;
  const [b0, b1] = [0, 4].map((k) => world.buildings[k]);
  b1.state = s; // two sellers in one state (test only)
  const h0 = stocks.heldOf(tables, b0, g), h1 = stocks.heldOf(tables, b1, g), q00 = world.stocks.qty[at(world, s, g)];   // the start shelves
  stocks.addHeld(world, tables, b0, g, 40);
  stocks.addHeld(world, tables, b1, g, 20);
  world.flows.made[at(world, s, g)] += 60;
  const n = world.states.nation[s];
  world.nations.treasury[n] = 1000;
  const money0 = moneyTotal(world), cash0 = world.households.cash[s];
  const book = new Book(1);
  book.reset(s, g, false);
  book.addSell({ type: HOLDER.BUILDING, id: 0, qty: 30 });
  book.addSell({ type: HOLDER.BUILDING, id: 4, qty: 10 });
  book.addBuy({ type: HOLDER.HOUSEHOLDS, id: s, qty: 20, bid: 1, cls: CLS.HH });
  book.addBuy({ type: HOLDER.TREASURY, id: n, qty: 4, bid: 1e300, cls: CLS.STORE });
  book.addBuy({ type: HOLDER.OWNERS, id: n, qty: 6, bid: 17.5, cls: CLS.ELITE });
  const price = 10;
  clearBook(ctx, book, { price, base: 10 });
  settleBook(ctx, book, price);
  close(moneyTotal(world), money0);
  close(cash0 - world.households.cash[s], 200);
  close(b0.cash, 225); close(b1.cash, 75); // 30 units sold 3:1
  close(stocks.heldOf(tables, b0, g), h0 + 40 - 22.5);
  close(stocks.heldOf(tables, b1, g), h1 + 20 - 7.5);
  const i = at(world, s, g);
  close(world.stocks.store[i], 4);
  close(world.flows.used[i], 26);
  close(world.stocks.qty[i], q00 + 60 - 30 + 4);
  close(world.stocks.qty[i] - q00, stocks.heldOf(tables, b0, g) - h0 + stocks.heldOf(tables, b1, g) - h1 + world.stocks.store[i]);

  const sb = new Book(1); // services book: money only
  sb.reset(s, 0, true);
  sb.addSell({ type: HOLDER.BUILDING, id: 0, qty: 5 });
  sb.addBuy({ type: HOLDER.HOUSEHOLDS, id: s, qty: 3, bid: 1, cls: CLS.HH });
  const q0 = Float64Array.from(world.stocks.qty), u0 = Float64Array.from(world.flows.used);
  clearBook(ctx, sb, { price: 2, base: 2 });
  settleBook(ctx, sb, 2);
  close(b0.cash, 231);
  assert.deepEqual(world.stocks.qty, q0); assert.deepEqual(world.flows.used, u0);
});

test('export demand counts affordable orders and only the unfilled seed, then decays after closure', async () => {
  const { world } = await setup();
  const b = book3(), m = world.markets, i = at(world, 0, 0);
  world.trade = { routes: [{ seedFlow: 6 }] };
  b.addBuy({ type: HOLDER.TRADER, id: 0, tag: 0, qty: 13, bid: 10, cls: CLS.TRADER });
  b.addBuy({ type: HOLDER.TRADER, id: 0, tag: 0, qty: 50, bid: 9, cls: CLS.TRADER });
  b.pStar = 10;
  b.bGot[0] = 10;
  b.soldTotal = 10;
  recordMarket(world, b, 0, 0);
  close(m.exportAvg[i], 1);
  close(m.seedWaitAvg[i], 3 / 13);
  b.reset(0, 0, false);
  world.trade.routes = [];
  recordMarket(world, b, 0, 0);
  close(m.exportAvg[i], 12 / 13);
  close(m.seedWaitAvg[i], 3 * 12 / 169);
});

test('recordMarket: supply, demand, fill and households fill', async () => {
  const { world, ctx } = await setup();
  const b = book3();
  b.addSell({ type: HOLDER.BUILDING, id: 0, qty: 10 });
  b.addBuy({ type: HOLDER.HOUSEHOLDS, id: 0, qty: 30, bid: 1, cls: CLS.HH });
  b.addBuy({ type: HOLDER.BUILDING, id: 2, qty: 10, bid: 1, cls: CLS.BUILDING });
  clearBook(ctx, b, { price: 10, base: 10 });
  recordMarket(world, b, 0, 0);
  const i = at(world, 0, 0);
  assert.equal(world.markets.supply[i], 10); assert.equal(world.markets.demand[i], 40);
  close(world.markets.fill[i], 0.25); close(world.markets.hhFill[i], 0.25);
  b.reset(0, 0, false);
  clearBook(ctx, b, { price: 10, base: 10 });
  recordMarket(world, b, 0, 0);
  assert.equal(world.markets.fill[i], 1); assert.equal(world.markets.hhFill[i], 1);
});

test('updatePrice: price = p*, pe moves half way, one reason per band change, flowAvg follows sales plus rationed', async () => {
  const { world, ctx, reasons, G, tables } = await setup();
  const g = G('grain'), i = at(world, 0, g), base = world.markets.base[i], m = world.markets;
  const fa0 = m.flowAvg[i] = 100;
  const bk = new Book(); bk.reset(0, g, false);
  bk.addSellAt(HOLDER.BUILDING, 0, 50, -1, 100, 0);
  bk.addBuyAt(HOLDER.BUILDING, 2, 80, 1e9, CLS.BUILDING, -1, 0, 0);       // wants 80, the shelf holds 50: shortage
  const law = world.nations.econ; // the default law rations (test5: Market)
  clearUniform(ctx, bk, { base, cover: 6, eta: 4 });
  assert.ok(bk.rationed > 0 && bk.pStar > base);
  const pe0 = m.pe[i];
  updatePrice(ctx, 0, g, bk);
  assert.equal(m.lastPrice[i], base);
  assert.equal(m.price[i], bk.pStar);
  close(m.pe[i], pe0 + 0.5 * (bk.pStar - pe0));
  assert.equal(m.band[i], 1);
  const priceR = () => reasons.filter((x) => x.kind === 'price');
  assert.equal(priceR().length, 1);
  const r = priceR()[0];
  assert.equal(r.kind, 'price'); assert.equal(r.act, 'ceiling');
  assert.deepEqual(r.actor, { type: 'state', id: tables.states.rows[0].id });
  assert.deepEqual(r.target, { type: 'good', id: 'grain' });
  close(m.flowAvg[i], fa0 + (bk.soldTotal + bk.rationed - fa0) / 13);
  // a glut: a fat shelf and almost no buyers
  bk.reset(0, g, false);
  bk.addSellAt(HOLDER.BUILDING, 0, 5000, -1, 100, 0);
  bk.addBuyAt(HOLDER.BUILDING, 2, 10, 1e9, CLS.BUILDING, -1, 0, 0);
  clearUniform(ctx, bk, { base, cover: 6, eta: 4 });
  updatePrice(ctx, 0, g, bk);
  assert.equal(m.band[i], -1); assert.equal(priceR().length, 2); assert.equal(priceR()[1].act, 'floor');
  assert.equal(bandOf({ rationed: 0, shelfLeft: 100, normalTotal: 100 }, 6, 1), 0);
  // 19 Dec 2026: rationed below the ceiling is no shortage (the price can still rise); at the ceiling it is
  assert.equal(bandOf({ rationed: 5, pStar: 1.5, shelfLeft: 0, normalTotal: 100 }, 6, 1), 0);
  assert.equal(bandOf({ rationed: 5, pStar: 1.75, shelfLeft: 0, normalTotal: 100 }, 6, 1), 1);
});

test('spoilRates: test-model spoilWeek, services 0, full-table classes', async () => {
  const { tables, G } = await setup();
  const r = stocks.spoilRates(tables);
  assert.equal(r[G('grain')], tables.goods.rows[G('grain')].spoilWeek);
  assert.equal(r[G('haulage')], 0);
  assert.equal(stocks.spoilRates(tables), r);
  const { tables: full } = await loadTables(FULL);
  const fr = stocks.spoilRates(full);
  full.goods.rows.forEach((row, g) => {
    const want = { 'Slow': 0.002, 'Slow (0.4%/wk)': 0.004, 'Fast': 0.03, 'Never stored': 1 }[row.spoil] ?? 0;
    assert.equal(fr[g], want, row.id);
  });
  assert.ok(fr.some((x) => x === 0.03) && fr.some((x) => x === 0.002));
});

test('spoil: takes rate x held from buildings and stores, into used and spoiled; owners invariant holds', async () => {
  const { world, tables, ctx, G } = await setup();
  const rates = stocks.spoilRates(tables);
  const b = world.buildings[0], g = G('grain'), c = G('cloth');
  for (const id of Object.keys(b.held)) stocks.takeHeld(world, tables, b, tables.goods.index.get(id), b.held[id]);   // an empty shelf to start
  for (const id of Object.keys(b.inStock ?? {})) b.inStock[id] = 0;
  stocks.addHeld(world, tables, b, c, 50); // inserted first: key order must not matter
  stocks.addHeld(world, tables, b, g, 100);
  stocks.addStore(world, 2, g, 10);
  const q0 = world.stocks.qty.map((x, c) => x + world.stocks.inQty[c]), s0 = world.stocks.store[at(world, 2, g)];
  stocks.spoil(ctx);
  const i = at(world, b.state, g), j = at(world, b.state, c), k = at(world, 2, g);
  assert.ok(world.flows.spoiled[i] >= 100 * rates[g] - 1e-9 && world.flows.spoiled[j] >= 50 * rates[c] - 1e-9);   // other holders in the cell spoil too
  assert.ok(world.flows.spoiled[k] >= 10 * rates[g] - 1e-9);
  assert.deepEqual(world.flows.used, world.flows.spoiled);
  close(stocks.heldOf(tables, b, g), 100 * (1 - rates[g]));
  close(world.stocks.store[k], s0 * (1 - rates[g]));
  for (let cell = 0; cell < q0.length; cell++) close(world.stocks.qty[cell] + world.stocks.inQty[cell] + world.flows.used[cell], q0[cell]);   // owners invariant, every cell (shelves and input stocks)
});

test('weekly runs with PHASE1_CHECKS hold on test5 and mid12 (26 weeks)', async () => {
  for (const src of [TEST5, MID12]) {
    const { tables, hash } = await loadTables(src);
    const sim = createSim({ tables, tablesHash: hash, seed: 7, finance: false });
    const ledger = createLedger(PHASE1_CHECKS);
    for (let w = 0; w < 26; w++) runWeek(sim, { ledger });
    for (const p of sim.world.markets.price) assert.ok(Number.isFinite(p) && p > 0);
  }
});

test('rejected bids and household budget limits are not orders a new producer can fill at this price', async () => {
  const { world, ctx, G, tables } = await setup(), g = G('grain'), bk = new Book();
  bk.reset(0, g, false);
  bk.addBuy({ type: HOLDER.HOUSEHOLDS, id: 0, qty: 10, bid: 5, cls: CLS.HH });
  bk.addBuy({ type: HOLDER.BUILDING, id: 1, qty: 7, bid: 9, cls: CLS.BUILDING });
  bk.addBuy({ type: HOLDER.TRADER, id: 0, qty: 4, bid: 12, cls: CLS.TRADER });
  bk.addBuy({ type: HOLDER.BUILDING, id: 2, qty: 8, bid: 10, cls: CLS.BUILDING });
  bk.pStar = 10;
  bk.bGot.set([3, 0, 1, 6]);
  recordMarket(world, bk, 0, g);
  const m = world.markets;
  close(m.demand[g], 29); close(m.buyLocal[g], 25); close(m.localWanted[g], 13);
  close(m.fill[g], 10 / 29); close(m.hhFill[g], 0.3);
  close(m.budgetGap[g], 5); close(m.bidGap[g], 7);
  close(m.localWait[g], 4); close(m.expWait[g], 3); close(m.bldWait[g], 5);
  close(m.demand[g] * (1 - m.fill[g]), m.localWait[g] + m.expWait[g] + m.budgetGap[g] + m.bidGap[g]);
  const { EXPLAIN } = await import('../worker/explain/prices.js');
  world.week = 1;
  m.price[g] = 10;
  const entry = EXPLAIN.price({ sim: ctx }, [tables.states.rows[0].id, 'grain'], 'test');
  for (const [key, q] of [['rationedQty', 7], ['budgetGap', 5], ['bidGap', 7]]) close(entry.lines.find(l => l.key === key).value, q);
  bk.reset(0, g, false);
  recordMarket(world, bk, 0, g);
  for (const a of [m.localWait, m.localWanted, m.expWait, m.bidGap, m.budgetGap]) close(a[g], 0);
});
