// P10 employment (specs/P10-employment.md s.12): a save made before P10 loads, is upgraded, and keeps its ledgers.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadTables } from '../data/load.js';
import { createSim, runWeek } from '../core/tick.js';
import { moneyTotal } from '../core/money.js';
import { makeEnvelope, openEnvelope } from '../saves/envelope.js';
import { LABOUR_CHECKS } from '../core/labour/checks.js';

const MAPS = new URL('../maps/', import.meta.url);
const T5 = (await loadTables([new URL('testmodel/', MAPS), new URL('test5/', MAPS)])).tables;

test('saves (s.12): a pre-P10 save gets wealth levels, building staff and wages, money unchanged, checks hold', () => {
  const s0 = createSim({ tables: T5, tablesHash: 'x', seed: '1', finance: false, fiscal: false, pop: false });
  for (let w = 0; w < 6; w++) runWeek(s0);
  const env = makeEnvelope(s0);
  // make it look like a P4 save: no P10 fields
  const W = env.state, H = W.households, L = W.labour;
  for (const k of ['wl', 'incE', 'rho', 'onPlot', 'onPlotS', 'rural']) delete H[k];
  for (const k of ['p10', 'w0Fa', 'plotQuit', 'crewFill', 'wk', 'pins', 'plotP0', 'plotWage', 'plotIn', 'plotOut', 'plotFull']) delete L[k];
  for (const bd of W.buildings) {
    for (const k of ['emp', 'wage', 'hireRate', 'hireWait', 'cool', 'hireFail', 'opened', 'revE', 'costE']) delete bd[k];
  }
  const m0 = moneyTotal(s0.world);
  const { sim, notes } = openEnvelope(env, { tables: T5, tablesHash: 'x' });
  assert.ok(notes.some((n) => n.kind === 'save-filled'));
  const w1 = sim.world;
  assert.equal(w1.labour.p10, 2);
  assert.equal(moneyTotal(w1), m0);
  for (let g = 0; g < w1.households.wl.length; g++) {
    assert.equal(w1.households.wl[g], Math.max(0, Math.min(99, Math.floor(24.75 * w1.households.level[g] + 1e-9))));
  }
  let staff = 0;
  for (const bd of w1.buildings) if (!bd.plot) { assert.ok(bd.wage > 0, bd.id); staff += bd.emp.reduce((a, x) => a + x, 0); }
  assert.ok(staff > 0);
  for (const c of LABOUR_CHECKS) assert.deepEqual(c.end(w1, T5), [], `${c.id} after load`);
  for (let w = 0; w < 8; w++) {
    runWeek(sim);
    for (const c of LABOUR_CHECKS) assert.deepEqual(c.end(sim.world, T5), [], `${c.id} week ${w}`);
  }
});

test('saves (owner decision 16 Dec 2026): a P10 save with 40 wealth levels is moved to 99 by the same λ', () => {
  const s0 = createSim({ tables: T5, tablesHash: 'x', seed: '1', finance: false, fiscal: false, pop: false });
  for (let w = 0; w < 6; w++) runWeek(s0);
  const H = s0.world.households, old = [0, 1, 9, 10, 16, 26, 36, 40];
  s0.world.labour.p10 = 1;                                   // the 0..40 scale (λ = wl / 10)
  for (let g = 0; g < H.wl.length; g++) H.wl[g] = old[g % old.length];
  const env = makeEnvelope(s0);
  const m0 = moneyTotal(s0.world);
  const w1 = openEnvelope(env, { tables: T5, tablesHash: 'x' }).sim.world;
  assert.equal(w1.labour.p10, 2);
  assert.equal(moneyTotal(w1), m0);
  const want = { 0: 0, 1: 2, 9: 22, 10: 24, 16: 39, 26: 64, 36: 89, 40: 99 };   // floor(24.75 x old / 10)
  for (let g = 0; g < w1.households.wl.length; g++) {
    const o = old[g % old.length];
    assert.equal(w1.households.wl[g], want[o], `wl ${o}`);
    assert.equal(w1.households.lvlNote[g], Math.floor(want[o] / 24.75));
  }
  for (const c of LABOUR_CHECKS) assert.deepEqual(c.end(w1, T5), [], `${c.id} after load`);
});
