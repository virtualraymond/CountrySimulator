// Local Prices shows trade (markets-trade.md, Screens): each state's row lists imports and exports beside what it makes and
// uses; its balance is sell orders minus buy orders (traders included), the same figure the Market goods row adds up.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { localRows } from '../ui/screens/gmodel.js';
import { localHtml } from '../ui/screens/good.js';

const store = { static: { ids: { goods: ['iron'], states: ['a', 'b'], nations: ['n'] }, goodsBase: [1], stateNation: [0, 0], capital: [0] },
  snap: { arrays: { price: [1.1, 0.9], made: [0, 80], used: [53, 20], supply: [41, 80], demand: [53, 61], shippedIn: [41, 0], shippedOut: [0, 41],
  } }, lists: { buildings: [] } };
const tables = { states: { rows: [{ id: 'a', name: 'Alpha' }, { id: 'b', name: 'Beta' }] } };

test('Local Prices: imports and exports per state, balance is sell minus buy orders', async () => {
  let rows = null;
  rows = localRows(store, tables, 0, 'iron');
  assert.ok(rows?.length === 2, 'rows for both states');
  const [a, b] = rows;
  assert.equal(a.imp, 41); assert.equal(b.exp, 41);
  assert.equal(a.balance, 41 - 53, 'the importer: sell orders - buy orders, a shortage even though all it got was used');
  assert.equal(b.balance, 80 - 61, 'the exporter: sell orders - buy orders');
  const html = localHtml({ local: rows, row: { price: 1 }, buildType: null });
  assert.match(html, /Imports/); assert.match(html, /Exports/); assert.match(html, /↓41/); assert.match(html, /↑41/);
});

test('Local Prices: Levels shows built + queued, the queue counting only types that make the good', () => {
  const s = { ...store, snap: { ...store.snap, coming: [{ type: 'mill', state: 1, size: 2 }, { type: 'farm', state: 1, size: 5 }] } };
  const t = { ...tables, methods: { rows: [{ id: 'm1', building: 'mill', outputs: [{ good: 'iron', qty: 1 }] }, { id: 'f1', building: 'farm', outputs: [{ good: 'grain', qty: 1 }] }] } };
  const rows = localRows(s, t, 0, 'iron');
  assert.equal(rows[0].queued, 0); assert.equal(rows[1].queued, 2, 'two mill levels coming in Beta; the farm makes no iron');
  assert.match(localHtml({ local: rows, row: { price: 1 }, buildType: null }), /<b>0<\/b><small[^>]*>\+2<\/small>/);
});

test('Local Prices explains queue shortcuts only when a state has a build button', () => {
  const m = { local: localRows(store, tables, 0, 'iron'), row: { price: 1 }, buildType: { type: 'mine', name: 'Mine' } };
  assert.doesNotMatch(localHtml(m), /Ctrl|data-build-direct/);
  m.local[1].host = true;
  const html = localHtml(m);
  assert.match(html, /Ctrl\+click queues 10.*Alt\+click puts 1 first.*Ctrl\+Alt\+click puts 10 first/);
  assert.match(html, /data-build-direct="[^"]*state&quot;:&quot;b&quot;/);
});
