import { economyFixture } from './economy-fixture.js';
// Works queue orders (17 Dec 2026): state_build_move and state_build_cancel on the nation's waiting state projects
// (core/fiscal/statebuild.js). Index counts the nation's own waiting items; nothing is paid before a project starts,
// so cancelling one moves no money. Light: chain, one seed, no weeks run.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadTables } from '../data/load.js';
import { dateOf } from '../core/state.js';
import { createSim } from '../core/tick.js';
import { compactSites, progress } from '../core/finance/investment.js';
import { startQueued } from '../core/fiscal/statebuild.js';
import { LINE, N_LINE } from '../core/fiscal/consts.js';
import { worksQueue, siteCancellation } from '../worker/works-queue.js';
import { HOLDER, pay, moneyTotal } from '../core/money.js';
import { COMMANDS } from '../core/fiscal/index.js';

const MAPS = new URL('../maps/', import.meta.url);
const { tables: T5 } = await loadTables([new URL('testmodel/', MAPS), economyFixture('chain')]);
const S = (id) => T5.states.index.get(id);
const A = 0;

function setup() {
  const sim = createSim({ tables: T5, tablesHash: 'h', seed: '1', startYear: 1836 });
  const alerts = [], reasons = [];
  const ctx = { world: sim.world, tables: sim.tables, rng: sim.rng, date: dateOf(3, sim.world.startYear), scratch: {},
    alerts, reasons, issue() {}, reason(r) { reasons.push(r); }, alert(a) { alerts.push(a); } };
  return { sim, ctx, F: sim.world.fiscal };
}
const cmd = (ctx, kind, args, nation = 't5_a') => COMMANDS[kind](ctx, { kind, nation, args });
const rejects = (ctx) => ctx.alerts.filter((a) => a.kind === 'command-rejected').map((a) => a.code);
const mine = (F, n = A) => F.queue.filter((q) => q.nation === n).map((q) => `${T5.states.rows[q.state].id}:${q.size}`);

test('front orders enter the current allocation while ordinary orders wait, respecting pause', () => {
  const { ctx, F, sim } = setup();
  const order = { state: 't5_a0', type: 'wagons', size: 1 };
  cmd(ctx, 'state_build', order);
  cmd(ctx, 'state_build', { ...order, front: true });
  cmd(ctx, 'set_works_pause', { paused: true });
  startQueued(ctx, A, { frontOnly: true });
  assert.equal(F.queue.length, 2);
  cmd(ctx, 'set_works_pause', { paused: false });
  startQueued(ctx, A, { frontOnly: true });
  assert.equal(F.queue.length, 1);
  assert.ok(sim.world.sites.at(-1).front);
  assert.ok(!F.queue[0].front);
});

/** three waiting wagons projects of nation A (sizes 1, 2, 3 tell them apart) with a foreign item between them. */
function three() {
  const t = setup();
  cmd(t.ctx, 'state_build', { state: 't5_a0', type: 'wagons', size: 1 });
  t.F.queue.push({ nation: 1, state: S('t5_b3'), type: 'wagons', size: 9, week: 0, priority: 0 });   // another nation's item
  cmd(t.ctx, 'state_build', { state: 't5_a0', type: 'wagons', size: 2 });
  cmd(t.ctx, 'state_build', { state: 't5_a0', type: 'wagons', size: 3 });
  assert.deepEqual(rejects(t.ctx), []);
  assert.deepEqual(mine(t.F), ['t5_a0:1', 't5_a0:2', 't5_a0:3']);
  return t;
}

test('state_build_move: up and down swap with the own neighbour; other nations\' items stay put', () => {
  const { ctx, F } = three();
  cmd(ctx, 'state_build_move', { index: 2, dir: 'up' });
  assert.deepEqual(mine(F), ['t5_a0:1', 't5_a0:3', 't5_a0:2']);
  cmd(ctx, 'state_build_move', { index: 0, dir: 'down', state: 't5_a0', type: 'wagons' });
  assert.deepEqual(mine(F), ['t5_a0:3', 't5_a0:1', 't5_a0:2']);
  assert.equal(F.queue[1].nation, 1);                                     // the foreign item keeps its place
  assert.equal(F.queue[1].size, 9);
  assert.deepEqual(rejects(ctx), []);
});

