// One figure, one formula: the weekly treasury balance (ui/screens/weekbal.js) and a building's Balance (processOf).
import test from 'node:test';
import assert from 'node:assert/strict';
import { weekBalance, weekFigures } from '../ui/screens/weekbal.js';
import { topbarModel } from '../ui/screens/topbar.js';
import { processOf } from '../ui/screens/bmodel.js';
import { createSim } from '../core/tick.js';
import { loadTables } from '../data/load.js';
import { createListWatch, buildSnapshot, staticOf } from '../worker/snapshot.js';
const G = (p) => new URL(`../${p}`, import.meta.url);

test('weekBalance: taxes + levies + minting - spending; revenue excludes minting', () => {
  const r = weekBalance({ tax: 10, levy: 2, mint: 1, spend: 5 });
  assert.equal(r.revenue, 12); assert.equal(r.income, 13); assert.equal(r.bal, 8);
});

test('topbar week = weekFigures through weekBalance (levies included)', () => {
  const A = { treasury: [0, 0], taxWeek: [1, 2, 0, 0, 0, 0, 5, 5, 0, 0, 0, 0], spendWeek: [1, 1, 9, 9], levyWeek: [3, 7], mintWeek: [0.5, 9] };
  const get = (k) => A[k];
  assert.deepEqual(weekFigures(get, 0), { tax: 3, levy: 3, mint: 0.5, spend: 2 });
  assert.equal(topbarModel(get, { me: 0 }).treasury.week, 4.5);
});

test('processOf: balance is bProfit; fees = the subsidy / licence part beyond revenue - inputs - wages', async () => {
  const { tables, hash } = await loadTables([G('data/tables/'), G('data/aurelith/')]);
  const sim = createSim({ tables, tablesHash: hash, seed: '1', startYear: 1836 });
  const bi = sim.world.buildings.findIndex((b) => !b.plot && b.type !== 'plots');
  const me = sim.world.states.nation[sim.world.buildings[bi].state];
  const snap = buildSnapshot(sim, { me });
  const at = (A, v) => ({ static: staticOf(sim), lists: createListWatch().next(sim), snap: { ...snap, arrays: { ...A, bProfit: Float64Array.from(A.bProfit, (x, i) => (i === bi ? v : x)) } } });
  const base = processOf(at(snap.arrays, 0), tables, bi);
  assert.ok(base, 'a process');
  const a = processOf(at(snap.arrays, base.profit), tables, bi);
  assert.equal(a.fees, 0); assert.equal(a.balance, a.profit);
  const b = processOf(at(snap.arrays, base.profit + 4), tables, bi);
  assert.equal(b.balance, base.profit + 4); assert.ok(Math.abs(b.fees - 4) < 1e-9);
});
