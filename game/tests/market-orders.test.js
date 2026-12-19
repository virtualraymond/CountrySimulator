// Good page "Sold by" / "Bought by" (worker/orders.js): every order in the player's states gets its own row, no "Other",
// and the rows add up to the market's own totals (markets.demand = buy orders, markets.supply = sell orders).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadTables } from '../data/load.js';
import { createSim, runWeek } from '../core/tick.js';
import { ordersTally, ordersRows } from '../worker/orders.js';
import { explain, sumLines } from '../worker/explain/index.js';
import { marketHtml } from '../ui/screens/market.js';
import { mktBoxHtml } from '../ui/screens/goodcard.js';
import { ordersHtml } from '../ui/screens/good.js';

const G = (p) => new URL(`../${p}`, import.meta.url);

test('weekly order numbers open the same breakdown in the goods list and national market box', () => {
  const row = { gid: 'tea', name: 'Tea', supply: 1706, demand: 2091, cat: 'luxury' };
  const list = marketHtml({ categories: [{ cat: row.cat, rows: [row] }], services: [] });
  for (const html of [list, mktBoxHtml(row)]) {
    for (const side of ['buy', 'sell']) assert.ok(html.includes(`data-explain="marketorders:${side}:tea"`));
  }
  assert.doesNotMatch(mktBoxHtml({ title: 'World Market', supply: 99 }), /marketorders/);
});

test('orders breakdown: rows add up to the market totals, with no Other row', async () => {
  const { tables, hash } = await loadTables([G('data/tables/'), G('data/aurelith/')]);
  const sim = createSim({ tables, tablesHash: hash, seed: '1', startYear: 1836 });
  const w = sim.world, me = 0, tally = ordersTally(() => me);
  for (let k = 0; k < 3; k++) runWeek(sim, { observe: tally.observe });
  const nG = w.dims.nGoods, kinds = new Set();
  let checked = 0;
  for (let g = 0; g < nG; g++) {
    let dem = 0, ord = 0;
    for (let s = 0; s < w.dims.nStates; s++) if (w.states.nation[s] === me) { dem += w.markets.demand[s * nG + g]; ord += w.markets.sellOrd?.[s * nG + g] ?? 0; }
    const o = ordersRows(w, tables, tally, g, me);
    assert.equal(o.week, w.week - 1);
    assert.ok(Math.abs(o.buyTotal - dem) <= 1e-6 * Math.max(1, dem), `${tables.goods.rows[g].id} buy ${o.buyTotal} vs ${dem}`);
    assert.ok(Math.abs(o.normalTotal - ord) <= 1e-6 * Math.max(1, ord), `${tables.goods.rows[g].id} normal ${o.normalTotal} vs ${ord}`);
    for (const r of [...o.buy, ...o.sell]) { kinds.add(r.kind); assert.notEqual(r.kind, 'other', `${tables.goods.rows[g].id}: unnamed placer`); }
    if (dem > 0) checked++;
  }
  assert.ok(checked > 10);
  assert.ok(kinds.has('pops') && kinds.has('building'), [...kinds].join(','));
  for (const [axis, market] of [[tables.goods.rows, w.markets], [tables.services.rows, w.services]]) {
    for (const [i, { id }] of axis.entries()) {
      if (id === 'construction') continue;
      for (const side of ['sell', 'buy']) {
        const values = side === 'sell' ? market.supply : market.demand;
        let total = 0;
        for (let s = 0; s < w.dims.nStates; s++) if (w.states.nation[s] === me) total += values[s * axis.length + i];
        const key = `marketorders:${side}:${id}`;
        const entry = explain({ sim, me, orders: tally }, key);
        assert.equal(entry.value, total, key);
        assert.equal(sumLines(entry.lines), total, key);
        assert.ok(!entry.lines.some(l => l.key.startsWith('state')), key);
        assert.equal(sumLines(explain({ sim, me }, key).lines), total, key);
      }
    }
  }
  // the page draws one row per placer
  const g = tables.goods.rows.findIndex((r) => r.id === 'grain');
  const html = ordersHtml({ name: 'Grain', tables, makers: [], users: [] }, ordersRows(w, tables, tally, g, me));
  assert.ok(!/Other (buyers|sellers)/.test(html) && /Pop Needs/.test(html), html.slice(0, 300));
});