test('state_build_move: top and bottom move an item first / last among the own items (Victoria 3 alt-click)', () => {
  const { ctx, F } = three();
  cmd(ctx, 'state_build_move', { index: 2, dir: 'top', state: 't5_a0', type: 'wagons' });
  assert.deepEqual(mine(F), ['t5_a0:3', 't5_a0:1', 't5_a0:2']);
  cmd(ctx, 'state_build_move', { index: 0, dir: 'bottom' });
  assert.deepEqual(mine(F), ['t5_a0:1', 't5_a0:2', 't5_a0:3']);
  assert.equal(F.queue[1].nation, 1); assert.equal(F.queue[1].size, 9);   // the foreign item keeps its place
  cmd(ctx, 'state_build_move', { index: 0, dir: 'top' });
  cmd(ctx, 'state_build_move', { index: 2, dir: 'bottom' });
  assert.deepEqual(rejects(ctx), ['edge', 'edge']);
});

test('the player\'s queue has no cap, as in Victoria 3', () => {
  const { ctx, F } = setup();
  for (let k = 0; k < 12; k++) cmd(ctx, 'state_build', { state: 't5_a0', type: 'wagons', size: 1 });
  assert.deepEqual(rejects(ctx), []); assert.equal(mine(F).length, 12);
});

test('state_build_move: rejects bad index, bad dir, past an end, stale item, unknown nation', () => {
  const { ctx, F } = three();
  cmd(ctx, 'state_build_move', { index: -1, dir: 'up' });
  cmd(ctx, 'state_build_move', { index: 1.5, dir: 'up' });
  cmd(ctx, 'state_build_move', { index: 1, dir: 'left' });
  cmd(ctx, 'state_build_move', { index: 3, dir: 'up' });                  // A has three items: 0..2
  cmd(ctx, 'state_build_move', { index: 0, dir: 'up' });
  cmd(ctx, 'state_build_move', { index: 2, dir: 'down' });
  cmd(ctx, 'state_build_move', { index: 1, dir: 'up', type: 'mill' });
  cmd(ctx, 'state_build_move', { index: 1, dir: 'up', state: 't5_b3' });
  cmd(ctx, 'state_build_move', { index: 1, dir: 'up' }, 't5_b');          // B has one item: its index 1 is not there
  assert.deepEqual(rejects(ctx), ['range', 'range', 'range', 'no_project', 'edge', 'edge', 'stale', 'stale', 'no_project']);
  assert.deepEqual(mine(F), ['t5_a0:1', 't5_a0:2', 't5_a0:3']);
});

test('state_build_cancel: removes the own item, moves no money, logs a reason; checks like a move', () => {
  const { ctx, F, sim } = three();
  const before = moneyTotal(sim.world), treasury = sim.world.nations.treasury[A];
  cmd(ctx, 'state_build_cancel', { index: 1, state: 't5_a0', type: 'wagons' });
  assert.deepEqual(mine(F), ['t5_a0:1', 't5_a0:3']);
  assert.equal(F.queue.filter((q) => q.nation === 1).length, 1);
  assert.equal(sim.world.nations.treasury[A], treasury);                  // nothing was paid, nothing refunded
  assert.equal(moneyTotal(sim.world), before);
  assert.equal(ctx.reasons.at(-1).act, 'state_build_cancelled');
  assert.equal(ctx.reasons.at(-1).amount, 2);
  cmd(ctx, 'state_build_cancel', { index: 2 });
  cmd(ctx, 'state_build_cancel', { index: 'x' });
  cmd(ctx, 'state_build_cancel', { index: 0, type: 'mill' });
  assert.deepEqual(rejects(ctx), ['no_project', 'range', 'stale']);
  cmd(ctx, 'state_build_cancel', { index: 0 });
  cmd(ctx, 'state_build_cancel', { index: 0 });
  assert.deepEqual(mine(F), []);
  assert.equal(F.queue.length, 1);
});

