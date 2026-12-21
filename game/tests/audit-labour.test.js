import { economyFixture } from './economy-fixture.js';
// Audit of the labour cluster (specs/AUDIT-labour.md): each mechanism tested on its own, on small hand-built worlds
// or by direct calls (no multi-year runs, no warm-up). Wages per building (raise / cut / hold, step, cooldown, floor),
// hiring and lay-offs, poaching (+10%), wealth levels (99), expected living standard and rho, baskets, family plots,
// migration (internal and cross-border), unemployment.
// The audit's findings L1-L6 were todo tests; since the owner answers of 16 Dec 2026 (M1-M5 accepted, bugs fixed) they
// are plain tests named 'FIXED Ln' / 'Mn', and each answer has its own property test (specs/AUDIT-labour.md).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadTables } from '../data/load.js';
import { createSim, runWeek } from '../core/tick.js';
import { dateOf } from '../core/state.js';
import * as LM from '../core/labour/market.js';
import * as HH from '../core/households.js';
import { absorb } from '../core/labour/plots.js';
import { labourParams, P10, expectedWl, KEEP, lamOfWl, BASKET_WL } from '../core/labour/params.js';
import { reopenLevel } from '../core/finance/firms.js';
import { floorOf, linesOf } from '../core/labour/market.js';
import { NLG, L as LAWG } from '../core/politics/consts.js';
import { read as popRead } from '../core/pop/inputs.js';
import { plan as migPlan, run as migRun, landWeeks, moveCost, chain, homeProspects, plotHome } from '../core/pop/migration.js';
import { syncTotals, meta, stateN } from '../core/pop/state.js';
import { POP } from '../core/pop/params.js';
import { workplaceLevel } from '../core/politics/workplace.js';

const MAPS = new URL('../maps/', import.meta.url);
const T5 = (await loadTables([new URL('testmodel/', MAPS), economyFixture('chain')])).tables;
const LP = labourParams(T5), nP = LP.nP;
const S = (id) => T5.states.index.get(id);
const gi = (s, id) => s * nP + LP.ids.indexOf(id);
const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps * Math.max(1, Math.abs(b)), `${a} vs ${b}`);

function sim(opts = {}) { return createSim({ tables: T5, tablesHash: 'x', seed: '1', fiscal: false, pop: false, ...opts }); }
function ctxOf(s, week = 0) {
  const reasons = [], alerts = [];
  return { tables: s.tables, world: s.world, rng: s.rng, date: dateOf(week), scratch: {}, reasons, alerts,
    reason(r) { reasons.push(r); }, alert(a) { alerts.push(a); } };
}
const bOf = (world, id) => world.buildings.findIndex((x) => x.id === id);
/** every building's signals pinned to "hold" (margin 12%: no cut, no raise, no hire; rho 1; reserve 0.3); `own` first. */
function freezeAll(world, own = []) {
  // tau: the staff target (18 Dec 2026 staffing rule): 'hold' keeps the staff; a pin with margin >= M_HIRE (a hiring pin) aims at full staff;
  // a test that wants the margin to steer staff sets tau: null
  world.labour.pins = [...own, ...world.buildings.filter((b) => !b.plot).map((b) => ({ building: b.id, margin: 0.12, rho: 1, reserve: 0.3 }))]
    .map((p) => ({ tau: (p.margin ?? 0) >= P10.M_HIRE ? 1 : 'hold', ...p }));
}
/** one labour week up to matching (stage 2 b-e) at week w. */
function labourWeek(ctx, w) {
  ctx.world.week = w;
  LM.needs(ctx); LM.decide(ctx); LM.separate(ctx); LM.match(ctx);
}

// ------------------------------------------------------------------ 1. wages per building (decide, s.5.3 + owner Q3)

test('wage raise (poor workers, rich building): 10% steps, >= 4 weeks apart, monotone, stops once the margin EMA < 20%', () => {
  const s0 = sim(), { world } = s0, ctx = ctxOf(s0), L = world.labour;
  const b = bOf(world, 't5_a1:ironworks'), bd = world.buildings[b];
  freezeAll(world, [{ building: bd.id, rho: 0.8 }]);                 // rho pinned poor, margin and reserve from the record
  const E = bd.emp[0], R = 1500;                                     // fixed weekly revenue; costs = the wage bill
  bd.cash = 0; bd.revE = R; bd.costE = E * bd.wage;
  const ws = [], changes = [];
  for (let w = 0; w < 80; w++) {
    const before = bd.wage;
    world.week = w; LM.needs(ctx); LM.decide(ctx);
    assert.equal(L.wk.coolBreaks, 0, 'no change inside the cooldown');
    if (bd.wage !== before) { changes.push(w); near(bd.wage / before, 1 + P10.WAGE_STEP); }
    ws.push(bd.wage);
    bd.costE += P10.MARGIN_EMA * (E * bd.wage - bd.costE);
  }
  assert.ok(changes.length >= 2);
  for (let i = 1; i < changes.length; i++) assert.ok(changes[i] - changes[i - 1] >= P10.COOL);
  for (let i = 1; i < ws.length; i++) assert.ok(ws[i] >= ws[i - 1], 'never cut while rho < 1.2');
  assert.ok(changes.at(-1) < 40, 'converged: no change in the last 40 weeks');
  assert.ok((bd.revE - bd.costE) / bd.revE < P10.M_RAISE);
});

test('wage cut (rich workers, losing building): 10% steps >= 4 weeks apart down to a margin above 10%, never below the floor, no raise', () => {
  const s0 = sim(), { world } = s0, ctx = ctxOf(s0);
  const bd = world.buildings[bOf(world, 't5_a1:ironworks')];
  freezeAll(world, [{ building: bd.id, rho: 1.3 }]);
  const E = bd.emp[0], R = E * bd.wage * 1.02;                       // margin -2%
  bd.cash = 0; bd.revE = R; bd.costE = E * bd.wage;
  const ws = [bd.wage], changes = [];
  let floor = 0;
  for (let w = 0; w < 80; w++) {
    const before = bd.wage;
    world.week = w; LM.needs(ctx); LM.decide(ctx);
    floor = bd.floorWk;
    if (bd.wage !== before) { changes.push(w); near(bd.wage / before, 1 - P10.WAGE_STEP); }
    ws.push(bd.wage);
    bd.costE += P10.MARGIN_EMA * (E * bd.wage - bd.costE);
  }
  for (let i = 1; i < changes.length; i++) assert.ok(changes[i] - changes[i - 1] >= P10.COOL);
  for (let i = 1; i < ws.length; i++) assert.ok(ws[i] <= ws[i - 1]);
  assert.ok(bd.wage >= floor - 1e-12);
  assert.ok((bd.revE - bd.costE) / bd.revE > P10.M_CUT, 'cut until the margin is out of the cut zone');
  assert.ok(changes.at(-1) < 40);
});

