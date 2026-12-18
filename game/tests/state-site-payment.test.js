// One way to pay for construction (17 Dec 2026, design/buildings-construction.md): a government site buys the construction
// points, goods and own-crew work it uses each week at that week's price and the treasury pays what its cash is short of
// (statebuild.payShortfall). No budget slider, no cash check before a start, no one-start-a-month limit.
// Light: test5, one seed, a few weeks.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadTables } from '../data/load.js';
import { dateOf } from '../core/state.js';
import { createSim, runWeek } from '../core/tick.js';
import { COMMANDS } from '../core/fiscal/index.js';
import * as sb from '../core/fiscal/statebuild.js';
import { LINE, N_LINE } from '../core/fiscal/consts.js';

const MAPS = new URL('../maps/', import.meta.url);
const { tables: T5 } = await loadTables([new URL('testmodel/', MAPS), new URL('test5/', MAPS)]);
const A = 0;

function setup() {
  const sim = createSim({ tables: T5, tablesHash: 'h', seed: '1', startYear: 1836 });
  const alerts = [], reasons = [];
  const ctx = { world: sim.world, tables: sim.tables, rng: sim.rng, date: dateOf(3, sim.world.startYear), scratch: {},
    alerts, reasons, issue() {}, reason(r) { reasons.push(r); }, alert(a) { alerts.push(a); } };
  const F = sb.ensureState(sim.world);
  sim.world.nations.treasury[A] = 1e9;
  return { sim, ctx, F, w: sim.world, alerts };
}
const cmd = (ctx, kind, args) => COMMANDS[kind](ctx, { kind, nation: 't5_a', args });
const stateSites = (w) => (w.sites ?? []).filter((s) => s.owner === A && sb.isStateSite(s));
const L = (F, n, l) => F.spendTotal[n * N_LINE + l];

test('a state site pays as it buys: the treasury pays exactly what the site spends, its cash stays near 0', () => {
  const { sim, ctx, F, w } = setup();
  cmd(ctx, 'state_build', { state: 't5_a0', type: 'wagons', size: 2 });
  sb.startQueued(ctx, A);
  assert.equal(stateSites(w).length, 1);
  const site = stateSites(w)[0], i = w.sites.indexOf(site);
  assert.equal(site.cash, 0);
  const p0 = F.statePaid[A], l0 = L(F, A, LINE.STATE_WORKS);
  let wagesIn = 0;
  for (let k = 0; k < 6; k++) {
    const paid0 = F.statePaid[A];
    runWeek(sim, {});
    const paid = F.statePaid[A] - paid0;
    assert.ok(paid >= 0);
    // no advance: the cash left is at most the orders the market did not fill this week (a week's payment), never a month's allowance
    wagesIn += paid;
    assert.ok(site.cash >= -1e-6 && site.cash <= wagesIn + 1e-6, `week ${k}: site cash ${site.cash} after paying ${wagesIn}`);
    assert.ok(site.cash <= 200, `week ${k}: site cash ${site.cash}`);
  }
  assert.ok(F.statePaid[A] - p0 > 0, 'the treasury paid for the work');
  assert.ok(Math.abs((L(F, A, LINE.STATE_WORKS) - l0) - (F.statePaid[A] - p0)) < 1e-6 * Math.max(1, wagesIn), 'booked on STATE_WORKS');
  assert.ok(i >= 0);
});

test('a payment covers exactly the shortfall at the week\'s price (helper): site cash then the treasury', () => {
  const { ctx, F, w } = setup();
  cmd(ctx, 'state_build', { state: 't5_a0', type: 'wagons', size: 1 });
  sb.startQueued(ctx, A);
  const i = w.sites.indexOf(stateSites(w)[0]), t0 = w.nations.treasury[A];
  assert.equal(sb.payShortfall(ctx, i, 123.5), 123.5);
  assert.equal(w.sites[i].cash, 123.5);
  assert.equal(t0 - w.nations.treasury[A], 123.5);
  assert.equal(F.statePaid[A], 123.5);
});

test('works paused: the treasury pays nothing, the site uses its own cash then stalls', () => {
  const { sim, ctx, F, w } = setup();
  cmd(ctx, 'state_build', { state: 't5_a0', type: 'wagons', size: 1 });
  sb.startQueued(ctx, A);
  const i = w.sites.indexOf(stateSites(w)[0]);
  cmd(ctx, 'set_works_pause', { paused: true });
  assert.equal(sb.payShortfall(ctx, i, 500), 0);
  const p0 = F.statePaid[A], s0 = L(F, A, LINE.STATE_WORKS);
  for (let k = 0; k < 3; k++) runWeek(sim, {});
  assert.equal(F.statePaid[A], p0);
  assert.equal(L(F, A, LINE.STATE_WORKS), s0);
  assert.equal(w.sites[i].cash, 0);
});

test('two queued items both start in the same week when nothing holds them, whatever the treasury', () => {
  const { ctx, F, w } = setup();
  w.nations.treasury[A] = -1000;
  cmd(ctx, 'state_build', { state: 't5_a0', type: 'wagons', size: 1 });
  cmd(ctx, 'state_build', { state: 't5_a1', type: 'wagons', size: 1 });
  assert.equal(F.queue.length, 2);
  sb.startQueued(ctx, A);
  assert.equal(F.queue.length, 0);
  assert.equal(stateSites(w).length, 2);
  assert.equal(sb.waitReason(ctx, A, { state: 0, type: 'wagons', size: 1 }), null);
});

test('set_spending on state_works is refused', () => {
  const { ctx, w, alerts } = setup();
  const lv = w.fiscal.level[A * N_LINE + LINE.STATE_WORKS];
  cmd(ctx, 'set_spending', { line: 'state_works', level: 0.5 });
  assert.equal(alerts.at(-1)?.code, 'unknown_line');
  assert.equal(w.fiscal.level[A * N_LINE + LINE.STATE_WORKS], lv);
});
