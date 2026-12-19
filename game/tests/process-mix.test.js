// The building page's Process and the good page's makers read the whole method mix: the snapshot lists' `method` is the
// technique alone, so a secondary step (Luxury furniture) was dropped from the outputs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadTables } from '../data/load.js';
import { processOf } from '../ui/screens/bmodel.js';
import { partsOf, idOf, techId } from '../core/pm.js';

const G = (p) => new URL(`../${p}`, import.meta.url);

test('a furniture works on Luxury furniture shows luxury furniture in its Process', async () => {
  const { tables } = await loadTables([G('data/tables/'), G('data/aurelith/')]);
  const p = partsOf(tables, 'furniture.cabinet_makers_fine');
  assert.ok(p?.secondary, 'the alias names a secondary step');
  const mix = idOf(tables, p), goods = tables.goods.rows.map((r) => r.id);
  const store = {
    static: { ids: { goods } },
    lists: { buildings: [{ id: 'b0', type: 'furniture', state: 0, method: techId(tables, mix), mix }] },
    snap: { arrays: { bCap: [7], bRun: [1], bInFactor: [1], price: goods.map(() => 1), bMade: [1000], bRevenue: [1000], bInputs: [500], bWages: [100] } },
  };
  const out = processOf(store, tables, 0).outputs.map((x) => x.good);
  assert.ok(out.includes('luxury_furniture'), `outputs: ${out}`);
  assert.ok(out.includes('furniture'));
});