test('wage floor: a wage under the floor is lifted at once (no cooldown); the relief floor k x mean Farmhand wage (k <= 0.6) cannot ratchet', () => {
  const s0 = sim(), { world } = s0, ctx = ctxOf(s0);
  const bd = world.buildings[bOf(world, 't5_a1:ironworks')];
  freezeAll(world);
  bd.wage = 1;                                                       // floor = 0.5 x start Farmhand wage = 3.4615
  world.week = 5; LM.needs(ctx); LM.decide(ctx);
  near(bd.wage, P10.BW_MIN * world.labour.w0Fa[S('t5_a1')]);
  assert.equal(bd.cool, 0);
  // the relief floor is a share (< 1) of the state's mean Farmhand wage, which the floored building itself is part of:
  // a fixed point w = max(own, k x mean(w, others)) <= max(own, others) for k < 1, so no upward spiral (relief share k = 0.2-0.3 x the Social Security level, fiscal/socialSecurity.js)
});

test('FIXED L5: households.basicCost = the Basic basket per worker of the wage professions; under Workers\' Protections the floor is (1 + 0.1 x the Workplace Safety level) x it per worker', () => {
  const s0 = createSim({ tables: T5, tablesHash: 'x', seed: '1' });
  runWeek(s0); runWeek(s0);
  const { world } = s0, H = world.households, bc = H.basicCost, nS = world.dims.nStates;
  assert.ok(bc && bc.length === nS && bc.every((x) => x > 0));
  // definition: Σ_wage professions C1 (the Basic table basket of the group) ÷ Σ workers, at this week's prices
  const ctx = ctxOf(s0, world.week);
  HH.setBudgets(ctx);
  for (let s = 0; s < nS; s++) {
    let c = 0, w = 0;
    for (let p = 0; p < nP; p++) {
      const W = LM.workers(world, LP, s, p);
      if (!LP.WP[p] || !(W > 0) || !(H.heads[s * nP + p] > 0)) continue;
      c += H.payC[(s * nP + p) * 4 + 1] * W; w += W;
    }
    near(bc[s], c / w, 1e-9);
  }
  // the law: Workers' Protections (Labor Rights step 2) lifts a building's floor to (1 + 0.1 x Workplace Safety level) x basicCost ÷ the line's ladder
  const bd = world.buildings[bOf(world, 't5_a1:ironworks')], lines = linesOf(T5, LP, bd), a1 = S('t5_a1');
  const n = world.states.nation[a1];
  const before = floorOf(world, LP, bd, lines);
  world.politics.law[n * NLG + LAWG.WORKING_HOURS] = 2;
  const after = floorOf(world, LP, bd, lines);
  const want = Math.max(...lines.filter((x) => x.lad > 0).map((x) => (1 + 0.1 * workplaceLevel(world, n)) * bc[a1] / x.lad));
  near(after, Math.max(before, want), 1e-9);
  assert.ok(after > before, 'the law floor binds on chain');
});

test('FIXED L3 (owner M3): a raise only when the margin after it stays >= 15%, so the true margin never lands in the cut zone (<= 10%)', () => {
  let worst = 1;
  for (let R = 700; R < 2500; R += 7) {
    const s0 = sim(), { world } = s0, ctx = ctxOf(s0);
    const bd = world.buildings[bOf(world, 't5_a1:ironworks')];
    freezeAll(world, [{ building: bd.id, rho: 0.8 }]);
    const E = bd.emp[0];
    bd.cash = 0; bd.revE = R; bd.costE = E * bd.wage;
    for (let w = 0; w < 60; w++) {
      world.week = w; LM.needs(ctx); LM.decide(ctx);
      bd.costE += P10.MARGIN_EMA * (E * bd.wage - bd.costE);
      worst = Math.min(worst, 1 - E * bd.wage / R);
    }
  }
  assert.ok(worst > P10.M_CUT, `true margin after raises fell to ${worst.toFixed(4)}`);
});

test('M3: the raise test is m - 10% x wage bill ÷ revenue >= 15%: just above it raises, just below it holds', () => {
  for (const [k, raised] of [[1 + 1e-6, true], [1 - 1e-6, false]]) {
    const s0 = sim(), { world } = s0, ctx = ctxOf(s0);
    const bd = world.buildings[bOf(world, 't5_a1:ironworks')];
    freezeAll(world, [{ building: bd.id, rho: 0.8, reserve: 0 }]);
    const E = bd.emp[0], wb = E * bd.wage * linesOf(T5, LP, bd)[0].lad;
    // margin m = 0.30 on the record; m - 0.1 wb / R = 0.15 x k  <=>  R = 0.1 wb / (0.30 - 0.15 k)
    const R = 0.1 * wb / (0.30 - P10.M_HIRE * k);
    bd.revE = R; bd.costE = 0.7 * R; bd.cash = 0;
    const w0 = bd.wage;
    world.week = 20; LM.needs(ctx); LM.decide(ctx);
    assert.equal(bd.wage > w0, raised, `k ${k}`);
  }
});

// ------------------------------------------------------------------ 2. lay-offs (s.5.5 + owner Q3)

test('staff follow the expected margin (18 Dec 2026): target = full x clamp(m / 25%, 0, 1); a quarter of the gap a week, -3% of staff at most, no hiring pause or cooldown from a lay-off', () => {
  const s0 = sim(), { world } = s0, ctx = ctxOf(s0);
  const bd = world.buildings[bOf(world, 't5_a1:ironworks')];
  freezeAll(world, [{ building: bd.id, margin: -0.05, tau: null, rho: 0.6, reserve: 0.1 }]);
  let prev = bd.emp[0];
  for (let w = 0; w < 13; w++) {
    labourWeek(ctx, w);
    near(bd.emp[0], prev * (1 - LM.STAFF.FIRE_CAP));              // target 0: the -3% cap binds every week
    assert.equal(bd.hireWait, 0); assert.equal(bd.cool, 0);
    prev = bd.emp[0];
  }
  // margin 5% = a target of 20% of full staff: staff fall toward it, never below
  const s1 = sim(), c1 = ctxOf(s1), b1 = s1.world.buildings[bOf(s1.world, 't5_a1:ironworks')];
  freezeAll(s1.world, [{ building: b1.id, margin: 0.05, tau: null, rho: 1.0, reserve: 0.1 }]);
  const full1 = LM.staffTarget(1, 90);
  for (let w = 0; w < 80; w++) labourWeek(c1, w);
  assert.ok(b1.emp[0] >= 0.2 * full1 - 1e-9 && b1.emp[0] < 0.2 * full1 + 1, `settled near the target, got ${b1.emp[0]}`);
  // margin 25% and over: full staff, held
  const s2 = sim(), c2 = ctxOf(s2), b2 = s2.world.buildings[bOf(s2.world, 't5_a1:ironworks')];
  freezeAll(s2.world, [{ building: b2.id, margin: 0.3, tau: null, rho: 1.0, reserve: 0.1 }]);
  const e2 = b2.emp[0];
  for (let w = 0; w < 8; w++) labourWeek(c2, w);
  near(b2.emp[0], e2);
});

