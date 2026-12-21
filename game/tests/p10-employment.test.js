import { economyFixture } from './economy-fixture.js';
// P10 employment (specs/P10-employment.md s.12): a save made before P10 loads, is upgraded, and keeps its ledgers.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadTables } from '../data/load.js';
import { createSim, runWeek } from '../core/tick.js';
import { moneyTotal } from '../core/money.js';
import { makeEnvelope, openEnvelope } from '../saves/envelope.js';
import { LABOUR_CHECKS } from '../core/labour/checks.js';
import { wlOfLam, lamOfWl, P10 } from '../core/labour/params.js';

const MAPS = new URL('../maps/', import.meta.url);
const T5 = (await loadTables([new URL('testmodel/', MAPS), economyFixture('chain')])).tables;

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
  assert.equal(w1.labour.p10, 3);
  assert.equal(moneyTotal(w1), m0);
  for (let g = 0; g < w1.households.wl.length; g++) {
    // the saved tier λ as a V3 wealth level (the four baskets at wealth 5 / 10 / 15 / 25), 1..99
    assert.equal(w1.households.wl[g], Math.max(P10.WL_MIN, Math.min(P10.WL_MAX, Math.floor(wlOfLam(w1.households.level[g]) + 1e-9))));
  }
  assert.deepEqual([1, 2, 3, 4].map(wlOfLam), [5, 10, 15, 25]);
  let staff = 0;
  for (const bd of w1.buildings) if (!bd.plot) { assert.ok(bd.wage > 0, bd.id); staff += bd.emp.reduce((a, x) => a + x, 0); }
  assert.ok(staff > 0);
  for (const c of LABOUR_CHECKS) assert.deepEqual(c.end(w1, T5), [], `${c.id} after load`);
  for (let w = 0; w < 8; w++) {
    runWeek(sim);
    for (const c of LABOUR_CHECKS) assert.deepEqual(c.end(sim.world, T5), [], `${c.id} week ${w}`);
  }
});

test('saves (owner decision 16 Dec 2026): a P10 save with 40 wealth levels (p10 1) is moved to V3 wealth levels by the same λ', () => {
  const s0 = createSim({ tables: T5, tablesHash: 'x', seed: '1', finance: false, fiscal: false, pop: false });
  for (let w = 0; w < 6; w++) runWeek(s0);
  const H = s0.world.households, old = [0, 1, 9, 10, 16, 26, 36, 40];
  s0.world.labour.p10 = 1;                                   // the 0..40 scale (λ = wl / 10)
  for (let g = 0; g < H.wl.length; g++) H.wl[g] = old[g % old.length];
  const env = makeEnvelope(s0);
  const m0 = moneyTotal(s0.world);
  const w1 = openEnvelope(env, { tables: T5, tablesHash: 'x' }).sim.world;
  assert.equal(w1.labour.p10, 3);
  assert.equal(moneyTotal(w1), m0);
  // λ = old / 10 on V3's package cost curve (baskets at wealth 5 / 10 / 15 / 25), floored, at least wealth 1
  const want = { 0: 1, 1: 1, 9: 3, 10: 5, 16: 8, 26: 13, 36: 22, 40: 25 };
  const note = { 0: 0, 1: 0, 9: 0, 10: 1, 16: 1, 26: 2, 36: 3, 40: 4 };           // floor(λ of the new level)
  for (let g = 0; g < w1.households.wl.length; g++) {
    const o = old[g % old.length];
    assert.equal(w1.households.wl[g], want[o], `wl ${o}`);
    assert.equal(w1.households.lvlNote[g], note[o]);
    assert.equal(Math.floor(lamOfWl(want[o])), note[o]);
  }
  for (const c of LABOUR_CHECKS) assert.deepEqual(c.end(w1, T5), [], `${c.id} after load`);
});

test('saves (19 Dec 2026): a P10 save with 99 quarter-basket levels (p10 2) is moved to V3 wealth levels by the same λ', () => {
  const s0 = createSim({ tables: T5, tablesHash: 'x', seed: '1', finance: false, fiscal: false, pop: false });
  for (let w = 0; w < 6; w++) runWeek(s0);
  const H = s0.world.households, old = [0, 24, 25, 50, 75, 99];
  s0.world.labour.p10 = 2;                                   // the 0..99 scale (λ = wl / 24.75)
  for (let g = 0; g < H.wl.length; g++) H.wl[g] = old[g % old.length];
  const env = makeEnvelope(s0);
  const w1 = openEnvelope(env, { tables: T5, tablesHash: 'x' }).sim.world;
  assert.equal(w1.labour.p10, 3);
  for (let g = 0; g < w1.households.wl.length; g++) {
    const lam = old[g % old.length] / 24.75;
    assert.equal(w1.households.wl[g], Math.max(P10.WL_MIN, Math.min(P10.WL_MAX, Math.floor(wlOfLam(lam) + 1e-9))));
  }
  const at = (o) => w1.households.wl[old.indexOf(o)];
  assert.equal(at(99), 25);                                  // λ 4 = V3 wealth 25
  assert.equal(at(0), 1);                                    // no wealth 0
  for (const c of LABOUR_CHECKS) assert.deepEqual(c.end(w1, T5), [], `${c.id} after load`);
});
