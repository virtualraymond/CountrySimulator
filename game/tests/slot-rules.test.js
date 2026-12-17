import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { levelLimit, LIMIT } from '../core/finance/investment.js';
import { slotsOf, SLOT_KEYS } from '../tools/slot-rules.js';

const rows = JSON.parse(readFileSync(new URL('../data/aurelith/states.json', import.meta.url))).rows;
const tables = { states: { rows }, buildings: { rows: [], index: new Map() } };

test('states.json slots follow the geography rule (tools/slot-rules.js)', () => {
  for (const s of rows) assert.deepEqual(s.slots, slotsOf(s), s.id);
});

test('every land type has a slot or is unlimited: stock and vineyard can be built (no more limit 0)', () => {
  for (const t of ['stock', 'vineyard', 'cottonp', 'sugarp', 'tobaccop']) assert.ok(LIMIT[t][0] === 'slot' && SLOT_KEYS.includes(LIMIT[t][1]), t);
  assert.ok(rows.some((s, i) => levelLimit(tables, { type: 'stock', state: i }) > 0));
  assert.ok(rows.some((s, i) => levelLimit(tables, { type: 'vineyard', state: i }) > 0));
});

test('a cotton plantation has room in at least 3 nations, Yorsevholm among them; crops do not share a slot', () => {
  const nations = new Set(rows.filter((s, i) => levelLimit(tables, { type: 'cottonp', state: i }) >= 1 && s.nation !== 'unclaimed').map((s) => s.nation));
  assert.ok(nations.size >= 3 && nations.has('yorsevholm'), [...nations].join());
  assert.equal(new Set(['cottonp', 'sugarp', 'tobaccop', 'vineyard', 'stock', 'farm'].map((t) => LIMIT[t][1])).size, 6);
});
