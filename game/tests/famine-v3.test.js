// Famine as Victoria 3 defines it (common/defines/00_defines.txt NPops; static_modifiers starvation_penalty): the helper's numbers and the state flag's edges.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { starvation, stateStarvation, famineOfShares } from '../core/pop/starve.js';
import { POP } from '../core/pop/params.js';
import * as people from '../core/people.js';

const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} vs ${b}`);

test('starvation(fE): none at 0.5, mild at 0.3 (s 0.25), severe at 0.1 (s 0.75), edges at 0.4 and 0.2', () => {
  assert.deepEqual(starvation(0.5), { level: 0, s: 0, births: 1, deaths: 1 });
  const m = starvation(0.3); assert.equal(m.level, 1); near(m.s, 0.25); near(m.births, 1 - 0.7 * 0.25); near(m.deaths, 1 + 0.6 * 0.25);
  const v = starvation(0.1); assert.equal(v.level, 2); near(v.s, 0.75); near(v.births, 1 - 0.9 * 0.75); near(v.deaths, 1 + 1.0 * 0.75);
  assert.equal(starvation(0.4).level, 0); assert.equal(starvation(0.399).level, 1); assert.equal(starvation(0.2).level, 1); assert.equal(starvation(0.199).level, 2);
  const z = starvation(0); near(z.s, 1); near(z.births, 0.1); near(z.deaths, 2);
  assert.equal(starvation(NaN).level, 0);
});

test('famine flag: 35% starving AND 15% severe, inclusive; no counters', () => {
  assert.equal(famineOfShares(0.35, 0.15), 1); assert.equal(famineOfShares(0.3499, 0.5), 0); assert.equal(famineOfShares(0.9, 0.1499), 0);
  assert.equal(POP.FAM_SHARE, 0.35); assert.equal(POP.FAM_SEVERE, 0.15);
});

function world(heads, fE) {
  const nP = heads.length;
  return { dims: { nStates: 1 }, households: { heads: Float64Array.from(heads), fE: Float64Array.from(fE), cash: new Float64Array(nP) }, pop: { on: 1, nP, famState: new Uint8Array(1) } };
}

test('stateStarvation counts people by group food security; people.famine / famineHeads follow the state flag', () => {
  const w = world([40, 10, 50], [0.1, 0.3, 0.9]);
  const st = stateStarvation(w, 0);
  assert.deepEqual([st.heads, st.starving, st.severe], [100, 50, 40]);
  assert.equal(people.famine(w, 0), 0); assert.equal(people.famineHeads(w, 0), 0);
  w.pop.famState[0] = 1;
  assert.equal(people.famine(w, 0), 1); assert.equal(people.famineHeads(w, 0), 100);
});

test('edge of the shares through stateStarvation: 35 of 100 starving and 15 severe is famine, 34 / 15 is not', () => {
  const on = stateStarvation(world([15, 20, 65], [0.1, 0.3, 0.9]), 0);
  assert.equal(famineOfShares(on.starving / on.heads, on.severe / on.heads), 1);
  const off = stateStarvation(world([15, 19, 66], [0.1, 0.3, 0.9]), 0);
  assert.equal(famineOfShares(off.starving / off.heads, off.severe / off.heads), 0);
  const noSevere = stateStarvation(world([14, 40, 46], [0.1, 0.3, 0.9]), 0);
  assert.equal(famineOfShares(noSevere.starving / noSevere.heads, noSevere.severe / noSevere.heads), 0);
});
