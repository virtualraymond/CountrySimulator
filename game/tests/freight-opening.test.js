import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HOLDER } from '../core/money.js';
import { Book } from '../core/market/clearing.js';
import { calculate, dependencies } from '../core/market/clearingTrade.js';
import { siteQuantity } from '../core/finance/investment.js';

const equal = (a, b) => assert.ok(Math.abs(a - b) <= 1e-12 + Math.max(Math.abs(a), Math.abs(b)) * 1e-9, a + ' vs ' + b);
function cell(s) {
  const input = new Book(2);
  input.reset(s, 0, false);
  input.cover = 13;
  return { input, incoming: [], options: { base: 1, cover: 13, eta: 4 } };
}
function context(routes) {
  const world = { dims: { nStates: 3, nGoods: 1 }, states: { nation: [0, 0, 0] }, nations: { econ: [1] },
    markets: { price: [1, 1, 1], pe: [1, 1, 1] }, trade: { routes } };
  return { world, tables: { goods: { rows: [{ id: 'grain' }] } } };
}
const buy = (a, k, q) => a.addBuyAt(HOLDER.TRADER, 0, q, 10, 4, -1, -1, k);

test('source awards feed local buyers once in either state order', () => {
  for (const a of [0, 2]) for (const local of [0, 6, 10]) {
    const b = 1, c = 2 - a;
    const routes = [{ key: 'ab', src: a, dst: b, good: 0, nation: 0 }, { key: 'bc', src: b, dst: c, good: 0, nation: 0 }];
    const ctx = context(routes), cells = [0, 1, 2].map(cell);
    cells[a].input.addSellAt(HOLDER.BUILDING, 0, 10, -1, 0);
    buy(cells[a].input, 0, 10);
    cells[b].incoming.push(0);
    if (local) cells[b].input.addBuyAt(HOLDER.HOUSEHOLDS, 0, local, 10, 2, -1, -1, -1);
    else buy(cells[b].input, 1, 10);
    cells[c].incoming.push(1);
    const bids = [10, local ? 0 : 10], confirmed = [0, 0], budget = [100];
    for (const i of dependencies(cells, routes, bids, [0, 1, 2], 1)) {
      calculate(ctx, cells[i], bids, confirmed, budget, i);
      const result = cells[i].result;
      for (let j = 0; j < result.nBuy; j++) if (result.bType[j] === HOLDER.HOUSEHOLDS)
        budget[0] -= result.bGot[j] * result.pStar;
    }
    equal(confirmed[0], 10);
    equal(confirmed[1], 0);
    equal(cells[b].result.soldTotal, local);
    equal(cells[b].result.shelfLeft, 10 - local);
    equal(budget[0], 100 - local * cells[b].result.pStar);
  }
});

test('tied traders split ten equally regardless of order', () => {
  for (const first of [0, 1]) {
    const a = cell(0), confirmed = [0, 0];
    a.input.addSellAt(HOLDER.BUILDING, 0, 10, -1, 0);
    for (const k of [first, 1 - first]) buy(a.input, k, 8);
    calculate(context([]), a, [8, 8], confirmed, [], 0);
    equal(confirmed[0], 5); equal(confirmed[1], 5);
  }
});

test('site commitments consume available credit once', () => {
  equal(siteQuantity(10, 3, 7, 4, 2), 3);
  equal(siteQuantity(10, 3, 0, 4, 2), 0);
});

test('local-only receipts do not amplify impossible export demand', () => {
  const results = [];
  for (const volume of [1,100]) {
    const ctx = context([{nation:0},{nation:1}]), c = cell(1);
    c.incoming.push(0);
    c.input.addSellAt(HOLDER.BUILDING,0,1,-1,0);
    c.input.addBuyAt(HOLDER.BUILDING,1,5,1.25,2,-1,0,-1);
    c.input.addBuyAt(HOLDER.TRADER,1,volume,1.75,4,-1,-1,1);
    const confirmed = [10,0];
    calculate(ctx,c,[0,volume],confirmed,[],1);
    equal(c.result.bGot[0],5);
    equal(confirmed[1],1);
    results.push(c.result.pStar);
  }
  equal(results[0],results[1]);
});
