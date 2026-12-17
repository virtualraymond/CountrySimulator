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
import { DISSAVE } from '../core/labour/params.js';
import { TAX } from '../core/fiscal/consts.js';
import { setBudgets } from '../core/households.js';
import * as levies from '../core/fiscal/levies.js';
import { NLG, NG, L as PL } from '../core/politics/consts.js';
import { purseFactor } from '../core/trade/overseas.js';
import { capToRevenue, ensureMonth } from '../core/fiscal/budget.js';
import { cover } from '../core/finance/firms.js';
import { HOLDER } from '../core/money.js';
import { moneyYear, agesRow, holeOf } from '../tools/warmup.js';
import { initOverseas, passOn, yardstick, sellerYardstick, goldGrowth } from '../core/trade/overseas.js';
import { topUpPools, stageAStages, stageAInit } from '../tools/stagea.js';
import { scrap, bankrupt, weekly } from '../core/finance/firms.js';
import { fitStaff, linesOf } from '../core/labour/market.js';
import { employmentCheck } from '../core/labour/checks.js';
import { workers } from '../core/labour/market.js';
import { UNCLAIMED_DESKS } from '../core/ai/index.js';
import { moneyTotal } from '../core/money.js';
import { bondRate, premiumOf } from '../core/finance/bonds.js';
import { bankRateOf } from '../core/finance/banks.js';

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

// ---------------------------------------------------------------- owner answers of 16 Dec 2026 to REVIEW-MONEY-FLOW
// Q1-Q7 and WARMUP-REPORT N2, and the report's money by nation and year (specs/P10-employment.md, top owner block)

/** a world whose nation A is in a surplus with every tax rate at 0, lines 0-7 full and no debt (the W2 set-up). */
function surplusWorld({ tariff = 0, politics = false } = {}) {
  const sim = fresh(), w = sim.world, F = w.fiscal;
  if (!politics) w.politics = null;
  for (let t = 0; t < N_TAX; t++) F.rate[A * N_TAX + t] = 0;
  for (let l = 0; l <= LINE.RELIEF; l++) F.level[A * N_LINE + l] = 2;
  w.nations.debt[A] = 0; w.nations.treasury[A] = 1e6; w.nations.tariffLevel[A] = tariff;
  return sim;
}
/** runDesk(sim, weeks, opts, tables, apply) -> commands the Treasury desk sent; the kinds in `apply` are carried out. */
function runDesk(sim, weeks, opts, tables = T5, apply = []) {
  const sent = [];
  for (let k = 0; k < weeks; k++) {
    const ctx = { ...ctxOf(sim, k), tables };
    treasury.run(ctx, A, dialsOf(sim.world, T5, A), opts);
    for (const c of ctx.sent) { sent.push({ ...c, week: k }); if (apply.includes(c.kind)) COMMAND_HANDLERS[c.kind](ctx, c); }
  }
  return sent;
}

test('ANSWER Q1 (a) (REVIEW-MONEY-FLOW): with no tax rate left to cut, the surplus order cuts the highest consumption duty 1 point a quarter, before any tariff step', () => {
  // the test model has no dutiable good: grain and cotton stand in for sugar and tea (renamed in a copy of the tables)
  const g1 = T5.goods.index.get('grain'), g2 = T5.goods.index.get('cotton');
  const rows = T5.goods.rows.map((r, g) => (g === g1 ? { ...r, id: 'sugar' } : g === g2 ? { ...r, id: 'tea' } : r));
  const T = { ...T5, goods: { ...T5.goods, rows, index: new Map([...T5.goods.index, ['sugar', g1], ['tea', g2]]) } };
  const sim = surplusWorld({ tariff: 2 }), F = sim.world.fiscal, nG = sim.world.dims.nGoods;
  F.duty[A * nG + g1] = 0.10; F.duty[A * nG + g2] = 0.05;
  const sent = runDesk(sim, 40, STAGE_A.DESKS, T, ['set_duty']);
  assert.deepEqual(sent.filter((c) => c.kind === 'set_duty').map((c) => [c.args.good, c.args.rate]), [['sugar', 0.09], ['sugar', 0.08], ['sugar', 0.07]]);
  assert.ok(!sent.some((c) => c.kind === 'setTariff'), 'no tariff step while a duty is left');
  assert.ok(Math.abs(F.duty[A * nG + g1] - 0.07) < 1e-12);
});

