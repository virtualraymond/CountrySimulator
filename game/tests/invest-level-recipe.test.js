// Owners value a new level by the method it will run (Raymond, 18 Dec 2026; design/ownership-investment.md): levels join the
// state's live building on its method, a new building opens on openingMethod. Valued at the type's first method instead,
// a good that only another method makes (luxury furniture, then a technique of its own) never reached the build decision.
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadTables } from '../data/load.js';
import { createSim } from '../core/tick.js';
import { candidates, openingMethod, levelRecipe, recipeOfType } from '../core/finance/investment.js';
import { recipeById, recipeOf } from '../core/production.js';
import { partsOf } from '../core/pm.js';

const SRC = [new URL('../data/tables/', import.meta.url), new URL('../data/aurelith/', import.meta.url)];
const { tables } = await loadTables(SRC);
const ctxOf = (sim) => ({ world: sim.world, tables, rng: sim.rng, scratch: {}, reason() {}, alert() {}, issue() {} });

test('a state without the type: the candidate is valued on the method it opens on, so a dear luxury good draws investment', () => {
  const sim = createSim({ tables, seed: 'level-recipe', startYear: 1836 }), w = sim.world, nG = w.dims.nGoods;
  const lux = tables.goods.index.get('luxury_furniture'), fur = tables.goods.index.get('furniture');
  const has = new Set(w.buildings.filter((b) => b.type === 'furniture' && !b.closed).map((b) => b.state));
  for (const x of w.sites) if (x.type === 'furniture' && !x.done && !x.abandoned) has.add(x.state);   // a settled start's sites under way
  const s = w.states.nation.findIndex((n, i) => n >= 0 && !has.has(i));
  assert.ok(s >= 0, 'a state with no furniture works');
  const n = w.states.nation[s];
  // luxury furniture dear, plain furniture cheap, in every state (one market or many)
  for (let i = 0; i < w.dims.nStates; i++) {
    for (const M of [w.markets.price, w.markets.pe]) {   // owners read the expected price
      M[i * nG + lux] = 1.75 * w.markets.base[i * nG + lux];
      M[i * nG + fur] = 0.5 * w.markets.base[i * nG + fur];
    }
  }
  const m = openingMethod(w, tables, n, 'furniture', s);
  assert.ok(['furniture.secondary.luxury_furniture', 'furniture.luxury.precision_tools'].includes(partsOf(tables, m)?.luxury), `opens with luxury furniture on (${m}): V3's luxury group has two options`);
  const r = levelRecipe(w, tables, 'furniture', s);
  assert.equal(r, recipeById(tables, m), 'the level is valued on the opening method');
  assert.notEqual(r, recipeOfType(tables, 'furniture'), 'not on the type\'s first method');
  const c = candidates(ctxOf(sim), n).find((x) => x.type === 'furniture' && x.state === s);
  if (c) assert.ok(c.perUnit.rev > 0 && c.place.newLine, 'the candidate is the new line, priced on luxury furniture');
});

test('a state with a live building: new levels are valued on that building\'s own method', () => {
  const sim = createSim({ tables, seed: 'level-recipe', startYear: 1836 }), w = sim.world;
  const i = w.buildings.findIndex((b) => !b.closed && !b.plot && b.into == null && b.method);
  const b = w.buildings[i];
  assert.equal(levelRecipe(w, tables, b.type, b.state), recipeOf(tables, b), `${b.type} levels join on ${b.method}`);
  assert.equal(levelRecipe(w, tables, b.type, b.state), levelRecipe(w, tables, b.type, b.state, i), 'looked up or given, the same building');
});
