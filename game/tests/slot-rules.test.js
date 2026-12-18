import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { levelLimit, limitRoom, LIMIT } from '../core/finance/investment.js';
import { slotsOf, SLOT_KEYS } from '../tools/slot-rules.js';

const rows = JSON.parse(readFileSync(new URL('../data/aurelith/states.json', import.meta.url))).rows;
import { loadTables } from '../data/load.js';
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

test('tea, coffee, silk and spice plantations: slots by climate, room only where they grow, revenue equals tobacco', async () => {
  const full = (await loadTables([new URL('../data/tables/', import.meta.url), new URL('../data/aurelith/', import.meta.url)])).tables;
  const cold = rows.findIndex((s) => s.climate === 'Cold north');
  assert.ok(cold >= 0);
  let sub = 0;
  for (const s of rows) if (s.climate === 'Subtropical humid' && s.slots.arable >= 4) { sub++; for (const k of ['tea', 'coffee', 'silk', 'spice']) assert.ok(s.slots[k] > 0, s.id + ' ' + k); }
  assert.ok(sub > 0);
  for (const k of ['tea', 'coffee', 'silk', 'spice']) assert.equal(rows[cold].slots[k], 0);
  const warm = rows.find((s) => s.climate === 'Warm dry' && s.slots.arable >= 4);
  assert.ok(warm.slots.silk > 0 && warm.slots.tea === 0);
  const si = rows.findIndex((s) => s.climate === 'Subtropical humid' && s.slots.arable >= 4);
  const ctx = { tables, world: { buildings: [], sites: [], fiscal: {} } };
  assert.ok(limitRoom(ctx, si, 'teap') > 0);
  assert.equal(limitRoom(ctx, cold, 'teap'), 0);
  assert.equal(levelLimit({ states: { rows: [{ slots: {} }] } }, { type: 'silkp', state: 0 }), 0, 'an old save without the key has no room');
  for (const [m, g] of [['teap.hand_plucked_gardens', 'tea'], ['coffeep.shade_groves', 'coffee'], ['silkp.mulberry_groves', 'silk'], ['spicep.garden_plots', 'spices']]) {
    const row = full.methods.rows[full.methods.index.get(m)], out = row.outputs[0];
    assert.equal(out.good, g);
    assert.ok(Math.abs(out.qty * full.goods.rows[full.goods.index.get(g)].basePrice - 45.6) < 0.1, m);
    assert.ok(full.buildings.index.has(m.split('.')[0]));
  }
});
