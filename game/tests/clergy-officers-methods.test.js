// Clergymen and Officers (V3 pop types), and Government offices / University on Victoria 3's own production methods
// (building_government_administration, building_university; design/pops-wages-needs.md, production-methods-tech.md):
// professions and wage ladder, the default staff mix, V3's unlocking_laws / disallowing_laws as `forbiddenBy`, and the law
// move to the first option no law forbids (core/research/automethods.js lawMethods).
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadTables } from '../data/load.js';
import { createSim } from '../core/tick.js';
import { dateOf } from '../core/state.js';
import { partsOf, idOf } from '../core/pm.js';
import { recipeOf } from '../core/production.js';
import { enact } from '../core/politics/laws.js';
import { L, V3TYPE, V3STRATA } from '../core/politics/consts.js';

const SRC = [new URL('../data/tables/', import.meta.url), new URL('../data/aurelith/', import.meta.url)];
const { tables } = await loadTables(SRC);
const prof = (id) => tables.professions.rows.find((r) => r.id === id);
const steps = (id) => tables.methodsteps.rows.find((r) => r.id === id);
const GOV = 'government_offices', PRO = `${GOV}.government_administration_bureaucrat_professionalism`, REL = `${GOV}.government_administration_religious_administration`;
const ACA = 'university.university_academia';

test('Clergymen and Officers are professions with V3 wage weights (x our Laborers) and strata', () => {
  const hands = prof('hands').wageMultiplier;
  assert.ok(prof('clergymen') && prof('officers'));
  assert.equal(prof('clergymen').name, 'Clergymen');
  assert.equal(prof('officers').name, 'Officers');
  // V3 pop_types: wage_weight clergymen 3, officers 5 (bureaucrats 4: 4.6 = 4 x 1.15)
  assert.ok(Math.abs(prof('clergymen').wageMultiplier / prof('bureaucrats').wageMultiplier - 3 / 4) < 1e-9);
  assert.ok(Math.abs(prof('officers').wageMultiplier / prof('bureaucrats').wageMultiplier - 5 / 4) < 1e-9);
  assert.ok(prof('officers').wageMultiplier > hands * 4);
  assert.equal(V3TYPE.clergymen, 'clergymen');
  assert.equal(V3TYPE.officers, 'officers');
  assert.equal(V3STRATA.clergymen, 'middle');
  assert.equal(V3STRATA.officers, 'middle'); // pop_typically_counts_as_middle_strata
  assert.equal(prof('clergymen').education, 'literate');
  assert.equal(prof('officers').education, 'literate');
});

test('default staff per level: offices clergymen 0.25 + bureaucrats 0.75 + clerks 0.5; university clergymen, academics, clerks, laborers 0.25 each', () => {
  const per = (type) => {
    const sim = createSim({ tables, seed: 'co', startYear: 1836 });
    const bd = sim.world.buildings.find((b) => b.type === type && !b.closed);
    assert.ok(bd, `a start ${type}`);
    const out = {};
    for (const x of recipeOf(tables, bd).staff) out[tables.professions.rows[x.prof].id] = (out[tables.professions.rows[x.prof].id] ?? 0) + x.perCap;
    return { out, bd };
  };
  const g = per(GOV).out;
  assert.deepEqual(Object.fromEntries(Object.entries(g).map(([k, v]) => [k, +v.toFixed(6)])), { bookkeepers: 0.5, bureaucrats: 0.75, clergymen: 0.25 });
  const u = per('university').out;
  assert.deepEqual(Object.fromEntries(Object.entries(u).map(([k, v]) => [k, +v.toFixed(6)])), { hands: 0.25, bookkeepers: 0.25, professionals: 0.25, clergymen: 0.25 });
});

test('forbiddenBy rows (V3 unlocking_laws / disallowing_laws as our law ids)', () => {
  const B = (s) => `bureaucracy.${s}`, C = (s) => `church_and_state.${s}`;
  const want = {
    [`${PRO}.professional_bureaucrats`]: [B('hereditary_bureaucrats'), B('military_bureaucrats')],
    [`${PRO}.hereditary_bureaucrats`]: [B('military_bureaucrats'), B('appointed_bureaucrats'), B('elected_bureaucrats')],
    [`${PRO}.military_bureaucrats`]: [B('hereditary_bureaucrats'), B('appointed_bureaucrats'), B('elected_bureaucrats')],
    [`${REL}.administrative_clergy`]: [C('total_separation'), C('state_atheism')],
    [`${REL}.secular_administration`]: [C('state_religion')],
    [`${ACA}.clerical_educators`]: [C('total_separation'), C('state_atheism')],
    [`${ACA}.secular_academia`]: [C('state_religion')],
  };
  for (const [id, f] of Object.entries(want)) {
    const r = steps(id);
    assert.ok(r, id);
    assert.deepEqual([...r.forbiddenBy].sort(), [...f].sort(), id);
  }
  assert.equal(steps(`${PRO}.professional_bureaucrats`).step, 0, 'the professional civil service is the default');
  assert.equal(steps(`${REL}.administrative_clergy`).step, 0);
  assert.equal(steps(`${ACA}.clerical_educators`).step, 0);
  // the exploitation rows keep both Working hours steps
  assert.deepEqual(steps('cottonp.secondary.worker_exploitation')?.forbiddenBy, ['working_hours.factory_acts', 'working_hours.wage_boards']);
  // no staff of a public building asks for an output: bureaucracy, tax capacity and innovation are not goods
  assert.ok(tables.methods.rows.filter((r) => r.building === GOV || r.building === 'university').every((r) => !r.outputs.length));
});

