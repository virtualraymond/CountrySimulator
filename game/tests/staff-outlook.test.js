import { economyFixture } from './economy-fixture.js';
// The staff outlook the building screen shows (worker/explain/staff.js staffOutlook) must say what labour decide()
// then does: hiring when it requests staff, laying off when it cuts, a wage cut only when it cuts the wage.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadTables } from '../data/load.js';
import { createSim, runWeek } from '../core/tick.js';
import { dateOf } from '../core/state.js';
import * as LM from '../core/labour/market.js';
import { staffOutlook } from '../worker/explain/staff.js';

const MAPS = new URL('../maps/', import.meta.url);
const T5 = (await loadTables([new URL('testmodel/', MAPS), economyFixture('chain')])).tables;
const TW = (await loadTables([new URL('../data/tables/', import.meta.url), new URL('../data/aurelith/', import.meta.url)])).tables;

function agree(s, weeks, skip) {
  const seen = new Set();
  let checked = 0;
  for (let wk = 0; wk < weeks; wk++) {
    runWeek(s);
    if (wk < skip) continue;
    // decide on a copy of the world, so the run itself is untouched
    const world = structuredClone(s.world);
    const B = world.buildings;
    const before = B.map((_, b) => staffOutlook(world, s.tables, b));
    const wage0 = B.map((bd) => bd.wage);
    const floor0 = B.map((bd, b) => before[b].floor);
    const ctx = { tables: s.tables, world, rng: s.rng, date: dateOf(world.week), scratch: {}, reason() {}, alert() {} };
    LM.needs(ctx); LM.decide(ctx);
    const e = ctx.scratch.emp;
    for (let b = 0; b < B.length; b++) {
      const o = before[b];
      if (o.id === 'plot' || o.id === 'idle') continue;
      const req = (e.req[b] ?? []).reduce((a, x) => a + x, 0), cut = (e.cut[b] ?? []).reduce((a, x) => a + x, 0);
      const tag = `${B[b].id} week ${world.week}: outlook ${o.id}, req ${req}, cut ${cut}`;
      seen.add(o.id);
      // by the net move (a building whose lines move both ways is said by the larger)
      assert.equal(['hiring', 'raise', 'public'].includes(o.id), req > 1e-9 && req > cut, tag);
      assert.equal(['layoff', 'unpaid'].includes(o.id), cut > 1e-9 && cut >= req, tag);
      const w0 = Math.max(wage0[b], floor0[b] ?? 0), w1 = B[b].wage;
      if (!o.pub) {   // public buildings pay the state's going wage: no wage step of their own
        assert.equal(o.wage === 'fall', w1 < w0 * (1 - 1e-9), `${tag}: wage ${w0} -> ${w1}`);
        assert.equal(o.wage === 'rise', w1 > w0 * (1 + 1e-9), `${tag}: wage ${w0} -> ${w1}`);
      }
      checked++;
    }
  }
  return { checked, seen };
}

test('staff outlook agrees with decide: test model, 30 weeks', () => {
  const { checked, seen } = agree(createSim({ tables: T5, tablesHash: 'x', seed: '1' }), 30, 4);
  assert.ok(checked > 100, `checked ${checked}`);
  assert.ok(seen.has('hiring'), `outlooks seen: ${[...seen]}`);
});

test('staff outlook agrees with decide: the 1836 world, 8 weeks', () => {
  const { checked, seen } = agree(createSim({ tables: TW, tablesHash: 'x', seed: '1', startYear: 1836 }), 8, 5);
  assert.ok(checked > 1000, `checked ${checked}`);
  assert.ok(seen.has('hiring'), `outlooks seen: ${[...seen]}`);
});
