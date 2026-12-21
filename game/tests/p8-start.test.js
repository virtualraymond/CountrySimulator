import { economyFixture } from './economy-fixture.js';
// P8-start (specs/P8-map-start.md s.6-8.4) and the P8 events package (harvests, INDEX Q7): light unit checks.
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadTables } from '../data/load.js';
import { createWorld, baseOf } from '../core/state.js';
import { createSim, runWeek } from '../core/tick.js';
import { createRng } from '../core/rng.js';
import { initHarvest, drawYear, cellMult, goodKinds, HARVEST, REGIME, outlookOf } from '../core/events/harvest.js';
import { startWage, labourParams } from '../core/labour/params.js';
import { stageTables, limitOf } from '../tools/warmup.js';

const SRC = [new URL('../data/tables/', import.meta.url), new URL('../data/aurelith/', import.meta.url)];
const CHAIN = [new URL('../maps/testmodel/', import.meta.url), economyFixture('chain')];
const load = async (src) => (await loadTables(src)).tables;

test('local base prices: markets.base = basePrice ÷ par0 of the nation; test maps keep the table base (s.8.4)', async () => {
  const seed = stageTables(await load(SRC), 1);
  const w = createWorld(seed);
  const nG = w.dims.nGoods, g = seed.goods.index.get('grain'), s = seed.states.index.get('elelard');
  const par0 = seed.nations.rows[seed.nations.index.get('yorsevholm')].par0;
  assert.equal(par0, 1.2);
  assert.equal(w.markets.base[s * nG + g], seed.goods.rows[g].basePrice / 1.2);
  assert.equal(baseOf(w, seed, s, g), seed.goods.rows[g].basePrice / 1.2);
  assert.equal(w.markets.price[s * nG + g], w.markets.base[s * nG + g]);            // seed start: price = local base
  const LP = labourParams(seed), p = LP.ids.indexOf('hands');
  assert.ok(Math.abs(startWage(seed, LP, s, p) * 1.2 - 0.8 * LP.ANCHOR_WEEK * LP.LADDER[p]) < 1e-12);  // 1 PI = 0.8 x the wage anchor ÷ par0 (DEPEASANTING s.2; land factor 1 here)
  const t5 = await load(CHAIN);
  const w5 = createWorld(t5);
  t5.goods.rows.forEach((r, gi) => assert.equal(w5.markets.base[gi], r.basePrice ?? 1));
});

test('warm-up limits: slots, known deposits; ports need a harbour, no cap', async () => {
  const t = await load(SRC);
  const s = t.states.index.get('elelard');
  assert.equal(limitOf(t, { state: s, type: 'farm' }), t.states.rows[s].slots.arable);
  assert.equal(limitOf(t, { state: s, type: 'port' }), t.states.rows[s].harbour > 0 ? Infinity : 0);
  assert.equal(limitOf(t, { state: s, type: 'toolworks' }), Infinity, 'non-resource buildings have no level limit');
  assert.equal(limitOf(t, { state: s, type: 'textile' }), Infinity);
});

test('harvest: q in 0.5-1.3, mods.output follows by ratio, outlook classes, deterministic (Q7, world.md s.5-6)', async () => {
  const seed = stageTables(await load(SRC), 1);
  const draw = (seedStr) => {
    const world = createWorld(seed);
    assert.equal(world.harvest.on, 1);
    const kinds = goodKinds(seed), g = seed.goods.index.get('grain'), nG = world.dims.nGoods;
    assert.equal(kinds[g], 1);
    world.mods.output[g] = 0.5;                                        // a shock in state 0 composes with the harvest
    const reasons = [];
    const ctx = { world, tables: seed, rng: createRng(seedStr), date: { year: 1836, month: 3, weekOfMonth: 0 },
      reason: (r) => reasons.push(r), alert() {}, issue() {}, handlers: {} };
    drawYear(ctx);
    const H = world.harvest;
    for (let s = 0; s < world.dims.nStates; s++) {
      assert.ok(H.q[s] >= HARVEST.MIN && H.q[s] <= HARVEST.MAX);
      const m = cellMult(H, 1, s, g);
      assert.equal(H.mult[s * nG + g], m);
      if (s > 0) assert.equal(world.mods.output[s * nG + g], m);
      assert.ok([-1, 0, 1].includes(H.outlook[s]));
    }
    assert.ok(Math.abs(world.mods.output[g] - 0.5 * H.mult[g]) < 1e-12);
    return Array.from(H.q);
  };
  assert.deepEqual(draw('a'), draw('a'));
  assert.notDeepEqual(draw('a'), draw('b'));
  assert.equal(outlookOf(1.05), 1); assert.equal(outlookOf(0.9), -1); assert.equal(outlookOf(1), 0);
});

test('harvest: off on test maps (no climate); one year of chain unchanged by it', async () => {
  const t5 = await load(CHAIN);
  const sim = createSim({ tables: t5, tablesHash: 'x', seed: '1', finance: false });
  assert.equal(sim.world.harvest.on, 0);
  for (let w = 0; w < 20; w++) runWeek(sim);
  assert.ok(sim.world.mods.output.every((x) => x === 1));
});

test('harvest regimes: a wet run pulls the continent shock down 10% on average (Q7)', async () => {
  const seed = stageTables(await load(SRC), 1);
  const world = createWorld(seed);
  const rng = createRng('runs');
  let sum = 0;
  const N = 200;
  for (let k = 0; k < N; k++) {
    world.harvest.year = -1; world.harvest.regime = REGIME.WET;
    drawYear({ world, tables: seed, rng, date: { year: 1836 + k, month: 3, weekOfMonth: 0 }, reason() {}, alert() {}, issue() {}, handlers: {} });
    sum += world.harvest.cont;
  }
  assert.ok(Math.abs(sum / N - HARVEST.RUN_SHIFT) < 0.02, `mean ${sum / N}`);
});
