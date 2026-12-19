// Arable land as in Victoria 3 (design/buildings-construction.md; tools/slot-rules.js, core/map/land.js): one arable pool a
// state shared by farms, plantations, vineyards and livestock, crops by climate, timber and fish caps, rubber a deposit.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { levelLimit, limitRoom, LIMIT } from '../core/finance/investment.js';
import { landOf, SLOT_KEYS, CROPS } from '../tools/slot-rules.js';
import { loadTables } from '../data/load.js';

const rows = JSON.parse(readFileSync(new URL('../data/aurelith/states.json', import.meta.url))).rows;
const tables = { states: { rows }, buildings: { rows: [], index: new Map() } };
const AG = ['farm', 'cottonp', 'sugarp', 'tobaccop', 'teap', 'coffeep', 'silkp', 'vineyard', 'stock'];

test('states.json land follows the geography rule (tools/slot-rules.js)', () => {
  for (const s of rows) {
    const L = landOf(s);
    assert.deepEqual(s.slots, L.slots, s.id);
    assert.deepEqual(s.crops, L.crops, s.id);
    assert.equal((s.deposits ?? []).find((d) => d.good === 'rubber')?.known ?? 0, L.rubber, s.id);
    assert.deepEqual(Object.keys(s.slots).sort(), [...SLOT_KEYS].sort());
  }
});

test('one arable pool: every agricultural type counts on it; timber and fish have their own caps; rubber is a deposit', () => {
  for (const t of AG) assert.equal(LIMIT[t][1], 'arable', t);
  assert.deepEqual(LIMIT.timbercamp, ['slot', 'forest']);
  assert.deepEqual(LIMIT.fishery, ['slot', 'fish']);
  assert.deepEqual(LIMIT.rubberp, ['dep', 'rubber']);
  for (const t of AG) if (LIMIT[t][2]) assert.ok(CROPS.includes(LIMIT[t][2]), t);
  assert.ok(rows.some((s, i) => levelLimit(tables, { type: 'rubberp', state: i }) > 0));
  // fish caps are geography-sized; timber is 1,000 levels in every state (Raymond, 18 Dec 2026)
  assert.ok(rows.every((s) => s.slots.forest === 1000 && s.slots.fish < 1000));
});

test('a crop grows only where the climate has it; it shares the arable pool with the farms', () => {
  const cold = rows.findIndex((s) => s.climate === 'Cold north');
  const sub = rows.findIndex((s) => s.climate === 'Subtropical humid');
  assert.ok(cold >= 0 && sub >= 0);
  for (const t of ['teap', 'coffeep', 'cottonp']) {
    assert.equal(levelLimit(tables, { type: t, state: cold }), 0, t);
    assert.equal(levelLimit(tables, { type: t, state: sub }), rows[sub].slots.arable, t);
  }
  assert.equal(levelLimit(tables, { type: 'farm', state: cold }), rows[cold].slots.arable);
  // a cotton plantation and a farm draw on the same land
  const farm = { state: sub, type: 'farm', capacity: 5, plot: false };
  const ctx = { tables, world: { buildings: [farm], sites: [{ state: sub, type: 'cottonp', size: 2 }], fiscal: {} } };
  assert.equal(limitRoom(ctx, sub, 'cottonp'), rows[sub].slots.arable - 7);
  assert.equal(limitRoom(ctx, sub, 'farm'), rows[sub].slots.arable - 7);
  assert.equal(levelLimit({ states: { rows: [{ slots: {} }] } }, { type: 'silkp', state: 0 }), 0, 'an old save without crops has no room');
  const nations = new Set(rows.filter((s, i) => levelLimit(tables, { type: 'cottonp', state: i }) >= 1 && s.nation !== 'unclaimed').map((s) => s.nation));
  assert.ok(nations.size >= 3 && nations.has('yorsevholm'), [...nations].join());
});

test('tea, coffee and silk: revenue per level equals tobacco', async () => {
  const full = (await loadTables([new URL('../data/tables/', import.meta.url), new URL('../data/aurelith/', import.meta.url)])).tables;
  for (const [m, g, v3] of [['teap.hand_plucked_gardens', 'tea', 20 * 50], ['coffeep.shade_groves', 'coffee', 25 * 50], ['silkp.mulberry_groves', 'silk', 15 * 40]]) {
    const row = full.methods.rows[full.methods.index.get(m)], out = row.outputs[0];
    assert.equal(out.good, g);
    assert.ok(Math.abs(out.qty * full.goods.rows[full.goods.index.get(g)].basePrice - v3 * 0.35 * 0.1 * 52 / 12) < 0.1, m);   // one Victoria 3 scale: V3 quantity x V3 cost x 0.35 x 0.1 x 52/12 a month
    assert.ok(full.buildings.index.has(m.split('.')[0]));
  }
});