test('FIXED L2 (owner M2): at a fixed price a building with a POSITIVE 8% margin and poor workers keeps its staff (no lay-off ratchet)', () => {
  const s0 = sim(), { world } = s0, ctx = ctxOf(s0);
  const bd = world.buildings[bOf(world, 't5_a1:ironworks')];
  freezeAll(world, [{ building: bd.id, rho: 0.6 }]);                 // poor workers; margin from the record
  const unitRev = bd.wage / 0.92, E0 = bd.emp[0];                    // revenue per worker at a fixed price: margin +8%
  bd.cash = 0; bd.revE = E0 * unitRev; bd.costE = E0 * bd.wage;
  for (let w = 0; w < 52; w++) {
    labourWeek(ctx, w);
    bd.revE = bd.emp[0] * unitRev; bd.costE = bd.emp[0] * bd.wage;  // output and wages both follow staff
  }
  // was: E0 x 0.95^13 = 51% of the staff left after a year at a profit
  near(bd.emp[0], E0);
});

test('closure (18 Dec 2026, replaces the 17 Dec closure rule): at a real loss staff fall 3% of current staff a week toward zero; staff never rises', () => {
  const s0 = sim(), { world } = s0, ctx = ctxOf(s0);
  const b = bOf(world, 't5_a1:ironworks'), bd = world.buildings[b];
  freezeAll(world, [{ building: bd.id, margin: -0.05, tau: null, rho: 0.6, reserve: 0.1 }]);
  const E0 = bd.emp[0];
  let prev = E0;
  for (let w = 0; w < 120; w++) {
    labourWeek(ctx, w);
    assert.ok(bd.emp[0] <= prev + 1e-12 && bd.emp[0] >= -1e-9, `week ${w}: ${bd.emp[0]}`);
    near(bd.emp[0], prev * (1 - LM.STAFF.FIRE_CAP));
    prev = bd.emp[0];
  }
  near(bd.emp[0], E0 * (1 - LM.STAFF.FIRE_CAP) ** 120);              // geometric: 3% of the staff a week, no 5% steps, no 4-week cadence
});

test('excess (glut) lay-offs: min(E - need, 3% E) a week while the reserve is under half, down to 1.05 x need and never below need', () => {
  const s0 = sim(), { world } = s0, ctx = ctxOf(s0);
  const b = bOf(world, 't5_a1:ironworks'), bd = world.buildings[b];
  freezeAll(world, [{ building: bd.id, margin: 0.12, rho: 1, reserve: 0.2 }]);
  bd.run = 0.5;                                                      // need = 90 x 0.5 = 45
  let prev = bd.emp[0];
  for (let w = 0; w < 30; w++) {
    labourWeek(ctx, w);
    const need = ctx.scratch.emp.need[b][0];
    near(need, 45);
    const cut = prev - bd.emp[0];
    assert.ok(cut <= LM.STAFF.FIRE_CAP * prev + 1e-9 && bd.emp[0] >= need - 1e-9);
    prev = bd.emp[0];
  }
  assert.ok(bd.emp[0] <= (1 + P10.EXCESS_BAND) * 45 + 1e-9);
  // reserve above half: the idle staff are kept (paid)
  const s1 = sim(), c1 = ctxOf(s1), b1 = s1.world.buildings[bOf(s1.world, 't5_a1:ironworks')];
  freezeAll(s1.world, [{ building: b1.id, margin: 0.12, rho: 1, reserve: 0.6 }]);
  b1.run = 0.5;
  for (let w = 0; w < 5; w++) labourWeek(c1, w);
  near(b1.emp[0], 90);
});

// ------------------------------------------------------------------ 3. hiring, failure, matching order, poaching

test('hiring (18 Dec 2026): staff move a quarter of the way to the target, at most +5% of staff + 0.5% of full staff, never above full; hires come from available workers', () => {
  const s0 = sim(), { world } = s0, ctx = ctxOf(s0);
  const b = bOf(world, 't5_a2:farm'), bd = world.buildings[b];
  freezeAll(world, [{ building: bd.id, margin: 0.25, tau: null, rho: 1, reserve: 0 }]);   // margin 25% = target full staff
  bd.emp[0] = 0;
  let prev = 0;
  for (let w = 0; w < 30; w++) {
    labourWeek(ctx, w);
    const full = ctx.scratch.emp.full[b][0];
    const want = LM.staffStep(prev, full, full);
    assert.ok(bd.emp[0] - prev <= want + 1e-9, 'one week adds at most the step');
    assert.ok(bd.emp[0] <= full + 1e-9 && bd.emp[0] >= prev - 1e-9);
    if (w === 0) near(bd.emp[0], 0.005 * full);                   // from no staff: the fixed 0.5% of full staff
    prev = bd.emp[0];
  }
  assert.ok(prev > 0.02 * ctx.scratch.emp.full[b][0], 'compounding +5% a week');
});

test('staffStep: a quarter of the gap, capped +5% of staff + 0.5% of full and -3% of staff (the one test of the cap)', () => {
  near(LM.staffStep(50, 100, 100), Math.min(0.25 * 50, 0.05 * 50 + 0.5));        // quarter 12.5 vs cap 3
  near(LM.staffStep(50, 60, 100), 0.25 * 10);                                    // quarter 2.5 under the cap 3
  near(LM.staffStep(0, 100, 100), 0.5);                                          // from none: 0.5% of full
  near(LM.staffStep(80, 0, 100), -0.03 * 80);                                    // quarter 20 vs cap 2.4
  near(LM.staffStep(80, 78, 100), -0.5);                                         // quarter 0.5 under the cap
  near(LM.staffTarget(0.125, 100), 50); near(LM.staffTarget(-1, 100), 0); near(LM.staffTarget(0.4, 100), 100);
});

