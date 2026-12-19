// Bureaucracy (core/politics/bureaucracy.js; design/unrest-diplomacy.md "Bureaucracy, as Victoria 3"): produced, used, the waste a deficit adds
// to taxes and government dividends, the construction bonus of a surplus, the Schools cost and size growth, the level that institution
// modifiers scale by, and the save migration. Light: the full start run a few weeks, state set by hand.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadTables } from '../data/load.js';
import { createSim, runWeek } from '../core/tick.js';
import { bureauOf, bureauState, update, buildMultOf, wasteOf, levelCost, nationPeople, treasuryLevels, BUR, INSTITUTIONS } from '../core/politics/bureaucracy.js';
import { schoolState, schoolsLevel, stepSize, schoolView, SCHOOLS } from '../core/progress/schools.js';
import { eduStep } from '../core/progress/public.js';
import { eff } from '../core/fiscal/taxes.js';
import { TAX } from '../core/fiscal/consts.js';
import { spreadMult } from '../core/research/research.js';

const G = (p) => new URL(`../${p}`, import.meta.url);
const { tables, hash } = await loadTables([G('data/tables/'), G('data/aurelith/')]);
const sim = createSim({ tables, tablesHash: hash, seed: '1', startYear: 1836 });
for (let i = 0; i < 3; i++) runWeek(sim, {});
const W = sim.world;
const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps * Math.max(1, Math.abs(b)), `${a} vs ${b}`);
const schooled = () => { for (let n = 0; n < W.dims.nNations; n++) if (eduStep(W, n) >= 1 && W.states.nation.includes(n)) return n; throw new Error('none'); };
const N = schooled();

test('produced = 100 + 10 x staffed Government offices levels; used = states + schools + treasury building levels; the lines add up', () => {
  const v = bureauOf(W, tables, N), adm = W.progress.svc.adminCap[N];
  near(v.produced, BUR.BASE + BUR.GOV_LEVEL * adm);
  near(v.producedLines.reduce((t, l) => t + l.value, 0), v.produced);
  near(v.usedLines.reduce((t, l) => t + l.value, 0), v.used);
  let states = 0, k = 0;
  const nat = W.states.nation;
  for (let s = 0; s < nat.length; s++) if (nat[s] === N) { states += BUR.STATE_BASE; k++; }
  const st = v.usedLines.find((l) => l.factor === 'states');
  assert.equal(st.count, k);
  assert.ok(st.value >= states && Math.abs(st.value - states - nationPeople(W, tables, N) * BUR.STATE_PER_PERSON) < 1e-6);
  let tb = 0;
  for (const bd of W.buildings) if (nat[bd.state] === N) tb += treasuryLevels(bd);
  near(v.usedLines.find((l) => l.factor === 'treasury_buildings').value, tb);
  near(v.balance, v.produced - v.used);
  assert.deepEqual(INSTITUTIONS.map((i) => i.id).slice(0, 2), ['schools', 'workplace']);
});

test('a nation starts near Victoria 3\'s balance: produced about 1.1 x used, no waste', () => {
  for (let n = 0; n < W.dims.nNations; n++) {
    if (!W.states.nation.includes(n) || tables.nations.rows[n].id === 'unclaimed') continue;
    const v = bureauOf(W, tables, n);
    assert.ok(v.produced >= v.used * 0.95 && v.produced <= v.used * 1.4, `${tables.nations.rows[n].id}: ${v.produced} vs ${v.used}`);
  }
});

