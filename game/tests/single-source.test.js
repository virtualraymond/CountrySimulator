// One source of truth for what the screens show (ARCHITECTURE s.8): queued levels, who owns a building, levels of a family plot.
import test from 'node:test';
import assert from 'node:assert/strict';
import { menuFor } from '../ui/kit/ctxmenu.js';
import { siteModel } from '../ui/screens/bmodel.js';
import { registryModel } from '../ui/screens/building.js';
import { levelsAt } from '../ui/kit/levels.js';

const idx = (rows) => ({ rows, index: new Map(rows.map((r, i) => [r.id, i])) });
const tables = {
  goods: idx([{ id: 'grain', name: 'Grain' }]), states: idx([{ id: 'S1', name: 'Northmark' }]),
  buildings: idx([{ id: 'farm', name: 'Grain farm' }]),
  methods: idx([{ id: 'farm_a', building: 'farm', outputs: [{ good: 'grain', qty: 10 }], inputs: [] }]),
  nations: idx([{ id: 'N0', name: 'Varenia' }]),
};
const mk = (own, coming = []) => ({
  me: 0, tables,
  store: {
    static: { ids: { states: ['S1'], nations: ['N0'], goods: ['grain'] }, stateNation: [0], capital: [0] },
    lists: { buildings: [{ id: 7, type: 'farm', state: 0, method: 'farm_a' }] },
    snap: { arrays: { bLevels: [4], bBuilt: [4], bOwn: [own] }, coming },
  },
});

test('queued levels: the site model calls them queued, and the good menu shows +N next to your levels', () => {
  const e = mk(0, [{ type: 'farm', state: 0, size: 3 }]);
  const [s] = siteModel(e.store, tables, 0);
  assert.equal(s.queued, 3); assert.equal(s.building, undefined);
  const m = menuFor({ open: 'good', args: { good: 'grain' } }, e);
  const farm = m.items.find((x) => x.label === 'Expand Grain farm');
  assert.equal(farm.count, '4+3');
});

test('who owns a building is the snapshot owner (bOwn), not a flag on its type', () => {
  const own = (o) => registryModel(mk(o).store, tables, 0).sectors.flatMap((s) => s.types).flatMap((t) => t.items)[0];
  assert.equal(own(1).stateOwned, true);
  assert.equal(own(0).stateOwned, false);
  assert.equal(own(2).stateOwned, false);
});

test('levelsAt: whole levels for a building, built for a family plot', () => {
  const A = { bLevels: [0, 3], bBuilt: [5, 3] };
  assert.equal(levelsAt(A, { type: 'plots' }, 0), 5);
  assert.equal(levelsAt(A, { type: 'farm', plot: true }, 0), 5);
  assert.equal(levelsAt(A, { type: 'farm' }, 1), 3);
  assert.equal(levelsAt({}, { type: 'farm' }, 0), 0);
});
