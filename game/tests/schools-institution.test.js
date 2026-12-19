// The Schools institution (core/progress/schools.js; Victoria 3 institution_schools): an investment level 1..5 under any
// schools law, a size that moves toward it, teachers (the school buildings) sized to it, access = law rate x size x teachers hired.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadTables } from '../data/load.js';
import { createSim, runWeek, COMMAND_HANDLERS } from '../core/tick.js';
import { COMMANDS } from '../core/commands/index.js';
import { HOLDER } from '../core/money.js';
import { check } from '../core/fiscal/statebuild.js';
import { effOf, eduStep, CHILD_SHARE } from '../core/progress/public.js';
import { SCHOOLS, SCHOOL, schoolState, schoolView, costPerLevel, stepSize, sizeSchools, accessOf, needLevels } from '../core/progress/schools.js';
import { labourParams } from '../core/labour/params.js';
import * as people from '../core/people.js';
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
const school = (w, s) => w.buildings.find((b) => b.type === SCHOOL && b.state === s && !b.closed);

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

test('one school building per claimed state is the institution\'s teachers: the treasury\'s, professionals only, fixed', () => {
  const { world: w } = mk(), n = schooled(w);
  for (let s = 0; s < w.dims.nStates; s++) {
    const all = w.buildings.filter((b) => b.type === SCHOOL && b.state === s);
    assert.equal(all.length, w.states.nation[s] >= 0 ? 1 : 0);
  }
  const s = statesOf(w, n)[0], b = school(w, s);
  assert.equal(b.ownerType, HOLDER.TREASURY);
  const row = tables.buildings.rows[tables.buildings.index.get(SCHOOL)];
  assert.deepEqual(row.staff.map((x) => [x.profession, x.qty]), [['professionals', 3]]);
  assert.equal(row.materials.length, 0); assert.equal(row.build, undefined);
  assert.equal(check({ world: w, tables }, n, { state: s, type: SCHOOL, size: 1 }), 'fixed');
  const ctx = cmdCtx(w);
  COMMANDS.set_idle(ctx, { kind: 'set_idle', nation: nid(n), args: { building: b.id, op: 'idle' } });
  assert.equal(ctx.alerts[0]?.code, 'fixed');
  // its size is the institution's: size x 0.125 x children / 150 levels
  const heads = people.stateSums(w).heads;
  near(b.capacity, needLevels(1, CHILD_SHARE * heads[s]));
});

// one game run a few weeks, shared by the tests that read hired teachers
const sim = mk();
for (let i = 0; i < 8; i++) runWeek(sim, {});
const W = sim.world, N = schooled(W);
const wageOf = (s) => { const LP = labourParams(tables); return W.labour.wage[s * LP.nP + LP.ids.indexOf('professionals')]; };

test('cost of one level = the teachers it needs x the professionals\' wage, state by state; it is what the teachers cost', () => {
  const heads = people.stateSums(W).heads, v = schoolView(W, tables, N);
  let want = 0, bill = 0;
  for (const s of statesOf(W, N)) {
    want += SCHOOLS.TEACHERS * (SCHOOLS.SHARE * CHILD_SHARE * heads[s] / 150) * wageOf(s);
    bill += school(W, s).capacity * SCHOOLS.TEACHERS * wageOf(s);             // a full staff of the school building
  }
  near(costPerLevel(W, tables, N), want); near(v.costLevel, want);
  near(v.costNext, want * (v.level + 1));
  near(v.costNow, want * v.size);
  near(bill, v.costNow, 1e-6);                                                   // size 1 = the buildings' own wage bill
});

test('teachers are hired and paid: access = law rate x size x (teachers hired / teachers needed), capped at 1', () => {
  const heads = people.stateSums(W).heads, S = schoolState(W, tables), svc = W.progress.svc;
  let any = 0;
  for (let s = 0; s < W.dims.nStates; s++) {
    const n = W.states.nation[s];
    if (n < 0) { assert.equal(svc.schoolRate[s], 0); continue; }
    const b = school(W, s), eff = effOf(W, tables, W.buildings.indexOf(b)), step = eduStep(W, n);
    const need = needLevels(S.size[n], CHILD_SHARE * heads[s]), fill = need > 0 ? Math.min(1, eff / need) : 1;
    near(svc.schoolRate[s], Math.min(1, SCHOOLS.RATE[step] * S.size[n] * fill), 1e-9);
    assert.ok(svc.schoolRate[s] <= SCHOOLS.RATE[step] * S.size[n] + 1e-12);
    if (step > 0 && eff > 0) { any++; assert.ok(b.emp[0] > 0, 'professionals hired'); }
  }
  assert.ok(any > 0);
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
  assert.equal(accessOf(0, 5, 99, 1000), 0);
});

test('the school buildings resize with the institution (month end) and old saves get the institution made', () => {
  const { world: w } = mk(), n = schooled(w), S = schoolState(w, tables), s = statesOf(w, n)[0];
  const c0 = school(w, s).capacity;
  S.size[n] = 2;
  sizeSchools({ world: w, tables });
  near(school(w, s).capacity, 2 * c0);
  delete w.schools;                                                            // an old save has neither
  const S2 = schoolState(w, tables);
  assert.equal(S2.level[n], 1); assert.equal(S2.size[n], 1);
});

test('the year-end literacy step moves toward access; Public Schools add the law\'s literacy growth', () => {
  const { world: w } = mk(), P = w.pop?.on ? 3 : 0;
  assert.ok(w.pop?.on, 'population on');
  const nP = w.households.heads.length / w.dims.nStates;
  for (const step of [1, 2]) {
    let s = -1;
    for (let x = 0; x < w.dims.nStates; x++) { const n = w.states.nation[x]; if (n >= 0 && eduStep(w, n) === step) { s = x; break; } }
    if (s < 0) continue;
    w.progress.svc.schoolRate.fill(0.5);
    const g = s * nP; w.pop.lit[g] = 0.2;
    popMonth({ world: w, tables }, { realSpend: new Float64Array(w.households.heads.length) }, 1, { month: 11 });
    near(w.pop.lit[g], 0.2 + 0.05 * (0.5 - 0.2) + (step === 2 ? SCHOOLS.LIT_GROWTH : 0), 1e-12);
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
  ai.override.spend = { [n]: 1000 };
  w.nations.treasury[n] = 1e9; ai.surplusWeeks[n] = 20; ai.lastStep[n] = -100; w.week = 100;
  treasury.run(ctx, n, d, { works: false });
  const up = sent.filter((c) => c.kind === 'set_schools');
  assert.equal(up.length, 1); assert.deepEqual(up[0].args, { level: 2 });
  assert.ok(w.ai.recent[n].some((r) => r.act === 'schools'));
  // deficit: cash short for the lag weeks, no tax on, level 3 -> 2
  sent.length = 0; S.level[n] = 3;
  w.nations.treasury[n] = 0; ai.surplusWeeks[n] = 0; ai.shortWeeks[n] = 99; ai.lastStep[n] = -100; w.week = 200;
  treasury.run(ctx, n, d, { works: false });
  const down = sent.filter((c) => c.kind === 'set_schools');
  assert.equal(down.length, 1); assert.deepEqual(down[0].args, { level: 2 });
});
