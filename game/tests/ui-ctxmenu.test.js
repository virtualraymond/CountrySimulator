// Right-click menus (ui/kit/ctxmenu.js): each thing the player can right-click offers the next steps of a real workflow.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { menuFor, watchOf } from '../ui/kit/ctxmenu.js';
import { addWatch, KINDS } from '../ui/screens/watch.js';

const env = {
  me: 0,
  tables: {
    goods: { rows: [{ id: 'grain', name: 'Grain' }] },
    states: { rows: [{ id: 'S1', name: 'Northmark' }, { id: 'S2', name: 'Farshore' }] },
    buildings: { rows: [{ id: 'farm', name: 'Grain farm' }] },
    professions: { rows: [{ id: 'hands', name: 'Labourers' }] },
    laws: { rows: [{ id: 'trade.free', group: 'trade', groupName: 'Trade Policy' }] },
  },
  store: {
    static: { ids: { states: ['S1', 'S2'], nations: ['N0', 'N1'] }, stateNation: [0, 1], capital: [0, 1] },
    lists: { buildings: [{ id: 7, type: 'farm', state: 0 }, { id: 9, type: 'farm', state: 1 }] },
  },
};
const acts = (m) => m.items.filter((x) => !x.sep).map((x) => x.act);
const has = (m, act) => acts(m).some((a) => JSON.stringify(a) === JSON.stringify(act));
const label = (m, act) => m.items.find((x) => JSON.stringify(x.act) === JSON.stringify(act))?.label;

test('a good: open it, see prices on the map, trade orders, watch its price at the capital', () => {
  const m = menuFor({ open: 'good', args: { good: 'grain' } }, env);
  assert.equal(m.title, 'Grain');
  for (const a of [{ open: ['good', { good: 'grain' }] }, { open: ['map', { overlay: 'prices', good: 'grain' }] },
    { open: ['trade', { tab: 'routes', good: 'grain' }] }, { open: ['trade', { tab: 'overrides', good: 'grain' }] },
    { watch: { kind: 'price', good: 'grain', state: 'S1' } }]) assert.ok(has(m, a), JSON.stringify(a));
  // a good shown in a state watches that state's price
  assert.ok(has(menuFor({ open: 'good', args: { good: 'grain', state: 'S2' } }, env), { watch: { kind: 'price', good: 'grain', state: 'S2' } }));
});

test('a state: its tabs, and Build here only in your own states', () => {
  const own = menuFor({ open: 'state', args: { state: 'S1' } }, env);
  assert.equal(own.title, 'Northmark');
  for (const tab of ['markets', 'workforce', 'buildings', 'people']) assert.ok(has(own, { open: ['state', { state: 'S1', tab }] }), tab);
  assert.ok(has(own, { open: ['planner', { state: 'S1' }] }));
  const foreign = menuFor({ open: 'state', args: { state: 'S2' } }, env);
  const b = foreign.items.find((x) => /Build here/.test(x.label ?? ''));
  assert.ok(b.off && b.act == null, 'a foreign state shows Build here locked with its reason');
});

test('a building: page, find it in its state, expand, explain and watch its profit', () => {
  const m = menuFor({ open: 'building', args: { building: 7 } }, env);
  assert.equal(m.title, 'Grain farm, Northmark');
  for (const a of [{ open: ['building', { building: 7 }] }, { open: ['state', { state: 'S1', tab: 'buildings', building: 7 }] },
    { open: ['planner', { type: 'farm', state: 'S1', plan: true }] }, { pin: 'bprofit:7' }, { watch: { kind: 'building', building: 7 } }]) assert.ok(has(m, a), JSON.stringify(a));
  const foreign = menuFor({ open: 'building', args: { building: 9 } }, env);
  assert.ok(foreign.items.find((x) => x.label === 'Expand it')?.off);
});

test('a building type: build, room on the map, registry', () => {
  const m = menuFor({ open: 'planner', args: { type: 'farm', state: 'S1' } }, env);
  assert.ok(has(m, { open: ['planner', { type: 'farm', state: 'S1', plan: true }] }));
  assert.ok(has(m, { open: ['planner', { type: 'farm' }] }));
  assert.ok(has(m, { open: ['map', { overlay: 'room', type: 'farm' }] }));
});

test('a profession, a law group, a technology, a nation, a plain screen', () => {
  const p = menuFor({ open: 'workforce', args: { prof: 'hands', state: 'S1' } }, env);
  assert.ok(has(p, { open: ['map', { overlay: 'wages', prof: 'hands' }] }) && has(p, { open: ['map', { overlay: 'jobless', prof: 'hands' }] }));
  assert.equal(menuFor({ open: 'laws', args: { group: 'trade' } }, env).title, 'Trade Policy');
  assert.ok(has(menuFor({ open: 'techtree', args: { tech: 'steam' } }, env), { open: ['techtree', { tech: 'steam' }] }));
  assert.ok(has(menuFor({ open: 'diplomacy', args: { nation: 'N1' } }, env), { open: ['diplomacy', { nation: 'N1' }] }));
  assert.equal(label(menuFor({ open: 'money', args: { tab: 'budget' } }, env), { open: ['money', { tab: 'budget' }] }), 'Open Money');
});

test('a number: explain, Why?, watch; a price number also names its good', () => {
  const m = menuFor({ explain: 'price:S2:grain' }, env);
  assert.equal(m.title, 'Grain');
  assert.ok(has(m, { pin: 'price:S2:grain' }) && has(m, { why: 'explain:price:S2:grain' }));
  assert.equal(acts(m).filter((a) => a?.watch).length, 1, 'the same watch is offered once');
  assert.deepEqual(watchOf('balance:N0', env), { kind: 'treasury' });
  assert.equal(watchOf('balance:N1', env), null, 'only your own treasury is an Outliner row');
  assert.equal(watchOf('gdp:N0', env), null);
});

test('every watch the menu offers is one the Outliner accepts', () => {
  const ws = [menuFor({ explain: 'price:S1:grain' }, env), menuFor({ open: 'building', args: { building: 7 } }, env), menuFor({ explain: 'conf:N0' }, env)]
    .flatMap(acts).filter((a) => a?.watch).map((a) => a.watch);
  assert.ok(ws.length >= 3);
  for (const w of ws) { assert.ok(KINDS[w.kind], w.kind); assert.equal(addWatch([], w).length, 1); }
});

test('inside a side panel: Back when there is history, and Close; a Why? link follows its trail', () => {
  const m = menuFor({ inPanel: true, canBack: true }, env);
  assert.deepEqual(acts(m), [{ back: true }, { close: true }]);
  assert.deepEqual(acts(menuFor({ inPanel: true, canBack: false }, env)), [{ close: true }]);
  assert.ok(has(menuFor({ why: 'alert:famine' }, env), { why: 'alert:famine' }));
  assert.equal(menuFor({}, env).items.length, 0, 'nothing under the pointer: no menu');
});
