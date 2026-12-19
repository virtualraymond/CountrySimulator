// Construction queue costs (17 Dec 2026): every site records what it pays (construction points and materials); the
// queue shows each project's paid, this week and still-to-pay figures and sums them for the government and private sides.
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadTables } from '../data/load.js';
import { createSim, runWeek } from '../core/tick.js';
import { worksQueue } from '../worker/works-queue.js';
import { serviceOf, cpBillOf } from '../core/finance/construction.js';

const SRC = [new URL('../data/tables/', import.meta.url), new URL('../data/aurelith/', import.meta.url)];
const { tables, hash } = await loadTables(SRC);

test('sites record what they pay; the queue sums it per side', () => {
  const sim = createSim({ tables, tablesHash: hash, seed: 'wc' });
  for (let k = 0; k < 6; k++) runWeek(sim);
  const w = sim.world;
  const paid = (w.sites ?? []).filter((s) => (s.paid ?? 0) > 0);
  assert.ok(paid.length > 0, 'some site has paid for points or materials');
  for (const s of paid) assert.ok(s.paid >= (s.payLast ?? 0) - 1e-9, 'paid in all covers this week');
  let checked = 0;
  for (let n = 0; n < w.nations.ownersCash.length; n++) {
    const q = worksQueue(sim, n);
    for (const side of ['gov', 'priv']) {
      const rows = q.sites.filter((s) => s.public === (side === 'gov'));
      for (const x of ['week', 'paid', 'left']) {
        const sum = rows.reduce((a, s) => a + s.cost[x], 0);
        assert.ok(Math.abs(sum - q.spend[side][x]) < 1e-6 * Math.max(1, sum), `${side} ${x} sums its projects`);
      }
      for (const s of rows) assert.ok(s.cost.left >= 0 && s.cost.paid >= 0 && s.cost.week >= 0);
      checked += rows.length;
    }
  }
  assert.ok(checked > 0, 'projects under way');
});

test('Goods for Construction: each side\'s goods and wages add up to what its sites paid this week, and the hover renders', async () => {
  const { goodsTipHtml } = await import('../ui/screens/works.js');
  const sim = createSim({ tables, tablesHash: hash, seed: 'wg' });
  for (let k = 0; k < 6; k++) runWeek(sim);
  let checked = 0;
  for (let n = 0; n < sim.world.nations.ownersCash.length; n++) {
    const q = worksQueue(sim, n);
    for (const side of ['gov', 'priv']) {
      const o = q.goods[side], parts = o.wage + o.lines.reduce((a, x) => a + x.value, 0);
      assert.ok(Math.abs(o.total - q.spend[side].week) < 1e-6 * Math.max(1, o.total), `${side} total is the week's spend`);
      assert.ok(Math.abs(parts - o.total) < 0.01 * o.lines.length + 1e-6 * Math.max(1, o.total), `${side} lines add up (${parts} vs ${o.total})`);
      if (o.total > 0) checked++;
    }
    const html = goodsTipHtml(tables, q);
    assert.match(html, /Goods for Construction/); assert.match(html, /Government Construction:/); assert.match(html, /Private Construction:/);
  }
  assert.ok(checked > 0, 'some side paid for construction');
});

test('Victoria 3 payment: a point costs only the goods it uses; private sites pay that for their points, the treasury pays the sector\'s staff', () => {
  const sim = createSim({ tables, tablesHash: hash, seed: 'wp' });
  for (let k = 0; k < 6; k++) runWeek(sim);
  const w = sim.world;
  let checked = 0;
  for (let n = 0; n < w.nations.ownersCash.length; n++) {
    const bill = cpBillOf(w, n);
    if (!bill) continue;
    assert.equal(bill.wage, 0, 'no wage in a point\'s price');
    const s0 = w.states.nation.indexOf(n), q = worksQueue(sim, n);
    const nK = w.services.band.length / w.dims.nStates, k = serviceOf(tables);
    const price = w.services.price[s0 * nK + k], goods = Object.values(bill.goods).reduce((a, x) => a + x, 0);
    assert.ok(Math.abs(price - goods) < 1e-6 * Math.max(1, price), `price ${price} is the goods of a point ${goods}`);
    assert.equal(q.goods.priv.wage, 0); assert.equal(q.goods.gov.wage, 0);
    checked++;
  }
  assert.ok(checked > 0);
  // the construction sector is the treasury's: its staff are paid whatever its points earn (its cash never stays short)
  for (const bd of w.buildings) if (bd.type === 'construction' && bd.built > 0) assert.ok((bd.cash ?? 0) > -1e-6, `sector ${bd.id} is covered (${bd.cash})`);
});
