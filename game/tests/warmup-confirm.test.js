// Warm-up confirmation run (16 Dec 2026, WARMUP-REPORT.md): stage A did not converge. These isolated tests reproduce the
// two money sinks found behind it (the owners' pools of 7 of 10 nations at 0 by year 60, so losses go uncovered and
// levels are mothballed: 21.8% of private capacity, capacity shrinking from year 29, unemployment 3.6% -> 12%). Neither
// is a code bug against an agreed rule: both are open model questions W1 and W2 (WARMUP-REPORT.md "Model questions",
// specs/AUDIT-INTEGRATION.md s.7). Each test passes on the current code and states the behaviour as it is.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadTables } from '../data/load.js';
import { dateOf } from '../core/state.js';
import { createSim, COMMAND_HANDLERS } from '../core/tick.js';
import { ownersDraw } from '../core/households.js';
import { labourParams } from '../core/labour/params.js';
import { N_TAX, N_LINE, LINE } from '../core/fiscal/consts.js';
import * as treasury from '../core/ai/treasury.js';
import { dialsOf } from '../core/ai/personality.js';
import { STAGE_A } from '../tools/stagea.js';

const MAPS = new URL('../maps/', import.meta.url);
const { tables: T5 } = await loadTables([new URL('testmodel/', MAPS), new URL('test5/', MAPS)]);
const A = 0, B = 1;
const fresh = () => createSim({ tables: T5, tablesHash: 'h', seed: '1', startYear: 1836 });
function ctxOf(sim, week = sim.world.week) {
  sim.world.week = week;
  const alerts = [], reasons = [], sent = [];
  return { world: sim.world, tables: sim.tables, rng: sim.rng, date: dateOf(week, sim.world.startYear), scratch: {},
    handlers: COMMAND_HANDLERS, alerts, reasons, sent, reason(r) { reasons.push(r); }, alert(a) { alerts.push(a); },
    issue(c) { sent.push(c); } };
}

test('W1 (model question): a nation with no Proprietor or Gentry heads (the unclaimed lands) never draws its owners\' pool, so every dividend paid into it stays there', () => {
  const sim = fresh(), w = sim.world, H = w.households, LP = labourParams(T5), nP = LP.nP;
  // t5_b has no owner groups (as the unclaimed lands: Cottagers and Hands only, P8 D2); t5_a keeps its Proprietors
  for (let s = 0; s < w.dims.nStates; s++) if (w.states.nation[s] === B) for (const p of [LP.pr, LP.ge]) H.heads[s * nP + p] = 0;
  for (const p of [LP.pr, LP.ge]) for (let s = 0; s < w.dims.nStates; s++) H.cash[s * nP + p] = 0;
  w.nations.ownersCash[A] = 1000; w.nations.ownersCash[B] = 1000;
  let poolB = 1000;
  for (let k = 0; k < 52; k++) {
    ownersDraw(ctxOf(sim, k));
    for (let s = 0; s < w.dims.nStates; s++) for (const p of [LP.pr, LP.ge]) H.cash[s * nP + p] = 0;   // the owners spend it all
    w.nations.ownersCash[B] += 10; poolB += 10;                    // a dividend of 10 a week
  }
  assert.ok(Math.abs(w.nations.ownersCash[B] - poolB) < 1e-9, 'B: nothing drawn in a year: the pool only grows');
  assert.ok(w.nations.ownersCash[A] < 1000 - 1, `A: its owners draw OWNERS_SPEND_WEEK of the pool a week (pool ${w.nations.ownersCash[A]})`);
});

test('W2 (model question): with taxes at their minimum and lines 0-7 at their cap, the stage A Treasury desk has no lever left: a surplus (e.g. tariff revenue, set by law) is hoarded', () => {
  const sim = fresh(), w = sim.world, F = w.fiscal, n = A, d = dialsOf(w, T5, n), ai = w.ai;
  for (let t = 0; t < N_TAX; t++) F.rate[n * N_TAX + t] = 0;                  // every tax at its minimum (RATE.MIN 0)
  for (let l = 0; l <= LINE.RELIEF; l++) F.level[n * N_LINE + l] = 2;          // every line at or above its cap
  w.nations.debt[n] = 0;
  w.nations.treasury[n] = 1e6;                                                  // far above the band: 'surplus'
  const t0 = w.nations.treasury[n], sent = [];
  for (let k = 0; k < 104; k++) {
    const ctx = ctxOf(sim, k);
    treasury.run(ctx, n, d, STAGE_A.DESKS);
    sent.push(...ctx.sent);
  }
  assert.ok(ai.surplusWeeks[n] >= treasury.SURPLUS_WEEKS, 'the desk sees a surplus all along');
  const levers = sent.filter((c) => ['set_tax', 'set_spending', 'repay_now', 'lend', 'state_build', 'set_works'].includes(c.kind));
  assert.deepEqual(levers, [], 'no order: taxes cannot go lower, lines are full, works and loans abroad are off in stage A');
  assert.equal(w.nations.treasury[n], t0, 'the surplus stays in the treasury');
  // the tariff is not one of the desk's levers: its view covers the N_TAX taxes only (the tariff is a law, slot 5)
  assert.equal(treasury.taxView(w, n).rate.length, N_TAX);
});
