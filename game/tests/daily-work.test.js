import { economyFixture } from './economy-fixture.js';
// Daily work must retain the weekly stage order, ledger and command boundary.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadTables } from '../data/load.js';
import { createSim, runWeek, runWeekDays, STAGES } from '../core/tick.js';
import { migrationTimes, landWeeks } from '../core/pop/migration.js';
import { researchSources } from '../core/research/research.js';
import { movementStates } from '../core/politics/movements.js';
import { prepareInvestment, planningMixes, openMixes } from '../core/finance/investment.js';
import { hashWorld } from '../core/state.js';

const { tables, hash } = await loadTables([new URL('../maps/testmodel/', import.meta.url), economyFixture('chain')]);
const start = () => createSim({ tables, tablesHash: hash, seed: '1', network: true });

test('monthly preparation rechecks late changes and leaves the saved world untouched', async () => {
  const { tables, hash } = await loadTables(['tables', 'aurelith'].map(id => new URL('../data/' + id + '/', import.meta.url)));
  const { world: w } = createSim({ tables, tablesHash: hash, seed: '1', network: true });
  const before = hashWorld(w);
  prepareInvestment(w, tables, 0);
  const type = tables.buildings.rows.find(row => row.build && !row.public).id;
  const methods = () => planningMixes(w, tables)(0, type);
  const old = methods(), roads = migrationTimes(w, tables), states = movementStates(w), known = researchSources(w, tables);
  assert.equal(hashWorld(w), before);
  assert.equal(methods(), old);
  assert.equal(migrationTimes(w, tables), roads);
  const owner = w.states.nation[0];
  w.states.nation[0] = (owner + 1) % w.dims.nNations;
  assert.ok(states[owner].includes(0));
  assert.ok(!movementStates(w)[owner].includes(0));
  w.legs.closed.fill(1);
  assert.notEqual(migrationTimes(w, tables), roads);
  assert.deepEqual(migrationTimes(w, tables), landWeeks(w, tables));
  w.nations.tech[0] ^= 1;
  assert.notEqual(researchSources(w, tables)[0].includes(0), known[0].includes(0));
  const changed = methods();
  assert.notEqual(changed, old);
  w.politics.law[0] ^= 1;
  assert.notEqual(methods(), changed);
  assert.deepEqual(methods(), openMixes(w, tables)(0, type));
});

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
      ? ['shipments', 'freight', 'goods', 'early investment', 'investment', 'population']
      : ['routes', 'needs', 'freight', 'first markets', 'goods', 'clearing'];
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
