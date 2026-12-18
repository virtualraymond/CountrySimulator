// Collapse stage 1 A (docs/ledger/COLLAPSE-STAGE1.md): production follows deliveries (never under half); a building always orders its full need.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadTables } from '../data/load.js';
import { createWorld } from '../core/state.js';
import { Book } from '../core/market/clearing.js';
import * as P from '../core/production.js';

const MAPS = new URL('../maps/', import.meta.url);
const TEST5 = [new URL('testmodel/', MAPS), new URL('test5/', MAPS)];
const close = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps * Math.max(1, Math.abs(a), Math.abs(b)), `${a} != ${b}`);

/** The test5 mill (cotton -> cloth) given a second input, grain, so two slots can bottleneck each other. */
async function mill2() {
  const { tables: t0 } = await loadTables(TEST5);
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

test('a building that gets all its input at the ceiling price produces in full', async () => {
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

test('a missing record counts as full delivery (old saves, new buildings)', async () => {
  const { world, tables, bd, r } = await mill2();
  bd.inFill = [];
  assert.equal(P.inputFactor(world, tables, bd, r).factor, 1);
});

test('30% of one input: output 65% (the half floor), and both inputs are still ordered in full', async () => {
  const { world, ctx, b, bd, cotton, grain, cloth, r, reasons } = await mill2();
  const s = bd.state;
  P.beginWeek(ctx);
  bd.inFill = [0.3, 1];            // last week: 30% of the cotton arrived, all the grain
  const full = r.inputs[1].perCap * bd.capacity * bd.run;
  const cb = new Book(); cb.reset(s, cotton, false);       // cotton clears first: the scarce slot is ordered in full
  P.postBuys(ctx, cb, s, cotton, false);
  close(orderOf(cb, b), r.inputs[0].perCap * bd.capacity * bd.run);
  assert.equal(bd.inFill[0], 0);
  P.noteBuy(ctx, b, 0, orderOf(cb, b), orderOf(cb, b) * 0.3, 1);
  const gb = new Book(); gb.reset(s, grain, false);
  P.postBuys(ctx, gb, s, grain, false);
  close(orderOf(gb, b), full);                           // orders never follow last week's deliveries
  P.noteBuy(ctx, b, 1, orderOf(gb, b), orderOf(gb, b), 1);
  close(P.inputFactor(ctx.world, ctx.tables, bd, r).factor, 0.65);   // 0.5 + 0.5 x min(0.3, 1)
  const book = new Book(); book.reset(s, cloth, false);
  bd.acct.made = 0;
  P.postSells(ctx, book, s, cloth);
  close(bd.inFactor, 0.65);
  assert.equal(bd.short, true);
  assert.equal(reasons.at(-1).act, 'short');
  assert.equal(reasons.at(-1).because[0].factor, 'input_fill');
});
