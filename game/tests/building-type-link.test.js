// A building-type link (a good's Applications tiles, Sold by / Bought by rows) opens the Buildings panel narrowed to that type,
// each state's building listed, with a button back to every type.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { filterSites, typeChipHtml } from '../ui/screens/blist.js';

const base = { type: null, q: '', group: 'all', sector: 'all', status: 'all', owner: 'all' };
const sites = [
  { type: 'timbercamp', typeName: 'Timber camp', stateName: 'Dorgaror', methods: [] },
  { type: 'timbercamp', typeName: 'Timber camp', stateName: 'Elelard', methods: [] },
  { type: 'farm', typeName: 'Grain farm', stateName: 'Dorgaror', methods: [] },
];
const tables = { buildings: { rows: [{ id: 'timbercamp', name: 'Timber camp' }] } };

test('narrowed to a type: only that type, in every state', () => {
  assert.deepEqual(filterSites(sites, { ...base, type: 'timbercamp' }).map((s) => s.stateName), ['Dorgaror', 'Elelard']);
  assert.equal(filterSites(sites, base).length, 3);
});
test('the chip names the type and offers every type back', () => {
  const h = typeChipHtml(tables, { ...base, type: 'timbercamp' });
  assert.match(h, /Timber camp/); assert.match(h, /data-bl-type-clear/);
  assert.equal(typeChipHtml(tables, base), '');
});
