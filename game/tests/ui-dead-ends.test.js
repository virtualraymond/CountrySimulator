// UI dead ends (BACKLOG 19 Dec 2026): the shortage forecast opens on the short state with a Build button; the building page's loss line
// offers Subsidise; both building models read one core record.
import test from 'node:test';
import assert from 'node:assert/strict';
import { alertInfo } from '../ui/screens/alerts.js';
import { holdBackHtml } from '../ui/screens/building.js';
import { buildingCore } from '../ui/kit/bcore.js';
import { siteModel } from '../ui/screens/bmodel.js';
import { registryModel } from '../ui/screens/building.js';

test('shortage forecast: good card on the short state, Build a maker here, State', () => {
  const info = alertInfo({ kind: 'shortage-forecast', state: 'ethay', good: 'iron', weeks: 3, maker: 'iron_mine' });
  assert.deepEqual(info.levers.map((l) => [l.screen, l.args.state, l.args.good ?? l.args.type]),
    [['market', 'ethay', 'iron'], ['planner', 'ethay', 'iron_mine'], ['state', 'ethay', undefined]]);
});

test('a losing building offers Subsidise in "What holds this building back"; not when already subsidised', () => {
  const A = { bProfit: [-5], bRun: [1] };
  const b = { id: 1, type: 'farm', method: 'm' };
  const nu = { nation: 0, subsidy: { eligible: true, on: false } };
  assert.match(holdBackHtml({}, b, 's', {}, A, 0, null, true, nu), /data-nudge="subsidy"/);
  assert.doesNotMatch(holdBackHtml({}, b, 's', {}, A, 0, null, true, { nation: 0, subsidy: { eligible: true, on: true } }), /data-nudge="subsidy"/);
  assert.doesNotMatch(holdBackHtml({}, b, 's', {}, A, 0, null, false, nu), /data-nudge="subsidy"/);
});

test('the Buildings list and the State tab read one record: levels, level limit, staffing, owner', () => {
  const idx = (rows) => ({ rows, index: new Map(rows.map((r, i) => [r.id, i])) });
  const tables = { goods: idx([{ id: 'grain', name: 'Grain' }]), states: idx([{ id: 'S1', name: 'North' }]), buildings: idx([{ id: 'farm', name: 'Farm' }]),
    methods: idx([{ id: 'farm_a', building: 'farm', outputs: [{ good: 'grain', qty: 10 }], inputs: [] }]), nations: idx([{ id: 'N0', name: 'V' }]) };
  const store = { static: { ids: { states: ['S1'], nations: ['N0'], goods: ['grain'] }, stateNation: [0], capital: [0] },
    lists: { buildings: [{ id: 7, type: 'farm', state: 0, method: 'farm_a' }] },
    snap: { arrays: { bLevels: [4], bBuilt: [4], bMax: [6], bCap: [4.2], bEmp: [1], bNeed: [2], bOwn: [1], bProfit: [3] }, coming: [] } };
  const [s] = siteModel(store, tables, 0);
  const it = registryModel(store, tables, 0).sectors.flatMap((x) => x.types).flatMap((t) => t.items)[0];
  const c = buildingCore(store.snap.arrays, store.lists.buildings[0], 0);
  assert.deepEqual([s.levels, s.cap, s.staff, s.ownerKind === 'state'], [4, 6, 0.5, true]);
  assert.deepEqual([it.levels, it.cap, it.staff, it.stateOwned], [4, 6, 0.5, true]);
  assert.deepEqual([c.levels, c.limit, c.staff, c.own], [4, 6, 0.5, 1]);
});
