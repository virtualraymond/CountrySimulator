// Production-method plates (Victoria 3 Buildings panel order) and the tech dot: a plate shows a dot when a known technology
// opened a later option in that group that the building does not use (ui/screens/bmodel.js pmsOf, ui/kit/buildrow.js pmPlate).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadTables } from '../data/load.js';
import { pmsOf } from '../ui/screens/bmodel.js';
import { pmPlate, stateRow } from '../ui/kit/buildrow.js';

const { tables } = await loadTables();

test('farm: one plate per group, the active option; no dot without the technology', () => {
  const known = () => false;
  const pms = pmsOf(tables, 'farm', 'farm.crop_rotation', known);
  assert.deepEqual(pms.map((p) => p.group), ['technique', 'power', 'labour', 'secondary']);
  assert.ok(pms.find((p) => p.group === 'labour').none, 'labour on its none step');
  assert.ok(pms.every((p) => p.fresh.length === 0), 'nothing opened yet');
});

test('farm: learning the steam engine puts a dot on the power plate only', () => {
  const known = (t) => t === 'P-01';
  const pms = pmsOf(tables, 'farm', 'farm.crop_rotation', known);
  const power = pms.find((p) => p.group === 'power');
  assert.deepEqual(power.fresh.map((f) => f.id), ['farm.power.steam']);
  assert.ok(pms.filter((p) => p.group !== 'power').every((p) => p.fresh.length === 0));
  assert.match(pmPlate(power), /pm-dot/); assert.match(pmPlate(power), /New from technology: Steam engine/);
  // already running it: no dot
  const on = pmsOf(tables, 'farm', 'farm.crop_rotation+farm.power.steam', known).find((p) => p.group === 'power');
  assert.equal(on.fresh.length, 0); assert.doesNotMatch(pmPlate(on), /pm-dot/);
});

test('state row keeps Victoria 3 order: state, productivity, levels, owner, menu; then plates, staff, cash', () => {
  const h = stateRow({ id: 'b1', type: 'farm', stateName: 'Elelard', levels: 3, staff: 0.5, cash: 0.4, heads: 10500, productivity: 12, owner: { private: 1 },
    pms: pmsOf(tables, 'farm', 'farm.crop_rotation', (t) => t === 'P-01') });
  const at = (re) => h.search(re);
  const order = [/sr-state/, /sr-prod/, /sr-lv/, /sr-own/, /sr-menu/, /class="pms"/, /sr-staff/, /sr-cash/].map(at);
  assert.ok(order.every((x, i) => x > 0 && (i === 0 || x > order[i - 1])), `order ${order}`);
  assert.match(h, /10\.5K/); assert.match(h, /pm-dot/);
});
