import { economyFixture } from './economy-fixture.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHost } from '../worker/host.js';
import { IN, OUT } from '../worker/protocol.js';
import { hashWorld } from '../core/state.js';
import { HOLDER, pay } from '../core/money.js';
import { worksQueue } from '../worker/works-queue.js';
import { worksHtml } from '../ui/screens/works.js';
import { queueHtml } from '../ui/screens/planner.js';
import { orderLabel } from '../ui/orders.js';
import { projectCost } from '../core/finance/investment.js';

async function session() {
  const messages = [];
  const host = createHost({ post: msg => messages.push(msg) });
  const sources = [new URL('../maps/testmodel/', import.meta.url).href, economyFixture('chain').href];
  await host.handle({ type: IN.INIT, sources, seed: '1' });
  assert.equal(messages.at(-1).type, OUT.READY);
  const plan = async (id, args = {}) => {
    await host.handle({ type: IN.DETAIL, what: 'buildPlan', id, args, reqId: 1 });
    host.flush();
    const m = messages.at(-1);
    assert.equal(m.type, OUT.DETAIL, m.message);
    return m.data;
  };
  const send = (kind, args) => host.handle({ type: IN.COMMAND, cmd: { kind, nation: 't5_a', args } });
  const step = async () => {
    await host.handle({ type: IN.STEP, weeks: 1 });
    assert.equal(messages.at(-1).type, OUT.SNAPSHOT, messages.at(-1).message);
  };
  return { plan, send, step, sim: host.sim };
}

test('public planner quotes owned states without mutating saves and distinguishes two orders on the same tick', async () => {
  const { plan, send, step, sim } = await session();
  const original = hashWorld(sim.world);
  const works = await plan('wagons', { size: 2 });
  assert.ok(works.states.length);
  assert.equal(works.states.length, sim.world.states.nation.filter(n => n === 0).length);
  assert.equal(works.states[0].reason, null);
  assert.equal(works.states[0].cost, projectCost(sim, 'wagons', 0, 2));
  assert.ok(works.states[0].weeks > 0 && works.states[0].need === undefined);
  assert.equal((await plan('mill')).states[0].reason, null);   // no private construction: the state may use it all
  assert.equal(hashWorld(sim.world), original);
  await send('state_build', { type: 'wagons', size: 2, state: 't5_a0', receiptId: 'yes' });
  await send('state_build', { type: 'mill', state: 't5_a0', receiptId: 'no' });
  assert.equal((await plan('wagons', { receiptId: 'yes' })).receipt, null);
  await step();
  const after = await plan('wagons', { receiptId: 'yes' });
  assert.equal(after.receipt.accepted, true);
  assert.equal(after.states[0].queued + after.states[0].building, 2);   // nothing holds it: it starts the same week
  assert.deepEqual((await plan('mill', { receiptId: 'no' })).receipt,
    { id: 'no', kind: 'state_build', week: 1, accepted: true, reason: null });
});

test('a started government project can be cancelled from the queue or planner on the next tick', async () => {
  const { plan, send, step, sim } = await session();
  const w = sim.world;
  pay(w, HOLDER.OWNERS, 0, HOLDER.TREASURY, 0, w.nations.ownersCash[0] / 2);
  await send('state_build', { type: 'wagons', size: 2, state: 't5_a0' });
  for (let week = 0; week < 4; week++) await step();
  // The test map has no construction sector, so under national construction points the site only waits: give it the work a
  // sector would have sold it, so the project is a started one.
  for (const x of w.sites) if (!x.done && !x.abandoned) x.workDone = 0.1 * x.crewWeeks;
  const queue = worksQueue(sim, 0), p = queue.sites.find(x => x.public);
  assert.ok(p.work > 0);
  assert.equal(p.cancel.cash, 0, 'no advance to refund on an unfilled order');
  const rows = queue.sites.filter(x => x.public);   // each level is its own construction and its own row
  assert.equal(rows.length, 2); assert.equal(p.size, 1); assert.equal(p.cancel.levels, 2);
  const quote = await plan('wagons');
  assert.deepEqual(quote.states[0].projects.find(x => x.public).cancel, rows[rows.length - 1].cancel);   // the planner's one entry cancels the last level
  assert.match(worksHtml(sim, queue), /data-site-cancel=/);
  assert.match(worksHtml(sim, queue, { busy: true }), /data-site-cancel=[^>]*disabled/);
  assert.match(queueHtml(sim, quote, {}), /data-site-cancel=/);
  const { site, started, state, type } = p.cancel;
  const args = { site, started, state, type, all: true, receiptId: 'cancel' };   // every level of it in the state
  assert.doesNotMatch(orderLabel({ kind: 'state_site_cancel', args }), /nothing was paid/);
  await step();   // time passed while the dialog was open
  await send('state_site_cancel', args);
  await step();
  const after = await plan('wagons', { receiptId: 'cancel' });
  assert.equal(after.receipt.accepted, true);
  assert.equal(after.states[0].outcome.cancelled, true);
  assert.ok(!after.states[0].projects.some(x => x.public));
  assert.ok(!worksQueue(sim, 0).sites.some(x => x.cancel?.site === site));
  assert.equal(w.sites[site].cash, 0);
});

test('state_works has no slider: set_spending is refused and the plan carries no budget level', async () => {
  const { plan, send, step } = await session();
  const before = await plan(null);
  assert.ok(before.cap >= .5);
  await send('set_spending', {line:'state_works', level:.5});
  await step();
  assert.equal((await plan(null)).allocation, undefined);
  assert.equal((await plan('wagons')).allocation, undefined);
});

test('private subsidy report follows the full-subsidy list: on, off, on again', async () => {
  const { plan, send, step } = await session();
  const before = await plan('farm');
  assert.equal(before.subsidy.reason, null);
  assert.equal(before.subsidy.active.length, 0);
  await send('nudge', { kind: 'subsidy', type: 'farm', on: true, receiptId: 'a' });
  await step();
  const after = await plan('farm', { receiptId: 'a' });
  assert.equal(after.receipt.accepted, true);
  assert.equal(after.subsidy.reason, null);
  assert.deepEqual(after.subsidy.active.map((x) => x.kind), ['subsidy']);
  await send('nudge', { kind: 'subsidy', type: 'farm', on: false, receiptId: 'b' });
  await step();
  const off = await plan('farm', { receiptId: 'b' });
  assert.equal(off.receipt.accepted, true);
  assert.equal(off.subsidy.active.length, 0);
});
