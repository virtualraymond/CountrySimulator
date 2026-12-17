// Victoria 3 figures on the building page: Productivity = (revenue − inputs) ÷ workers × 52; Profitability = Productivity against the
// worker-weighted average of the same type and of every building in the world; Balance = revenue − inputs − wages (− upkeep).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { v3Productivity, productivityAverages } from '../ui/screens/bmodel.js';
import { v3Figures } from '../ui/screens/bpage.js';

const store = {
  lists: { buildings: [{ id: 1, type: 'farm' }, { id: 2, type: 'farm' }, { id: 3, type: 'mill' }, { id: 4, type: 'plots', plot: true }] },
  snap: { arrays: { bRevenue: [100, 60, 300, 999], bInputs: [20, 20, 100, 0], bEmp: [2, 2, 4, 9] } },   // bEmp in thousands
};

test('productivity is V3: value added per worker a year', () => {
  assert.equal(v3Productivity(100, 20, 2000), 80 * 52 * 1000 / 2000);   // £ a year per 1,000 workers
  assert.equal(v3Productivity(100, 20, 0), null);
});

test('averages are worker-weighted, by type and over all buildings; plots left out', () => {
  const a = productivityAverages(store);
  assert.ok(Math.abs(a.byType.get('farm').avg - (120 * 52 * 1000) / 4000) < 1e-9);
  assert.ok(Math.abs(a.all - (320 * 52 * 1000) / 8000) < 1e-9);
  assert.equal(a.count, 3);
  assert.equal(a.byType.get('farm').rank.get(1), 1);
});

test('profitability: +x% against its type and against all buildings', () => {
  const a = productivityAverages(store);
  const f = v3Figures({ id: 1, type: 'farm', revenue: 100, inputs: 20, heads: 2000 }, a);
  assert.ok(Math.abs(f.prod - 2080) < 1e-9);
  assert.ok(Math.abs(f.vsType - (2080 / 1560 - 1)) < 1e-12);   // farm avg = 120 x 52 x 1000 / 4000 = 1,560
  assert.ok(Math.abs(f.vsAll - (2080 / 2080 - 1)) < 1e-12);    // all avg = 320 x 52 x 1000 / 8000 = 2,080
  assert.equal(f.rankType, 1); assert.equal(f.ofType, 2);
});