test('ANSWER Q1 (b) (REVIEW-MONEY-FLOW): an adopted income tax at its 5% floor is switched off in a surplus; profit and income taxes are adopted only when the band is short', () => {
  const sim = surplusWorld({ tariff: 1 }), w = sim.world, F = w.fiscal, i = A * N_TAX + TAX.INCOME;
  F.on[i] = 1; F.passed[i] = 1;                                                // adopted, upper band at its 5% floor
  const sent = runDesk(sim, 14, STAGE_A.DESKS, T5, ['set_tax_on']);
  assert.deepEqual(sent.filter((c) => c.kind === 'set_tax_on').map((c) => [c.args.tax, c.args.on]), [['income', false]]);
  assert.equal(F.on[i], 0);
  assert.ok(!sent.some((c) => c.kind === 'setTariff'), 'the tax goes before the tariff');
  // adoption: gate open, collection 0.95 (test map), but in a surplus nothing is adopted; short of cash it is
  const open = (sim) => { const F3 = sim.world.fiscal; F3.testTech[i] = 1; F3.collect.fill(0.95); sim.world.ai.override = { spend: { [A]: 100 } }; return sim; };
  const s2 = open(surplusWorld());
  assert.ok(!runDesk(s2, 30, STAGE_A.DESKS).some((c) => c.kind === 'set_tax_on'), 'never in a surplus');
  const s3 = open(fresh()); s3.world.nations.treasury[A] = 0;
  const on = runDesk(s3, 30, STAGE_A.DESKS).filter((c) => c.kind === 'set_tax_on' && c.args.on);
  assert.ok(on.length >= 1 && s3.world.ai.band[A] < 0, 'adopted while the band is short');
});

test('ANSWER Q1 (REVIEW-MONEY-FLOW): a licence fee is cancelled by the surplus order before the tariff step', () => {
  const sim = surplusWorld({ tariff: 1 });
  const id = levies.addNudge({ world: sim.world, tables: T5 }, A, { kind: 'licence', type: 'ironworks', rate: 0.05, weeks: 52 });
  const sent = runDesk(sim, 14, STAGE_A.DESKS, T5, ['nudge']);
  assert.deepEqual(sent.filter((c) => c.kind === 'nudge').map((c) => c.args), [{ cancel: id }]);
  assert.ok(!levies.ensureLevies(sim.world).nudges.some((x) => x.kind === 'licence'));
  assert.ok(!sent.some((c) => c.kind === 'setTariff'));
});

test('ANSWER Q2 (b) (REVIEW-MONEY-FLOW): in a game the desk asks for the lower-tariff law campaign (no direct setTariff); a customs-union member that does not lead is skipped', () => {
  const setUp = () => {
    const sim = surplusWorld({ tariff: 1, politics: true }), P = sim.world.politics;
    P.law[A * NLG + PL.TARIFF] = 1;
    for (let g = 0; g < NG; g++) P.clout[A * NG + g] = 1 / NG;                // every group above the marginal clout
    return sim;
  };
  const sent = runDesk(setUp(), 14, {});
  assert.deepEqual(sent.filter((c) => c.kind === 'startCampaign').map((c) => c.args), [{ lawGroup: 'tariff', step: 'tariff.free_trade_0' }]);
  assert.ok(!sent.some((c) => c.kind === 'setTariff'));
  const sim2 = setUp();
  sim2.world.diplo.union[A] = B; sim2.world.diplo.union[B] = B;                // A is a member, B leads
  assert.ok(!runDesk(sim2, 14, {}).some((c) => c.kind === 'startCampaign' || c.kind === 'setTariff'));
});

