// Radicals and loyalists (core/politics/unrest.js, design/unrest-diplomacy.md): the monthly pushes on a tiny test5 world.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadTables } from '../data/load.js';
import { createSim, COMMAND_HANDLERS } from '../core/tick.js';
import { gather } from '../core/politics/inputs.js';
import { updateUnrest, addUnrest, pushGroup, hungerRule, turmoilLevel } from '../core/politics/unrest.js';
import { turmoilPart } from '../core/politics/groups.js';
import { NG, UNREST } from '../core/politics/consts.js';

const MAPS = new URL('../maps/', import.meta.url);
const { tables: T5 } = await loadTables([new URL('testmodel/', MAPS), new URL('test5/', MAPS)]);
const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps, `${a} vs ${b}`);
const ctxOf = (sim) => ({ world: sim.world, tables: sim.tables, rng: sim.rng, scratch: {}, date: { month: 0 }, handlers: COMMAND_HANDLERS,
  reasons: [], alerts: [], reason(r) { this.reasons.push(r); }, alert(a) { this.alerts.push(a); } });

/** A world with one group's living standard pinned: sol = wl (fed), expectation = sol (lsr 1), 100 heads. */
function setup(prof = 'hands') {
  const sim = createSim({ tables: T5, tablesHash: 'h', seed: '1', startYear: 1836 }), { world, tables } = sim, P = world.politics;
  const nS = world.dims.nStates, nP = tables.professions.rows.length;
  const s = tables.states.index.get('t5_a0'), p = tables.professions.index.get(prof), g = s * nP + p;
  P.fix = { lsr: new Float64Array(nS * nP).fill(1), heads: new Float64Array(nS * nP).fill(NaN) };
  P.fix.heads[g] = 100;
  const n = world.states.nation[s];
  world.nations.poorRelief[n] = 0; world.lawFx.unrestMult[n] = 1;   // No Social Security: every job loss counts
  const ctx = ctxOf(sim), H = world.households;
  H.fE.fill(1);
  const month = () => updateUnrest(ctx, gather(ctx), 4, new Uint8Array(nS));
  return { sim, world, P, H, g, s, p, nP, ctx, month, fix: P.fix };
}

test('a fall of 1 V3 point at low living standard radicalises 3% (peasants 1%); a rise first calms radicals, then wins loyalists', () => {
  for (const [prof, share] of [['hands', 0.03], ['cottagers', 0.01]]) {
    const t = setup(prof);
    t.H.wl[t.g] = 10; t.month();                       // first month only stores
    assert.equal(t.P.rad[t.g], 0);
    t.H.wl[t.g] = 9; t.month();                        // 1 V3 point (SCALE 1: the living standard is in V3 points)
    near(t.P.rad[t.g], share);
    assert.ok(t.P.gainR[t.s * 7] > 0);                 // the month's gain is listed under 'sol_fall'
    t.H.wl[t.g] = 10; t.month();                       // back up 1 point: the radicals go first
    near(t.P.rad[t.g], 0); near(t.P.loy[t.g], 0);
    t.H.wl[t.g] = 15; t.month();                       // 5 V3 points up (sol 15: no damping)
    near(t.P.loy[t.g], 5 * (prof === 'hands' ? 0.03 : 0.01) * 1 * (1 / (1 + 9 * Math.max(0, (15 - 15) / 15))));
  }
  const d = setup();                                   // damping: from 15 V3 points up the push divides by 1 + 9 x (solV3 - 15) / 15
  d.H.wl[d.g] = 25; d.month(); d.H.wl[d.g] = 24; d.month();
  near(d.P.rad[d.g], 0.03 / (1 + 9 * ((24 - 15) / 15)));
});

test('below expected stops at the cap 0.075 x gap', () => {
  const t = setup();
  t.H.wl[t.g] = 20;
  t.fix.lsr[t.g] = 0.8;                                // expected 25: gap 5 V3 points
  t.month();
  near(t.P.rad[t.g], 0.003 * 5);
  for (let i = 0; i < 40; i++) t.month();
  near(t.P.rad[t.g], 0.075 * 5);
});

