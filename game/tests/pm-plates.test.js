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
  assert.deepEqual(pms.map((p) => p.group), ['technique', 'secondary', 'harvesting_process'], 'Victoria 3 rye farm groups in V3 order (19 Dec 2026)');
  assert.ok(pms.find((p) => p.group === 'harvesting_process').none, 'harvesting on its none step');
  assert.ok(pms.every((p) => p.fresh.length === 0), 'nothing opened yet');
});

test('farm: learning steam threshing puts a dot on the harvesting plate only', () => {
  const known = (t) => t === 'P-39';
  const pms = pmsOf(tables, 'farm', 'farm.crop_rotation', known);
  const lab = pms.find((p) => p.group === 'harvesting_process');
  assert.deepEqual(lab.fresh.map((f) => f.id), ['farm.harvesting_process.steam_powered_thresher_machines']);
  assert.ok(pms.filter((p) => p.group !== 'harvesting_process').every((p) => p.fresh.length === 0));
  assert.match(pmPlate(lab), /pm-dot/); assert.match(pmPlate(lab), /New from technology: Steam/);
  // already running it: no dot
  const on = pmsOf(tables, 'farm', 'farm.crop_rotation+farm.harvesting_process.steam_powered_thresher_machines', known).find((p) => p.group === 'harvesting_process');
  assert.equal(on.fresh.length, 0); assert.doesNotMatch(pmPlate(on), /pm-dot/);
});

test('state row keeps Victoria 3 order: state, productivity, levels, owner, menu; then plates, staff, cash', () => {
  const h = stateRow({ id: 'b1', type: 'farm', stateName: 'Elelard', levels: 3, staff: 0.5, cash: 0.4, heads: 10500, productivity: 12, owner: { private: 1 },
    pms: pmsOf(tables, 'farm', 'farm.crop_rotation', (t) => t === 'P-39') });
  const at = (re) => h.search(re);
  const order = [/sr-state/, /sr-prod/, /sr-lv/, /sr-own/, /sr-menu/, /class="pms"/, /sr-staff/, /sr-cash/].map(at);
  assert.ok(order.every((x, i) => x > 0 && (i === 0 || x > order[i - 1])), `order ${order}`);
  assert.match(h, /10\.5K/); assert.match(h, /pm-dot/);
});

test('building groups: Victoria 3 Development, Rural, Urban (common/building_groups category); no separate Sector row', async () => {
  const { groupOf } = await import('../ui/screens/bmodel.js');
  const { filtersHtml, filterSites, UI } = await import('../ui/screens/blist.js');
  for (const [t, g] of [['school', 'development'], ['railway', 'development'], ['port', 'development'], ['powerstation', 'development'], ['construction', 'development'], ['trade_centre', 'development'],
    ['farm', 'rural'], ['coalmine', 'rural'], ['timbercamp', 'rural'], ['garment', 'urban'], ['tenements', 'urban'], ['stock_exchange', 'urban'], ['wagonyard', 'urban']]) assert.equal(groupOf(tables, t), g, t);
  const sites = [['farm', 'rural'], ['farm', 'rural'], ['school', 'development'], ['garment', 'urban']].map(([type, group], i) => ({ id: `b${i}`, type, group, sector: 'x', statusId: 'running', ownerKind: 'private', typeName: type, stateName: 's', methods: [] }));
  assert.deepEqual(filterSites(sites, { ...UI, group: 'rural', sector: 'all', status: 'all', owner: 'all', q: '' }).map((s) => s.type), ['farm', 'farm']);
  const h = filtersHtml(sites, { group: 'development' });
  assert.match(h, /data-bl-f="group" data-v="development" aria-pressed="true"/); assert.match(h, /title="Rural: [^"]*· 1 building type"/); assert.match(h, /title="All building groups · 3 building types"/);
  assert.match(h, /Filters<small>Development<\/small>/); assert.doesNotMatch(h, /data-bl-f="sector"/); assert.doesNotMatch(filtersHtml(sites, { filters: false }), /bl-fr/);
});