test('ANSWER Q3 (a) (REVIEW-MONEY-FLOW): the deficit order and the debt guard raise taxes, never the tariff the desk lowered', () => {
  const sim = fresh(), w = sim.world;
  w.politics = null; w.nations.treasury[A] = 0; w.nations.tariffLevel[A] = 0;
  w.ai.override = { spend: { [A]: 100 } };                                     // spending 100 a week, no revenue: short
  const sent = runDesk(sim, 104, STAGE_A.DESKS, T5, ['set_tax']);
  assert.ok(sent.some((c) => c.kind === 'set_tax' && c.args.rate > 0), 'a tax is raised');
  assert.ok(!sent.some((c) => c.kind === 'setTariff' || c.kind === 'startCampaign'));
  assert.equal(w.nations.tariffLevel[A], 0);
});

test('ANSWER Q4 (a) (REVIEW-MONEY-FLOW): in a game (no warm-up settings) a household group spends down cash above 8 weeks of income, as in stage A', () => {
  const incE = (warm) => {
    const sim = fresh(), w = sim.world, H = w.households, LP = labourParams(T5);
    if (warm) w.warm = warm;
    const s = 0, g = s * LP.nP + LP.ids.indexOf('hands');
    H.cash[g] = 1e5; H.incomeAcc[g] = 10;
    setBudgets(ctxOf(sim, 1));
    return H.incE[g];
  };
  const game = incE(null), off = incE({ dissave: { weeks: 0, rate: 0 } }), stageA = incE({ dissave: { weeks: DISSAVE.weeks, rate: DISSAVE.rate } });
  assert.ok(game > off + 100, `spends down the hoard: ${game} vs ${off}`);
  assert.equal(game, stageA, 'one rule: the game uses stage A\'s values');
});

test('ANSWER Q5 (b) (REVIEW-MONEY-FLOW): an overseas purse above 2 x normal raises the region\'s bids (the mirror of THIN), so the gold comes back as export demand', () => {
  assert.equal(purseFactor(1, 1), 1);
  assert.equal(purseFactor(2, 1), 1);                                          // continuous at 1 / THIN
  assert.ok(Math.abs(purseFactor(3, 1) - 1.2) < 1e-12);
  assert.ok(purseFactor(4, 1) > purseFactor(3, 1) && purseFactor(1e9, 1) < 2);
  assert.ok(Math.abs(purseFactor(3, 1) - 1 / purseFactor(1 / 3, 1)) < 1e-12, 'the ratio mirror of 0.5 + share');
});

test('ANSWER Q6 (b) (REVIEW-MONEY-FLOW): the unclaimed lands\' revenue cap counts their treasury above the band\'s low, so a positive treasury is spent down', () => {
  const rows = T5.nations.rows.map((r, n) => (n === B ? { ...r, playable: false } : r));
  const T = { ...T5, nations: { ...T5.nations, rows } };
  const cut = (treasuryB) => {
    const sim = fresh(), w = sim.world, F = w.fiscal;
    ensureMonth(F, w.dims.nNations);
    for (let j = 0; j < 52; j++) F.taxRing[B * 52 + j] = 25;                   // R = 4 x 25 = 100 a month
    F.spendMonth[B] = 500; F.lineMonth[B] = 500; F.siteMonth[B] = 0;
    for (let l = 0; l <= LINE.RELIEF; l++) F.level[B * N_LINE + l] = 1;
    w.nations.treasury[B] = treasuryB; w.ai.bandLo[B] = 400;
    capToRevenue({ ...ctxOf(sim, 20), tables: T }, B, 4);
    return F.level[B * N_LINE + LINE.ADMIN];
  };
  assert.equal(cut(1000), 1, 'A = 100 + (1000 - 400) >= 500: no cut (was cut to 0.2)');
  assert.ok(Math.abs(cut(450) - 0.3) < 1e-12, 'A = 100 + 50');
  assert.ok(Math.abs(cut(300) - 0.2) < 1e-12, 'under the band\'s low: revenue only');
  assert.equal(cut(-100), 0, 'a treasury below 0 is paid back first, as before');
});

