// P6-paths (specs/P6-paths-verdict.md s.4, s.5, s.7-s.9, s.11): services outputs, goals, Receivership and Collapse
// tests, commands and the batch-1 event engine on a test5 world.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadTables } from '../data/load.js';
import { createSim, runWeek } from '../core/tick.js';
import { HOOKS } from '../core/hooks.js';
import { sanCover } from '../core/progress/public.js';
import { accessOf, SCHOOLS } from '../core/progress/schools.js';
import { receivership, isCollapse, MARKS } from '../core/progress/losses.js';
import { goalPoints, progressOf, GOALS } from '../core/progress/paths.js';
import { COMMANDS } from '../core/progress/commands.js';

const MAPS = new URL('../maps/', import.meta.url);
const t5 = await loadTables([new URL('testmodel/', MAPS), new URL('test5/', MAPS)]);
const near = (a, b, eps = 1e-12) => assert.ok(Math.abs(a - b) <= eps, `${a} vs ${b}`);
const W = (y, m = 0) => (y - 1836) * 52 + m;

test('school access = RATE x size x min(1, eff / need); sanCover; 0 people -> full cover', () => {
  near(accessOf(1, 1, 0.1, 220), SCHOOLS.RATE[1] * 0.1 / (0.125 * 220 / 150));   // 220 thousand children need 0.1833 levels: fill 0.545
  near(accessOf(1, 2, 1e6, 1000), SCHOOLS.RATE[1] * 2);                    // fully staffed: rate x size
  near(accessOf(3, 5, 0, 1000), 0);                                        // no teachers
  near(accessOf(2, 3, 10, 0), SCHOOLS.RATE[2] * 3);                        // no children: fill 1
  near(accessOf(0, 5, 10, 1000), 0);                                       // No Schools
  near(sanCover(1, 40000), 0.5);
  near(sanCover(3, 40000), 1);
  near(sanCover(0, 0), 1);
});

test('Receivership: verdict.md s.3.1 cases A, B, C (partial / full count; reschedules do not)', () => {
  const A = [{ nation: 0, week: W(1873, 8), kind: 'partial' }, { nation: 0, week: W(1873, 8) + 431, kind: 'partial' }];   // 431 weeks apart
  assert.equal(receivership(A, 0, A[1].week), true);
  const B = [{ nation: 0, week: W(1873), kind: 'partial' }, { nation: 0, week: W(1878), kind: 'reschedule' },
    { nation: 0, week: W(1884), kind: 'partial' }];
  assert.equal(receivership(B, 0, B[2].week), false);
  assert.equal(MARKS.partial * 2 + MARKS.reschedule, 25);                  // Stability −25 in total
  const C = [{ nation: 0, week: W(1857), kind: 'full' }];
  assert.equal(receivership(C, 0, W(1866)), false);
  assert.equal(receivership(A, 1, A[1].week), false);                      // another nation's defaults
});

test('Collapse: treasury < 2 x weekly spending (verdict.md s.3.2 example)', () => {
  assert.equal(isCollapse(60000, 40000), true);
  assert.equal(isCollapse(120000, 40000), false);
  assert.equal(isCollapse(80000, 40000), false);
});

test('goals: p = clamp(value / x), points p >= 1 ? 25 : 15 p; nine archetypes with two sets of three', () => {
  assert.equal(goalPoints(progressOf(0.30, 0.30, 'made_share')), 25);
  near(goalPoints(progressOf(0.18, 0.30, 'made_share')), 9);
  assert.equal(progressOf(-1, 0.3, 'made_share'), 0);
  assert.equal(progressOf(1, 1, 'law_not'), 1);
  assert.equal(progressOf(0, 1, 'law_not'), 0);
  assert.equal(Object.keys(GOALS).length, 9);
  for (const sets of Object.values(GOALS)) { assert.equal(sets.length, 2); for (const s of sets) assert.equal(s.length, 3); }
});

function ctxOf(sim, week = sim.world.week) {
  const alerts = [];
  return { alerts, tables: sim.tables, world: sim.world, date: { year: sim.world.startYear + Math.floor(week / 52) },
    reason() {}, alert(a) { alerts.push(a); } };
}

