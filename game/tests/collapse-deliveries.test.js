import { economyFixture } from './economy-fixture.js';
// Collapse stage 1 A (docs/ledger/COLLAPSE-STAGE1.md), as changed on 18 Dec 2026: production follows the input stock above the 50% floor;
// a building orders its week's use plus a refill of its 4-week stock.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadTables } from '../data/load.js';
import { createWorld } from '../core/state.js';
import { Book } from '../core/market/clearing.js';
import * as P from '../core/production.js';
import * as stocks from '../core/market/stocks.js';

const MAPS = new URL('../maps/', import.meta.url);
const CHAIN = [new URL('testmodel/', MAPS), economyFixture('chain')];
const close = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps * Math.max(1, Math.abs(a), Math.abs(b)), `${a} != ${b}`);

/** The chain mill (cotton -> cloth) given a second input, grain, so two slots can bottleneck each other. */
async function mill2() {
  const { tables: t0 } = await loadTables(CHAIN);
  const rows = t0.buildings.rows.map((x) => (x.id === 'mill' ? { ...x, inputsPerUnit: { ...x.inputsPerUnit, grain: 1 } } : x));   // a second input
  const tables = { ...t0, buildings: { ...t0.buildings, rows } };
  const world = createWorld(tables);
  const reasons = [];
  const ctx = { tables, world, date: { monthEnd: false }, scratch: {}, reason: (r) => reasons.push(r), alert() {} };
  const G = (id) => tables.goods.index.get(id);
  const b = world.buildings.findIndex((x) => x.id === 't5_a1:mill'), bd = world.buildings[b];
  const r = P.recipeOf(tables, bd);
  const grain = G('grain');
  assert.equal(r.inputs.length, 2);
  return { tables, world, ctx, reasons, b, bd, r, cotton: G('cotton'), grain, cloth: G('cloth') };
}
const orderOf = (book, b) => { const e = [...Array(book.nBuy).keys()].find((k) => book.bId[k] === b); return e === undefined ? null : book.bQty[e]; };

test('a building with its full input stock at the ceiling price produces in full', async () => {
  const { tables, world, ctx, b, bd, cotton, cloth } = await mill2();
  const s = bd.state, row = tables.buildings.rows[tables.buildings.index.get('mill')];
  P.beginWeek(ctx);
  const cell = s * world.dims.nGoods + cotton;
  world.markets.price[cell] = world.markets.base[cell] * 1.75;
  bd.inFill = [1, 1];
  const book = new Book(); book.reset(s, cloth, false);
  P.postSells(ctx, book, s, cloth);
  close(bd.acct.made, row.outPerJobWeek * bd.capacity);
  close(bd.inFactor, 1);
  assert.equal(bd.short, false);
});

test('a missing fill record is rewritten from the stock (old saves, new buildings)', async () => {
  const { world, tables, bd, r } = await mill2();
  bd.inFill = [];
  assert.equal(P.inputFactor(world, tables, bd, r).factor, 1);   // the start stocks cover this week
});

test('30% of one input in stock: output 65% (50% floor), both inputs ordered to refill a 4-week stock; the bottleneck input is used up', async () => {
  const { world, tables, ctx, b, bd, cotton, grain, cloth, r, reasons } = await mill2();
  const s = bd.state;
  P.beginWeek(ctx);
  const use0 = r.inputs[0].perCap * bd.capacity * bd.run, use1 = r.inputs[1].perCap * bd.capacity * bd.run;
  stocks.takeIn(world, tables, bd, cotton, stocks.inOf(tables, bd, cotton) - 0.3 * use0);   // 30% of a week's cotton left
  const cb = new Book(); cb.reset(s, cotton, false);
  P.postBuys(ctx, cb, s, cotton, false);
  close(orderOf(cb, b), use0 + (4 * use0 - 0.3 * use0) / 4);            // the week's use plus a quarter of the gap to 4 weeks
  const gb = new Book(); gb.reset(s, grain, false);
  P.postBuys(ctx, gb, s, grain, false);
  close(orderOf(gb, b), use1);                                           // a full grain stock: only the week's use
  const row = tables.buildings.rows[tables.buildings.index.get('mill')];
  const book = new Book(); book.reset(s, cloth, false);
  bd.acct.made = 0;
  P.postSells(ctx, book, s, cloth);
  close(bd.inFactor, 0.65);
  close(bd.acct.made, row.outPerJobWeek * bd.capacity * 0.65);
  close(stocks.inOf(tables, bd, cotton), 0);
  close(stocks.inOf(tables, bd, grain), 4 * use1 - 0.65 * use1);         // the other input is used in step: only 65% of its need
  assert.equal(bd.short, true);
  assert.equal(reasons.at(-1).act, 'short');
  assert.equal(reasons.at(-1).because[0].factor, 'input_fill');
});