test('ANSWER Q7 (a) (REVIEW-MONEY-FLOW), V3WAY s.7: the tariff step runs, and the desk never lends abroad (no state loans)', () => {
  const setUp = (tariff) => {
    const sim = surplusWorld({ tariff }), w = sim.world;
    w.nations.treasury[B] = -1e3;                                              // B is short: it wants a loan
    for (let k = 0; k < 4; k++) w.credit.defaults.push({ nation: B, week: 0, kind: 'full' });   // and pays a high rate
    return sim;
  };
  const lendOn = { works: false, lend: true, cards: true, tariff: 'direct' };
  assert.ok(!runDesk(setUp(0), 14, lendOn).some((c) => c.kind === 'lend_abroad'), 'at free trade the desk no longer lends abroad');
  const sent = runDesk(setUp(1), 14, lendOn);
  assert.ok(sent.some((c) => c.kind === 'setTariff') && !sent.some((c) => c.kind === 'lend_abroad'));
});

test('ANSWER N2 (a) (WARMUP-REPORT): a nation carrying an unsold overdraft (no bond buyer) covers its buildings\' losses only from treasury cash above 0', () => {
  const run = (carry) => {
    const sim = fresh(), w = sim.world, b = w.buildings.findIndex((x) => w.states.nation[x.state] === A && !x.plot && x.capacity > 1);
    const bd = w.buildings[b];
    bd.ownerType = HOLDER.TREASURY; bd.cash = -50;
    w.nations.treasury[A] = -100;
    if (carry) { w.nations.carry = new Uint8Array(w.dims.nNations); w.nations.carry[A] = 1; }
    const ctx = ctxOf(sim, 30), paid = cover(ctx, b, 50);
    return { paid, t: w.nations.treasury[A], bd, reasons: ctx.reasons };
  };
  const free = run(false);
  assert.equal(free.paid, 50); assert.equal(free.t, -150);                      // not capped: the treasury pays it all
  const capd = run(true);
  assert.equal(capd.paid, 0); assert.equal(capd.t, -100, 'capped at revenue: nothing paid from below 0');
  assert.equal(capd.bd.cash, -50, 'the hole stays in the building');
  assert.equal(capd.bd.coverMothWk, 30, 'a state firm mothballs a level, as an owners\' building');
  // FIXED (REVIEW-MONEY-FLOW round 2): the mothball reason names the payer's own cash (the treasury), not the owners' pool
  const why = capd.reasons.find((r) => r.act === 'mothball')?.because?.[0];
  assert.deepEqual(why, { factor: 'treasury_cash', value: -100 });
});

test('warm-up report (owner, 16 Dec 2026): money by nation and year: owners\' pool, trade balance, tariff, revenue by tax, levies, negative building cash, overseas purses', () => {
  const sim = fresh(), w = sim.world, nN = w.dims.nNations, k = w.fiscal.revTotal.length / nN;
  const mark = () => ({ rev: Float64Array.from(w.fiscal.revTotal), levy: new Float64Array(nN * 3), goldNet: Float64Array.from(w.nations.goldNet) });
  const m0 = mark();
  w.fiscal.revTotal[A * k + 1] += 70; w.nations.goldNet[A] -= 12;
  w.buildings.find((x) => w.states.nation[x.state] === B).cash = -33;
  const m = moneyYear(w, m0, mark());
  assert.equal(m.nations[A].tax[1], 70); assert.equal(m.nations[A].trade, -12);
  assert.equal(m.nations[A].owners, w.nations.ownersCash[A]);
  assert.equal(m.nations[A].tariff, w.nations.tariffLevel[A]);
  assert.ok(m.nations[B].negCash <= -33);
  assert.equal(m.purses.length, w.continent.overseas?.purse.length ?? 0);
});

// ---------------------------------------------------------------- owner answers of 16 Dec 2026 to WARMUP-REPORT Q-A..Q-D
// and REVIEW-MONEY-FLOW R2-Q1..Q5 (specs/P10-employment.md, top owner block)