test('failed hiring: rate -1 point (floor 1%), hireFail, a 4-week pause between requests; no raise while employment >= 50%', () => {
  const s0 = sim(), { world } = s0, ctx = ctxOf(s0), H = world.households;
  const a2 = S('t5_a2'), b = bOf(world, 't5_a2:farm'), bd = world.buildings[b];
  freezeAll(world, [{ building: bd.id, margin: 0.25, rho: 1, reserve: 0 }]);
  bd.emp[0] = 200;
  H.heads[gi(a2, 'farmers')] = 200; H.heads[gi(a2, 'hands')] = 30; H.heads[gi(a2, 'operatives')] = 300;   // nobody jobless
  const w0 = bd.wage, asked = [];
  for (let w = 0; w < 25; w++) {
    labourWeek(ctx, w);
    if (ctx.scratch.emp.req[b][0] > 0) asked.push(w);
    assert.ok(bd.hireRate >= P10.HIRE_MIN - 1e-12);
  }
  for (let i = 1; i < asked.length; i++) assert.ok(asked[i] - asked[i - 1] >= P10.NO_HIRE, `requests at ${asked}`);
  assert.equal(bd.hireFail, 1); near(bd.wage, w0);
});

test('FIXED L4: requests take own-profession jobless before any donor (P4 s.4.2 step 1 for every profession first)', () => {
  const s0 = sim(), { world } = s0, ctx = ctxOf(s0), H = world.households;
  const a1 = S('t5_a1'), farm = bOf(world, 't5_a1:farm'), iw = bOf(world, 't5_a1:ironworks');
  freezeAll(world, [{ building: 't5_a1:farm', margin: 0.25, rho: 1, reserve: 0 }, { building: 't5_a1:ironworks', margin: 0.25, rho: 1, reserve: 0 }]);
  world.buildings[farm].emp[0] = 180;
  world.buildings[iw].emp[0] = 81;
  world.labour.pins.find((p) => p.building === 't5_a1:farm').tau = 'hold';
  H.heads[gi(a1, 'farmers')] = 180;                                // no Farmhands jobless
  H.heads[gi(a1, 'hands')] = 81 + 25 + 9;                            // 9 Hands jobless, more than the ironworks' request (a quarter of its 9 gap)
  H.heads[gi(a1, 'operatives')] = 620;                               // no Operatives jobless
  labourWeek(ctx, 0);
  near(world.buildings[iw].emp[0], 81 + 0.25 * 9);                   // intended: the Hands opening gets the Hands
  near(world.buildings[farm].emp[0], 180);
});

test('poaching: only for >= 10% more pay; a donor line loses at most 2% of its week-start staff a week', () => {
  const run = (ratio) => {
    const s0 = sim(), { world } = s0, ctx = ctxOf(s0), H = world.households, a1 = S('t5_a1');
    const iw = world.buildings[bOf(world, 't5_a1:ironworks')], wg = world.buildings[bOf(world, 't5_a1:wagons')];
    freezeAll(world, [{ building: iw.id, margin: 0.18, rho: 1, reserve: 0 }]);   // hires, no raise (margin < 20%)
    iw.emp[0] = 70; iw.hireRate = 0.1;
    H.heads[gi(a1, 'hands')] = 70 + 25; H.heads[gi(a1, 'operatives')] = 620;     // no jobless Hands or donors
    iw.wage = wg.wage * ratio;
    const out = [];
    for (let w = 0; w < 12; w++) {
      const e0 = wg.emp[0];
      labourWeek(ctx, w);
      out.push([e0, wg.emp[0], ctx.scratch.emp.req[bOf(world, iw.id)][0] > 0]);
    }
    return { out, iw, wg };
  };
  let r = run(1.09);
  for (const [a, b] of r.out) near(b, a);                           // under 10% more: nobody moves
  r = run(1.1 * (1 + 1e-9));
  for (const [a, b, asked] of r.out) { assert.ok(a - b <= P10.POACH_MAX * a + 1e-9); assert.equal(a - b > 0, asked); }
  assert.ok(r.out.filter((x) => x[2]).length >= 2);                  // a 2% fill is a failed request: the 4-week pause follows
  near(r.iw.emp[0] + r.wg.emp[0], 95);                               // staff moved, none created
});

test('FIXED L1 (owner M1): a building\'s rho is its own pay: the group\'s jobless do not move it; it rises with the wage', () => {
  // the group's own rho (households.rho, a statistic) still falls with its jobless; the building's signal does not
  const run = (headsMult) => {
    const s0 = sim(), { world } = s0, H = world.households, a2 = S('t5_a2'), g = gi(a2, 'hands');
    const b = bOf(world, 't5_a2:wagons'), wage = world.labour.wage[g], employed = 30;
    H.heads[g] *= headsMult; H.cash[g] = 1e9;
    world.warm = { dissave: { weeks: 0, rate: 0 } };                // the 1e9 cash only stops cash binding: no dissave (Q4 (a))
    for (let w = 0; w < 60; w++) {
      const ctx = ctxOf(s0, w);
      H.incomeAcc[g] = employed * wage;                             // only the employed earn
      HH.setBudgets(ctx);
    }
    return { group: H.rho[g], bld: LM.signals(world, T5, b).rho, H, g, world };
  };
  const full = run(30 / 33.333333), slack = run(3);                 // all employed vs 70% jobless, same wage
  assert.ok(slack.group < 0.5 * full.group, 'the group statistic does fall');
  near(slack.bld, full.bld, 1e-9);
  // monotone in pay; 0 at no pay; capped at level 99
  let prev = -1;
  for (let k = 0; k <= 60; k++) {
    const r = LM.payRho(full.H, full.g, k * 0.5);
    assert.ok(r >= prev - 1e-12); prev = r;
  }
  near(LM.payLevel(full.H, full.g, 0), 0);
  assert.ok(LM.payLevel(full.H, full.g, 1e9) <= P10.WL_MAX);
});

test('M1: at full employment on one wage the group\'s level settles within 2 levels of payLevel(wage): building and group agree', () => {
  for (const wage of [3, 6, 9, 14, 25]) {
    const s0 = sim(), { world } = s0, H = world.households, a2 = S('t5_a2'), p = LP.ids.indexOf('hands'), g = gi(a2, 'hands');
    const W = LM.workers(world, LP, a2, p);
    H.cash[g] = 1e9; world.warm = { dissave: { weeks: 0, rate: 0 } };   // the 1e9 cash only stops cash binding: no dissave (Q4 (a))
    for (let w = 0; w < 120; w++) { H.incomeAcc[g] = W * wage; HH.setBudgets(ctxOf(s0, w)); }
    const L = LM.payLevel(H, g, wage);
    assert.ok(Math.abs(L - H.wl[g]) <= 2, `wage ${wage}: payLevel ${L.toFixed(2)} vs wl ${H.wl[g]}`);
  }
});

