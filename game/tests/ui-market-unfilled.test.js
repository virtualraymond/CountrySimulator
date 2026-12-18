// Market > Unfilled tab: goods whose buy orders went unfilled, each with why trade did not fill them, and the buttons to act.
import test from 'node:test';
import assert from 'node:assert/strict';
import { marketModel, unfilledModel, unfilledHtml, ufPlateHtml, ufCause, MK_TABS } from '../ui/screens/market.js';

// three goods, two own states (0, 1) and a foreign one (2)
function world(routes) {
  const tables = { goods: { rows: [{ id: 'grain', name: 'Grain', basePrice: 10 }, { id: 'coal', name: 'Coal', basePrice: 10 }, { id: 'iron', name: 'Iron', basePrice: 10 }] } };
  const nG = 3, c = (a) => a;   // index = state * nG + good
  const store = {
    static: { ids: { goods: ['grain', 'coal', 'iron'], states: ['A', 'B', 'C'] }, stateNation: [0, 0, 1], capital: [0] },
    snap: { arrays: {
      price: c([10, 10, 10, 10, 10, 10, 10, 10, 10]), band: c([1, 0, 0, 0, 0, 0, 0, 0, 0]),
      supply: c([5, 10, 2, 0, 10, 4, 9, 9, 9]), demand: c([10, 10, 4, 0, 10, 4, 9, 9, 9]),
      fill: c([0.5, 1, 0.5, 1, 1, 1, 1, 1, 1]) } , trade: { routes } },
  };
  return { store, tables, nG };
}

test('the Unfilled tab sits in the market tab strip and is drawn by the market screen', () => {
  const t = MK_TABS.find((x) => x.id === 'unfilled');
  assert.ok(t && !t.trade);
});

test('each unfilled good names why trade did not fill it; filled goods are left out', () => {
  const routes = [
    { key: 1, nation: 1, good: 0, src: 2, dst: 0, flow: 0, target: 0, order: 0, bought: 0, blocked: 'embargo' },   // grain into A: blocked
    { key: 2, nation: 0, good: 2, src: 2, dst: 0, flow: 1, target: 4, order: 1, bought: 1, blocked: null },        // iron into A: ramping
  ];
  const { store, tables } = world(routes);
  const u = unfilledModel(store, tables, 0, marketModel(store, tables, 0));
  assert.deepEqual(u.rows.map((r) => r.gid), ['grain', 'iron']);   // coal fully filled: not listed; grain worth more first
  const grain = u.rows[0], iron = u.rows[1];
  assert.equal(grain.cause, 'blocked'); assert.equal(grain.block, 'embargo');
  assert.equal(grain.lost, 5); assert.equal(grain.lostV, 50); assert.ok(grain.states[0].rationed);
  assert.equal(iron.cause, 'ramp');
  assert.equal(u.blocked, 1); assert.equal(u.value, 70);
  const html = unfilledHtml(u, { opened: new Set(['grain']) });
  assert.match(html, /Blocked: embargo/);
  assert.match(html, /Imports growing/);
  // the player can act from the row: trade orders, routes, the good
  assert.match(html, /data-open="trade"[^>]*tab&quot;:&quot;overrides/);
  assert.match(html, /tab&quot;:&quot;routes/);
  assert.match(ufPlateHtml(u), /of orders unfilled a week/);
});

test('cause order: no route, traders short, at full flow', () => {
  assert.equal(ufCause([]).cause, 'none');
  assert.equal(ufCause([{ flow: 5, target: 5, order: 5, bought: 2 }]).cause, 'short');
  assert.equal(ufCause([{ flow: 5, target: 5, order: 5, bought: 5 }]).cause, 'full');
  // a blocked route next to a working one: the working one is what matters
  assert.equal(ufCause([{ flow: 5, target: 5, order: 5, bought: 5 }, { flow: 0, target: 0, order: 0, bought: 0, blocked: 'export_ban' }]).cause, 'full');
});

test('everything filled shows an empty message, not an empty list', () => {
  const { store, tables } = world([]);
  store.snap.arrays.fill = [1, 1, 1, 1, 1, 1, 1, 1, 1];
  const u = unfilledModel(store, tables, 0, marketModel(store, tables, 0));
  assert.equal(u.rows.length, 0);
  assert.match(unfilledHtml(u), /Every buy order/);
});
