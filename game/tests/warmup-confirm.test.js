// Warm-up confirmation run (16 Dec 2026, WARMUP-REPORT.md): stage A did not converge. These isolated tests reproduce the
// two money sinks found behind it (the owners' pools of 7 of 10 nations at 0 by year 60, so losses go uncovered and
// levels are mothballed: 21.8% of private capacity, capacity shrinking from year 29, unemployment 3.6% -> 12%). Neither
// is a code bug against an agreed rule: both were model questions W1 and W2 (WARMUP-REPORT.md "Model questions",
// specs/AUDIT-INTEGRATION.md s.7). The first two tests state the mechanism (still true of a nation with no owners / no
// tariff); the owner's answers of 16 Dec 2026 (W1 (c), W2 (a)) are the two ANSWER tests at the end.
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
import { stageTables } from '../tools/warmup.js';
import { createWorld } from '../core/state.js';
import { OWNERS_SPEND_WEEK } from '../core/labour/params.js';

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

test('W1 (mechanism): a nation with no Proprietor or Gentry heads (the unclaimed lands) never draws its owners\' pool, so every dividend paid into it stays there', () => {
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

test('W2 (mechanism, free trade): with taxes at their minimum and lines 0-7 at their cap, the stage A Treasury desk has no lever left: a surplus (e.g. tariff revenue, set by law) is hoarded', () => {
  const sim = fresh(), w = sim.world, F = w.fiscal, n = A, d = dialsOf(w, T5, n), ai = w.ai;
  for (let t = 0; t < N_TAX; t++) F.rate[n * N_TAX + t] = 0;                  // every tax at its minimum (RATE.MIN 0)
  for (let l = 0; l <= LINE.RELIEF; l++) F.level[n * N_LINE + l] = 2;          // every line at or above its cap
  w.nations.debt[n] = 0;
  w.nations.treasury[n] = 1e6;                                                  // far above the band: 'surplus'
  w.nations.tariffLevel[n] = 0;                                                // free trade: no tariff step left (W2 (a))
  const t0 = w.nations.treasury[n], sent = [];
  for (let k = 0; k < 104; k++) {
    const ctx = ctxOf(sim, k);
    treasury.run(ctx, n, d, STAGE_A.DESKS);
    sent.push(...ctx.sent);
  }
  assert.ok(ai.surplusWeeks[n] >= treasury.SURPLUS_WEEKS, 'the desk sees a surplus all along');
  const levers = sent.filter((c) => ['set_tax', 'set_spending', 'repay_now', 'lend', 'state_build', 'set_works', 'setTariff'].includes(c.kind));
  assert.deepEqual(levers, [], 'no order: taxes cannot go lower, lines are full, works and loans abroad are off in stage A');
  assert.equal(w.nations.treasury[n], t0, 'the surplus stays in the treasury');
  // the tariff is not one of the desk's levers: its view covers the N_TAX taxes only (the tariff is a law, slot 5)
  assert.equal(treasury.taxView(w, n).rate.length, N_TAX);
});

test('ANSWER W1 (c): the unclaimed lands have a few Proprietors and Gentry (a poor nation\'s share), in the start data and the warm-up seed, so their owners\' pool is drawn like any other', async () => {
  const { tables: TA } = await loadTables([new URL('../data/tables/', import.meta.url), new URL('../data/aurelith/', import.meta.url)]);
  const seed = stageTables(TA, 1), w = createWorld(seed), LP = labourParams(seed), nP = LP.nP, H = w.households;
  const u = seed.nations.index.get('unclaimed'), us = [];
  for (let s = 0; s < w.dims.nStates; s++) if (w.states.nation[s] === u) us.push(s);
  assert.equal(us.length, 3);
  let own = 0, all = 0;
  for (const s of us) {
    for (let p = 0; p < nP; p++) all += H.heads[s * nP + p];
    for (const p of [LP.pr, LP.ge]) { assert.ok(H.heads[s * nP + p] > 0, `${seed.states.rows[s].id}: owner heads`); own += H.heads[s * nP + p]; }
  }
  assert.ok(own / all > 0.02 && own / all < 0.03, `owner share ${own / all}`);           // about 2.6% (Yorsevholm's rural states)
  for (const r of TA.startHouseholds.rows) if (/^(rosen|arard|casard):(proprietors|gentry)$/.test(r.id)) assert.ok(r.heads > 0, r.id);
  for (let s = 0; s < w.dims.nStates; s++) for (const p of [LP.pr, LP.ge]) H.cash[s * nP + p] = 0;
  w.nations.ownersCash[u] = 1000;
  const ctx = { world: w, tables: seed, scratch: {}, reason() {}, alert() {} };
  ownersDraw(ctx);
  let got = 0;
  for (const s of us) for (const p of [LP.pr, LP.ge]) got += H.cash[s * nP + p];
  // I_n is read once per nation (REVIEW-MONEY-FLOW fix), so the three states draw exactly OWNERS_SPEND_WEEK of the pool
  assert.ok(Math.abs(got - OWNERS_SPEND_WEEK * 1000) < 1e-9, `drawn ${got}`);
  assert.ok(Math.abs(w.nations.ownersCash[u] - (1000 - got)) < 1e-9, 'money moved pool -> owners');
});

test('ANSWER W2 (a): taxes at their minimum and lines 0-7 full, the Treasury desk\'s last surplus step lowers the tariff law one level a step (stage A desks, politics off)', () => {
  const sim = fresh(), w = sim.world, F = w.fiscal, n = A, d = dialsOf(w, T5, n);
  w.politics = null;                                                           // stage A: politics off
  for (let t = 0; t < N_TAX; t++) F.rate[n * N_TAX + t] = 0;
  for (let l = 0; l <= LINE.RELIEF; l++) F.level[n * N_LINE + l] = 2;
  w.nations.debt[n] = 0; w.nations.treasury[n] = 1e6;
  w.nations.tariffLevel[n] = 2;
  const steps = [];
  for (let k = 0; k < 104; k++) {
    const ctx = ctxOf(sim, k);
    treasury.run(ctx, n, d, STAGE_A.DESKS);
    for (const c of ctx.sent) if (c.kind === 'setTariff') { steps.push({ week: k, level: c.args.level }); COMMAND_HANDLERS.setTariff(ctx, c); }
  }
  assert.deepEqual(steps.map((x) => x.level), [1, 0], 'protectionist -> moderate -> free trade, then nothing');
  assert.ok(steps[1].week - steps[0].week >= treasury.QUARTER, 'one step a quarter');
  assert.equal(w.nations.tariffLevel[n], 0);
  // a line below its cap: the line is raised first, no tariff step
  const sim2 = fresh(), w2 = sim2.world, F2 = w2.fiscal;
  for (let t = 0; t < N_TAX; t++) F2.rate[n * N_TAX + t] = 0;
  for (let l = 0; l <= LINE.RELIEF; l++) F2.level[n * N_LINE + l] = 2;
  F2.level[n * N_LINE + 0] = 0.5; F2.need[n * N_LINE + 0] = 1; w2.nations.debt[n] = 0; w2.nations.treasury[n] = 1e6; w2.nations.tariffLevel[n] = 2;
  const sent = [];
  for (let k = 0; k < 14; k++) { const ctx = ctxOf(sim2, k); treasury.run(ctx, n, dialsOf(w2, T5, n), STAGE_A.DESKS); sent.push(...ctx.sent); }
  assert.ok(sent.some((c) => c.kind === 'set_spending') && !sent.some((c) => c.kind === 'setTariff'));
});

test('FIXED (REVIEW-MONEY-FLOW): households.ownersDraw reads I_n once per nation, so every owner group of a nation is topped up to its heads share of OWNERS_SPEND_WEEK x the pool, whatever its state\'s place in the loop', () => {
  const sim = fresh(), w = sim.world, H = w.households, LP = labourParams(T5), nP = LP.nP;
  const own = [LP.pr, LP.ge].filter((p) => p >= 0), ss = [];
  for (let s = 0; s < w.dims.nStates; s++) if (w.states.nation[s] === A) ss.push(s);
  assert.ok(ss.length >= 2, 'a nation with two states or more');
  let hs = 0;
  for (const s of ss) for (const p of own) { H.cash[s * nP + p] = 0; hs += H.heads[s * nP + p]; }
  w.nations.ownersCash[A] = 1000;
  ownersDraw({ world: w, tables: T5, scratch: {}, reason() {}, alert() {} });
  let got = 0;
  for (const s of ss) for (const p of own) {
    const g = s * nP + p, want = OWNERS_SPEND_WEEK * 1000 * H.heads[g] / hs;
    assert.ok(Math.abs(H.cash[g] - want) < 1e-9, `${T5.states.rows[s].id}: ${H.cash[g]} vs ${want}`);
    got += H.cash[g];
  }
  assert.ok(Math.abs(w.nations.ownersCash[A] + got - 1000) < 1e-9, 'money conserved');
});

test('FIXED (REVIEW-MONEY-FLOW): a slider line with no need (it spends nothing at any level, raiseLine never lifts it) does not block the W2 (a) tariff step', () => {
  const sim = fresh(), w = sim.world, F = w.fiscal, n = A, d = dialsOf(w, T5, n);
  w.politics = null;
  for (let t = 0; t < N_TAX; t++) F.rate[n * N_TAX + t] = 0;
  for (let l = 0; l <= LINE.RELIEF; l++) F.level[n * N_LINE + l] = 2;
  F.level[n * N_LINE + LINE.SUBSIDIES] = 0.3;                                   // scaled down by an earlier revenue cap
  w.nations.debt[n] = 0; w.nations.treasury[n] = 1e6; w.nations.tariffLevel[n] = 1;
  const sent = [];
  for (let k = 0; k < 14; k++) {
    const ctx = ctxOf(sim, k);
    F.need[n * N_LINE + LINE.SUBSIDIES] = 0;                                    // no subsidies to pay (runCaps' need)
    treasury.run(ctx, n, d, STAGE_A.DESKS);
    sent.push(...ctx.sent);
  }
  assert.ok(!sent.some((c) => c.kind === 'set_spending'), 'nothing to raise');
  assert.deepEqual(sent.filter((c) => c.kind === 'setTariff').map((c) => c.args.level), [0], 'the tariff step fires');
});