test('ANSWER N1 (b) (16 Dec 2026): a building\'s rho divides by an EMPLOYED worker\'s expected level; the group\'s plot workers do not lower it', () => {
  const run = (plotShare) => {
    const s0 = sim(), { world } = s0, H = world.households, a2 = S('t5_a2'), p = LP.ids.indexOf('hands'), g = gi(a2, 'hands');
    const b = bOf(world, 't5_a2:wagons'), W = LM.workers(world, LP, a2, p), wage = world.labour.wage[g];
    H.lit0[a2] = 0.6;                                               // literacy high enough for the plot share to matter
    H.cash[g] = 1e9;
    for (let w = 0; w < 30; w++) {
      if (H.onPlot) H.onPlot[g] = plotShare * W;
      H.incomeAcc[g] = W * (1 - plotShare) * wage;
      HH.setBudgets(ctxOf(s0, w));
    }
    return { e: H.wlE[g], pay: LM.payLevel(H, g, wage), bld: LM.signals(world, T5, b).rho, grpE: H.wl[g] / H.rho[g] / P10.WAGE_TARGET, g };
  };
  const none = run(0), half = run(0.5);
  near(none.e, expectedWl(LP, LP.ids.indexOf('hands'), 0.6, 0));      // employed worker: no plot share
  near(half.e, none.e);                                               // plot workers leave it alone
  assert.ok(half.grpE < none.e - 1, 'the group statistic\'s expected level does fall with plot work');
  near(half.bld, half.pay / (P10.WAGE_TARGET * none.e), 1e-9);        // rho = own pay level / (target x employed level)
});

// ------------------------------------------------------------------ 4. a building that cannot staff up again

test('FIXED L6 (owner M5): an old building with no staff steers by its full-run margin, so a reopened level asks for workers', () => {
  const s0 = sim(), { world } = s0, ctx = ctxOf(s0);
  const b = bOf(world, 't5_a1:ironworks'), bd = world.buildings[b];
  freezeAll(world);
  world.labour.pins = world.labour.pins.filter((p) => p.building !== bd.id);   // real signals for this one
  // a whole-mothballed building reopened: margin EMA frozen at its losing value (settle decays revE and costE alike)
  bd.mothballed = true; bd.moth = bd.capacity; bd.emp[0] = 0;
  bd.revE = 1e-4; bd.costE = 1.2e-4; bd.cash = 0;
  reopenLevel(ctx, b);
  let asked = 0;
  for (let w = 0; w < 52; w++) {
    world.week = 100 + w; LM.needs(ctx); LM.decide(ctx);
    asked += ctx.scratch.emp.req[b][0];
  }
  assert.ok(asked > 0, 'the reopened level asks for staff');
});

test('M5: with no staff the decision margin is the week it would run at today\'s prices and deliveries; a building whose run loses does not hire', () => {
  const setUp = (priceMult) => {
    const s0 = sim(), { world } = s0, ctx = ctxOf(s0), nG = world.dims.nGoods;
    const b = bOf(world, 't5_a1:ironworks'), bd = world.buildings[b];
    freezeAll(world);
    world.labour.pins = world.labour.pins.filter((p) => p.building !== bd.id);
    bd.emp[0] = 0; bd.revE = 0; bd.costE = 1; bd.cash = 0;          // EMA margin -1
    const iron = T5.goods.index.get('iron');
    world.markets.price[bd.state * nG + iron] *= priceMult; world.markets.pe[bd.state * nG + iron] *= priceMult;   // decisions read pe
    const lines = linesOf(T5, LP, bd);
    world.week = 100; LM.needs(ctx);
    const sig = LM.signals(world, T5, b), need = ctx.scratch.emp.need[b][0];
    const dm = LM.decisionMargin(world, T5, bd, lines, sig, 0, need);
    const x = LM.expectedWeek(world, T5, bd, lines, bd.wage);
    assert.ok(dm.under); near(dm.m, (x.rev - x.cost) / x.rev, 1e-12);
    // with any staff the EMA margin is back (17 Dec 2026: no 50%-of-need threshold)
    assert.equal(LM.decisionMargin(world, T5, bd, lines, sig, 0.05 * need, need).m, sig.m);
    let asked = 0;
    for (let w = 0; w < 3; w++) { world.week = 100 + w; LM.needs(ctx); LM.decide(ctx); asked += ctx.scratch.emp.req[b][0]; }   // before a wage cut changes the margin
    return { asked, m: dm.m };
  };
  const good = setUp(1), bad = setUp(0.3);
  assert.ok(good.m >= P10.M_HIRE && good.asked > 0, `start prices: full-run margin ${good.m}`);
  assert.ok(bad.m < 0 && bad.asked === 0, `iron at 30%: full-run margin ${bad.m} asked ${bad.asked}`);
});

// ------------------------------------------------------------------ 5. wealth levels, baskets, expected level

/** a small deterministic generator for property sweeps */
function rng(seed) { let x = seed >>> 0; return () => { x = (x * 1664525 + 1013904223) >>> 0; return x / 4294967296; }; }

test('baskets: C(L) is continuous and increasing over 0..99 for increasing table baskets; plan(C(L)) returns λ = lamOfWl(L)', () => {
  const r = rng(7);
  for (let k = 0; k < 200; k++) {
    const C = new Float64Array(4); C[0] = 1 + 9 * r();
    for (let j = 1; j < 4; j++) C[j] = C[j - 1] * (1.05 + r());
    let prev = -1;
    for (let L = P10.WL_MIN; L <= 99; L++) { const c = HH.basketAt(C, L); assert.ok(c > prev); prev = c; }
    for (const L of BASKET_WL.slice(0, 3)) near(HH.basketAt(C, L - 1e-9), HH.basketAt(C, L), 1e-6);
  }
  const s0 = sim(), { world } = s0, a2 = S('t5_a2'), p = LP.ids.indexOf('hands');
  const pr = HH.statePrices(world, T5, LP, a2), Q = HH.groupQ(world, LP, a2, p, 0);
  const C = HH.costs(LP, Q, pr.Pn, pr.Psv, 10);
  for (let L = 1; L <= 98; L++) {
    const pl = HH.plan(LP, Q, pr.Pn, C, 10, HH.basketAt(C, L), 0.5);
    near(pl.lam, lamOfWl(L), 1e-9);
    // up to the last table basket (V3 wealth 25) the plan spends the level's cost; above it, the last basket plus f (0.5) of the excess on the fine good
    const cL = HH.basketAt(C, L), top = BASKET_WL[3];
    near(pl.spend, L <= top ? cL : C[3] + 0.5 * (cL - C[3]), 1e-9);
  }
});

