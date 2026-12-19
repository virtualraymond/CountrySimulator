// The Bureaucracy and Church and State law groups (Victoria 3 laws/00_bureaucracy.txt, 00_church_and_state.txt): 21 groups, the
// start steps, the restride of an old save, stances from V3 ideologies, the staff gating of Government offices and Universities
// through method steps' forbiddenBy, and the political strength and authority adds.
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadTables } from '../data/load.js';
import { createSim } from '../core/tick.js';
import { dateOf } from '../core/state.js';
import { partsOf } from '../core/pm.js';
import { enact } from '../core/politics/laws.js';
import { lawInfo } from '../core/politics/laws.js';
import { lawForbidding } from '../core/research/gates.js';
import { authorityOf } from '../core/politics/authority.js';
import { NLG, L, LG_IDS, MIRROR, DEFAULT_STEP, GOV_LAW } from '../core/politics/consts.js';
import { remapLaws19Dec } from '../saves/migrations.js';
import { lawEffects } from '../ui/kit/laweffects.js';

const SRC = [new URL('../data/tables/', import.meta.url), new URL('../data/aurelith/', import.meta.url)];
const { tables } = await loadTables(SRC);
const step = (id) => tables.methodsteps.rows.find((r) => r.id === id);
const GOV = 'government_offices', PRO = `${GOV}.government_administration_bureaucrat_professionalism`, REL = `${GOV}.government_administration_religious_administration`;
const ACA = 'university.university_academia';
const BU = ['hereditary_bureaucrats', 'military_bureaucrats', 'appointed_bureaucrats', 'elected_bureaucrats'];
const CS = ['state_religion', 'freedom_of_conscience', 'total_separation', 'state_atheism'];

// Keep the historical test ID. The current totals include security laws and technologies.
test('two groups after Health System: 19 groups, steps in V3 order, start Appointed and Freedom of Conscience', () => {
  assert.equal(NLG, 21); assert.equal(NLG, LG_IDS.length);
  assert.equal(LG_IDS[17], 'bureaucracy'); assert.equal(LG_IDS[18], 'church_and_state');
  assert.equal(L.BUREAUCRACY, 17); assert.equal(L.CHURCH_AND_STATE, 18);
  assert.equal(MIRROR[17], 'bureaucracy'); assert.equal(MIRROR[18], 'churchState');
  const info = lawInfo(tables);
  assert.deepEqual(info.rowOf[L.BUREAUCRACY].map((i) => tables.laws.rows[i].id), BU.map((s) => `bureaucracy.${s}`));
  assert.deepEqual(info.rowOf[L.CHURCH_AND_STATE].map((i) => tables.laws.rows[i].id), CS.map((s) => `church_and_state.${s}`));
  assert.equal(DEFAULT_STEP[17], 2); assert.equal(DEFAULT_STEP[18], 1);
  // Exercise the default start separately from the playable nations' State Religion.
  const defaults = { ...tables, nations:{...tables.nations, rows:tables.nations.rows.map(r=>({...r,laws:{...r.laws,church_and_state:'church_and_state.freedom_of_conscience'}}))} };
  const old = createSim({ tables:defaults, seed:'gl1', startYear:1836 }).world;
  assert.ok(old.nations.churchState.every(s=>s===1));
  const { world: w } = createSim({ tables, seed: 'gl1', startYear: 1836 });
  for (let n = 0; n < w.dims.nNations; n++) {
    const church = tables.nations.rows[n].playable ? 0 : DEFAULT_STEP[L.CHURCH_AND_STATE];
    assert.equal(w.politics.law[n * NLG + 17], 2); assert.equal(w.politics.law[n * NLG + 18], church);
    assert.equal(w.nations.bureaucracy[n], 2); assert.equal(w.nations.churchState[n], church);
  }
});

test('stances come from V3 ideologies and are present on every new step', () => {
  const rows = tables.laws.rows.filter((r) => r.group === 'bureaucracy' || r.group === 'church_and_state');
  assert.equal(rows.length, 8);
  for (const r of rows) assert.equal(Object.keys(r.stances).length, 8, r.id);
  const by = (id) => tables.laws.rows.find((r) => r.id === id).stances;
  assert.equal(by('church_and_state.state_religion').devout, 2);
  assert.equal(by('church_and_state.state_atheism').devout, -2);
  assert.equal(by('bureaucracy.military_bureaucrats').armed_forces, 1);
  assert.deepEqual(rows.find((r) => r.id === 'church_and_state.total_separation').needs, ['S-PT1']);   // empiricism
});

test('an old save (17 groups, layout 4) is restrided: laws keep their place, the new groups start Appointed / Freedom of Conscience', () => {
  const { world: w } = createSim({ tables, seed: 'gl2', startYear: 1836 }), nN = w.dims.nNations, P = w.politics, old = 17;
  const law = new Uint8Array(nN * old), since = new Int32Array(nN * old), win = new Int32Array(nN * old);
  for (let n = 0; n < nN; n++) for (let lg = 0; lg < old; lg++) { law[n * old + lg] = P.law[n * NLG + lg]; since[n * old + lg] = 3 + lg; }
  const keep = P.law.slice();
  P.law = law; P.since = since; P.window = win; P.lawLayout = 4;
  assert.deepEqual(remapLaws19Dec(w), ['politics.law']);
  assert.equal(P.lawLayout, 6); assert.equal(P.law.length, nN * NLG); assert.equal(P.since.length, nN * NLG);
  for (let n = 0; n < nN; n++) {
    for (let lg = 0; lg < old; lg++) { assert.equal(P.law[n * NLG + lg], keep[n * NLG + lg]); assert.equal(P.since[n * NLG + lg], 3 + lg); }
    assert.equal(P.law[n * NLG + 17], 2); assert.equal(P.law[n * NLG + 18], 1); assert.equal(P.since[n * NLG + 17], 0);
  }
  assert.deepEqual(remapLaws19Dec(w), [], 'run twice: nothing more to do');
});

