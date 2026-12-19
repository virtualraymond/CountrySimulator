// The Health System law group and institution (core/progress/health.js; Victoria 3 laws/01_health_system.txt and
// institution_health_system): levels 1..cap under any health law, size moving toward the level, a Bureaucracy cost per level
// (Charitable -20%, Private -40%), V3's institution modifiers scaled by the level, and no hospitals or sanitation works.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadTables } from '../data/load.js';
import { createSim, runWeek } from '../core/tick.js';
import { COMMANDS } from '../core/commands/index.js';
import { HEALTH, healthState, healthStep, healthLevel, effectsOf, stepSize, capLines, mortMult, cloutAdd, healthView } from '../core/progress/health.js';
import { levelCost, nationPeople, bureauOf } from '../core/politics/bureaucracy.js';
import { NLG, L, DV, PB, LG_IDS, MIRROR } from '../core/politics/consts.js';
import { lawInfo } from '../core/politics/laws.js';
import { buildingOpen } from '../core/research/gates.js';
import { makeBuilding } from '../core/state.js';
import { initFirm } from '../core/finance/firms.js';
import { solOf } from '../core/people.js';
import { remapLaws19Dec } from '../saves/migrations.js';

const G = (p) => new URL(`../${p}`, import.meta.url);
const { tables, hash } = await loadTables([G('data/tables/'), G('data/aurelith/')]);
const mk = () => createSim({ tables, tablesHash: hash, seed: '1', startYear: 1836 });
const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps * Math.max(1, Math.abs(b)), `${a} vs ${b}`);
const nid = (n) => tables.nations.rows[n].id;
const cmdCtx = (w) => { const alerts = []; return { world: w, tables, alerts, alert: (a) => alerts.push(a), reason() {} }; };
const owner = (w) => { for (let n = 0; n < w.dims.nNations; n++) if (w.states.nation.includes(n)) return n; throw new Error('none'); };
/** enact(w, n, step): the law in force (politics.law and the nations mirror), as an enactment leaves it. */
const enact = (w, n, step) => { w.politics.law[n * NLG + L.HEALTH_SYSTEM] = step; w.nations.healthSystem[n] = step; };
/** know(w, n, ids): nation n knows these techs (research state). */
const know = (w, n, ids) => { for (const id of ids) { const t = tables.techs.index.get(id); w.nations.tech[n * tables.techs.rows.length + t] = 1; } };

test('the law group is Victoria 3\'s: four steps, techs, stances from V3 ideologies; every nation starts with none', () => {
  assert.equal(LG_IDS[L.HEALTH_SYSTEM], 'health_system'); assert.equal(MIRROR[L.HEALTH_SYSTEM], 'healthSystem'); assert.equal(NLG, LG_IDS.length);
  const info = lawInfo(tables), rows = info.rowOf[L.HEALTH_SYSTEM].map((i) => tables.laws.rows[i]);
  assert.deepEqual(rows.map((r) => r.id), ['health_system.none', 'health_system.charitable', 'health_system.private_insurance', 'health_system.public_insurance']);
  assert.deepEqual(rows.map((r) => r.needs), [[], ['S-HE2'], ['S-HE6'], ['S-HE6']]);   // medical_degrees, pharmaceuticals
  assert.equal(rows[2].stances.millmasters, 2);                                       // individualist: private strongly approve
  assert.equal(rows[1].stances.devout, 1);                                            // pious: charitable approve
  assert.equal(rows[3].stances.leagues, 1);                                           // proletarian: public approve
  const { world: w } = mk();
  for (let n = 0; n < w.dims.nNations; n++) { assert.equal(healthStep(w, n), 0); assert.equal(healthState(w, tables).level[n], 0); }
});

test('the modifiers at a level are V3\'s (per level; pollution shown, not applied)', () => {
  const c = effectsOf(1, 5), p = effectsOf(2, 5), u = effectsOf(3, 5), z = effectsOf(0, 0);
  near(c.mort, -0.15); near(c.food, 0.1); assert.deepEqual(c.clout, { group: DV, value: 0.5 }); near(c.solAll, 0); near(c.solUpper, 0);
  near(p.mortWealth, -0.01); near(p.solUpper, 2.5); near(p.mort, 0); assert.deepEqual(p.clout, { group: PB, value: 0.5 });
  near(u.mort, -0.25); near(u.solAll, 2.5); assert.equal(u.clout, null); near(u.pollution, -0.75);
  assert.equal(z.clout, null); near(z.mort, 0);
  assert.deepEqual(HEALTH.COST, [0, -0.2, -0.4, 0]);
});

test('levels: 0 under none; 1..cap under a health law, the cap = techs known (V3 max_investment_add), set_health checks it', () => {
  const { world: w } = mk(), n = owner(w), ctx = cmdCtx(w), cmd = (level) => ({ kind: 'set_health', nation: nid(n), args: { level } });
  COMMANDS.set_health(ctx, cmd(1));
  assert.equal(ctx.alerts.at(-1).code, 'range');
  enact(w, n, 1);
  const known = HEALTH.CAP_TECHS.filter(([id]) => tables.techs.index.has(id) && capLines(w, tables, n).lines.some((l) => l.id === id)).length;
  assert.equal(capLines(w, tables, n).max, Math.max(1, Math.min(5, known)));
  know(w, n, ['S-HE2', 'S-HE4', 'S-HE6']);
  assert.equal(capLines(w, tables, n).max, Math.max(3, Math.min(5, known)));
  const S = healthState(w, tables);
  assert.equal(S.level[n], 1, 'a health law lifts level 0 to 1');
  COMMANDS.set_health(ctx, cmd(3)); assert.equal(S.level[n], 3);
  const before = ctx.alerts.length;
  COMMANDS.set_health(ctx, cmd(capLines(w, tables, n).max + 1)); COMMANDS.set_health(ctx, cmd(2.5));
  assert.equal(ctx.alerts.length, before + 2);
  enact(w, n, 0); healthState(w, tables);
  assert.equal(S.level[n], 0); assert.equal(S.size[n], 0); assert.equal(healthLevel(w, n), 0);
});