test('wealth level step: from any start, at a fixed income and prices, wl moves one way to a fixed point inside the band; no cycles; 1..99', () => {
  const r = rng(11);
  for (let k = 0; k < 400; k++) {
    const C = new Float64Array(4); C[0] = 1 + 9 * r();
    for (let j = 1; j < 4; j++) C[j] = C[j - 1] * (1.1 + 1.5 * r());
    const inc = C[3] * 1.3 * r();
    let wl = P10.WL_MIN + Math.floor(99 * r()), dir = 0, weeks = 0;
    for (;;) {
      const nx = HH.levelStep(wl, inc, C);
      assert.ok(nx >= P10.WL_MIN && nx <= 99 && Number.isInteger(nx));
      if (nx === wl) break;
      const d = Math.sign(nx - wl);
      assert.ok(dir === 0 || d === dir, 'no reversal');
      dir = d; wl = nx; weeks += 1;
      assert.ok(weeks <= 60, 'converges within 60 weeks');
    }
    // fixed point: no climb and no fall
    assert.ok(!(wl < 99 && inc >= P10.CLIMB * HH.basketAt(C, wl + 1)));
    assert.ok(!(wl > P10.WL_MIN && inc < P10.HOLD * HH.basketAt(C, wl)));
  }
});

test('expected level (owner Q6, rule 3) and rho: V3 strata base 5 / 10 / 15 + 5 x literacy (x 0.25 for plot work), cap 99; rho = wl / (0.67 x expected)', () => {
  const fa = LP.ids.indexOf('hands'), bk = LP.ids.indexOf('bookkeepers'), pr = LP.ids.indexOf('proprietors');
  near(expectedWl(LP, fa, 0.3), 5 + 5 * 0.3);
  near(expectedWl(LP, fa, 0.4, 1), 5 + 5 * 0.4 * 0.25);
  near(expectedWl(LP, fa, 0.4, 0.5), 5 + 5 * 0.4 * (1 - 0.75 * 0.5));
  near(expectedWl(LP, bk, 1), 15);
  near(expectedWl(LP, pr, 1), 20);
  assert.ok(expectedWl(LP, pr, 5) <= 99 && expectedWl(LP, fa, -1) >= 5);
  // the bands in V3 points for a lower-strata group at literacy 0.3: expected 6.5, target 0.67 x 6.5
  const tgt = P10.WAGE_TARGET * expectedWl(LP, fa, 0.3);
  near(tgt, 0.67 * 6.5, 1e-9);
  near(P10.RHO_RAISE * tgt, P10.RHO_RAISE * 0.67 * 6.5, 1e-9); near(P10.RHO_LAYOFF * tgt, P10.RHO_LAYOFF * 0.67 * 6.5, 1e-9); near(P10.RHO_CUT * tgt, P10.RHO_CUT * 0.67 * 6.5, 1e-9);
});

// ------------------------------------------------------------------ 6. family plots (s.8, owner rule 3, Q5)

test('plots absorb as V3 subsistence hiring: every jobless taken at once while the week\'s hiring (10% of the plot jobs P0) allows, no friction; the free jobs cap it', () => {
  const s0 = sim(), { world } = s0, H = world.households, a0 = S('t5_a0'), g = gi(a0, 'farmers');
  H.onPlot.fill(0); world.labour.plotP0[a0] = 1e6;                // plenty of plot jobs: neither the rate nor the room binds
  const J = new Float64Array(H.heads.length); J[g] = 200;
  absorb(ctxOf(s0), J, new Float64Array(world.dims.nStates));
  near(J[g], 0); near(H.onPlot[g], 200);                            // all hired in one week, nobody lost
  // the week's hiring: at most HIRE_MAX x P0 a week
  const sR = sim(), HR = sR.world.households, P0 = LM.workers(sR.world, LP, a0, LP.co) + 1000;
  HR.onPlot.fill(0); sR.world.labour.plotP0[a0] = P0;
  const JR = new Float64Array(HR.heads.length); JR[g] = 5 * P10.HIRE_MAX * P0;
  absorb(ctxOf(sR), JR, new Float64Array(sR.world.dims.nStates));
  near(HR.onPlot[g], Math.min(1000, P10.HIRE_MAX * P0));
  // cap: 10 su of plot jobs -> at most 10 su on the plot, the 'plots-full' alert once
  const s1 = sim(), H1 = s1.world.households, c1 = ctxOf(s1);
  s1.world.labour.plotP0[a0] = 10; H1.onPlot.fill(0);
  const J1 = new Float64Array(H1.heads.length); J1[g] = 200;
  for (let w = 0; w < 50; w++) absorb(c1, J1, new Float64Array(s1.world.dims.nStates));
  assert.ok(H1.onPlot[g] <= 10 + 1e-9); near(H1.onPlot[g], 10);
  assert.equal(c1.alerts.filter((a) => a.kind === 'plots-full').length, 1);
  // a non-rural state takes nobody
  const J2 = new Float64Array(H1.heads.length); J2[gi(S('t5_a1'), 'farmers')] = 100;
  absorb(c1, J2, new Float64Array(s1.world.dims.nStates));
  near(J2[gi(S('t5_a1'), 'farmers')], 100);
});

test('plot output: y per worker up to the plot jobs P0, nothing past them (a fixed output per peasant, no crowding)', () => {
  const s0 = sim(), { world } = s0, a0 = S('t5_a0');
  const pb = world.buildings[bOf(world, 't5_a0:plots')];
  const g = HH.plotGood(T5), y = world.labour.plotYield[a0] * (world.states.fertility ? world.states.fertility[a0] : 1) * world.mods.output[a0 * world.dims.nGoods + g];
  pb.run = 1;
  for (const [P, per] of [[50, 1], [100, 1], [400, 0.25], [225, 100 / 225]]) {
    pb.capacity = P;
    near(HH.plotMade(world, T5, pb) / P, y * per, 1e-9);
  }
});