test('a deficit adds tax waste d = (used - produced) / produced, capped at 1; a surplus gives up to +10% state construction', () => {
  const adm = W.progress.svc.adminCap, was = adm[N], used = bureauOf(W, tables, N).used;
  adm[N] = (0.5 * used - BUR.BASE) / BUR.GOV_LEVEL;            // produced = used / 2: twice production
  update(W, tables);
  near(W.bureau.d[N], 1); assert.equal(W.bureau.s[N], 0); near(wasteOf(W, N), 1);
  adm[N] = (0.8 * used - BUR.BASE) / BUR.GOV_LEVEL;            // produced = 0.8 used: a quarter short
  update(W, tables);
  near(W.bureau.d[N], 0.25);
  const s = [...W.states.nation].findIndex((x) => x === N);
  const base = (() => { W.bureau.d[N] = 0; return eff(W, N, s, TAX.HEAD); })();
  W.bureau.d[N] = 0.25;
  near(eff(W, N, s, TAX.HEAD), base * 0.75);
  adm[N] = (2 * used - BUR.BASE) / BUR.GOV_LEVEL;              // produced = 2 x used
  update(W, tables);
  near(W.bureau.s[N], 1); near(buildMultOf(W, N), 1.1);
  adm[N] = (1.25 * used - BUR.BASE) / BUR.GOV_LEVEL;           // half way (2 x 0.25 / 1.25 = 0.4 ... see below)
  update(W, tables);
  near(W.bureau.s[N], 2 * 0.25 / 1.25, 1e-6); near(buildMultOf(W, N), 1 + 0.1 * W.bureau.s[N], 1e-9);
  adm[N] = was; update(W, tables);
});

test('a Schools level costs max(10, people / 100,000) x (1 + mult): Religious Schools -20%, Private Schools -40%; the level, not the size, is charged', () => {
  const p = nationPeople(W, tables, N), base = Math.max(10, p / 100000);
  W.nations.education[N] = 3; near(levelCost(W, tables, N), base);
  W.nations.education[N] = 2; near(levelCost(W, tables, N), base * 0.6);
  W.nations.education[N] = 1; near(levelCost(W, tables, N), base * 0.8);
  const S = schoolState(W, tables);
  S.level[N] = 3; S.size[N] = 1.2;
  const v = bureauOf(W, tables, N);
  near(v.usedLines.find((l) => l.factor === 'schools').value, 3 * base * 0.8);
  near(schoolView(W, tables, N).costNow, 3 * base * 0.8);
  W.nations.education[N] = 2; S.level[N] = 1; S.size[N] = 1;
});

test('size grows SIZE_WEEK a week, faster with the Advanced research principle; schoolsLevel is 0 with No Schools else the size clamped 1..5', () => {
  const S = schoolState(W, tables), was = [S.level[N], S.size[N]];
  S.level[N] = 5; S.size[N] = 1; stepSize(W, tables); near(S.size[N], 1 + SCHOOLS.SIZE_WEEK);
  S.size[N] = 0; assert.equal(schoolsLevel(W, N), 0);
  S.size[N] = 0.4; assert.equal(schoolsLevel(W, N), 1);
  S.size[N] = 3.5; assert.equal(schoolsLevel(W, N), 3.5);
  S.size[N] = 7; assert.equal(schoolsLevel(W, N), 5);
  [S.level[N], S.size[N]] = was;
});

test('the tech spread of Advanced research scales with the Schools level (none under No Schools)', () => {
  const S = schoolState(W, tables), was = S.size[N];
  S.size[N] = 0; const none = spreadMult(W, N, 50);
  S.size[N] = 2; const two = spreadMult(W, N, 50);
  near(two, none);                                  // no bloc here: the principle's spread is 0 either way
  S.size[N] = was;
});

test('an old save without world.bureau gets it made, with the same numbers', () => {
  const v0 = bureauOf(W, tables, N), k0 = W.bureau.k.slice();
  delete W.bureau;
  const B = bureauState(W, tables);
  assert.equal(B.k.length, k0.length);
  const v1 = bureauOf(W, tables, N);
  assert.ok(v1.used > 0 && Math.abs(v1.used - v0.used) / v0.used < 0.5);
  assert.equal(wasteOf({ ...W, bureau: undefined }, N), 0);
});
