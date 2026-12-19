// Right-click menus (ui/kit/ctxmenu.js): each thing the player can right-click offers the next steps of a real workflow.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { menuFor, watchOf, linkOf } from '../ui/kit/ctxmenu.js';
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
  assert.equal(label(menuFor({ open: 'money', args: { tab: 'budget' } }, env), { open: ['money', { tab: 'budget' }] }), 'Open Budget');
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

const idx = (rows) => ({ rows, index: new Map(rows.map((r, i) => [r.id, i])) });
test('a good, as Victoria 3: Information, Outliner, its two tariff strips, then the types that make and use it with your levels', () => {
  const e = {
    me: 0,
    tables: {
      ...env.tables,
      nations: { rows: [{ id: 'N0', name: 'Varenia' }] },
      buildings: { rows: [{ id: 'farm', name: 'Grain farm' }, { id: 'mill', name: 'Food industries' }, { id: 'brew', name: 'Brewery', unlockTechs: ['t_brew'] }] },
      methods: idx([
        { id: 'farm_a', building: 'farm', outputs: [{ good: 'grain', qty: 10 }], inputs: [] },
        { id: 'mill_a', building: 'mill', outputs: [], inputs: [{ good: 'grain', qty: 5 }] },
        { id: 'brew_a', building: 'brew', outputs: [], inputs: [{ good: 'grain', qty: 3 }] },
      ]),
    },
    store: {
      ...env.store,
      static: { ...env.store.static, ids: { ...env.store.static.ids, goods: ['grain'], techs: ['t_brew'] } },
      lists: { buildings: [{ id: 7, type: 'farm', state: 0, method: 'farm_a' }, { id: 8, type: 'mill', state: 0, method: 'mill_a' }],
        tariffs: { imp: [0], exp: [0], impWk: [-1e5], expWk: [-1e5], nG: 1, caps: [{ impT: 0.2, impS: 0.1, expT: 0.2, expS: 0.1 }] } },
      snap: { arrays: { bLevels: [4, 2], tech: [0] } },
    },
  };
  const m = menuFor({ open: 'good', args: { good: 'grain' } }, e);
  assert.equal(m.title, 'Grain in the Varenia market');
  assert.equal(m.items[0].label, 'Information');
  assert.ok(has(m, { watch: { kind: 'price', good: 'grain', state: 'S1' } }));
  assert.equal(label(m, { watch: { kind: 'price', good: 'grain', state: 'S1' } }), 'Pin to Outliner');
  // pinned already: the same line unpins
  const pinned = menuFor({ open: 'good', args: { good: 'grain' } }, { ...e, watched: (w) => w.good === 'grain' });
  assert.equal(label(pinned, { unwatch: { kind: 'price', good: 'grain', state: 'S1' } }), 'Unpin from Outliner');
  // grain carries no consumption duty: the line is there, greyed with the reason
  assert.equal(m.items.find((x) => x.label === 'Add Consumption Tax')?.off, 'not dutiable');
  const heads = m.items.filter((x) => x.sep).map((x) => x.title);
  assert.deepEqual(heads, ['Tariffs', 'Produced in', 'Consumed in']);
  assert.deepEqual(m.items.filter((x) => x.tariff).map((x) => x.tariff), ['import', 'export']);
  const farm = m.items.find((x) => x.label === 'Expand Grain farm'), mill = m.items.find((x) => x.label === 'Expand Food industries'), brew = m.items.find((x) => x.label === 'Expand Brewery');
  // Expand opens Construction on the type (the player picks the state); the count opens your levels (Construction when you have none)
  assert.equal(farm.count, '4'); assert.deepEqual(farm.act, { open: ['planner', { type: 'farm', good: 'grain', role: 'output' }] }); assert.deepEqual(farm.countAct, { open: ['building', { type: 'farm' }] });
  assert.equal(mill.count, '2');
  assert.equal(brew.count, '0'); assert.match(brew.off, /^needs /); assert.deepEqual(brew.countAct, { open: ['planner', { type: 'brew' }] });
  assert.ok(m.items.indexOf(mill) < m.items.indexOf(brew), 'open types before locked ones');
});

test('a dutiable good: Add Consumption Tax at the start rate, Remove when one is set', () => {
  const st = (rate) => ({ ...env, tables: { ...env.tables, goods: { rows: [{ id: 'tea', name: 'Tea' }] } },
    store: { ...env.store, static: { ...env.store.static, ids: { ...env.store.static.ids, goods: ['tea'] } }, snap: { arrays: { dutyRate: [rate], taxOn: [1, 1, 1, 0, 0], taxOpen: [1, 1, 1, 1, 1] } } } });
  const add = menuFor({ open: 'good', args: { good: 'tea' } }, st(0)).items.find((x) => x.act?.duty);
  assert.equal(add.label, 'Add Consumption Tax (10%)'); assert.deepEqual(add.act, { duty: { good: 'tea', rate: 0.1 } });
  const rem = menuFor({ open: 'good', args: { good: 'tea' } }, st(0.15)).items.find((x) => x.act?.duty);
  assert.equal(rem.label, 'Remove Consumption Tax (15%)'); assert.deepEqual(rem.act, { duty: { good: 'tea', rate: 0 } });
});

test('a right-click anywhere on a goods row reads as the good, not only on its name (Raymond, 18 Dec 2026)', () => {
  assert.deepEqual(linkOf({ dataset: { good: 'grain', key: 'grain' } }), { open: 'good', args: { good: 'grain' } });
  assert.deepEqual(linkOf({ dataset: { open: 'trade', args: '{"tab":"routes","good":"grain"}' } }), { open: 'trade', args: { tab: 'routes', good: 'grain' } });
  assert.deepEqual(linkOf(null), { open: null, args: {} });
  const m = menuFor({ ...linkOf({ dataset: { good: 'grain' } }), inPanel: true }, env);
  assert.equal(m.title, 'Grain'); assert.ok(has(m, { open: ['good', { good: 'grain' }] }));
});