test('size moves toward the level about one level a year, and the modifiers follow the size', () => {
  const { world: w } = mk(), n = owner(w);
  enact(w, n, 3); know(w, n, HEALTH.CAP_TECHS.map(([id]) => id));
  const S = healthState(w, tables);
  S.level[n] = 5; S.size[n] = 1;
  for (let wk = 0; wk < 52; wk++) stepSize(w, tables);
  near(S.size[n], 1 + 52 * 0.0028 * 7);
  near(w.health.mort[n], -0.05 * S.size[n]);
  near(mortMult(w, n, 20), -0.05 * S.size[n]);
  const nP = w.households.heads.length / w.dims.nStates, s = w.states.nation.indexOf(n);
  near(w.health.solAdd[s * nP], 0.5 * S.size[n]);
});

test('a level costs Bureaucracy: max(10, people / 100,000) x (1 + law cost mult), counted in used Bureaucracy', () => {
  const { world: w } = mk(), n = owner(w);
  know(w, n, ['S-HE2', 'S-HE4', 'S-HE6']);
  const base = Math.max(10, nationPeople(w, tables, n) / 100000);
  for (const [step, m] of [[1, -0.2], [2, -0.4], [3, 0]]) {
    enact(w, n, step); healthState(w, tables).level[n] = 2;
    near(levelCost(w, tables, n, 'health'), base * (1 + m));
    const line = bureauOf(w, tables, n).usedLines.find((l) => l.factor === 'health');
    near(line.value, 2 * base * (1 + m));
    near(healthView(w, tables, n).costNow, 2 * base * (1 + m));
  }
});

test('deaths, food security, standard of living and clout read the institution', () => {
  const { world: w } = mk(), n = owner(w), nP = w.households.heads.length / w.dims.nStates, s = w.states.nation.indexOf(n);
  know(w, n, HEALTH.CAP_TECHS.map(([id]) => id));
  enact(w, n, 2); const S = healthState(w, tables); S.level[n] = 5; S.size[n] = 5; stepSize(w, tables);
  near(mortMult(w, n, 20), -0.002 * 5 * 20);                                 // state_mortality_wealth_mult x wealth
  assert.deepEqual(cloutAdd(w, n), { group: PB, value: 0.5 });
  const ids = tables.professions.rows.map((r) => r.id), up = ids.indexOf('proprietors'), lo = ids.indexOf('hands');
  near(w.health.solAdd[s * nP + up], 2.5); near(w.health.solAdd[s * nP + lo], 0);
  const g = s * nP + up, base = (() => { const k = w.health.solAdd[g]; w.health.solAdd[g] = 0; const v = solOf(w, g); w.health.solAdd[g] = k; return v; })();
  assert.ok(solOf(w, g) > base || base >= 99, 'upper strata standard of living rises');
  enact(w, n, 1); stepSize(w, tables);
  near(w.health.food[n], 0.02 * 5); near(w.health.mort[n], -0.03 * 5);
});

test('no hospitals or sanitation works: never open, and an old one closes and lets its staff go', () => {
  const sim = mk(), { world: w } = sim, n = owner(w), s = w.states.nation.indexOf(n);
  for (const type of ['hospital', 'sanitation_works']) {
    know(w, n, tables.techs.rows.map((t) => t.id));
    assert.equal(buildingOpen(w, tables, n, type), false, type);
    const b = w.buildings.length;
    w.buildings.push(makeBuilding(tables, { id: `x:${type}`, type, state: s, capacity: 2 }));
    initFirm(w, tables, b);
  }
  runWeek(sim, {}); runWeek(sim, {});
  for (const bd of w.buildings.filter((x) => x.type === 'hospital' || x.type === 'sanitation_works')) {
    assert.equal(bd.closed, true);
    assert.equal((bd.emp ?? []).reduce((t, x) => t + x, 0), 0, 'staff released');
  }
});

test('an old save (16 law groups) is restrided: its laws keep their place, Health System starts at none', () => {
  const { world: w } = mk(), nN = w.dims.nNations, P = w.politics, old = 16;
  const law = new Uint8Array(nN * old), since = new Int32Array(nN * old), win = new Int32Array(nN * old);
  for (let n = 0; n < nN; n++) for (let lg = 0; lg < old; lg++) { law[n * old + lg] = P.law[n * NLG + lg]; since[n * old + lg] = 7 + lg; }
  const keep = P.law.slice();
  P.law = law; P.since = since; P.window = win; P.lawLayout = 3;
  remapLaws19Dec(w);
  assert.equal(P.lawLayout, 6); assert.equal(P.law.length, nN * NLG);
  for (let n = 0; n < nN; n++) {
    for (let lg = 0; lg < old; lg++) { assert.equal(P.law[n * NLG + lg], keep[n * NLG + lg]); assert.equal(P.since[n * NLG + lg], 7 + lg); }
    assert.equal(P.law[n * NLG + L.HEALTH_SYSTEM], 0);
  }
});