test('lawMethods moves a forbidden step to the first step no law forbids, step 0 included', () => {
  // fake law gates on the real Working hours steps (the bureaucracy law group is made separately): step 1 forbids the first two options
  // of the professionalism group, so the third is the first valid one; step 2 forbids only the first.
  const gate = { [`${PRO}.professional_bureaucrats`]: ['working_hours.factory_acts', 'working_hours.wage_boards'],
    [`${PRO}.hereditary_bureaucrats`]: ['working_hours.factory_acts'], [`${PRO}.military_bureaucrats`]: [] };
  const fake = { ...tables, methodsteps: { ...tables.methodsteps, rows: tables.methodsteps.rows.map((r) => (r.id in gate ? { ...r, forbiddenBy: gate[r.id] } : r)) } };
  const sim = createSim({ tables: fake, seed: 'co2', startYear: 1836 }), w = sim.world;
  const reasons = [], alerts = [];
  const ctx = { tables: fake, world: w, rng: sim.rng, date: dateOf(0), scratch: {}, reason: (r) => reasons.push(r), alert: (a) => alerts.push(a), reject() {} };
  const bd = w.buildings.find((b) => b.type === GOV && !b.closed);
  const n = w.states.nation[bd.state], G = PRO.replace(`${GOV}.`, '');
  const inUse = () => partsOf(fake, bd.method)[G];
  const reset = () => { enact(ctx, n, L.WORKING_HOURS, 0, 'set'); bd.method = `${GOV}.simple_organization`; };
  reset();
  assert.equal(inUse(), `${PRO}.professional_bureaucrats`, 'the default is step 0');
  enact(ctx, n, L.WORKING_HOURS, 1, 'set');                    // Regulatory Bodies forbids steps 0 and 1 -> the third
  assert.equal(inUse(), `${PRO}.military_bureaucrats`);
  assert.ok(alerts.some((a) => a.kind === 'methods-law'));
  reset();
  enact(ctx, n, L.WORKING_HOURS, 2, 'set');                    // Workers' Protections forbids only step 0 -> step 1, not step 0 again
  assert.equal(inUse(), `${PRO}.hereditary_bureaucrats`);
  assert.ok(reasons.some((r) => r.because?.[0]?.factor === 'law_forbids'));
});

test('a method building with no output (Government offices on Filing cabinets) uses its paper and refreshes inFill / inFactor every week', async () => {
  const { runWeek } = await import('../core/tick.js');
  const { inFactorOf } = await import('../core/progress/public.js');
  const sim = createSim({ tables, seed: 'co3', startYear: 1836 }), w = sim.world;
  const bd = w.buildings.find((b) => b.type === GOV && !b.closed);
  const gi = tables.goods.index.get('paper'), at = bd.state * w.dims.nGoods + gi;
  bd.method = `${GOV}.filing_cabinets`;
  assert.ok(recipeOf(tables, bd).inputs.length === 1 && !recipeOf(tables, bd).outputs.length, 'paper in, nothing out');
  const used0 = w.flows.used[at];
  for (let i = 0; i < 3; i++) runWeek(sim, {});
  assert.equal(bd.inFill.length, 1, 'inFill is refreshed for the paper slot');
  assert.ok(Number.isFinite(bd.inFactor) && bd.inFactor >= 0.5 && bd.inFactor <= 1, 'inFactor carries V3 floor 0.5');
  assert.ok(bd.acct.inputs > 0, 'the paper is bought and booked as inputs');
  const factor = inFactorOf(bd);
  assert.ok(factor >= 0.5 && factor <= 1);
  assert.ok(w.flows.used[at] >= used0, 'paper is used');
});

test('an office with no paper in stock has inFill under 1 and V3\'s floor 0.5 + 0.5 x the share', async () => {
  const { inputFactor } = await import('../core/production.js');
  const { inFactorOf } = await import('../core/progress/public.js');
  const sim = createSim({ tables, seed: 'co4', startYear: 1836 }), w = sim.world;
  const bd = w.buildings.find((x) => x.type === GOV && !x.closed);
  bd.method = `${GOV}.filing_cabinets`; bd.inStock = {}; bd.inFill = [];
  const f = inputFactor(w, tables, bd, recipeOf(tables, bd));
  assert.equal(bd.inFill[0], 0);
  assert.equal(f.factor, 0.5);
  assert.equal(inFactorOf(bd), 0.5);
});