test('ANSWER Q-A (a) (WARMUP-REPORT): a frozen age split and literacy per group are loaded by initPop, and the start pass counts workers on them', () => {
  const w0 = fresh().world, LP = labourParams(T5), nP = LP.nP, g0 = 0 * nP + LP.ids.indexOf('hands');
  const rows = [];
  for (let s = 0; s < w0.dims.nStates; s++) for (let p = 0; p < nP; p++) {
    const g = s * nP + p, r = { id: `${T5.states.rows[s].id}:${LP.ids[p]}`, heads: w0.households.heads[g] };
    if (g === g0) Object.assign(r, { ages: { young: 0.2, work: 0.5, old: 0.3 }, lit: 0.6 });
    rows.push(r);
  }
  const T = { ...T5, startHouseholds: { table: 'startHouseholds', rows, index: new Map(rows.map((r, i) => [r.id, i])) } };
  const h = w0.households.heads[g0];
  assert.ok(h > 0);
  const before = createWorld(T);                                                 // the start pass, before the people exist
  assert.ok(Math.abs(workers(before, LP, 0, LP.ids.indexOf('hands')) - h * 0.5 * LP.PW[LP.ids.indexOf('hands')]) < 1e-9);
  const w = createSim({ tables: T, tablesHash: 'h', seed: '1', startYear: 1836 }).world;
  assert.deepEqual(Array.from(w.pop.n.slice(g0 * 3, g0 * 3 + 3)).map((x) => +(x / h).toFixed(12)), [0.2, 0.5, 0.3]);
  assert.equal(w.pop.lit[g0], 0.6);
  const g1 = g0 + 1;                                                             // a group without: the profession's mix
  assert.deepEqual(Array.from(w.pop.n.slice(g1 * 3, g1 * 3 + 3)), Array.from(fresh().world.pop.n.slice(g1 * 3, g1 * 3 + 3)));
  assert.deepEqual(agesRow(w, g0), { ages: { young: 0.2, work: 0.5, old: 0.3 }, lit: 0.6 });   // the freeze writes them back
});

test('ANSWER Q-B (WARMUP-REPORT): a seller-only region (no normal purse) passes its gold above 2 x two years of its sales at reference on to the buying regions', () => {
  const sim = fresh(), w = sim.world, nG = w.dims.nGoods;
  initOverseas(w, T5, new Float64Array(nG).fill(100));
  const o = w.continent.overseas, E = 1, g = T5.goods.index.get('grain'), i = E * nG + g;
  o.normalPurse[E] = 0; o.purse[E] = 1000;                                       // test_east as seller-only
  for (let k = 0; k < nG; k++) if (o.side[E * nG + k] > 0) o.side[E * nG + k] = 0;
  o.bought.fill(0); o.bought[i * 52] = 10;                                       // it sold 10 grain in the last year
  const Y = 2 * 10 * o.ref[i], west0 = o.purse[0], total = o.purse[0] + o.purse[1];
  assert.ok(Math.abs(sellerYardstick(w, E) - Y * goldGrowth(w)) < 1e-9);
  const moved = passOn(w);
  assert.ok(Math.abs(o.purse[E] - 2 * Y * goldGrowth(w)) < 1e-9 && Math.abs(moved - (1000 - 2 * Y * goldGrowth(w))) < 1e-9);
  assert.ok(Math.abs(o.purse[0] - (west0 + moved)) < 1e-9);
  assert.ok(Math.abs(o.purse[0] + o.purse[1] - total) < 1e-9, 'gold conserved');
});

test('ANSWER R2-Q2 (b) (REVIEW-MONEY-FLOW): the purse yardstick grows with the world gold stock, so world mining alone does not raise the bids', () => {
  const sim = fresh(), w = sim.world;
  initOverseas(w, T5, new Float64Array(w.dims.nGoods).fill(100));
  const o = w.continent.overseas, bu = w.continent.bullion;
  assert.equal(bu.goldStock0, bu.goldStock);
  o.purse[0] = 3 * o.normalPurse[0];
  assert.ok(Math.abs(purseFactor(o.purse[0], yardstick(w, 0)) - 1.2) < 1e-12, 'at the start stock: the Q5 (b) mirror');
  bu.goldStock = 2 * bu.goldStock0;                                              // the world's mines doubled the stock
  assert.equal(yardstick(w, 0), 2 * o.normalPurse[0]);
  assert.equal(purseFactor(o.purse[0], yardstick(w, 0)), 1, '1.5 x the grown yardstick: inside the dead band');
});