test('commands: progress_setup week 0 only; choose_path needs an archetype and the 1851-1865 window', () => {
  const sim = createSim({ tables: t5.tables, seed: 1, fiscal: false });
  const c = ctxOf(sim);
  COMMANDS.progress_setup(c, { kind: 'progress_setup', args: { difficulty: 'hard', player: 't5_b' } });
  assert.deepEqual([sim.world.setup.player, sim.world.setup.difficulty], [1, 2]);
  COMMANDS.progress_setup(c, { kind: 'progress_setup', args: { difficulty: 'easy' } });
  assert.equal(c.alerts.at(-1).code, 'bad_difficulty');
  sim.world.week = 1;
  COMMANDS.progress_setup(c, { kind: 'progress_setup', args: { player: null } });
  assert.equal(c.alerts.at(-1).code, 'late');
  COMMANDS.progress_setup(c, { kind: 'progress_setup', args: { player: 't5_a' } });   // a player is set: no take-over
  assert.equal(sim.world.setup.player, 1);
  sim.world.setup.player = -1;   // no player: the topbar's take-over passes after week 0, difficulty does not
  const before = c.alerts.length;
  COMMANDS.progress_setup(c, { kind: 'progress_setup', args: { player: 't5_a' } });
  assert.deepEqual([sim.world.setup.player, c.alerts.length], [0, before]);
  sim.world.setup.player = -1;
  COMMANDS.progress_setup(c, { kind: 'progress_setup', args: { player: 't5_a', difficulty: 'gentle' } });
  assert.deepEqual([sim.world.setup.player, c.alerts.at(-1).code], [-1, 'late']);
  COMMANDS.choose_path(c, { kind: 'choose_path', nation: 't5_a', args: { set: 'A' } });
  assert.equal(c.alerts.at(-1).code, 'no_archetype');
  sim.world.progress.archetype[0] = 0;
  COMMANDS.choose_path(c, { kind: 'choose_path', nation: 't5_a', args: { set: 'B' } });
  assert.equal(c.alerts.at(-1).code, 'window');
  const c51 = { ...ctxOf(sim), date: { year: 1851 } };
  COMMANDS.choose_path(c51, { kind: 'choose_path', nation: 't5_a', args: { set: 'B' } });
  assert.equal(sim.world.progress.fork[0], 1);
  COMMANDS.choose_path(c51, { kind: 'choose_path', nation: 't5_a', args: { set: 'A' } });
  assert.equal(c51.alerts.at(-1).code, 'chosen');
});

test('hooks: startCommission keeps the later end; mark adds points and a log entry', () => {
  const sim = createSim({ tables: t5.tables, seed: 1, fiscal: false });
  const c = ctxOf(sim);
  HOOKS.startCommission(c, 1, 300, 0);
  HOOKS.startCommission(c, 1, 200, 0);
  assert.equal(sim.world.progress.commissionUntil[1], 300);
  HOOKS.mark(c, 0, 'crushed');
  assert.equal(sim.world.progress.marks[0], 10);
  assert.equal(sim.world.progress.markLog.length, 1);
});

test('events: M04 fires once per nation in a Panic (hold 1, situation; AI cards wait for P7 when world.ai exists)', () => {
  const sim = createSim({ tables: t5.tables, seed: 1, fiscal: false });
  const { world } = sim;
  world.setup.player = 1;
  if (world.politics) world.politics.eventsOff = 0;                        // the debug switch is off by default: this tests the engine
  world.banks.panic.fill(1);                                               // both nations in Panic (set by hand)
  runWeek(sim);
  const cards = world.events.cards.filter((c) => c.event === 'M04');
  assert.equal(cards.length, 1);   // R9: AI nations default at once until P7; R10 (seam-1): with P7, M04 opens no card for an AI nation
  const mine = cards.find((c) => c.nation === 1);
  assert.equal(mine.due, 4);
  const iM04 = world.events.ids.indexOf('M04');
  const nU = Math.max(world.dims.nStates, world.dims.nNations);
  assert.equal(world.events.stage[iM04 * nU + 0], 1);                      // situations open for both nations
  assert.equal(world.events.stage[iM04 * nU + 1], 1);
  world.banks.panic.fill(1);
  runWeek(sim);
  assert.equal(world.alerts.filter((a) => a.kind === 'event-card' && a.event === 'M04' && a.nation === 't5_b').length, 1);   // no second fire
});