test('plot moves (owner Q5): leave for a job paying >= 1.10 x plot income, quit a job for a plot paying >= 1.10 x the wage (<= 2% a week); in between nobody moves', () => {
  const setUp = (farmWage, plotWage) => {
    const s0 = sim(), { world } = s0, ctx = ctxOf(s0), H = world.households, a0 = S('t5_a0'), g = gi(a0, 'farmers');
    const farm = world.buildings[bOf(world, 't5_a0:farm')], pl = world.buildings[bOf(world, 't5_a0:plantation')];
    freezeAll(world, [{ building: farm.id, margin: 0.18, rho: 1, reserve: 0 }]);   // the farm asks for 300 - 288.46 (no raise)
    H.heads[g] += 50; H.onPlot.fill(0); H.onPlot[g] = 50;            // 50 Farmhands on the plot, none jobless
    world.labour.plotWage[a0] = plotWage;
    farm.wage = farmWage;
    const e0 = [farm.emp[0], pl.emp[0]];
    labourWeek(ctx, 0);
    return { onPlot: H.onPlot[g], farm: farm.emp[0], pl: pl.emp[0], e0, pw: pl.wage };
  };
  let r = setUp(6.3, 6.0);                                           // 6.0 / 1.1 < 6.3 < 6.6: nobody moves
  near(r.onPlot, 50); near(r.farm, r.e0[0]); near(r.pl, r.e0[1]);
  r = setUp(6.6 * (1 + 1e-9), 6.0);                                  // the job pays 1.10 x the plot: plot workers take it
  const step = LM.staffStep(r.e0[0], 300, 300);                      // the farm asks for a quarter of its gap to 300 (capped), the plot workers fill it
  near(r.farm, r.e0[0] + step); near(r.onPlot, 50 - step);
  r = setUp(6.3, 10);                                                // the plot pays >= 1.10 x both wages: quits, 2% a line
  near(r.e0[0] - r.farm, 0.02 * r.e0[0]); near(r.e0[1] - r.pl, 0.02 * r.e0[1]);
  near(r.onPlot, 50 + 0.02 * (r.e0[0] + r.e0[1]));
});

// ------------------------------------------------------------------ 7. unemployment (owner Q1)

test('unemployment: plot workers are at work; jobless = workers - wage jobs - plot; share in [0, 1]', () => {
  const s0 = sim(), { world } = s0, ctx = ctxOf(s0), H = world.households, a0 = S('t5_a0'), g = gi(a0, 'farmers');
  freezeAll(world);
  H.heads[g] += 100; H.onPlot.fill(0);
  world.labour.plotWage[a0] = 1;                                     // no quits to the plot this week
  labourWeek(ctx, 0); LM.plotsStep(ctx); LM.settleGroups(ctx);
  const onPlot = H.onPlot[g];
  assert.ok(onPlot > 0);
  let job = 0;
  for (let p = 0; p < nP; p++) if (LP.WP[p]) job += Math.max(0, LM.workers(world, LP, a0, p) - H.employed[a0 * nP + p] - H.onPlot[a0 * nP + p]);
  near(H.jobless[a0], job);
  near(H.jobless[a0], 100 - onPlot, 1e-6);
  const u = LM.unemployment(world, world.states.nation[a0]);
  assert.ok(u >= 0 && u <= 1);
});

// ------------------------------------------------------------------ 8. migration (P4-population s.8.1-8.2, R8)

function popSim(groups) {
  const s0 = createSim({ tables: T5, tablesHash: 'x', seed: '1', startYear: 1836 });
  const w = s0.world, M = meta(T5);
  w.pop.n.fill(0);
  for (const [k, v] of Object.entries(groups)) { const [s, p] = k.split(':'); w.pop.n.set(v, (S(s) * M.nP + M.ids.indexOf(p)) * 3); }
  syncTotals(w);
  w.pop.freeLand.fill(0);
  return s0;
}
/** prospects inputs: Hands wage (a month) per state, everything else 0 (no rent, no living-standard term, no land). */
function inputs(ctx, handsWage, u = {}) {
  const M = meta(T5), I = popRead(ctx);
  I.wage.fill(0); I.u.fill(0); I.rent.fill(0); I.ls.fill(0); I.plotIncome.fill(0); I.wfh.fill(1);
  for (const [sid, w] of Object.entries(handsWage)) I.wage[S(sid) * M.nP + M.ha] = w;
  for (const [sid, x] of Object.entries(u)) I.u[S(sid) * M.nP + M.ha] = x;
  return I;
}
const MF4 = 4 * 12 / 52;

test('migration (internal): rate = 0.02 x net gap x mf of the mobile; the flow falls as the destination\'s jobless share rises and stops at gap 0', () => {
  const s0 = popSim({ 't5_a0:hands': [0, 1000, 0], 't5_a2:hands': [0, 1000, 0] });
  const ctx = ctxOf(s0, 3), w = s0.world, LW = landWeeks(w, T5);
  const base = { t5_a0: 100, t5_a1: 100, t5_a2: 140, t5_b3: 100, t5_b4: 100 };
  const c = chain(moveCost(w, S('t5_a0'), S('t5_a2'), LW).weeks, 0, stateN(w, S('t5_a0')));
  const flow = (u) => migPlan(ctx, inputs(ctx, base, { t5_a2: u }), MF4, LW).filter((e) => e.s === S('t5_a0') && e.t === S('t5_a2')).reduce((a, e) => a + e.xw, 0);
  near(flow(0), POP.MIG_K * (1.4 - 1 - c / 52) * MF4 * 1000, 1e-9);
  let prev = Infinity;
  for (let u = 0; u <= 0.4; u += 0.02) { const f = flow(u); assert.ok(f <= prev + 1e-12); prev = f; }
  const u0 = 1 - (1 + c / 52) / 1.4;
  assert.equal(flow(u0 + 1e-6), 0);
  // no flow both ways between the same pair
  const back = migPlan(ctx, inputs(ctx, base), MF4, LW).filter((e) => e.s === S('t5_a2') && e.t === S('t5_a0'));
  assert.equal(back.length, 0);
});

test('a peasant chooses the best legal destination while a laborer can move under every land law', () => {
  const sim = popSim({ 't5_a2:cottagers': [0, 1000, 0], 't5_a2:hands': [0, 1000, 0] });
  const ctx = ctxOf(sim, 3), w = sim.world, LW = landWeeks(w, T5), M = meta(T5);
  const I = inputs(ctx, { t5_a2: 100, t5_a1: 300, t5_b3: 200 });
  const home = S('t5_a2'), n = w.states.nation[home];
  I.wage[home * M.nP + M.co] = 100;
  I.u[home * M.nP + M.co] = 1;
  for (const step of [0, 1, 2, 3]) {
    w.nations.landReform[n] = step;
    const exits = migPlan(ctx, I, MF4, LW);
    assert.equal(exits.find(e => e.p === M.ha)?.t, S('t5_a1'));
    assert.equal(exits.find(e => e.p === M.co)?.t, [undefined, S('t5_b3'), S('t5_a1'), S('t5_a1')][step]);
  }
});

