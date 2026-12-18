// Start revenue fix (17 Dec 2026): the land tax also falls on the dues and rent the Gentry draw from peasant plots
// (fiscal/taxes.js collectWeekly, duesOf), and the head tax ceiling is £1.50 a head a year (consts RATE.MAX).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadTables } from '../data/load.js';
import { createSim, runWeek } from '../core/tick.js';
import { TAX, N_TAX, N_TAX_SLOTS, RATE } from '../core/fiscal/consts.js';
import { duesOf, eff } from '../core/fiscal/taxes.js';
import { TAX_RANGE } from '../ui/screens/money/budget.js';

const ROOT = new URL('../', import.meta.url);
const SRC = [new URL('data/tables/', ROOT), new URL('data/aurelith/', ROOT)];

let cached = null;
async function game() {
  cached ??= await loadTables(SRC);
  const { tables, hash } = cached;
  return { tables, sim: createSim({ tables, tablesHash: hash, seed: 1 }) };
}

test('land tax on plot dues: due = land rate x dues, paid = collection x due, booked on the land slot', async () => {
  const { tables, sim } = await game();
  const W = sim.world, F = W.fiscal, nN = W.dims.nNations;
  runWeek(sim);                                          // a week of plot sales so the dues base is live
  // every nation with dues: land tax on at 25%, so the base shows up
  const withDues = (k) => tables.nations.rows[k].playable !== false && W.states.nation.some((x, s) => x === k && duesOf(W)[s] > 0);
  const all = [...Array(nN).keys()].filter(withDues);
  assert.ok(all.length > 0, 'a nation whose Gentry draws dues');
  const mark = new Map();
  for (const k of all) {
    F.on[k * N_TAX + TAX.LAND] = 1; F.rate[k * N_TAX + TAX.LAND] = 0.25;
    mark.set(k, [F.baseTotal[k * N_TAX_SLOTS + TAX.LAND], F.revTotal[k * N_TAX_SLOTS + TAX.LAND]]);
  }
  runWeek(sim);
  // a nation whose dues sold this week too (in a grain glut a nation's dues may not sell in a given week)
  const n = all.find(withDues);
  assert.ok(n >= 0, 'a nation whose dues sold in both weeks');
  const i = n * N_TAX_SLOTS + TAX.LAND, [due0, rev0] = mark.get(n);
  const dues = duesOf(W);
  let wantDue = 0, wantPaid = 0;
  for (let s = 0; s < W.dims.nStates; s++) if (W.states.nation[s] === n && dues[s] > 0) {
    wantDue += 0.25 * dues[s]; wantPaid += eff(W, n, s, TAX.LAND) * 0.25 * dues[s];
  }
  assert.ok(wantDue > 0, 'dues base this week');
  // the land slot also carries the month-end farm tax; week 2 is no month end, so only the dues part is booked
  const gotDue = F.baseTotal[i] - due0, gotPaid = F.revTotal[i] - rev0;
  assert.ok(Math.abs(gotDue - wantDue) <= 1e-6 * Math.max(1, wantDue), `due ${gotDue} vs ${wantDue}`);
  assert.ok(gotPaid <= wantPaid + 1e-9 && gotPaid >= 0.5 * wantPaid, `paid ${gotPaid} vs ${wantPaid} (capped by Gentry cash)`);
});

test('land tax off: the dues are not taxed', async () => {
  const { sim } = await game();
  const W = sim.world, F = W.fiscal;
  for (let n = 0; n < W.dims.nNations; n++) F.on[n * N_TAX + TAX.LAND] = 0;
  const before = Array.from({ length: W.dims.nNations }, (_, n) => F.revTotal[n * N_TAX_SLOTS + TAX.LAND]);
  runWeek(sim); runWeek(sim);
  for (let n = 0; n < W.dims.nNations; n++) assert.equal(F.revTotal[n * N_TAX_SLOTS + TAX.LAND], before[n]);
});

test('head tax ceiling: £1.50 a head a year in the engine and the budget screen', () => {
  assert.equal(RATE.MAX[TAX.HEAD], 1.5);
  assert.deepEqual(TAX_RANGE.head, [0, 1.5]);
});
