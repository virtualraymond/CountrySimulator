// The Schools institution (core/progress/schools.js; Victoria 3 institution_schools): an investment level 1..5 under any
// schools law, a size that moves toward it, a Bureaucracy cost per level, access = law rate x size (no teachers, no buildings).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadTables } from '../data/load.js';
import { createSim, runWeek, COMMAND_HANDLERS } from '../core/tick.js';
import { COMMANDS } from '../core/commands/index.js';
import { eduStep, retireOld } from '../core/progress/public.js';
import { SCHOOLS, EDU, schoolState, schoolView, stepSize, accessOf, stateAccess, groupAccess } from '../core/progress/schools.js';
import { nationPeople } from '../core/politics/bureaucracy.js';
import { makeBuilding } from '../core/state.js';
import { initFirm } from '../core/finance/firms.js';
import { month as popMonth } from '../core/pop/expect.js';
import { dialsOf } from '../core/ai/personality.js';
import * as treasury from '../core/ai/treasury.js';
import { LINE, N_LINE, N_TAX } from '../core/fiscal/consts.js';
import { capOf } from '../core/fiscal/budget.js';

const G = (p) => new URL(`../${p}`, import.meta.url);
const { tables, hash } = await loadTables([G('data/tables/'), G('data/aurelith/')]);
const mk = () => createSim({ tables, tablesHash: hash, seed: '1', startYear: 1836 });
const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps * Math.max(1, Math.abs(b)), `${a} vs ${b}`);
const nid = (n) => tables.nations.rows[n].id;
const cmdCtx = (w) => { const alerts = []; return { world: w, tables, alerts, alert: (a) => alerts.push(a), reason() {} }; };
/** a nation under a schools law (step >= 1) that owns states */
const schooled = (w) => { for (let n = 0; n < w.dims.nNations; n++) if (eduStep(w, n) >= 1 && w.states.nation.includes(n)) return n; throw new Error('none'); };
const noSchools = (w) => { for (let n = 0; n < w.dims.nNations; n++) if (eduStep(w, n) === 0 && w.states.nation.includes(n)) return n; return -1; };
const statesOf = (w, n) => [...w.states.nation].map((x, s) => (x === n ? s : -1)).filter((s) => s >= 0);
const SCHOOL = 'school';

test('the level is 1..5 under a schools law, 0 under No Schools; both are in the world', () => {
  const { world: w } = mk(), n = schooled(w), S = schoolState(w, tables);
  assert.equal(S.level[n], 1); assert.equal(S.size[n], 1);
  const ctx = cmdCtx(w), cmd = (level, nation = n) => ({ kind: 'set_schools', nation: nid(nation), args: { level } });
  COMMANDS.set_schools(ctx, cmd(0)); COMMANDS.set_schools(ctx, cmd(6)); COMMANDS.set_schools(ctx, cmd(2.5));
  assert.deepEqual(ctx.alerts.map((a) => a.code), ['range', 'range', 'range']);
  COMMANDS.set_schools(ctx, cmd(3));
  assert.equal(S.level[n], 3);
  const z = noSchools(w);
  if (z >= 0) {
    assert.equal(S.level[z], 0); assert.equal(S.size[z], 0);
    COMMANDS.set_schools(ctx, cmd(1, z));
    assert.equal(ctx.alerts.at(-1).code, 'range'); assert.equal(S.level[z], 0);
  }
});

test('no school buildings and no teachers: the old ones close and their staff are let go', () => {
  const sim0 = mk();
  assert.equal(sim0.world.buildings.filter((b) => b.type === SCHOOL && !b.closed).length, 0, 'the start holds none');
  const { world: w } = sim0, n = schooled(w), s = statesOf(w, n)[0];
  const b = w.buildings.length;
  w.buildings.push(makeBuilding(tables, { id: 'x:school', type: SCHOOL, state: s, capacity: 2 }));
  initFirm(w, tables, b);
  const ctx = { world: w, tables, reason() {}, alert() {}, scratch: {} };
  retireOld(ctx);
  assert.equal(w.buildings[b].closed, true);
  assert.equal(accessOf(EDU.PUBLIC, 1), 0.125);                                         // access is the law's rate x size, nothing else
});

// one game run a few weeks, shared by the tests that read outputs
const sim = mk();
for (let i = 0; i < 8; i++) runWeek(sim, {});
const W = sim.world, N = schooled(W);