function startedProject() {
  const t = three(), { ctx, sim, F } = t, w = sim.world;
  w.nations.treasury[A] = 1e6;
  startQueued(ctx, A);
  const site = w.sites.find(x => x.purpose === 'state' && x.owner === A);   // each level is its own site: the first one
  const args = siteCancellation(sim, A, site);
  pay(w, HOLDER.TREASURY, A, HOLDER.SITE, site.id, 1000);   // a state site holds no advance: put some unspent cash on it
  return { ...t, w, args, site };
}

test('cancelling a stalled site returns only unspent cash, once, without disturbing other orders', () => {
  const { ctx, w, F, args, site } = startedProject();
  pay(w, HOLDER.SITE, site.id, HOLDER.OWNERS, A, site.cash / 2);
  site.stall = 1;
  cmd(ctx, 'set_works_pause', { paused: true });
  const before = moneyTotal(w), treasury = w.nations.treasury[A], left = site.cash, age = site.age;
  assert.ok(left > 0);
  cmd(ctx, 'state_site_cancel', args);
  assert.deepEqual(rejects(ctx), []);
  assert.equal(ctx.reasons.at(-1).refund, left);
  assert.equal(w.nations.treasury[A], treasury + left);
  assert.ok(Math.abs(moneyTotal(w) - before) < 1e-8);
  assert.ok(site.done && site.abandoned && site.cancelled);
  cmd(ctx, 'state_site_cancel', args);
  assert.deepEqual(rejects(ctx), ['site_gone']);
  assert.equal(w.nations.treasury[A], treasury + left);
  assert.deepEqual(mine(F), []);                  // every item nothing holds started in the same week
  cmd(ctx, 'set_works_pause', { paused: false });
  progress(ctx);
  assert.equal(site.cash, 0);
  assert.equal(site.age, age);
});

test('cannot cancel a private, foreign, completed or mismatched project', () => {
  const { ctx, w, sim, site, args } = startedProject();
  const before = w.nations.treasury[A];
  cmd(ctx, 'state_site_cancel', { ...args, site: -1 });
  cmd(ctx, 'state_site_cancel', { ...args, type: 'mill' });
  cmd(ctx, 'state_site_cancel', { ...args, state: 't5_b3' });
  cmd(ctx, 'state_site_cancel', args, 't5_b');
  site.owner = 1;
  cmd(ctx, 'state_site_cancel', args);
  site.owner = A;
  site.ownerType = HOLDER.OWNERS;
  assert.equal(worksQueue(sim, A).sites[0].cancel, null);
  cmd(ctx, 'state_site_cancel', args);
  site.ownerType = HOLDER.TREASURY;
  site.done = true;
  cmd(ctx, 'state_site_cancel', args);
  assert.deepEqual(rejects(ctx), ['range', 'stale', 'stale', 'not_state_project', 'not_state_project', 'not_state_project', 'site_gone']);
  assert.equal(w.nations.treasury[A], before);
  assert.ok(!site.cancelled);
});

test('an old cancel order cannot hit a replacement of the same type after year-end compaction', () => {
  const { ctx, sim, w, args } = startedProject();
  cmd(ctx, 'state_site_cancel', args);
  w.week += 4;
  startQueued(ctx, A, 5, 4);
  compactSites(ctx);
  const next = siteCancellation(sim, A, w.sites[args.site]);
  assert.equal(next.site, args.site);
  assert.notEqual(next.started, args.started);
  cmd(ctx, 'state_site_cancel', args);
  assert.deepEqual(rejects(ctx), ['stale']);
  assert.ok(!w.sites[next.site].done);
});
