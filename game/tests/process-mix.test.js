// One source for a building's method: the world, the snapshot lists and every screen mean the whole mix (technique + power,
// labour, secondary steps) by `method`, and read what it makes through core/pm.js methodRow. A screen that looked the
// method up as the technique alone dropped a secondary's by-product (Luxury furniture) from the Process, the good's
// producers, its uses rows and the good card.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { loadTables } from '../data/load.js';
import { createSim } from '../core/tick.js';
import { createListWatch, buildSnapshot, staticOf } from '../worker/snapshot.js';
import { processOf } from '../ui/screens/bmodel.js';
import { producerSites, usesRows } from '../ui/screens/gmodel.js';
import { goodFacts, goodGroups } from '../ui/screens/goodcard.js';
import { partsOf, idOf } from '../core/pm.js';

const G = (p) => new URL(`../${p}`, import.meta.url);

test('a furniture works on Luxury furniture shows luxury furniture on every screen', async () => {
  const { tables, hash } = await loadTables([G('data/tables/'), G('data/aurelith/')]);
  const sim = createSim({ tables, tablesHash: hash, seed: '1', startYear: 1836 });
  const w = sim.world, mix = idOf(tables, partsOf(tables, 'furniture.cabinet_makers_fine'));
  const bi = w.buildings.findIndex((b) => b.type === 'furniture' && !b.plot);
  assert.ok(bi >= 0, 'a furniture works at start');
  w.buildings[bi].method = mix;
  const me = w.states.nation[w.buildings[bi].state];
  const snap = buildSnapshot(sim, { me });
  const arrays = { ...snap.arrays, bMade: Float64Array.from(snap.arrays?.bMade ?? w.buildings.map(() => 0), (v, i) => (i === bi ? 100 : v)) };
  const store = { static: staticOf(sim), lists: createListWatch().next(sim), snap: { ...snap, arrays } };
  const lb = store.lists.buildings[bi];
  assert.equal(lb.method, mix, 'the lists send the whole mix as method');
  assert.ok(processOf(store, tables, bi).outputs.some((x) => x.good === 'luxury_furniture'), 'Process');
  assert.ok(producerSites(store, tables, me, 'luxury_furniture').some((s) => s.i === bi), 'producers on the good page');
  assert.ok(usesRows(store, tables, me, 'luxury_furniture').some((r) => r.method === 'furniture.secondary.luxury_furniture' && r.sites > 0), 'uses row counts it');
  const facts = goodFacts(store, tables, me, 'luxury_furniture');
  assert.ok(facts.soldAt.some((x) => x.i === bi), 'good card sellers');
  assert.ok(goodGroups(store, tables, me, 'luxury_furniture', facts, 'output').some((g) => g.type === 'furniture' && g.sites.some((s) => s.id === lb.id && s.matches)), 'good card groups');
});

test('screens read what a building makes only through methodRow, never a tables.methods lookup by its method', () => {
  const dir = new URL('../ui/', import.meta.url), bad = [];
  const walk = (u) => { for (const e of fs.readdirSync(u, { withFileTypes: true })) { const v = new URL(e.name + (e.isDirectory() ? '/' : ''), u); if (e.isDirectory()) walk(v); else if (e.name.endsWith('.js')) {
    const home = e.name === 'pricetip.js';   // the one file that names a type, a state or a good
    fs.readFileSync(v, 'utf8').split('\n').forEach((l, n) => { if (/\b(composeRow|recipeOf)\(|\b(b|s|bd|site|it|x)\.mix\b|(get|===?)\s*\(?\s*\w+\.method\b\s*\)/.test(l)) bad.push(`${e.name}:${n + 1}`);
      if (/bLevels\?\.\[i\]\s*\|\|/.test(l)) bad.push(`${e.name}:${n + 1} levels: use kit/levels.js levelsAt`);
      if (!home && /\b(const|function)\s+(typeName|stateName|goodName)\b/.test(l)) bad.push(`${e.name}:${n + 1} names: use kit/pricetip.js`);
      if (!home && /buildings\??\.rows\??\.find\((\([^)]*\)|\w+) => [^)]*\)\??\.name/.test(l)) bad.push(`${e.name}:${n + 1} type name: use typeName`); }); } } };
  walk(dir);
  assert.deepEqual(bad, []);
});