test('a level costs Bureaucracy by the investment level: max(10, people / 100,000) x (1 + cost mult); access = rate x size', () => {
  const v = schoolView(W, tables, N), people_ = nationPeople(W, tables, N);
  near(v.costLevel, Math.max(10, people_ / 100000) * (1 + ({ 1: -0.2, 2: -0.4 }[eduStep(W, N)] ?? 0)));
  near(v.costNow, v.costLevel * v.level); near(v.costNext, v.costLevel * (v.level + 1));
  const S = schoolState(W, tables), svc = W.progress.svc;
  for (let s = 0; s < W.dims.nStates; s++) {
    const n = W.states.nation[s];
    if (n < 0) { assert.equal(svc.schoolRate[s], 0); continue; }
    near(svc.schoolRate[s], stateAccess(W, tables, s));
    if (eduStep(W, n) !== EDU.PRIVATE) near(svc.schoolRate[s], Math.min(1, SCHOOLS.RATE[eduStep(W, n)] * S.size[n]));
  }
});

test('size moves toward the level about one level a year, up or down; No Schools drops both to 0 at once', () => {
  const { world: w } = mk(), n = schooled(w), S = schoolState(w, tables);
  S.level[n] = 5; S.size[n] = 1;
  for (let wk = 0; wk < 52; wk++) stepSize(w, tables);
  assert.ok(S.size[n] > 1.9 && S.size[n] < 2.1, 'about +1 level in a year: ' + S.size[n]);
  near(S.size[n], 1 + 52 * 0.0028 * 7, 1e-9);
  S.level[n] = 1;
  for (let wk = 0; wk < 52; wk++) stepSize(w, tables);
  assert.ok(S.size[n] < 1.2, 'back down toward 1: ' + S.size[n]);
  for (let wk = 0; wk < 60; wk++) stepSize(w, tables);
  assert.equal(S.size[n], 1);
  w.nations.education[n] = 0;
  schoolState(w, tables);
  assert.equal(S.level[n], 0); assert.equal(S.size[n], 0);
  assert.equal(accessOf(0, 5), 0);
});

test('an old save gets the institution made: level 1 under a schools law', () => {
  const { world: w } = mk(), n = schooled(w);
  delete w.schools;
  const S2 = schoolState(w, tables);
  assert.equal(S2.level[n], 1); assert.equal(S2.size[n], 1);
});

test('the year-end literacy step moves toward access; Public Schools add the law\'s literacy growth', () => {
  const { world: w } = mk(), P = w.pop?.on ? 3 : 0;
  assert.ok(w.pop?.on, 'population on');
  const nP = w.households.heads.length / w.dims.nStates;
  for (const step of [EDU.RELIGIOUS, EDU.PUBLIC]) {
    let s = -1;
    for (let x = 0; x < w.dims.nStates; x++) { const n = w.states.nation[x]; if (n >= 0 && eduStep(w, n) === step) { s = x; break; } }
    if (s < 0) continue;
    w.progress.svc.schoolRate.fill(0.5);
    const g = s * nP; w.pop.lit[g] = 0.2;
    popMonth({ world: w, tables }, { realSpend: new Float64Array(w.households.heads.length) }, 1, { month: 11 });
    near(w.pop.lit[g], 0.2 + 0.05 * (0.5 - 0.2) + (step === EDU.PUBLIC ? SCHOOLS.LIT_GROWTH : 0), 1e-12);
  }
});

test('the AI raises the Schools level in a surplus and lowers it in a deficit only when no tax can be raised', () => {
  const { world: w } = mk(), n = schooled(w), S = schoolState(w, tables), F = w.fiscal, ai = w.ai;
  for (let t = 0; t < N_TAX; t++) F.on[n * N_TAX + t] = 0;                      // no tax to cut or to raise
  const cap = Math.min(1, capOf(w, n));
  for (let l = 0; l <= LINE.RELIEF; l++) F.level[n * N_LINE + l] = cap;         // no line to fund
  const sent = [], handlers = { ...COMMAND_HANDLERS };
  const ctx = { world: w, tables, handlers, scratch: {}, reason() {}, alert() {}, issue: (c) => sent.push(c) };
  const d = dialsOf(w, tables, n);
  w.progress.svc.adminCap[n] = 1000;                                            // Bureaucracy room: produced covers used plus a level
  w.nations.debt[n] = 0; // Debt repayment takes priority over a school increase.
  ai.override.spend = { [n]: 1000 };
  w.nations.treasury[n] = 1e9; ai.surplusWeeks[n] = 20; ai.lastStep[n] = -100; w.week = 100;
  treasury.run(ctx, n, d, { works: false });
  const up = sent.filter((c) => c.kind === 'set_schools');
  assert.equal(up.length, 1); assert.deepEqual(up[0].args, { level: 2 });
  assert.ok(w.ai.recent[n].some((r) => r.act === 'schools'));
  // deficit: cash short for the lag weeks, no tax on, level 3 -> 2
  sent.length = 0; S.level[n] = 3; w.progress.svc.adminCap[n] = 0;               // Bureaucracy short: used above produced
  w.bureau.produced[n] = 100;
  ai.otherOk[n] = 1; ai.otherE[n] = 0;  // measured zero revenue with taxes off, independent of opening receipts
  w.nations.treasury[n] = 0; ai.surplusWeeks[n] = 0; ai.shortWeeks[n] = 99; ai.lastStep[n] = -100; w.week = 200;
  treasury.run(ctx, n, d, { works: false });
  const down = sent.filter((c) => c.kind === 'set_schools');
  assert.equal(down.length, 1); assert.deepEqual(down[0].args, { level: 2 });
});