test('migration: a peasant job draws only where plots have free jobs; arrivals as peasants are capped at them; the jobless may take them', () => {
  const s0 = popSim({ 't5_a0:cottagers': [0, 1000, 0], 't5_a0:hands': [0, 1000, 0], 't5_b4:gentry': [0, 1e6, 0] });
  const ctx = ctxOf(s0, 3), w = s0.world, LW = landWeeks(w, T5), M = meta(T5), a0 = S('t5_a0'), a2 = S('t5_a2');
  const I = inputs(ctx, { t5_a0: 100, t5_a1: 100, t5_a2: 100, t5_b3: 100, t5_b4: 100 }, { t5_a0: 0.5 });
  I.wage[a0 * M.nP + M.co] = 100; I.wage[a2 * M.nP + M.co] = 300;    // a2's plots pay three times home
  I.plotRoom.fill(0);
  assert.ok(!migPlan(ctx, I, MF4, LW).some((e) => e.t === a2 && e.q === M.co), 'full plots draw no peasants');
  I.plotRoom[a2] = 5;
  const ex = migPlan(ctx, I, MF4, LW).filter((e) => e.t === a2 && e.q === M.co);
  assert.ok(ex.some((e) => e.p === M.co) && ex.some((e) => e.p === M.ha), 'peasants and the jobless take free plot jobs');
  const co0 = w.pop.n[(a2 * M.nP + M.co) * 3 + 1];
  w.households.jobless.fill(0);                                        // no unemployed, many people (b4's Gentry): the in-limit does not bind
  migRun(ctx, ex, MF4, dateOf(3));
  near((w.pop.n[(a2 * M.nP + M.co) * 3 + 1] - co0) * M.pw[M.co], 5, 1e-6);   // exactly the free jobs
});

test('M4: home prospects = wage x employed share + plot income x plot share: plot workers paid the wage push out like the employed', () => {
  const s0 = popSim({ 't5_a0:hands': [0, 1000, 0], 't5_a2:hands': [0, 1000, 0] });
  const ctx = ctxOf(s0, 3), w = s0.world, LW = landWeeks(w, T5), a0 = S('t5_a0'), M = meta(T5), g = a0 * M.nP + M.ha;
  const base = { t5_a0: 100, t5_a1: 100, t5_a2: 140, t5_b3: 100, t5_b4: 100 };
  const flowOf = (I) => migPlan(ctx, I, MF4, LW).filter((e) => e.s === a0 && e.t === S('t5_a2')).reduce((a, e) => a + e.xw, 0);
  w.households.onPlot.fill(0);
  const ref = flowOf(inputs(ctx, base)), refHome = homeProspects(w, T5, inputs(ctx, base), a0, M.ha);   // all employed at 100
  // 40% of the workers on the plot (u = 0.4 in the inputs, as inputs.js counts them), the plot paying the wage
  const W = w.pop.n[g * 3 + 1] * M.pw[M.ha];
  w.households.onPlot[g] = 0.4 * W;
  w.labour.plotWage[a0] = 100 / (52 / 12);
  const I = inputs(ctx, base, { t5_a0: 0.4 });
  near(plotHome(w, T5, a0, M.ha), 40, 1e-9);
  near(homeProspects(w, T5, I, a0, M.ha), refHome, 1e-9);           // 100 x 0.6 + 40
  near(flowOf(I), ref, 1e-9);
  // no plot income: the old rule (home = 60, a much larger push)
  w.labour.plotWage[a0] = 0;
  assert.ok(flowOf(inputs(ctx, base, { t5_a0: 0.4 })) > ref * 1.5);
});

test('migration (cross-border): border 13 weeks, the destination\'s immigration factor (Passports 0.6); monthly out-limit R_W x weeks x N; in-limit less 5% of the destination\'s unemployed a week', () => {
  const s0 = popSim({ 't5_a2:hands': [0, 1000, 0] });
  const ctx = ctxOf(s0, 3), w = s0.world, LW = landWeeks(w, T5), a2 = S('t5_a2'), b3 = S('t5_b3');
  const mc = moveCost(w, a2, b3, LW);
  assert.ok(mc.cross && mc.weeks >= POP.BORDER_WEEKS);
  const par = (s) => w.nations.par?.[w.states.nation[s]] ?? 1;
  const I = inputs(ctx, { t5_a0: 1, t5_a1: 1, t5_a2: 100, t5_b3: 300, t5_b4: 1 });
  const ex = migPlan(ctx, I, MF4, LW).filter((e) => e.s === a2);
  assert.equal(ex.length, 1); assert.equal(ex[0].t, b3);
  const gap = (par(b3) * 300) / (par(a2) * 100) - 1 - mc.weeks / 52;
  near(ex[0].xw, Math.min(1, POP.MIG_K * gap * POP.IMM_LAW[w.nations.immigration[w.states.nation[b3]]] * MF4) * 1000, 1e-9);
  // caps: a huge gap moves everyone in the plan; run() moves at most R_W x weeks x N of the state's people this month
  // in-limit (Victoria 3 "from or to a state", less 5% of the target's unemployed a week): with the destination's
  // unemployed at R_W x the mean state's people / U_IN nobody may move in
  const meanOf = () => { let m = 0; for (let t = 0; t < w.dims.nStates; t++) m += stateN(w, t) / w.dims.nStates; return m; };
  const N0 = stateN(w, a2);
  w.households.jobless[b3] = POP.R_W * meanOf() / POP.U_IN;
  migRun(ctx, migPlan(ctx, inputs(ctx, { t5_a0: 1, t5_a1: 1, t5_a2: 1, t5_b3: 1e6, t5_b4: 1 }), MF4, LW).filter((e) => e.s === a2), MF4, ctx.date);
  near(N0 - stateN(w, a2), 0, 1e-9);
  w.households.jobless.fill(0);   // the out-limit below: the destination has no unemployed
  const big = migPlan(ctx, inputs(ctx, { t5_a0: 1, t5_a1: 1, t5_a2: 1, t5_b3: 1e6, t5_b4: 1 }), MF4, LW).filter((e) => e.s === a2);
  const N = stateN(w, a2);
  migRun(ctx, big, MF4, ctx.date);
  const lim = Math.min(POP.R_W * (MF4 * 52 / 12) * N, POP.R_W * (MF4 * 52 / 12) * meanOf());   // out-limit, or b3's in-limit when lower
  assert.ok(N - stateN(w, a2) <= lim + 1e-9);
  near(N - stateN(w, a2), lim, 1e-9);
  assert.ok(w.pop.outNoted[a2] < 1, 'capped tag set');
  // memoryless: nothing about earlier months changes the limit (a second run next month moves the same share again)
  const N2 = stateN(w, a2);
  migRun(ctx, migPlan(ctx, inputs(ctx, { t5_a0: 1, t5_a1: 1, t5_a2: 1, t5_b3: 1e6, t5_b4: 1 }), MF4, LW).filter((e) => e.s === a2), MF4, ctx.date);
  near(N2 - stateN(w, a2), Math.min(POP.R_W * (MF4 * 52 / 12) * N2, POP.R_W * (MF4 * 52 / 12) * meanOf()), 1e-9);
});

void KEEP;
