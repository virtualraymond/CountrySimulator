import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHost } from '../worker/host.js';
import { IN, OUT } from '../worker/protocol.js';
import { hashWorld } from '../core/state.js';
import { projectCost } from '../core/finance/investment.js';

async function session() {
  const messages = [];
  const host = createHost({ post: msg => messages.push(msg) });
  const sources = ['testmodel', 'test5'].map(name => new URL('../maps/' + name + '/', import.meta.url).href);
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
  assert.ok(works.states[0].weeks > 0 && works.states[0].need > 0);
  assert.equal((await plan('mill')).states[0].reason, null);   // no private construction: the state may use it all
  assert.equal(hashWorld(sim.world), original);
  await send('state_build', { type: 'wagons', size: 2, state: 't5_a0', receiptId: 'yes' });
  await send('state_build', { type: 'mill', state: 't5_a0', receiptId: 'no' });
  assert.equal((await plan('wagons', { receiptId: 'yes' })).receipt, null);
  await step();
  const after = await plan('wagons', { receiptId: 'yes' });
  assert.equal(after.receipt.accepted, true);
  assert.equal(after.states[0].queued, 2);
  assert.equal(after.queue[0].state, 't5_a0');
  assert.deepEqual((await plan('mill', { receiptId: 'no' })).receipt,
    { id: 'no', kind: 'state_build', week: 1, accepted: true, reason: null });
});

test('a funding order updates budget and planner from the same state works line', async () => {
  const { plan, send, step } = await session();
  const before = await plan(null);
  assert.ok(before.cap >= .5);
  await send('set_spending', {line:'state_works', level:.5});
  await step();
  assert.equal((await plan(null)).allocation,.5);
  assert.equal((await plan('wagons')).allocation,.5);
});

test('private subsidy report follows actual nudge validation, payment period and duplicate rejection', async () => {
  const { plan, send, step } = await session();
  const before = await plan('farm');
  assert.equal(before.subsidy.reason, null);
  const cmd = { kind: 'subsidy', type: 'farm', rate: before.subsidy.rate, weeks: before.subsidy.weeks };
  await send('nudge', { ...cmd, receiptId: 'a' });
  await send('nudge', { ...cmd, receiptId: 'b' });
  await step();
  const after = await plan('farm', { receiptId: 'a' });
  assert.equal(after.receipt.accepted, true);
  assert.equal(after.subsidy.reason, 'duplicate');
  assert.equal(after.subsidy.active.length, 1);
  assert.equal(after.subsidy.active[0].until, 260);
  assert.equal((await plan('farm', { receiptId: 'b' })).receipt.reason, 'duplicate');
});