test('Private Schools (V3 law_private_schools): access by each pop\'s wealth, 40% cheaper levels, Reform Clubs stronger', async () => {
  const { levelCost } = await import('../core/politics/bureaucracy.js');
  near(accessOf(EDU.PRIVATE, 2, 20), 2 * 0.005 * 20); near(accessOf(EDU.PRIVATE, 5, 99), 1); near(accessOf(EDU.PRIVATE, 3), 0);
  const { world: w } = mk(), n = schooled(w), s = w.states.nation.indexOf(n), H = w.households, nP = H.heads.length / w.dims.nStates;
  const S = schoolState(w, tables);
  w.nations.education[n] = EDU.RELIGIOUS; const relCost = levelCost(w, tables, n);
  w.nations.education[n] = EDU.PRIVATE; S.size[n] = 2;
  near(levelCost(w, tables, n), relCost / 0.8 * 0.6);                           // -40% instead of Religious Schools' -20%
  let num = 0, den = 0, lo = 1, hi = 0;
  for (let p = 0; p < nP; p++) {
    const g = s * nP + p, a = groupAccess(w, tables, n, g);
    near(a, accessOf(EDU.PRIVATE, 2, H.wl[g]));
    if (H.heads[g] > 0) { num += H.heads[g] * a; den += H.heads[g]; lo = Math.min(lo, a); hi = Math.max(hi, a); }
  }
  near(stateAccess(w, tables, s), num / den);
  assert.ok(hi > lo, 'richer pops reach more schooling');
  // the year-end literacy step reads each pop's own access, with no Public Schools growth
  const g = s * nP + nP - 1; w.pop.lit[g] = 0; w.progress.svc.schoolRate.fill(0);
  popMonth({ world: w, tables }, { realSpend: new Float64Array(H.heads.length) }, 1, { month: 11 });
  near(w.pop.lit[g], 0.05 * groupAccess(w, tables, n, g), 1e-12);
});

test('old saves: Public Schools and Compulsory Primary move up one step; law-row arrays gain the new rows', async () => {
  const { addPrivateSchools, padLawRows } = await import('../saves/migrations.js');
  const nN = 2, P = { law: new Uint8Array(nN * 16), campaign: [{ lg: 9, target: 2 }, null], promises: [{ lg: 9, step: 3 }, { lg: 9, step: 1 }],
    calc: new Int8Array(nN * 8 * 55).fill(1), lockUntil: new Int32Array(nN * 55).fill(7) };
  P.law[9] = 2; P.law[16 + 9] = 1;
  const world = { dims: { nNations: nN }, politics: P, nations: { education: Int8Array.from([2, 1]) } };
  assert.deepEqual(addPrivateSchools(world), ['politics.education']);
  assert.equal(P.law[9], 3); assert.equal(P.law[25], 1); assert.deepEqual([...world.nations.education], [3, 1]);
  assert.equal(P.campaign[0].target, 3); assert.deepEqual(P.promises.map((x) => x.step), [4, 1]);
  assert.deepEqual(addPrivateSchools(world), []);
  const fresh = { politics: { lockUntil: new Int32Array(nN * 56), calc: new Int8Array(nN * 8 * 56) } };
  assert.deepEqual(padLawRows(world, fresh), ['politics.calc', 'politics.lockUntil']);
  assert.equal(P.calc.length, nN * 8 * 56); assert.equal(P.calc[55], 127); assert.equal(P.calc[56], 1);
  assert.equal(P.lockUntil[55], 0); assert.equal(P.lockUntil[56], 7);
});
