// The Workplace Safety institution (core/politics/workplace.js; Victoria 3 institution_workplace_safety): a level 1..5 under Regulatory
// Bodies or Workers' Protections, a size moving toward it, a Bureaucracy cost a level, the wage floor's building_minimum_wage_mult 0.1
// a level under Workers' Protections, and Dangerous Working Conditions deaths cut 20% a level.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadTables } from '../data/load.js';
import { createSim, COMMAND_HANDLERS } from '../core/tick.js';
import { COMMANDS } from '../core/commands/index.js';
import { NLG, L } from '../core/politics/consts.js';
import { WORKPLACE, workplaceState, workplaceLevel, workplaceView, stepSize, conditionsOf, conditionsMult, minWageMult, costPerLevel } from '../core/politics/workplace.js';
import { bureauOf, levelCost, INSTITUTIONS } from '../core/politics/bureaucracy.js';
import { HOOKS } from '../core/hooks.js';
import { workMortality } from '../core/pop/vital.js';
import { meta } from '../core/pop/state.js';
import { eduStep } from '../core/progress/public.js';
import { schoolState } from '../core/progress/schools.js';
import { institutionStep } from '../core/ai/treasury.js';

const G = (p) => new URL(`../${p}`, import.meta.url);
const { tables, hash } = await loadTables([G('data/tables/'), G('data/aurelith/')]);
const mk = () => createSim({ tables, tablesHash: hash, seed: '1', startYear: 1836 }).world;
const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps * Math.max(1, Math.abs(b)), `${a} vs ${b}`);
const nid = (n) => tables.nations.rows[n].id;
const owns = (w, n) => w.states.nation.includes(n);
const setLaw = (w, n, step) => { w.politics.law[n * NLG + L.WORKING_HOURS] = step; };
const nation = (w) => { for (let n = 0; n < w.dims.nNations; n++) if (owns(w, n)) return n; throw new Error('none'); };
const cmdCtx = (w) => { const alerts = []; return { world: w, tables, alerts, alert: (a) => alerts.push(a), reason() {} }; };

test('the institution exists only under Regulatory Bodies or Workers\' Protections; levels 1..5 by command', () => {
  const w = mk(), n = nation(w);
  setLaw(w, n, 0); const S = workplaceState(w, tables);
  assert.equal(S.level[n], 0); assert.equal(workplaceLevel(w, n), 0); assert.equal(conditionsMult(w, n), 1);
  setLaw(w, n, 1); workplaceState(w, tables);
  assert.equal(S.level[n], 1); assert.equal(workplaceLevel(w, n), 1);           // MIN_INSTITUTION_INVESTMENT clamps a new one to 1
  const ctx = cmdCtx(w), cmd = (level) => ({ kind: 'set_workplace_safety', nation: nid(n), args: { level } });
  for (const bad of [0, 6, 2.5]) COMMANDS.set_workplace_safety(ctx, cmd(bad));
  assert.deepEqual(ctx.alerts.map((a) => a.code), ['range', 'range', 'range']);
  COMMANDS.set_workplace_safety(ctx, cmd(4)); assert.equal(S.level[n], 4);
  setLaw(w, n, 0); workplaceState(w, tables);
  assert.equal(S.level[n], 0); assert.equal(S.size[n], 0);                      // repeal removes it at once
});

test('size moves 0.0028 a day toward the level; the effects follow the size, clamped 1..5', () => {
  const w = mk(), n = nation(w); setLaw(w, n, 2);
  const S = workplaceState(w, tables); S.level[n] = 5; S.size[n] = 1;
  for (let k = 0; k < 52; k++) stepSize(w, tables);
  near(S.size[n], 1 + 52 * 7 * 0.0028, 1e-9);                                   // about one level a year
  near(workplaceLevel(w, n), S.size[n]);
  near(conditionsMult(w, n), 1 - 0.2 * S.size[n]);
  near(minWageMult(w, n), 0.1 * S.size[n]);
  S.size[n] = 5; assert.equal(conditionsMult(w, n), 0);                          // level 5: no dangerous working conditions left
  setLaw(w, n, 1); assert.equal(minWageMult(w, n), 0);                           // Regulatory Bodies: no wage term (V3 has no institution_modifier)
});

test('each level costs Bureaucracy and shows in what the nation uses', () => {
  const w = mk(), n = nation(w); setLaw(w, n, 1);
  const S = workplaceState(w, tables); S.level[n] = 1;
  const used1 = bureauOf(w, tables, n).used;
  S.level[n] = 3;
  near(bureauOf(w, tables, n).used - used1, 2 * costPerLevel(w, tables, n), 1e-9);
  near(costPerLevel(w, tables, n), levelCost(w, tables, n, 'workplace'));
  const v = workplaceView(w, tables, n);
  near(v.costNow, 3 * v.costLevel); near(v.costNext, 4 * v.costLevel);
});