test('Church and State gates the religious and secular steps of Government offices and Universities (forbiddenBy ids resolve)', () => {
  const { world: w } = createSim({ tables, seed: 'gl3', startYear: 1836 });
  const n = 0, set = (lg, s) => { w.politics.law[n * NLG + lg] = s; };
  const sec = step(`${REL}.secular_administration`), clr = step(`${REL}.administrative_clergy`);
  const sac = step(`${ACA}.secular_academia`), cla = step(`${ACA}.clerical_educators`);
  set(L.CHURCH_AND_STATE, 0);                                            // State Religion
  assert.equal(lawForbidding(w, tables, n, sec), 'State Religion'); assert.equal(lawForbidding(w, tables, n, sac), 'State Religion');
  assert.equal(lawForbidding(w, tables, n, clr), null); assert.equal(lawForbidding(w, tables, n, cla), null);
  set(L.CHURCH_AND_STATE, 1);                                            // Freedom of Conscience: either
  for (const r of [sec, sac, clr, cla]) assert.equal(lawForbidding(w, tables, n, r), null);
  for (const [s, name] of [[2, 'Total Separation'], [3, 'State Atheism']]) {
    set(L.CHURCH_AND_STATE, s);                                          // secular only
    assert.equal(lawForbidding(w, tables, n, clr), name); assert.equal(lawForbidding(w, tables, n, cla), name);
    assert.equal(lawForbidding(w, tables, n, sec), null); assert.equal(lawForbidding(w, tables, n, sac), null);
  }
});

test('Bureaucracy moves the professionalism group only when the law forbids its step, to the first step no law forbids', () => {
  const sim = createSim({ tables, seed: 'gl4', startYear: 1836 }), w = sim.world;
  const alerts = [];
  const ctx = { tables, world: w, rng: sim.rng, date: dateOf(0), scratch: {}, reason() {}, alert: (a) => alerts.push(a), reject() {} };
  const bd = w.buildings.find((b) => b.type === GOV && !b.closed);
  const n = w.states.nation[bd.state], G = PRO.replace(`${GOV}.`, '');
  const inUse = () => partsOf(tables, bd.method)[G];
  bd.method = `${GOV}.simple_organization`;
  assert.equal(inUse(), `${PRO}.professional_bureaucrats`, 'the default step, allowed under Appointed Bureaucrats');
  enact(ctx, n, L.BUREAUCRACY, 3, 'set');                                // Elected: still allowed
  assert.equal(inUse(), `${PRO}.professional_bureaucrats`);
  enact(ctx, n, L.BUREAUCRACY, 1, 'set');                                // Military forbids Professional and Hereditary -> Military bureaucrats
  assert.equal(inUse(), `${PRO}.military_bureaucrats`);
  assert.ok(alerts.some((a) => a.kind === 'methods-law'));
  enact(ctx, n, L.BUREAUCRACY, 2, 'set');                                // Appointed forbids Hereditary and Military -> Professional
  assert.equal(inUse(), `${PRO}.professional_bureaucrats`);
  enact(ctx, n, L.BUREAUCRACY, 0, 'set');                                // Hereditary forbids Professional and Military -> Hereditary bureaucrats
  assert.equal(inUse(), `${PRO}.hereditary_bureaucrats`);
});

test('political strength adds, Devout multipliers and authority follow V3; effects name who the offices employ', () => {
  assert.deepEqual(GOV_LAW.POL_ADD.map((a) => a.gentry), [15, 10, 10, 5]);
  assert.deepEqual(GOV_LAW.POL_ADD.map((a) => a.bureaucrats), [5, 5, 10, 10]);
  assert.equal(GOV_LAW.POL_ADD[1].officers, 5);
  assert.deepEqual(GOV_LAW.DEVOUT, [0.3, 0.15, 0, -0.5]);
  const { world: w } = createSim({ tables, seed: 'gl5', startYear: 1836 });
  const cap = (s) => { w.politics.law[18] = s; return authorityOf(w, tables, 0).capacity; };
  const base = cap(2);
  assert.equal(cap(0) - base, 200); assert.equal(cap(1) - base, 100); assert.equal(cap(3) - base, 200);
  const eff = (id) => lawEffects({ id }), staff = (id, k) => eff(id).find((r) => r[0] === k)?.[1];
  assert.match(staff('bureaucracy.hereditary_bureaucrats', 'Government offices staff'), /250 Aristocrats and 250 Bureaucrats/);
  assert.match(staff('bureaucracy.military_bureaucrats', 'Government offices staff'), /250 Officers and 250 Bureaucrats/);
  assert.match(staff('bureaucracy.appointed_bureaucrats', 'Government offices staff'), /^500 Bureaucrats/);
  assert.match(staff('church_and_state.state_religion', 'Universities staff'), /250 Clergymen/);
  assert.match(staff('church_and_state.total_separation', 'Government offices staff'), /Secular/);
  assert.ok(eff('bureaucracy.appointed_bureaucrats').some((r) => r[0] === 'Tax capacity' && r[2] === 'soon'));
});