test('ANSWER R2-Q3 (a) (REVIEW-MONEY-FLOW): the surplus order keeps its step order: duty, then the income tax off, then the licence fee', () => {
  const g1 = T5.goods.index.get('grain');
  const rows = T5.goods.rows.map((r, g) => (g === g1 ? { ...r, id: 'sugar' } : r));
  const T = { ...T5, goods: { ...T5.goods, rows, index: new Map([...T5.goods.index, ['sugar', g1]]) } };
  const sim = surplusWorld({ tariff: 1 }), F = sim.world.fiscal, nG = sim.world.dims.nGoods;
  F.duty[A * nG + g1] = 0.01;
  F.on[A * N_TAX + TAX.INCOME] = 1; F.passed[A * N_TAX + TAX.INCOME] = 1;
  levies.addNudge({ world: sim.world, tables: T5 }, A, { kind: 'licence', type: 'ironworks', rate: 0.05, weeks: 520 });
  const kinds = runDesk(sim, 45, STAGE_A.DESKS, T, ['set_duty', 'set_tax_on', 'nudge']).map((c) => c.kind)
    .filter((k) => ['set_duty', 'set_tax_on', 'nudge', 'setTariff'].includes(k));
  assert.deepEqual(kinds, ['set_duty', 'set_tax_on', 'nudge'], 'one step a quarter, in this order, the tariff after them');
});

test('ANSWER R2-Q4 (b) (REVIEW-MONEY-FLOW, = WARMUP-REPORT Q-D): a loss the capped treasury cannot cover counts as the month\'s spending for the revenue cap', () => {
  const sim = fresh(), w = sim.world, F = w.fiscal, b = w.buildings.findIndex((x) => w.states.nation[x.state] === A && !x.plot && x.capacity > 1);
  w.buildings[b].ownerType = HOLDER.TREASURY;
  w.nations.treasury[A] = -100;
  w.nations.carry = new Uint8Array(w.dims.nNations); w.nations.carry[A] = 1;
  ensureMonth(F, w.dims.nNations);
  const S0 = F.spendMonth[A], P0 = F.lineMonth[A], tot0 = F.spendTotal.reduce((a, x) => a + x, 0);
  assert.equal(cover(ctxOf(sim, 30), b, 50), 0);
  assert.equal(F.spendMonth[A] - S0, 50); assert.equal(F.lineMonth[A] - P0, 50);
  assert.equal(F.spendTotal.reduce((a, x) => a + x, 0), tot0, 'nothing paid: the totals are what the treasury paid');
  // review fix (round 3): settle calls cover weekly with the WHOLE shortfall; only the hole's growth is booked again
  assert.equal(cover(ctxOf(sim, 31), b, 60), 0);
  assert.equal(F.spendMonth[A] - S0, 60, 'next week: the hole grew by 10, so 10 more (was 60 more: the whole hole again)');
  assert.equal(cover(ctxOf(sim, 32), b, 60), 0);
  assert.equal(F.lineMonth[A] - P0, 60, 'a hole carried unchanged is not booked again');
  assert.equal(cover(ctxOf(sim, 40), b, 5), 0);
  assert.equal(F.spendMonth[A] - S0, 65, 'after weeks with no shortfall a new hole is booked from 0');
});

test('ANSWER R2-Q5 (b) (REVIEW-MONEY-FLOW): in a game the unclaimed lands\' desk sets the tariff law directly (no campaign)', () => {
  const sim = surplusWorld({ tariff: 1, politics: true }), P = sim.world.politics;
  P.law[A * NLG + PL.TARIFF] = 1;
  for (let g = 0; g < NG; g++) P.clout[A * NG + g] = 1 / NG;
  const sent = runDesk(sim, 14, UNCLAIMED_DESKS);
  assert.deepEqual(sent.filter((c) => c.kind === 'setTariff').map((c) => c.args.level), [0]);
  assert.ok(!sent.some((c) => c.kind === 'startCampaign'));
});