test('hunger at a fed share of 0.3 adds 0.005 a month up to 0.325', () => {
  near(hungerRule(0.3).rate, 0.005); near(hungerRule(0.3).cap, 0.325);
  near(hungerRule(0.1).rate, 0.014); near(hungerRule(0.1).cap, 0.625);
  assert.equal(hungerRule(0.4), null);
  const t = setup();
  t.H.wl[t.g] = 60; t.H.fE[t.g] = 0.3;                 // sol = 60 - 35 = 25, steady
  t.month();
  near(t.P.rad[t.g], 0.005);
  t.month();
  near(t.P.rad[t.g], 0.010);
  for (let i = 0; i < 100; i++) t.month();
  near(t.P.rad[t.g], 0.325);
});

test('10 fired of 100 heads turn 1% radical, once; growth dilutes', () => {
  const t = setup();
  t.H.wl[t.g] = 50; t.month();
  t.P.fired[t.g] = 10; t.month();
  near(t.P.rad[t.g], 0.01); assert.equal(t.P.fired[t.g], 0);
  t.month(); near(t.P.rad[t.g], 0.01);
  t.fix.heads[t.g] = 200; t.month();                   // heads double: newcomers are neutral
  near(t.P.rad[t.g], 0.005);
  t.fix.heads[t.g] = 0; t.month();                     // the group empties, then refills: the newcomers are neutral
  t.fix.heads[t.g] = 50; t.month();
  near(t.P.rad[t.g], 0);
});

test('a push turns the other side neutral first; turmoil 30 sets tax x0.75, construction x0.67, pull x0.85', () => {
  const R = new Float64Array([0.1]), Lo = new Float64Array([0.2]);
  assert.deepEqual(pushGroup(R, Lo, 0, 0.3, true).map((x) => +x.toFixed(9)), [0.1, 0.2]);   // 0.2 loyalists neutral, then 0.1 radical
  near(R[0], 0.2); near(Lo[0], 0);
  assert.deepEqual([turmoilLevel(24), turmoilLevel(25), turmoilLevel(50), turmoilLevel(75)], [0, 1, 2, 3]);
  const t = setup();
  t.fix.unrest = new Float64Array(t.world.dims.nStates).fill(NaN); t.fix.unrest[t.s] = 30;
  t.H.wl[t.g] = 50; t.month();
  near(t.P.unrest[t.s], 30);
  near(t.P.turmoilTax[t.s], 0.75); near(t.P.buildMult[t.s], 0.67); near(t.P.pullMult[t.s], 0.85);
  t.fix.unrest[t.s] = 80; t.month();
  near(t.P.turmoilTax[t.s], 0.25); near(t.P.buildMult[t.s], 0.25); near(t.P.pullMult[t.s], 0.5);
  assert.equal(t.P.outMult.every((x) => x <= 1.2), true);
  // one-off events
  const u = setup(); u.month(); addUnrest(u.P, u.s, 20); near(u.P.rad[u.g], 0.2); addUnrest(u.P, u.s, -30); near(u.P.rad[u.g], 0); near(u.P.loy[u.g], 0.1);
  near(u.P.loyal[u.s] > 0 ? 1 : 0, 1);
});

test('approval line = 7.5 x (loyal share - radical share), weighted by the group in each state and profession', () => {
  const t = setup();
  t.P.rad[t.g] = 0.2; t.P.loy[t.g] = 0.5;
  const nS = t.world.dims.nStates, w = new Float64Array(nS * t.nP * NG);
  w[t.g * NG + 2] = 3;                                 // group 2 lives only in this state x profession
  const n = t.world.states.nation[t.s];
  near(turmoilPart(t.world, w, n, 2, t.nP), UNREST.APPROVAL * (0.5 - 0.2));
  assert.equal(turmoilPart(t.world, w, n, 3, t.nP), 0);
});
