// Labor Rights gates plantation methods (Victoria 3 worker_exploitation_<crop>, its disallowing_laws; design/laws-interest-groups.md):
// under No Workers' Rights the owners take Worker exploitation where it earns more; Regulatory Bodies or Workers' Protections
// switch every plantation off it at once and lock it (the building page names the law); repeal lets the owners take it again.
// The workers of an exploiting plantation die faster (pop/vital.js workMortality).
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadTables } from '../data/load.js';
import { createSim } from '../core/tick.js';
import { dateOf } from '../core/state.js';
import { mixLock } from '../core/research/gates.js';
import { partsOf, idOf } from '../core/pm.js';
import { lawMethods } from '../core/research/automethods.js';
import { enact } from '../core/politics/laws.js';
import { NLG, L, DEFAULT_STEP } from '../core/politics/consts.js';
import { workMortality } from '../core/pop/vital.js';
import { meta } from '../core/pop/state.js';

const SRC = [new URL('../data/tables/', import.meta.url), new URL('../data/aurelith/', import.meta.url)];
const { tables } = await loadTables(SRC);
const PLANT = ['cottonp', 'sugarp', 'tobaccop', 'teap', 'coffeep', 'rubberp'];
const XID = (type) => `${type}.secondary.worker_exploitation`;
const GRP = (type) => tables.methodsteps.rows.find((x) => x.id === XID(type)).group;   // V3's group of the option: exploitation, or working_conditions for tobacco
const NONE = (type) => `${type}.${GRP(type)}.none`;
const uses = (bd) => bd.method.includes('worker_exploitation');

function ctxOf(sim, week = 0) {
  const reasons = [], alerts = [], rejects = [];
  return { tables: sim.tables, world: sim.world, rng: sim.rng, date: dateOf(week), scratch: {}, reasons, alerts, rejects,
    reason(r) { reasons.push(r); }, alert(a) { alerts.push(a); }, reject(r) { rejects.push(r); } };
}

test('Labor Rights has three steps (Customary hours gone); the start is No Workers\' Rights', () => {
  const rows = tables.laws.rows.filter((r) => r.group === 'working_hours').sort((a, b) => a.order - b.order);
  assert.deepEqual(rows.map((r) => r.name), ["No Workers' Rights", 'Regulatory Bodies', "Workers' Protections"]);
  assert.equal(DEFAULT_STEP[L.WORKING_HOURS], 0);
  for (const t of PLANT) {
    const r = tables.methodsteps.rows.find((x) => x.id === XID(t));
    assert.ok(r, `${t} has Worker exploitation`);
    assert.deepEqual(r.forbiddenBy, ['working_hours.factory_acts', 'working_hours.wage_boards']);
    assert.ok(r.delta.outputs[0].qty > 0 && r.start, `${t}: more output, no tech`);
  }
  assert.ok(!tables.methodsteps.rows.some((x) => x.id === 'silkp.secondary.worker_exploitation'), 'silk has none (V3)');
});

test('owners take it under No Workers\' Rights; Regulatory Bodies forces it off and locks it; repeal reopens it', () => {
  const sim = createSim({ tables, seed: 'lr', startYear: 1836 }), w = sim.world, ctx = ctxOf(sim);
  assert.ok(w.politics, 'politics on');
  const plants = w.buildings.map((bd, b) => ({ bd, b })).filter(({ bd }) => PLANT.includes(bd.type) && !bd.closed && !bd.plot);
  assert.ok(plants.length, 'the start has plantations');
  const n = w.states.nation[plants[0].bd.state];
  const mine = plants.filter(({ bd }) => w.states.nation[bd.state] === n);
  assert.equal(w.politics.law[n * NLG + L.WORKING_HOURS], 0);
  for (const { bd } of mine) bd.playerMethod = false;
  // a settled start's owners may have taken it during the run: start them without it, so this pass is the owners' choice
  for (const { bd } of mine) if (uses(bd)) bd.method = idOf(tables, { ...partsOf(tables, bd.method), [GRP(bd.type)]: NONE(bd.type) });
  lawMethods(ctx, n);
  const taken = mine.filter(({ bd }) => uses(bd));
  assert.ok(taken.length, 'owners take Worker exploitation where it earns more');
  assert.ok(ctx.reasons.some((r) => r.because?.[0]?.factor === 'law_allows'), 'the reason names the law');

  enact(ctx, n, L.WORKING_HOURS, 1, 'set');
  assert.equal(mine.filter(({ bd }) => uses(bd)).length, 0, 'Regulatory Bodies switches every plantation off it at once');
  assert.ok(ctx.alerts.some((a) => a.kind === 'methods-law'), 'the player is told');
  const { bd } = taken[0];
  const x = idOf(tables, { ...partsOf(tables, bd.method), [GRP(bd.type)]: XID(bd.type) });
  const lock = mixLock(w, tables, n, x, bd.state);
  assert.equal(lock?.code, 'law');
  assert.equal(lock.text, 'forbidden by Regulatory Bodies');

  enact(ctx, n, L.WORKING_HOURS, 0, 'set');
  assert.equal(mixLock(w, tables, n, x, bd.state), null, 'repeal reopens it');
  assert.ok(mine.some(({ bd: d }) => uses(d)), 'and the owners take it again');
});

test('exploiting plantation workers die faster (V3 building mortality), others not', () => {
  const sim = createSim({ tables, seed: 'lr2', startYear: 1836 }), w = sim.world;
  const M = meta(tables);
  const sugar = w.buildings.find((bd) => bd.type === 'sugarp' && !bd.closed && Array.isArray(bd.emp) && bd.emp.some((e) => e > 0));
  assert.ok(sugar, 'a staffed sugar plantation');
  const g = sugar.state * M.nP + M.ids.indexOf('hands');
  sugar.method = idOf(tables, { ...partsOf(tables, sugar.method), [GRP('sugarp')]: NONE('sugarp') });
  const before = workMortality(w, tables, M)[g];
  sugar.method = idOf(tables, { ...partsOf(tables, sugar.method), [GRP('sugarp')]: XID('sugarp') });
  const after = workMortality(w, tables, M)[g];
  assert.ok(after > before, `hands' death factor rises (${before} -> ${after})`);
  assert.ok(after - before <= 0.25 + 1e-12, 'at most V3 sugar\'s 0.25, for a group all employed there');
});