test('ANSWER NQ7 (d) (WARMUP-REPORT run 4): no owners\' loans in stage A; at the freeze every owners\' pool below its fair pool T is topped up to T from the pools above T; money conserved', () => {
  const sim = createSim({ tables: T5, tablesHash: 'h', seed: '1', startYear: 1836, finance: false }), w = sim.world, nat = w.nations;
  nat.outputYear = Float64Array.from({ length: w.dims.nNations }, () => 1000);
  nat.ownersCash[A] = 900; nat.ownersCash[B] = 100;                              // continent 1000: fair pools 500 each
  const m0 = moneyTotal(w), r = topUpPools(ctxOf(sim, 3));
  assert.deepEqual(r.T, [500, 500]);
  assert.ok(Math.abs(nat.ownersCash[A] - 500) < 1e-9 && Math.abs(nat.ownersCash[B] - 500) < 1e-9, 'B topped up to T; A gives its cash above T (the FX fee stays home)');
  assert.equal(r.transfers.length, 1); assert.ok(Math.abs(r.transfers[0].gold - 400) < 1e-9 && r.transfers[0].from === A && r.transfers[0].to === B);
  assert.ok(Math.abs(moneyTotal(w) - m0) < 1e-9);
  const fin = stageAStages().find((x) => x.id === STAGE_A.FISCAL_ONLY);
  stageAInit(w, T5, sim.rng); fin.run(ctxOf(sim, 3));                            // a stage A month end: no loans across borders
  assert.equal(w.credit?.ownerLoans, undefined);
});

test('ANSWER NQ5 (b) + (c) (REVIEW-MONEY-FLOW s.8.5): a state building scrapped or bankrupt hands its hole to its treasury, never the bank; the idle rule never scraps a public building', () => {
  const sim = fresh(), w = sim.world, F = w.fiscal, nN = w.dims.nNations, kL = F.spendTotal.length / nN;
  const mine = w.buildings.map((x, b) => b).filter((b) => w.states.nation[w.buildings[b].state] === A && !w.buildings[b].plot && w.buildings[b].capacity > 0);
  const [b1, b2, b3] = mine, cap0 = w.banks.capital[A], m0 = moneyTotal(w);
  for (const b of [b1, b2]) { w.buildings[b].ownerType = HOLDER.TREASURY; w.buildings[b].purpose = 'state'; }
  w.buildings[b1].cash = -100; w.buildings[b2].cash = -50; w.nations.treasury[A] += 150;
  const t0 = w.nations.treasury[A], S0 = F.spendMonth[A], P0 = F.spendTotal[A * kL + LINE.STATE_WORKS];
  scrap(ctxOf(sim, 3), b1);
  assert.ok(w.buildings[b1].closed && w.buildings[b1].cash === 0 && Math.abs(w.nations.treasury[A] - (t0 - 100)) < 1e-9, 'the treasury paid the scrapped hole');
  assert.equal(F.spendTotal[A * kL + LINE.STATE_WORKS] - P0, 100); assert.equal(F.spendMonth[A], S0, 'booked as paid, not again as the month\'s spending');
  const c2 = w.buildings[b2].capacity, cx2 = ctxOf(sim, 3);
  w.buildings[b2].unpaid = 50; w.buildings[b2].unpaidWk = 3;                      // cover's unpaid mark (R2-Q4 (b))
  bankrupt(cx2, b2);
  assert.ok(w.buildings[b2].cash === 0 && w.buildings[b2].ownerType === HOLDER.TREASURY && w.buildings[b2].capacity === c2, 'bankrupt: the treasury pays, no sale, no closure');
  assert.equal(w.buildings[b2].unpaid, 0, 'review fix: the paid hole restarts cover\'s unpaid mark');
  assert.equal(cx2.reasons.find((r) => r.act === 'takeover')?.actor.id, T5.nations.rows[A].id);
  assert.equal(w.banks.capital[A], cap0, 'the bank wrote nothing off');
  assert.ok(Math.abs(moneyTotal(w) - m0) < 1e-6);
  const sc = w.buildings[b3];                                                     // a public building at line level 0: run 0
  sc.type = 'school'; sc.ownerType = HOLDER.TREASURY; sc.run = 0; sc.capacity = 0.3 * sc.built;
  weekly(ctxOf(sim, 3));
  assert.ok(ctxOf(sim, 3).date.monthEnd && !sc.closed, 'not scrapped by the idle rule');
});

