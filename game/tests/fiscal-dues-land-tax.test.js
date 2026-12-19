import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadTables } from '../data/load.js';
import { createSim, runWeek } from '../core/tick.js';
import { TAX, N_TAX, N_TAX_SLOTS, RATE } from '../core/fiscal/consts.js';
import { collectWeekly, eff, taxUnitYield } from '../core/fiscal/taxes.js';
import { freePeasants } from '../core/labour/plots.js';
import { labourParams } from '../core/labour/params.js';
import { makeEnvelope, openEnvelope } from '../saves/envelope.js';
import { TAX_RANGE } from '../ui/screens/money/budget.js';

const ROOT = new URL('../', import.meta.url);
const SRC = [new URL('data/tables/', ROOT), new URL('data/aurelith/', ROOT)];

let cached = null;
async function game() {
  cached ??= await loadTables(SRC);
  const { tables, hash } = cached;
  return { tables, sim: createSim({ tables, tablesHash: hash, seed: 1 }) };
}

test('weekly land tax follows Peasant and Farmer workers only, exempt from head tax in every state', async () => {
  const { tables, sim } = await game();
  const W = sim.world, F = W.fiscal, H = W.households, L = labourParams(tables);
  const near = (x, y) => assert.ok(Math.abs(x - y) < 1e-7, x + ' vs ' + y);
  H.cash.fill(1e7);
  for (let n = 0; n < W.dims.nNations; n++) {
    F.on[n * N_TAX + TAX.LAND] = F.on[n * N_TAX + TAX.HEAD] = 1;
    F.rate[n * N_TAX + TAX.LAND] = 0.7;
  }
  const check = () => {
    W.flows.taxWeek.fill(0);
    collectWeekly({ world: W, tables });
    const paid = new Float64Array(W.dims.nNations);
    for (let s = 0; s < W.dims.nStates; s++) {
      const n = W.states.nation[s];
      for (let p = 0; p < L.nP; p++) {
        const g = s * L.nP + p;
        const count = p === L.co ? freePeasants(W, tables, s) : p === L.fm ? H.employed[g] : 0;
        const expected = count * 0.7 / 52 * eff(W, n, s, TAX.LAND);
        near(H.taxG[g * N_TAX + TAX.LAND], expected);
        if (p === L.co || p === L.fm) near(H.taxG[g * N_TAX + TAX.HEAD], 0);
        paid[n] += expected;
      }
    }
    for (const [n, amount] of paid.entries()) {
      if (tables.nations.rows[n].playable !== false) assert.ok(amount > 0);
      near(W.flows.taxWeek[n * N_TAX_SLOTS + TAX.LAND], amount);
      near(taxUnitYield(W, tables, n, TAX.LAND) * 0.7, amount);
      near(taxUnitYield(W, tables, n, TAX.HEAD) * F.rate[n * N_TAX + TAX.HEAD], W.flows.taxWeek[n * N_TAX_SLOTS + TAX.HEAD]);
    }
    return paid;
  };
  const before = check();
  for (const b of W.buildings) if (b.plot) b.acct.revDues = 1e8;
  W.week = 3;
  assert.deepEqual(check(), before);
});

test('land tax off: no worker pays land tax', async () => {
  const { sim } = await game();
  const W = sim.world, F = W.fiscal;
  for (let n = 0; n < W.dims.nNations; n++) F.on[n * N_TAX + TAX.LAND] = 0;
  const before = Array.from({ length: W.dims.nNations }, (_, n) => F.revTotal[n * N_TAX_SLOTS + TAX.LAND]);
  runWeek(sim); runWeek(sim);
  for (let n = 0; n < W.dims.nNations; n++) assert.equal(F.revTotal[n * N_TAX_SLOTS + TAX.LAND], before[n]);
});

test('land tax totals match only household payments through the first month end', async () => {
  const { sim, tables } = await game();
  const W = sim.world, L = labourParams(tables);
  for (let week = 0; week < 5; week++) {
    runWeek(sim);
    const totals = new Float64Array(W.dims.nNations);
    for (let s = 0; s < W.dims.nStates; s++) {
      for (const p of [L.co, L.fm]) totals[W.states.nation[s]] += W.households.taxG[(s * L.nP + p) * N_TAX + TAX.LAND];
    }
    for (const [n, amount] of totals.entries()) {
      if (tables.nations.rows[n].playable !== false) assert.ok(amount > 0);
      assert.ok(Math.abs(W.flows.taxWeek[n * N_TAX_SLOTS + TAX.LAND] - amount) < 1e-7);
    }
  }
});

test('old land tax positions move to annual rates once, including a switched-off zero', async () => {
  const { sim, tables } = await game();
  const F = sim.world.fiscal;
  delete F.landPerWorker;
  const rates = [0, 0.05, 0.10, 0.15, 0.20, 0.25];
  rates.forEach((r, n) => { F.rate[n * N_TAX + TAX.LAND] = r; });
  const load = (s) => openEnvelope(makeEnvelope(s), { tables }).sim;
  const saved = load(load(sim));
  assert.deepEqual(rates.map((_, n) => saved.world.fiscal.rate[n * N_TAX + TAX.LAND]), [0, 0.4, 0.55, 0.7, 0.85, 1]);
});

test('head tax ceiling: £1.50 a head a year in the engine and the budget screen', () => {
  assert.equal(RATE.MAX[TAX.HEAD], 1.5);
  assert.deepEqual(TAX_RANGE.head, [0, 1.5]);
});
