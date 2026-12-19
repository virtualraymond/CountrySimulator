import test from 'node:test';
import assert from 'node:assert/strict';
import { registryModel, registryHtml, pageHtml, buildingIndex } from '../ui/screens/building.js';
import { createList } from '../ui/screens/blist.js';

const store = {
  static: { ids: { states: ['port', 'bay'] }, stateNation: [0, 1] },
  snap: { arrays: {} },
  lists: { buildings: ['port', 'bay'].map((sid, state) => ({ id: sid + ':farm', state, type: 'farm', method: 'basic' })) },
};
const tables = { buildings: { rows: [{ id: 'farm', name: 'Grain farm' }] }, methods: { rows: [
  { id: 'basic', building: 'farm', outputs: [{ good: 'grain' }] },
] } };
function links(html) {
  return [...html.matchAll(/data-open="planner" data-args="([^"]+)"/g)].map(m => JSON.parse(m[1].replaceAll('&quot;', '"')));
}

test('National and state type links keep planning separate from comparison', () => {
  const rows = state => links(registryHtml(registryModel(store, tables, 0, { state }), { state }));
  assert.deepEqual(rows(null), [{ type: 'farm', plan: false }, { type: 'farm', plan: true }]);
  assert.deepEqual(rows(0), [{ type: 'farm', plan: false, state: 'port' }, { type: 'farm', plan: true, state: 'port' }]);
  assert.deepEqual(rows(1), [{ type: 'farm', plan: false }]);
});

test('Operation retains the market relationship and opens market for method goods', () => {
  const context = { good: 'grain', role: 'output' };
  const html = pageHtml(store, tables, 0, 0, {}, context);
  assert.deepEqual(links(html), [{ type: 'farm', plan: false, ...context }, { type: 'farm', plan: true, state: 'port', ...context }]);
  assert.equal(html.match(/data-open="market"/g).length, 2);
  assert.equal(buildingIndex(store, { building: 'gone' }, 0), -1);
});

test('Registry and report state are restored per visit without shared references', () => {
  const { captureVisit, restoreVisit } = createList('panel');
  const original = captureVisit();
  const view = { type: 'farm', q: 'mill', group: 'rural', owner: 'state', view: 'type', filters: false, open: ['farm'], rowsOpen: ['b1'], shut: ['works'], sector: 'land', status: 'losing', sort: { key: 'profit', dir: -1 } };
  restoreVisit(view);
  const captured = captureVisit();
  restoreVisit(original);
  assert.deepEqual(captured, view);
  assert.deepEqual(captureVisit(), original);
});