test('ANSWER NQ8 (a) (WARMUP-REPORT run 4): the month-end fit lets go the staff of a building mothballed whole, so staff never exceed the people', () => {
  const sim = fresh(), w = sim.world, LP = labourParams(T5), nP = LP.nP;
  const b = w.buildings.findIndex((x) => !x.plot && Array.isArray(x.emp) && x.emp.some((e) => e > 0)), bd = w.buildings[b];
  const sE = bd.emp.reduce((a, x) => a + x, 0);
  bd.moth = bd.capacity; bd.mothballed = true; bd.run = 0;                        // mothballed whole this week (finance stage)
  // the month's people change: the group's working-age people fall to what the open buildings employ
  let D = 0;
  for (const x of w.buildings) if (x !== bd && !x.plot && x.state === bd.state && Array.isArray(x.emp) && !x.mothballed) D += x.emp[0] ?? 0;
  const g = bd.state * nP + linesOf(T5, LP, bd)[0].p;
  if (w.pop?.on) w.pop.n[g * 3 + 1] = Math.min(w.pop.n[g * 3 + 1], (D + 1e-6) / LP.PW[linesOf(T5, LP, bd)[0].p]);
  fitStaff(ctxOf(sim, 3));
  assert.ok(bd.emp.every((e) => e === 0) && Math.abs(bd.firedMonth - sE) < 1e-12);
  assert.deepEqual(employmentCheck.end(w, T5).filter((x) => /staff/.test(x.expected)), []);
});

test('ANSWER NQ4 (b) (WARMUP-REPORT run 4): the start hole bond carries no debt premium', () => {
  const sim = fresh(), w = sim.world;
  w.nations.treasury[A] = -500; w.nations.outputYear[A] = 1000; w.nations.debt[A] = 5000;   // debt 5 x output: far past the credit limit
  const p = premiumOf(w, A);
  assert.ok(p.parts.debt_step > 0, 'the bond rule would add the debt step');
  assert.ok(Math.abs(holeOf(w, A).rate - bondRate(bankRateOf(w, A), p.total - p.parts.debt_level - p.parts.debt_step)) < 1e-15);
});

test('ANSWER Q-C (WARMUP-REPORT): the report has the treasury and spending by line per year; a negative treasury becomes start bond debt at the nation\'s rate', () => {
  const sim = fresh(), w = sim.world, nN = w.dims.nNations, F = w.fiscal, kL = F.spendTotal.length / nN;
  const mark = () => ({ rev: Float64Array.from(F.revTotal), levy: new Float64Array(nN * 3), goldNet: Float64Array.from(w.nations.goldNet), lines: Float64Array.from(F.spendTotal) });
  const m0 = mark();
  F.spendTotal[A * kL + LINE.EDUCATION] += 40; w.nations.treasury[A] = -500;
  const m = moneyYear(w, m0, mark());
  assert.equal(m.nations[A].treasury, -500); assert.equal(m.nations[A].spend[LINE.EDUCATION], 40); assert.equal(m.nations[A].spend.length, N_LINE);
  const h = holeOf(w, A);
  assert.equal(h.amount, 500); assert.equal(h.weeks, 520);
  assert.ok(Math.abs(h.rate - bondRate(bankRateOf(w, A), premiumOf(w, A).total)) < 1e-15);
  assert.equal(holeOf(w, B), null);
});
