import { economyFixture } from './economy-fixture.js';
// Government construction pause (17 Dec 2026): set_works_pause stops new starts and payments to state sites;
// set_works_autopause pauses it once the treasury reaches 0 and resumes when cash returns (core/fiscal/statebuild.js).
// Light: chain, one seed, no weeks run.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadTables } from '../data/load.js';
import { dateOf } from '../core/state.js';
import { createSim } from '../core/tick.js';
import { COMMANDS } from '../core/fiscal/index.js';
import { worksQueue } from '../worker/works-queue.js';
import * as sb from '../core/fiscal/statebuild.js';
import { LINE, N_LINE } from '../core/fiscal/consts.js';

const MAPS = new URL('../maps/', import.meta.url);
const { tables: T5 } = await loadTables([new URL('testmodel/', MAPS), economyFixture('chain')]);
const A = 0;

function setup() {
  const sim = createSim({ tables: T5, tablesHash: 'h', seed: '1', startYear: 1836 });
  const alerts = [], reasons = [];
  const ctx = { world: sim.world, tables: sim.tables, rng: sim.rng, date: dateOf(3, sim.world.startYear), scratch: {},
    alerts, reasons, issue() {}, reason(r) { reasons.push(r); }, alert(a) { alerts.push(a); } };
  const F = sb.ensureState(sim.world);
  sim.world.nations.treasury[A] = 1e9;
  return { sim, ctx, F, w: sim.world };
}
const cmd = (ctx, kind, args) => COMMANDS[kind](ctx, { kind, nation: 't5_a', args });
const stateSites = (w) => (w.sites ?? []).filter((s) => s.owner === A && sb.isStateSite(s)).length;

test('paused: the head of the queue waits and nothing is paid; resumed: it starts', () => {
  const { ctx, F, w } = setup();
  cmd(ctx, 'state_build', { state: 't5_a0', type: 'wagons', size: 1 });
  assert.equal(F.queue.length, 1);
  cmd(ctx, 'set_works_pause', { paused: true });
  const before = w.nations.treasury[A];
  sb.startQueued(ctx, A);
  assert.equal(F.queue.length, 1);
  assert.equal(stateSites(w), 0);
  assert.equal(w.nations.treasury[A], before);
  cmd(ctx, 'set_works_pause', { paused: false });
  sb.startQueued(ctx, A);
  assert.equal(F.queue.length, 0);
  assert.equal(stateSites(w), 1);               // started; it pays as it buys (tests/state-site-payment.test.js)
});

test('auto-pause: funding stops at £0, construction pauses and resumes when cash returns', () => {
  const { ctx, F, w, sim } = setup();
  cmd(ctx, 'state_build', { state: 't5_a0', type: 'wagons', size: 1 });
  sb.startQueued(ctx, A);
  assert.equal(stateSites(w), 1);
  cmd(ctx, 'set_works_autopause', { on: true });
  assert.equal(F.worksPaused[A], 0);                         // the treasury is full: no pause yet
  w.nations.treasury[A] = 1;                                  // £1 left: the site may take only that
  const si = w.sites.findIndex((x) => sb.isStateSite(x));
  assert.equal(sb.payShortfall(ctx, si, 100), 1);
  assert.ok(w.nations.treasury[A] >= -1e-9, `treasury ${w.nations.treasury[A]}`);
  assert.equal(worksQueue(sim, A).cashHold, true);
  assert.equal(ctx.reasons.at(-1).act, 'works_autopause');
  w.nations.treasury[A] = 247000;
  assert.equal(worksQueue(sim, A).paused, false);
  assert.equal(sb.payShortfall(ctx, si, 100), 100);
  assert.equal(w.nations.treasury[A], 246900);
  assert.equal(F.worksPaused[A], 0);
});

test('auto-pause on with an empty treasury pauses at once; off never pauses', () => {
  const { ctx, F, w } = setup();
  w.nations.treasury[A] = -5;
  sb.autoPause(ctx, A);
  assert.equal(F.worksPaused[A], 0);
  cmd(ctx, 'set_works_autopause', { on: true });
  assert.equal(sb.worksPaused(w, A), true);
  cmd(ctx, 'set_works_autopause', { on: false });
  assert.equal(sb.worksPaused(w, A), false);
  cmd(ctx, 'set_works_autopause', { on: true });
  cmd(ctx, 'set_works_pause', { paused: true });
  w.nations.treasury[A] = 247000;
  sb.autoPause(ctx, A);
  assert.equal(sb.worksPaused(w, A), true, 'cash returning never cancels a manual pause');
});

test('auto-pause caps crew pay at the remaining cash and preserves unpaid work', () => {
  const { ctx, F, w, sim } = setup();
  cmd(ctx, 'set_works_autopause', { on: true });
  sb.addProject(ctx, A, 0, 'levee');
  sb.addProject(ctx, A, 0, 'irrigation');
  const [first, next] = F.projects, weeks = first.weeks, waiting = next.weeks;
  const cash = first.perWeek / 4;
  w.nations.treasury[A] = cash;
  sb.runProjects(ctx);
  assert.equal(F.statePaid[A], cash);
  assert.equal(w.nations.treasury[A], 0);
  assert.equal(worksQueue(sim, A).cashHold, true);
  assert.equal(next.weeks, waiting);
  const progress = weeks - first.weeks;
  assert.ok(progress > 0);
  w.nations.treasury[A] = first.perWeek * 2;
  sb.runProjects(ctx);
  assert.ok(Math.abs(weeks - first.weeks - 5 * progress) < 1e-9);
  first.weeks = 3 * progress;
  F.projects = [first];
  const before = F.statePaid[A];
  w.nations.treasury[A] = first.perWeek;
  sb.runProjects(ctx);
  assert.equal(F.levee[0], 1);
  assert.ok(Math.abs(F.statePaid[A] - before - 3 * cash) < 1e-8);
});
