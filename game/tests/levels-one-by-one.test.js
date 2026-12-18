// Levels are built one by one (Raymond, 17 Dec 2026): a finished level of a multi-level site runs at once; the levels
// share one building record, which takes the loan and cash when the last opens.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createWorld, makeBuilding } from '../core/state.js';
import * as inv from '../core/finance/investment.js';

const tbl = (rows) => ({ rows, index: new Map(rows.map((r, i) => [r.id, i])) });
const tm = (name) => JSON.parse(readFileSync(new URL(`../maps/testmodel/${name}.json`, import.meta.url))).rows;
const makeTables = () => ({
  goods: tbl(tm('goods')), buildings: tbl(tm('buildings')),
  states: tbl([{ id: 's0', nation: 'na', pop: 1000, wageWeek: 5, allowed: [] }]),
  nations: tbl([{ id: 'na', ownersCash: 100000 }]),
});

test('a 4-level site opens one level per quarter of its work, all in one record', () => {
  const tables = makeTables(), world = createWorld(tables);
  world.buildings.push(makeBuilding(tables, { id: 'm0', type: 'mill', state: 0, capacity: 10 }));
  inv.init(world, tables);
  const ctx = { tables, world, scratch: {}, date: { monthEnd: false, month: 0 }, reasons: [], reason(r) { this.reasons.push(r); }, alert() {} };
  const i = inv.startSite(ctx, { state: 0, type: 'mill', owner: 0, size: 4, cost: 20000, equity: 20000, loan: 0, bank: -1 });
  const site = world.sites[i];
  for (const id of Object.keys(site.mat)) site.got[id] = site.mat[id];
  const shift = site.crewWeeks / site.weeks, B0 = world.buildings.length;
  const opened = [];
  for (let w = 0; w < 4 * site.weeks && !site.done; w++) {
    site.cpWk = shift; inv.progress(ctx);
    const rec = world.buildings[B0];
    opened.push(rec ? rec.capacity : 0);
  }
  assert.ok(site.done, 'the site finishes');
  assert.equal(world.buildings.length, B0 + 1, 'one building record for all levels');
  assert.equal(world.buildings[B0].capacity, 4);
  assert.ok(Math.abs(world.buildings[B0].book - 20000) < 1e-6, 'book is the whole cost');
  const firstOpen = opened.indexOf(1), lastOpen = opened.indexOf(4);
  assert.ok(firstOpen >= 0 && firstOpen < lastOpen, `level 1 runs before the last: ${opened.join(',')}`);
  assert.ok(opened.includes(2) && opened.includes(3), 'levels 2 and 3 open on their own weeks');
  assert.equal(site.size + (site.sizeAll - site.size), 4);
});
