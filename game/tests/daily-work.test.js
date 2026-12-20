// Daily work must retain the weekly stage order, ledger and command boundary.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadTables } from '../data/load.js';
import { createSim, runWeek, runWeekDays, STAGES } from '../core/tick.js';
import { hashWorld } from '../core/state.js';

const { tables, hash } = await loadTables(['testmodel', 'test5'].map(id => new URL('../maps/' + id + '/', import.meta.url)));
const start = () => createSim({ tables, tablesHash: hash, seed: '1', network: true });

test('daily work matches each full settlement over a 4/4/5 quarter', () => {
  const weekly = start(), daily = start();
  for (let i = 0; i < 13; i++) {
    const expected = runWeek(weekly), month = expected.date.monthEnd;
    const days = [], stages = [], checks = [];
    const work = runWeekDays(daily, {
      onDay: d => days.push(d),
      onStage: (id, end) => stages.push([id, end]),
      ledger: { begin() { checks.push('start'); }, end() { checks.push('end'); return []; } },
    });
    const labels = month
      ? ['quotes', 'freight', 'goods', 'finance', 'investment', 'population']
      : ['routes', 'plans', 'freight', 'first markets', 'goods', 'clearing'];
    for (const value of labels) {
      assert.deepEqual(work.next(), { done: false, value });
      assert.equal(daily.world.week, i);
      assert.deepEqual(checks, ['start']);
    }
    const result = work.next();
    assert.equal(result.done, true);
    assert.deepEqual(days, [1, 2, 3, 4, 5, 6]);
    assert.deepEqual(checks, ['start', 'end']);
    assert.deepEqual(stages, STAGES.filter(s => month || s.cadence !== 'monthly').map(s => [s.id, month]));
    assert.deepEqual(result.value.reasons, expected.reasons);
    assert.equal(hashWorld(daily.world), hashWorld(weekly.world));
    assert.deepEqual(daily.rng.getState(), weekly.rng.getState());
    assert.deepEqual(daily.inbox, weekly.inbox);
  }
});

test('replaying a partial week applies opening orders once and queues late orders after AI', () => {
  const sim = start();
  sim.inbox.push({ kind: 'first' }, { kind: 'late' });
  sim.openingCount = 1;
  const calls = [];
  const handlers = { first(ctx) { calls.push('first'); ctx.issue({ kind: 'queued' }); },
    late() { calls.push('late'); }, queued() { calls.push('queued'); } };
  for (const day of runWeekDays(sim, { handlers })) assert.deepEqual(calls, ['first'], day);
  assert.equal(sim.openingCount, undefined);
  assert.equal(sim.inbox[0].kind, 'queued');
  assert.equal(sim.inbox.at(-1).kind, 'late');
  runWeek(sim, { handlers });
  assert.deepEqual(calls, ['first', 'queued', 'late']);
});
