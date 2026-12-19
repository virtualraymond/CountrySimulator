// Collapse stage 1 B (docs/ledger/COLLAPSE-STAGE1.md): work waits for materials, a shortage lengthens the build,
// a stuck method switch is never abandoned, reopening is not a gate.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createWorld, makeBuilding } from '../core/state.js';
import * as inv from '../core/finance/investment.js';

const close = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps * Math.max(1, Math.abs(b)), `${a} != ${b}`);
const tbl = (rows) => ({ rows, index: new Map(rows.map((r, i) => [r.id, i])) });
const tm = (name) => JSON.parse(readFileSync(new URL(`../maps/testmodel/${name}.json`, import.meta.url))).rows;
const makeTables = () => ({
  goods: tbl(tm('goods')), buildings: tbl(tm('buildings')),
  states: tbl([{ id: 's0', nation: 'na', pop: 1000, wageWeek: 5, allowed: [] }, { id: 's1', nation: 'na', pop: 1000, wageWeek: 5, allowed: [] }]),
  nations: tbl([{ id: 'na', ownersCash: 100000 }]),
});
const ctxOf = (tables, world, monthEnd = false) => ({
  tables, world, scratch: {}, date: { monthEnd, month: 0 }, reasons: [], reason(r) { this.reasons.push(r); }, alert() {},
});
function world2(tables) {
  const world = createWorld(tables);
  world.buildings.push(makeBuilding(tables, { id: 'm0', type: 'mill', state: 0, capacity: 10 }));
  world.buildings.push(makeBuilding(tables, { id: 'm1', type: 'mill', state: 1, capacity: 30 }));
  inv.init(world, tables);
  return world;
}
const newSite = () => {
  const tables = makeTables(), world = world2(tables), ctx = ctxOf(tables, world);
  const i = inv.startSite(ctx, { state: 0, type: 'mill', owner: 0, size: 1, cost: 5000, equity: 5000, loan: 0, bank: -1 });
  return { tables, world, ctx, site: world.sites[i], i };
};

test('50% rule: a site with no materials keeps working at half pace and is not owed them later', () => {
  const { world, ctx, site } = newSite();
  const shift = site.crewWeeks / site.weeks;
  for (let w = 0; w < 5; w++) { site.cpWk = shift * inv.sitePace(site); inv.progress(ctx); }   // it buys the points its pace asks for
  close(site.workDone, shift + 4 * shift * 0.5, 1e-9);      // first week before any order failed, then half pace
  assert.equal(site.got.iron, 0);
  close(site.skip.iron, site.mat.iron * site.workDone / site.crewWeeks, 1e-9);   // the iron for work done is waived
  assert.ok(site.want.iron > 0 && site.want.iron <= 2 * site.mat.iron / site.weeks + 1e-9, 'the order stays about two weeks of materials');
  assert.ok(world.sites[0] === site);
});

test('50% rule: pace = 0.5 + 0.5 x the share of last week\'s order that arrived', () => {
  const { ctx, site } = newSite();
  const shift = site.crewWeeks / site.weeks;
  site.cpWk = shift; inv.progress(ctx);                      // sets the first order
  site.gotWeek.iron = site.want.iron / 2; site.got.iron += site.gotWeek.iron;
  site.cpWk = shift; inv.progress(ctx);
  close(inv.sitePace(site), 0.75);
  site.gotWeek.iron = site.want.iron; site.got.iron += site.gotWeek.iron;
  site.cpWk = shift; inv.progress(ctx);
  close(inv.sitePace(site), 1);
});

test('a price at the ceiling no longer halves a site that has its materials', () => {
  const { world, tables, ctx, site } = newSite();
  const shift = site.crewWeeks / site.weeks, iron = tables.goods.index.get('iron');
  site.got.iron = site.mat.iron;
  world.markets.base = new Float64Array(world.markets.price.length).fill(10);
  world.markets.price[iron] = 17.5;
  site.cpWk = shift;
  inv.progress(ctx);
  close(site.workDone, shift);
});

test('a shortage lengthens the build in the return: T years at the hurdle, not half the return', () => {
  close(inv.tiedReturn(100, 100, 0.1, 0), 1);
  close(inv.tiedReturn(100, 100, 0.1, 2), 1 / 1.2);
  const tables = makeTables(), world = world2(tables);
  // 17 Dec 2026: the return reads today's prices and wages; cloth dear enough that a mill clears 52 x 105/13 a year (wage 5, cotton 10)
  for (const s of [0, 1]) world.markets.pe[s * world.dims.nGoods + tables.goods.index.get('cloth')] = world.markets.price[s * world.dims.nGoods + tables.goods.index.get('cloth')] = (105 / 13 + (6 / 13) * 30 + 5) / (6 / 13);   // 18 Dec 2026: decisions read the expected price pe
  const iron = tables.goods.index.get('iron');
  const at = (fill) => { world.invest.fillLast[iron] = fill; return inv.candidates(ctxOf(tables, world), 0).find((x) => x.state === 0 && x.type === 'mill').perUnit; };
  const full = at(1), half = at(0.5);
  close(half.cost, full.cost);                              // materials are not marked up by 1/fill any more
  close(full.T, 50 / 52);  // V3's pace, 18 Dec 2026: 86.7 points = 995 V3 construction at 20 a week, 50 weeks
  close(half.T, 50 / 52 / 0.5);
  close(half.ret, half.exp / (half.cost * (1 + half.hurdle * half.T)));
    assert.ok(half.ret > full.ret * 0.5, 'far gentler than the old 50% cut');
});

test('a stuck method switch is never abandoned: it waits and its lock is not restarted', () => {
  const tables = makeTables(), world = world2(tables), ctx = ctxOf(tables, world);
  const bd = world.buildings[0], iron = tables.goods.index.get('iron');
  assert.ok(iron >= 0);
  const i = inv.startRetool(ctx, { b: 0, method: 'x', owner: 0, mats: { iron: 5 }, cost: 100, equity: 100, loan: 0, bank: -1 });
  assert.equal(bd.methodWeek, world.week);
  world.week += 40;                                         // the lock has run its course during the wait
  const lock = bd.methodWeek;
  for (let w = 0; w < inv.INVEST.STUCK_WEEKS + 1; w++) inv.progress(ctx);
  assert.ok(!world.sites[i].abandoned && !world.sites[i].done);
  assert.equal(bd.methodWeek, lock);
});

test('a mothballed level that is not held reopens with no return test; a held one stays', () => {
  const tables = makeTables(), world = world2(tables), ctx = ctxOf(tables, world, true);
  const a = world.buildings[0], b = world.buildings[1];
  a.moth = 4; b.moth = 4; b.hold = true;
  inv.reopen(ctx, 0, []);                                   // no candidates at all: nothing to pass
  assert.ok(!(a.moth > 0) || a.moth < 4, 'a reopened a level');
  assert.equal(b.moth, 4);
});