test('the wage floor takes Workers\' Protections 0.1 x the institution level', () => {
  const w = mk(), n = nation(w), s = w.states.nation.indexOf(n); setLaw(w, n, 2);
  w.politics.law[n * NLG + L.POOR_RELIEF] = 0;                                   // no welfare term
  const S = workplaceState(w, tables); S.level[n] = 3; S.size[n] = 3;
  const basic = w.households.basicCost?.[s] ?? 0;
  assert.ok(basic > 0, 'a basic basket at start');
  near(HOOKS.lawWageFloor(w, s), basic * (1 + 0.1 * 3), 1e-9);
  S.size[n] = 5; near(HOOKS.lawWageFloor(w, s), basic * 1.5, 1e-9);
  setLaw(w, n, 1); assert.equal(HOOKS.lawWageFloor(w, s), 0);                   // Regulatory Bodies: no floor
});

test('Dangerous Working Conditions: V3 rates by building group; the institution cuts them 20% a level', () => {
  assert.equal(conditionsOf('coalmine', 'hands'), 0.1); assert.equal(conditionsOf('coalmine', 'mechanics'), 0.02);
  assert.equal(conditionsOf('garment', 'operatives'), 0.02); assert.equal(conditionsOf('garment', 'mechanics'), 0);
  assert.equal(conditionsOf('cottonp', 'hands'), 0.05); assert.equal(conditionsOf('farm', 'hands'), 0);
  assert.equal(conditionsOf('railway', 'hands'), 0.1); assert.equal(conditionsOf('powerstation', 'hands'), 0);
  const w = mk(), M = meta(tables);
  const nat = w.states.nation, base = (() => { for (const n of new Set(nat)) setLaw(w, n, 0); workplaceState(w, tables); return workMortality(w, tables, M); })();
  assert.ok(base.some((x) => x > 0), 'some workers face dangerous working conditions at start');
  for (const n of new Set(nat)) setLaw(w, n, 2);
  const S = workplaceState(w, tables); for (let n = 0; n < S.size.length; n++) { S.level[n] = 5; S.size[n] = 5; }
  const safe = workMortality(w, tables, M);
  for (let i = 0; i < base.length; i++) assert.ok(safe[i] <= base[i] + 1e-12);
  assert.ok(safe.reduce((a, b) => a + b, 0) < base.reduce((a, b) => a + b, 0));
});

test('the AI raises the institution V3 scores highest: score 10 / (1 + 0.25 x levels after the first), within Bureaucracy room', () => {
  const sim = createSim({ tables, tablesHash: hash, seed: '1', startYear: 1836 }), w = sim.world;
  let n = -1;
  for (let k = 0; k < w.dims.nNations; k++) if (owns(w, k) && eduStep(w, k) >= 1) { n = k; break; }
  assert.ok(n >= 0);
  setLaw(w, n, 2);
  const Sc = schoolState(w, tables), Sw = workplaceState(w, tables);
  Sc.level[n] = 3; Sw.level[n] = 1;                                              // schools 10 / 1.5, workplace 10 / 1
  const sent = [], ctx = { world: w, tables, handlers: { ...COMMAND_HANDLERS }, scratch: {}, reason() {}, alert() {}, issue: (c) => sent.push(c) };
  const all = INSTITUTIONS.splice(0), only = all.filter((i) => i.id === 'schools' || i.id === 'workplace');   // just these two in the registry
  INSTITUTIONS.push(...only);
  try {
  w.progress.svc.adminCap[n] = 1e4;                                              // plenty of Bureaucracy
  assert.ok(institutionStep(ctx, n, +1));
  assert.equal(sent.at(-1).kind, 'set_workplace_safety'); assert.deepEqual(sent.at(-1).args, { level: 2 });
  Sw.level[n] = 3; Sc.level[n] = 2;                                              // workplace 10 / 1.5, schools 10 / 1.25
  assert.ok(institutionStep(ctx, n, +1)); assert.equal(sent.at(-1).kind, 'set_schools');
  // Bureaucracy short: the most invested one is cut
  w.progress.svc.adminCap[n] = 0; for (const inst of [Sc, Sw]) inst.level[n] = 5; Sw.level[n] = 4; Sc.level[n] = 2;
  if (bureauOf(w, tables, n).used > bureauOf(w, tables, n).produced) {
    assert.ok(institutionStep(ctx, n, -1)); assert.equal(sent.at(-1).kind, 'set_workplace_safety'); assert.deepEqual(sent.at(-1).args, { level: 3 });
  }
  // no room for one more level: nothing raised
  sent.length = 0; assert.equal(institutionStep(ctx, n, +1), false); assert.equal(sent.length, 0);
  } finally { INSTITUTIONS.splice(0, INSTITUTIONS.length, ...all); }
});
