// Construction queue costs (17 Dec 2026): every site records what it pays (construction points and materials); the
// queue shows each project's paid, this week and still-to-pay figures and sums them for the government and private sides.
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadTables } from '../data/load.js';
import { createSim, runWeek } from '../core/tick.js';
import { Book, clearBook, settleBook } from '../core/market/clearing.js';
import { HOLDER } from '../core/money.js';
import { postSiteServiceBuys, queueSiteService, progress, compactSites } from '../core/finance/investment.js';
import { startOrder, ensureState, enqueue, startQueued } from '../core/fiscal/statebuild.js';
import { createHistory } from '../worker/history.js';
import { buildSnapshot } from '../worker/snapshot.js';
import { worksQueue } from '../worker/works-queue.js';
import { serviceOf, cpBillOf } from '../core/finance/construction.js';

const SRC = [new URL('../data/tables/', import.meta.url), new URL('../data/aurelith/', import.meta.url)];
const { tables, hash } = await loadTables(SRC);

test('a single burst of points does not set the whole construction forecast', () => {
  const sim = createSim({ tables, tablesHash: hash, seed: 'forecast' });
  const { world } = sim, ctx = { world, tables, scratch: {}, reason() {} };
  const n = tables.nations.rows.findIndex(r => r.playable !== false);
  const state = world.states.nation.indexOf(n);
  startOrder(ctx, n, { state, type: 'construction', size: 1 }, 1);
  const site = world.sites.at(-1);
  const hist = createHistory({ dims: world.dims });
  const row = () => worksQueue(sim, n, hist).sites.find(s => s.cancel?.site === site.id);
  site.crewWeeks = 100;
  site.workDone = 32;
  for (const points of [4, 4, 4, 4, 20, 0]) {
    site.cpWk = points;
    progress(ctx);
    hist.push(buildSnapshot(sim), world.sites);
    if (hist.projectWork(site).length === 4 && points === 4) assert.equal(row().weeksLeft, 13);
    if (points === 20) {
      assert.equal(site.workDone, 68);
      assert.equal(Math.ceil(row().left / site.cpLast), 2);
      assert.equal(row().paceWeeks, 4);
      assert.equal(row().pace, 8);
      assert.equal(row().weeksLeft, 4);
    }
  }
  assert.equal(row().weeksLeft, null);
  assert.deepEqual(hist.projectWork(site), [4, 4, 20, 0]);
});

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
      for (const x of ['paid', 'left']) {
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

test('all playable nations pay for 10 points through a 2 + 8 handoff, even after year-end cleanup', () => {
  const sim = createSim({ tables, tablesHash: hash, seed: 'handoff' });
  const { world } = sim, ctx = { world, tables, scratch: {}, reason() {}, alert() {} };
  const F = ensureState(world), k = serviceOf(tables);
  world.sites = [];
  world.credit.loans = [];
  const players = [];
  for (const [n, row] of tables.nations.rows.entries()) {
    if (row.playable === false) continue;
    const state = world.states.nation.indexOf(n);
    players.push(n);
    world.nations.treasury[n] = 1000;
    F.worksPaused[n] = F.worksAutoPause[n] = 0;
    const first = startOrder(ctx, n, { state, type: 'construction', size: 3 }, 3);
    const sites = world.sites.slice(first);
    sites[0].workDone = sites[0].crewWeeks - 2;
    world.politics.buildMult[state] = 1;
    const book = new Book();
    book.reset(state, k, true);
    book.addSell({ type: HOLDER.OWNERS, id: n, qty: 10 });
    postSiteServiceBuys(ctx, book, state, 7);
    assert.equal(world.nations.treasury[n], 1000, 'no advance');
    clearBook(ctx, book);
    queueSiteService(world, book, world.lawFx.stateBuild[n]);
    settleBook(ctx, book, 7);
    assert.equal(world.nations.treasury[n], 930);
    assert.deepEqual(sites.map(s => s.cpWk), [2, 8, 0]);
    assert.deepEqual(sites.map(s => s.cash), [0, 0, 0]);
  }
  assert.ok(players.length > 0);
  progress(ctx);
  compactSites(ctx);
  const snap = buildSnapshot(sim);
  for (const n of players) {
    const q = worksQueue(sim, n);
    assert.equal(q.sites.length, 2);
    assert.equal(q.spend.gov.week, 70);
    assert.equal(q.goods.gov.total, 70);
    assert.equal(snap.arrays.conGov[n], 70);
    assert.equal(snap.arrays.conPriv[n], 0);
  }
  progress(ctx);
  for (const n of players) assert.equal(worksQueue(sim, n).spend.gov.week, 0);
});

test('a finishing factory releases its share to a waiting order under every economic system', () => {
  const sim = createSim({ tables, tablesHash: hash, seed: 'handoff' });
  const { world } = sim, ctx = { world, tables, scratch: {}, reason() {} };
  const n = tables.nations.rows.findIndex(r => r.playable !== false);
  const state = world.states.nation.indexOf(n);
  const F = ensureState(world);
  F.worksPaused[n] = F.worksAutoPause[n] = F.forced[n] = 0;
  for (const share of [0.25, 0.5, 0.75, 0.9]) {
    world.lawFx.stateBuild[n] = share;
    F.queue = [];
    world.sites = [{ state, owner: n, ownerType: HOLDER.OWNERS, type: 'farm', cost: 1,
      cash: 1e6, credit: 0, workDone: 0, crewWeeks: 200, size: 1 }];
    startOrder(ctx, n, { state, type: 'furniture', size: 1 }, 1);
    const first = world.sites.at(-1);
    first.workDone = first.crewWeeks - 0.25;
    enqueue(ctx, n, { state, type: 'furniture' });
    startQueued(ctx, n);
    assert.equal(F.queue.length, 0);
    assert.equal(world.sites.length, 3);
  }
});

test('a front batch receives points the week it is ordered, ahead of live priority work', () => {
  const sim = createSim({ tables, tablesHash: hash, seed: 'front' });
  const { world } = sim, ctx = { world, tables, scratch: {}, reason() {} };
  const n = tables.nations.rows.findIndex(r => r.playable !== false);
  const state = world.states.nation.indexOf(n);
  ensureState(world).worksPaused[n] = 0;
  startOrder(ctx, n, { state, type: 'construction', size: 1, priority: true }, 1);
  sim.inbox.push({ kind: 'state_build', nation: tables.nations.rows[n].id,
    args: { state: tables.states.rows[state].id, type: 'construction', size: 10, front: true } });
  runWeek(sim);
  const batch = world.sites.filter(s => s.front);
  assert.equal(batch.length, 10);
  assert.ok(batch[0].cpLast > 0);
  assert.equal(worksQueue(sim, n).sites.find(s => s.public).cancel.site, batch[0].id);
});

test('auto-pause reserves only available money for priority work and releases unfilled bids', () => {
  const sim = createSim({ tables, tablesHash: hash, seed: 'cash' });
  const { world } = sim, ctx = { world, tables, scratch: {}, reason() {} };
  const n = tables.nations.rows.findIndex(r => r.playable !== false);
  const state = world.states.nation.indexOf(n), F = ensureState(world);
  world.sites = [];
  F.worksPaused[n] = 0;
  F.worksAutoPause[n] = 1;
  world.nations.treasury[n] = 35;
  startOrder(ctx, n, { state, type: 'construction', size: 2 }, 2);
  world.sites[1].priority = true;
  for (const supply of [0, 2, 10]) {
    const book = new Book();
    book.reset(state, serviceOf(tables), true);
    book.addSell({ type: HOLDER.OWNERS, id: n, qty: supply });
    postSiteServiceBuys(ctx, book, state, 7);
    clearBook(ctx, book);
    queueSiteService(world, book);
    settleBook(ctx, book, 7);
    assert.equal(world.nations.treasury[n], supply === 0 ? 35 : supply === 2 ? 21 : 0);
    assert.deepEqual(world.sites.map(s => s.cash), [0, 0]);
  }
  assert.deepEqual(world.sites.map(s => s.cpWk), [0, 5]);
  assert.equal(F.worksPaused[n], 2);
});
