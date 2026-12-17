// Audit, fiscal cluster (specs/AUDIT-fiscal.md): isolated property tests of each fiscal / finance mechanism on the
// test5 world or by direct calls. No game run: each loop below drives ONE mechanism (bonds.weekly, the Treasury desk,
// a bank's month end) with fixed, hand-set inputs. A test.todo is a FINDING (code differs from an agreed rule, or the
// rule is unsound); its name starts with the finding id used in AUDIT-fiscal.md. todo tests still run and show their
// failure in the output, but do not fail the suite.
// Fix round (owner answers of 16 Dec 2026, AUDIT-fiscal.md "FIXED"): every finding below is now a passing test, plus
// one test per answer (hard credit limit and its default spell, revenue cap M5, reserves mean M6, Treasury desk M2,
// central bank jobless). Tests changed by an answer say so in one line.
import { test } from 'node:test';
import { TAX_STANCE } from '../core/politics/consts.js';
import assert from 'node:assert/strict';
import { loadTables } from '../data/load.js';
import { dateOf } from '../core/state.js';
import { createSim, COMMAND_HANDLERS } from '../core/tick.js';
import { HOLDER, pay } from '../core/money.js';
import * as bonds from '../core/finance/bonds.js';
import * as banks from '../core/finance/banks.js';
import * as cb from '../core/finance/centralbank.js';
import { FINANCE_CHECKS, moneyBanksCheck } from '../core/finance/checks.js';
import { moneyNation } from '../core/trade/checks.js';
import { TAX, N_TAX, N_TAX_SLOTS, N_LINE, LINE, FISCAL, RATE } from '../core/fiscal/consts.js';
import { collectWeekly, buildingTax, isFarm } from '../core/fiscal/taxes.js';
import { clampLevels, capToRevenue, repay, bufferOf, spellPartial as spellPartialOf, capped } from '../core/fiscal/budget.js';
import { fund as worksFund } from '../core/fiscal/works.js';
import { BANKING } from '../core/finance/banks.js';
import { raiseTaxes } from '../core/fiscal/events.js';
import { target as worksTarget } from '../core/fiscal/works.js';
import { COMMANDS as FISCAL_COMMANDS, fiscalWeekly } from '../core/fiscal/index.js';
import * as treasury from '../core/ai/treasury.js';
import { dialsOf } from '../core/ai/personality.js';
import { BAND, taxPick } from '../core/ai/score.js';
const taxPickCut = (v) => taxPick(v, 'cut');

const MAPS = new URL('../maps/', import.meta.url);
const { tables: T5 } = await loadTables([new URL('testmodel/', MAPS), new URL('test5/', MAPS)]);
const A = 0, B = 1;                                                  // t5_a, t5_b
const fresh = (tables = T5) => createSim({ tables, tablesHash: 'h', seed: '1', startYear: 1836 });
function ctxOf(sim, week = sim.world.week) {
  sim.world.week = week;
  const alerts = [], reasons = [], sent = [];
  return { world: sim.world, tables: sim.tables, rng: sim.rng, date: dateOf(week, sim.world.startYear), scratch: {},
    handlers: COMMAND_HANDLERS, alerts, reasons, sent, reason(r) { reasons.push(r); }, alert(a) { alerts.push(a); },
    issue(c) { sent.push(c); } };
}
const faceOf = (w, n) => w.credit.bonds.filter((b) => b.issuer === n).reduce((t, b) => t + b.face, 0);
const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps * Math.max(1, Math.abs(b)), `${a} vs ${b}`);
const noBankRoom = (w, n) => { w.banks.freezeUntil[n] = 1e9; };      // frozen banks have no room: home banks buy no bond
/** giveOutput(w, n, week): one building of n adds \`week\` of value added every week (bonds.recordWeek): output and so a credit limit (owner answer K (a)). */
const giveOutput = (w, n, week) => { w.buildings.find((b) => w.states.nation[b.state] === n && b.acct).acct.revenue = week; };

// A nation's output and revenue held fixed for a bonds-only loop: every building's account of n is zeroed but one
// farm, whose weekly value added is `out`; taxWeek[n] = `rev` a week.
function fixEconomy(w, n, { out, rev }) {
  let first = true;
  for (const b of w.buildings) {
    if (w.states.nation[b.state] !== n) continue;
    b.cash = 0;
    if (!b.acct) continue;
    b.acct.revenue = 0; b.acct.inputs = 0;
    if (first && b.type === 'farm') { b.acct.revenue = out; first = false; }
  }
  return () => { w.flows.taxWeek.fill(0); w.flows.taxWeek[n * N_TAX_SLOTS + TAX.HEAD] = rev; };
}

// ---------------------------------------------------------------- 1. taxes

test('taxes: head tax never takes more than households hold; the uncollected part stays with them', () => {
  const sim = fresh(), w = sim.world, F = w.fiscal;
  w.households.cash.fill(0.01);
  F.rate[A * N_TAX + TAX.HEAD] = RATE.MAX[TAX.HEAD];
  const before = w.nations.treasury[A];
  collectWeekly(ctxOf(sim, 1));
  for (const c of w.households.cash) assert.ok(c >= -1e-15, `household cash ${c}`);
  const nP = w.households.cash.length / w.dims.nStates;
  let held = 0;
  for (let s = 0; s < w.dims.nStates; s++) if (w.states.nation[s] === A) held += 0.01 * nP;
  assert.ok(w.nations.treasury[A] - before <= held + 1e-12);
});

test('taxes: land / profit tax only on a positive month profit, capped by the building cash', () => {
  const sim = fresh(), w = sim.world, F = w.fiscal, ctx = ctxOf(sim, 3);
  const b = w.buildings.findIndex((x) => x.state === 0 && isFarm(T5, x.type));
  const bd = w.buildings[b];
  bd.cash = 1; bd.profitMonth = 1e6;
  const t0 = w.nations.treasury[A];
  buildingTax(ctx, b);
  near(w.nations.treasury[A] - t0, 1);                               // due 0.10 x 1e6 x eff, paid = cash 1
  near(bd.cash, 0);
  bd.cash = 100; bd.profitMonth = -500;
  buildingTax(ctx, b);
  assert.equal(bd.cash, 100);                                       // a loss pays nothing
  assert.equal(F.on[A * N_TAX + TAX.LAND], 1);
});

test('tax crisis step: rate += 0.25 x (max - rate) closes a quarter of the gap each time and never passes the max', () => {
  const sim = fresh(), w = sim.world, F = w.fiscal, ctx = ctxOf(sim, 3);
  let prev = F.rate[A * N_TAX + TAX.HEAD];
  for (let k = 0; k < 40; k++) {
    raiseTaxes(ctx, A);
    const r = F.rate[A * N_TAX + TAX.HEAD], max = RATE.MAX[TAX.HEAD];
    assert.ok(r <= max + 1e-15 && r >= prev);
    near(max - r, 0.75 * (max - prev), 1e-12);
    prev = r;
  }
});

// ---------------------------------------------------------------- 2. budget lines, repayment

test('budget lines: levels clamp to the Public spending cap; a forced budget holds lines 0-7 at 0.8 and works off', () => {
  const sim = fresh(), w = sim.world, F = w.fiscal;
  for (let l = 0; l <= LINE.WORKS; l++) F.level[A * N_LINE + l] = 3;
  clampLevels(w, A);
  for (let l = 0; l <= LINE.WORKS; l++) assert.equal(F.level[A * N_LINE + l], FISCAL.CAP[w.nations.publicSpending[A]]);
  F.forced[A] = 1; F.works[A] = 1;
  clampLevels(w, A);
  for (let l = 0; l <= LINE.RELIEF; l++) assert.equal(F.level[A * N_LINE + l], FISCAL.FORCED_CAP);
  assert.equal(F.works[A], 0);
});

test('repayment: R = min(pace x debt, treasury - buffer) never takes the treasury below its buffer', () => {
  const sim = fresh(), w = sim.world, F = w.fiscal, ctx = ctxOf(sim, 3);
  bonds.issue(ctx, A, { face: 10000 });
  near(w.nations.debt[A], 10000);
  F.spendMonth[A] = 400;                                            // 100 a week -> buffer 13 x 100 = 1,300
  for (const auto of [1, 0]) {
    F.auto[A] = auto; F.pace[A] = 0.015;
    for (const cash of [1500, 1300, 900, 50000]) {
      w.nations.treasury[A] = cash;
      const buf = bufferOf(w, A, 4), d0 = w.nations.debt[A];
      repay(ctx, A, 4);
      assert.ok(w.nations.treasury[A] >= Math.min(cash, buf) - 1e-9, `auto ${auto} cash ${cash}: ${w.nations.treasury[A]} < ${buf}`);
      assert.ok(d0 - w.nations.debt[A] <= 0.015 * d0 + 1e-9);
      near(faceOf(w, A), w.nations.debt[A]);
    }
  }
});

// ---------------------------------------------------------------- 3. unclaimed lands: spending capped at revenue

const TU = { ...T5, nations: { ...T5.nations, rows: T5.nations.rows.map((r, i) => (i === B ? { ...r, playable: false } : r)) } };

test('unclaimed lands: S > R + min(0, treasury) scales lines 0-7 by that ratio; the deficit is never borrowed', () => {
  const sim = fresh(TU), w = sim.world, F = w.fiscal, W = 52;
  const ctx = ctxOf(sim, 12);
  for (let j = 0; j < 4; j++) F.taxRing[B * W + (12 - j)] = 100;    // R = 400 over the month
  F.spendMonth[B] = 800; F.lineMonth[B] = 800;                      // all on lines 0-7 (answer M5: P = 800, Q = 0)
  w.nations.treasury[B] = -100;                                     // A = 400 - 100 = 300
  capToRevenue(ctx, B, 4);
  for (let l = 0; l <= LINE.RELIEF; l++) near(F.level[B * N_LINE + l], 300 / 800);
  assert.equal(F.level[B * N_LINE + LINE.WORKS], 1);                // works, interest, repay untouched
  // bonds.weekly: a short treasury of the unclaimed lands is not borrowed
  w.nations.treasury[B] = -500;
  bonds.weekly(ctxOf(sim, 13));
  assert.equal(w.nations.debt[B], 0);
  assert.equal(w.nations.treasury[B], -500);
});

test('unclaimed lands: with a fixed revenue the monthly cap converges to spending <= revenue and levels stay >= 0', () => {
  const sim = fresh(TU), w = sim.world, F = w.fiscal, W = 52;
  const need = [120, 80, 60, 0, 0, 40, 0, 100];                    // spending a month at level 1, lines 0-7
  const R = 250;
  for (let m = 0; m < 24; m++) {
    const wk = 4 * m + 3, ctx = ctxOf(sim, wk);
    F.taxRing.fill(0, B * W, B * W + W);
    for (let j = 0; j < 4; j++) F.taxRing[B * W + ((wk - j) % W)] = R / 4;
    let S = 0;
    for (let l = 0; l <= LINE.RELIEF; l++) S += F.level[B * N_LINE + l] * need[l];
    w.nations.treasury[B] += R - S;
    F.spendMonth[B] = S; F.lineMonth[B] = S;                        // answer M5: all on lines 0-7
    capToRevenue(ctx, B, 4);
    for (let l = 0; l <= LINE.RELIEF; l++) assert.ok(F.level[B * N_LINE + l] >= 0);
  }
  let S = 0;
  for (let l = 0; l <= LINE.RELIEF; l++) S += F.level[B * N_LINE + l] * need[l];
  assert.ok(S <= R + 1e-9, `spending ${S} > revenue ${R}`);
  assert.ok(w.nations.treasury[B] > -R, `treasury ${w.nations.treasury[B]}`);   // the first month's overspend is paid back
});

// ---------------------------------------------------------------- 4. AI Treasury desk (closed loop on a fixed plant)

/**
 * deskLoop(years, { headShare }): the Treasury desk alone against a fixed budget. Spending S = 1,000 a week (the
 * desk's override); revenue a week = head rate x hb + land rate x lb, so the balancing rates are known; the deficit
 * is bond-financed (treasury floored at 0, as bonds.weekly does). revenueYear is 52 x a 13-week average (bonds.recordWeek, V3WAY s.3),
 * revTotal the running sum (taxView's base). The desk's set_tax commands are applied the next week, as in the game.
 */
function deskLoop(years, { hb, lb, land = true }) {
  const sim = fresh(), w = sim.world, F = w.fiscal, nat = w.nations, n = A, S = 1000;
  const d = dialsOf(w, T5, n);
  if (!land) F.on[n * N_TAX + TAX.LAND] = 0;
  F.need.fill(0);                                                   // no underfunded line to raise (lines at their need)
  w.ai.override.spend = { [n]: S };
  nat.treasury[n] = 0; nat.outputYear[n] = 0; F.revTotal.fill(0);
  let xbar = 0;
  const inbox = [], rows = [];
  const ctx = { world: w, tables: T5, handlers: COMMAND_HANDLERS, scratch: {}, reason() {}, alert() {}, issue: (c) => inbox.push(c) };
  for (let k = 0; k < 52 * years; k++) {
    w.week = k; ctx.date = dateOf(k, w.startYear);
    for (const c of inbox.splice(0)) COMMAND_HANDLERS[c.kind]?.(ctx, c);
    const rh = F.rate[n * N_TAX + TAX.HEAD], rl = F.on[n * N_TAX + TAX.LAND] ? F.rate[n * N_TAX + TAX.LAND] : 0;
    const revH = rh * hb, revL = rl * lb, rev = revH + revL;
    F.revTotal[n * N_TAX_SLOTS + TAX.HEAD] += revH; F.revTotal[n * N_TAX_SLOTS + TAX.LAND] += revL;
    xbar = k === 0 ? rev : xbar + (rev - xbar) / 13;
    nat.revenueYear[n] = xbar * 52;
    nat.treasury[n] = Math.max(0, nat.treasury[n] + rev - S);
    treasury.run(ctx, n, d, { works: false, lend: false });
    rows.push({ k, rh, rl, cash: nat.treasury[n], band: w.ai.band[n], hi: w.ai.bandHi[n], lo: w.ai.bandLo[n] });
  }
  return rows;
}

test('Treasury desk, deficit side: a bond-financed deficit is closed at the current rates within 5 years, no wind-up past balance', () => {
  // Re-expected for owner answer M2 (16 Dec 2026): the deficit order stops once the gap at the CURRENT rates is closed,
  // so the head tax stops at balance (0.30, at most one point over) instead of 0.39 (cash no longer refilled by taxes).
  const rows = deskLoop(5, { hb: 1000 / 0.3, lb: 0, land: false });   // head alone balances at 0.30
  const last = rows.at(-1);
  assert.ok(last.rh >= 0.30 - 1e-9 && last.rh <= 0.31 + 1e-9, `head ${last.rh}`);
  assert.ok(rows.every((r) => r.rh <= 0.31 + 1e-9), 'never wound up past balance');
  // one step a quarter, at most DEFICIT_MAX_POINTS
  for (let i = 1; i < rows.length; i++) assert.ok(rows[i].rh - rows[i - 1].rh <= 0.01 * treasury.DEFICIT_MAX_POINTS + 1e-9);
});

test('F6 Treasury desk is two-sided: a lasting surplus brings taxes back toward balance and the cash stays within ~1.5 x band top', () => {
  // Head + land taxes; balancing head rate with land at 0.10 is 0.30. Today: the deficit order raises the head tax
  // (least clout: no group dislikes it) past balance while the cash refills to band low (integral wind-up: 0.39);
  // the surplus order may only cut a tax some group dislikes (taxPick 'cut' needs weight > 0), so it cuts land to 0,
  // the deficit order raises head again (0.47), and with land at 0 and no line to raise the surplus is hoarded
  // without bound (cash ~75,000 = 2.9 x band top after 30 years and still rising). FIXED (owner answer M2 (a)): the
  // surplus order cuts the highest rate when no hated tax can be cut; the deficit order stops at the current-rate gap.
  const rows = deskLoop(30, { hb: 700 / 0.3, lb: 3000 });
  const tail = rows.slice(-52 * 5);
  for (const r of tail) assert.ok(r.cash <= 1.5 * r.hi + 13 * 1000, `week ${r.k}: cash ${r.cash.toFixed(0)} > 1.5 x hi ${r.hi}`);
  const last = rows.at(-1);
  assert.ok(Math.abs(last.rh * 700 / 0.3 + last.rl * 3000 - 1000) <= 0.05 * 1000, `revenue off balance: head ${last.rh} land ${last.rl}`);
});

test('works switch (AI): inputs that cross the thresholds every week never flip the programme (lag hysteresis)', () => {
  const sim = fresh(), w = sim.world, n = A;
  const ctx = ctxOf(sim, 0), d = dialsOf(w, T5, n);
  w.nations.revenueYear[n] = 1000; w.nations.serviceYear[n] = 0;
  for (let k = 0; k < 104; k++) {
    w.ai.override.q = { [n]: { jobless: k % 2 ? 0.10 : 0.03 } };
    w.ai.band[n] = BAND.IN;
    treasury.worksSwitch(ctx, n, d);
  }
  assert.equal(ctx.sent.filter((c) => c.kind === 'set_works').length, 0);
});

test('works programme target: crews ramp 25% a month toward J* = level x 0.6 x (u - 0.03) x L, no overshoot', () => {
  const sim = fresh(), w = sim.world, F = w.fiscal, n = A;
  const states = [...w.states.nation.keys()].filter((s) => w.states.nation[s] === n);
  for (const s of states) F.uOverride[s] = 0.10;
  F.works[n] = 1;
  const prev = new Float64Array(w.dims.nStates);
  for (let m = 0; m < 24; m++) {
    worksTarget(ctxOf(sim, 3 + 4 * m), n);
    for (const s of states) {
      assert.ok(F.jobs[s] >= prev[s] - 1e-12);
      prev[s] = F.jobs[s];
    }
  }
  F.works[n] = 0;
  for (let m = 0; m < 24; m++) worksTarget(ctxOf(sim, 99 + 4 * m), n);
  for (const s of states) assert.ok(F.jobs[s] >= 0 && F.jobs[s] < 1e-2 * Math.max(1, prev[s]));
});

// ---------------------------------------------------------------- 5. bonds, premium, default

test('bonds: debt = sum of bond faces and the bank ledgers hold through issue, coupons, early redemption, defaults, maturity', () => {
  const sim = fresh(), w = sim.world;
  const memos = FINANCE_CHECKS.map((c) => c.begin(w, T5));
  let ctx = ctxOf(sim, 1);
  bonds.issue(ctx, A, { face: 200000 });                            // banks to their room, then owners
  assert.ok(w.credit.bonds.some((b) => b.holderType === 'bank') && w.credit.bonds.some((b) => b.holderType === 'owners'));
  for (let k = 1; k < 20; k++) { ctx = ctxOf(sim, k); bonds.weekly(ctx); near(faceOf(w, A), w.nations.debt[A]); }
  bonds.redeemEarly(ctx, A, 30000);
  near(faceOf(w, A), w.nations.debt[A]);
  bonds.defaultOn(ctx, A, 'reschedule');
  near(faceOf(w, A), w.nations.debt[A]);
  bonds.defaultOn(ctx, A, 'partial');
  near(faceOf(w, A), w.nations.debt[A]);
  for (const b of w.credit.bonds) b.start = -1000;                  // everything matures now
  bonds.weekly(ctxOf(sim, 20));
  near(w.nations.debt[A], 0);
  assert.equal(w.credit.bonds.length, 0);
  FINANCE_CHECKS.forEach((c, i) => assert.deepEqual(c.end(w, T5, memos[i]), [], c.id));
});

test('bonds: owners buy at most 15% of their cash an issue; the unsold part leaves the treasury short', () => {
  const sim = fresh(), w = sim.world, ctx = ctxOf(sim, 1);
  noBankRoom(w, A);
  w.nations.ownersCash[A] = 1000;
  const t0 = w.nations.treasury[A];
  bonds.issue(ctx, A, { face: 500 });
  near(w.nations.debt[A], 150);
  near(w.nations.treasury[A] - t0, 150);
  assert.equal(ctx.reasons.at(-1).because.find((f) => f.factor === 'unsold').value, 350);
});

test('F7 owners commit at most 15% of their cash a MONTH to bonds (capital s.3.4), not 15% every weekly issue', () => {
  // Was: the cap was per issue and the deficit issue runs every week: four short weeks took 1 - 0.85^4 = 48% of the pool.
  // FIXED: 15% of the pool's cash at the month's first issue, less this month's buys. (bonds.issue is called directly,
  // one deficit-sized issue a week: an unsold week in bonds.weekly would also start a default spell, owner answer K (a).)
  const sim = fresh(), w = sim.world, nat = w.nations;
  noBankRoom(w, A);
  nat.outputYear[A] = 1e7;                                          // a credit limit far above the issues
  const own0 = nat.ownersCash[A];
  w.nations.ringWeeks = 1;                                          // an output recorded (the limit is known)
  for (let k = 4; k <= 7; k++) bonds.issue(ctxOf(sim, k), A, { face: own0 });   // weeks 4-7: one month
  assert.ok(nat.debt[A] <= 0.15 * own0 + 1e-6, `owners bought ${(nat.debt[A] / own0 * 100).toFixed(1)}% of their cash in a month`);
  near(nat.debt[A], 0.15 * own0);
  const own1 = nat.ownersCash[A], d1 = nat.debt[A];
  bonds.issue(ctxOf(sim, 8), A, { face: own0 });                                                 // week 8: a new month
  near(nat.debt[A] - d1, 0.15 * own1);
});

test('premium: the debt step is continuous above the credit limit (0.5 x output + reserves) and has no top', () => {
  const p = (d) => bonds.riskPremium({ debt: d, revenue: 0, output: 1, reserves: 0 }).parts.debt_step;
  assert.equal(p(0.5), 0);
  near(p(0.65), 0.015);
  near(p(1), 0.05);
  near(p(18), 1.75);                                                // 175 points at 18 x output (question K)
  near(bonds.riskPremium({ debt: 1, revenue: 0, output: 1, reserves: 0.5 }).parts.debt_step, 0);   // reserves lift the limit
});

test('default: reschedule cuts every holder 20% and adds 3 points for 30 years; full clears the debt and bans foreign buyers 15 years', () => {
  const sim = fresh(), w = sim.world;
  let ctx = ctxOf(sim, 1);
  bonds.issue(ctx, A, { face: 200000 });
  const faces = w.credit.bonds.map((b) => b.face);
  const p0 = bonds.premiumOf(w, A).total;
  bonds.defaultOn(ctx, A, 'reschedule');
  w.credit.bonds.forEach((b, i) => near(b.face, 0.8 * faces[i]));
  near(bonds.premiumOf(w, A).total - p0, 0.03);
  ctx = ctxOf(sim, 1 + 30 * 52);
  near(bonds.premiumOf(w, A).total, p0);                            // memory gone after 30 years
  bonds.defaultOn(ctx, A, 'full');
  assert.equal(w.nations.debt[A], 0);
  assert.equal(w.nations.bondBanUntil[A], ctx.world.week + 15 * 52);
});

test('K1 credit limit is hard: a deficit issue sells nothing past CREDIT_BASE + reserves + 0.5 x output', () => {
  // Owner decision K (a). FIXED: bonds.issue sells at most limit - debt (bonds.limitOf).
  const sim = fresh(), w = sim.world, ctx = ctxOf(sim, 1);
  for (const b of w.buildings) b.cash = 0;                          // no reserves: limit = 0.5 x output
  w.nations.outputYear[A] = 1000; w.nations.ringWeeks = 1;          // an output recorded (the limit is known)
  bonds.issue(ctx, A, { face: 2000 });
  assert.ok(w.nations.debt[A] <= bonds.creditLimit(1000, 0) + 1e-9, `debt ${w.nations.debt[A]} > limit 500`);
});

test('K2 a structural deficit stays bounded: over 20 years of weekly deficits and reschedules debt stays finite and under the credit limit', () => {
  // Fixed economy: output 15,600 a year, revenue 312 a year (2% of output, Yorsevholm's ratio), spending 1,000 a
  // year more than revenue. Today: deficit bonds sell every week, the default test fails every year (service > 40% of
  // revenue), each reschedule adds 3 premium points for 30 years and the debt step has no top, so the coupon passes
  // the 20% a reschedule removes: the nation defaults every year from year 2, debt / output is 0.46 at year 10, 1.1
  // at year 15, 7.9 at year 20, and treasury and debt overflow to Infinity / NaN at about year 22. FIXED (owner answer
  // K (a)): no bond sells past the limit; the first unsold week starts a default spell (one reschedule).
  const sim = fresh(), w = sim.world, F = w.fiscal, nat = w.nations;
  const setTax = fixEconomy(w, A, { out: 300, rev: 6 });
  F.auto[A] = 1;                                                    // the budget's automatic rules (reschedule at once)
  let worst = 0, last = 0;
  for (let k = 1; k <= 1040; k++) {
    const ctx = ctxOf(sim, k);
    setTax();
    nat.treasury[A] += 6 - 1312 / 52;
    bonds.weekly(ctx);
    const lim = bonds.creditLimit(nat.outputYear[A], bonds.reservesOf(w, A));
    worst = Math.max(worst, nat.debt[A] / lim);
    last = nat.debt[A] / nat.outputYear[A];
    assert.ok(Number.isFinite(nat.debt[A]) && Number.isFinite(nat.treasury[A]), `week ${k}: debt ${nat.debt[A]}, treasury ${nat.treasury[A]}`);
  }
  assert.ok(worst <= 1 + 1e-9, `debt reached ${worst.toFixed(2)} x the credit limit (debt / output ${last.toFixed(2)} at year 20)`);
});

test('K3 an unsold deficit at the credit limit is not free credit: the nation defaults and spending is cut to revenue (treasury back to >= 0)', () => {
  // Was: with no bank room and an empty owners' pool, the treasury stayed below 0 for ever with no interest. FIXED
  // (owner answer K (a), audit BUG 1): the unsold week starts a default spell (no record without debt); the revenue
  // cap (capToRevenue, M5) then pays the overdraft back from revenue and the spell ends at a month end once the
  // treasury is >= 0 (debt 0 <= 0.9 x limit). Budget side as in the unclaimed lands' loop: lines 0-7 spend level x need.
  // Re-expected for the owner answer to fiscal N3 (16 Dec 2026): only an unsold week AT the limit opens a spell (below
  // it the short is carried: test 'ANSWER N3'), so this nation has no output and no reserves: its credit limit is 0.
  const sim = fresh(), w = sim.world, nat = w.nations, F = w.fiscal, W = 52;
  noBankRoom(w, A);
  fixEconomy(w, A, { out: 0, rev: 0 });
  nat.ownersCash[A] = 0;
  nat.treasury[A] = -1000;
  bonds.weekly(ctxOf(sim, 1));
  assert.equal(nat.spell[A], 1);
  assert.equal(w.credit.defaults.length, 0);                        // no debt: nothing to reschedule
  const need = [120, 80, 60, 0, 0, 40, 0, 100], R = 250;           // a month at level 1: 400 > revenue 250
  for (let m = 0; m < 24; m++) {
    const wk = 4 * m + 3, ctx = ctxOf(sim, wk);
    F.taxRing.fill(0, A * W, A * W + W);
    for (let j = 0; j < 4; j++) F.taxRing[A * W + ((wk - j) % W)] = R / 4;
    let S = 0;
    for (let l = 0; l <= LINE.RELIEF; l++) S += F.level[A * N_LINE + l] * need[l];
    nat.treasury[A] += R - S;
    F.spendMonth[A] = S; F.lineMonth[A] = S;
    capToRevenue(ctx, A, 4);
    bonds.weekly(ctx);                                              // month end: the exit test
  }
  assert.ok(nat.treasury[A] >= -1e-9, `treasury ${nat.treasury[A]} after two years`);
  assert.equal(nat.spell[A], 0);
  assert.equal(nat.debt[A], 0);                                     // nothing was borrowed
});

test('F3 a bond sold this week pays its first coupon next week (works and named bonds sold at 6.3b pay one at 6.4 the same week)', () => {
  const sim = fresh(), w = sim.world, nat = w.nations, ctx = ctxOf(sim, 1);
  noBankRoom(w, A);
  bonds.issue(ctx, A, { face: 1000, kind: '20y', purpose: 'works' });
  nat.treasury[A] = 1e6;
  const own = nat.ownersCash[A];
  bonds.weekly(ctx);
  assert.equal(nat.ownersCash[A], own, `coupon ${nat.ownersCash[A] - own} paid in the week of sale`);
});

test('F4 default test: debt service with no revenue fails the test (service > 40% of revenue)', () => {
  assert.equal(bonds.mustDefault({ serviceYear: 100, revenueYear: 0 }), true);
  assert.equal(bonds.mustDefault({ serviceYear: 0, revenueYear: 0 }), false);
  assert.equal(bonds.mustDefault({ serviceYear: 39, revenueYear: 100 }), false);
});

test('F5 the bonds\' revenue (default test, AI gap) counts stamp duties and licence fees, as the budget\'s tax ring does', () => {
  const sim = fresh(), w = sim.world;
  w.flows.taxWeek.fill(0);
  w.flows.levyWeek[A] = 100;
  bonds.weekly(ctxOf(sim, 1));
  near(w.nations.revenueYear[A], 100 * 52);
});

// ---------------------------------------------------------------- 5b. owner answers of 16 Dec 2026 (one test each)

test('answer K: the first unsold week at the limit reschedules ONCE; no bond of any kind sells in the spell; no second default in it', () => {
  const sim = fresh(), w = sim.world, nat = w.nations;
  giveOutput(w, A, 100);                                            // output 5,200 a year: credit limit 2,600 (no reserves)
  for (const b of w.buildings) b.cash = 0;
  nat.treasury[A] = -2500;
  bonds.weekly(ctxOf(sim, 1));
  near(nat.debt[A], 2500);
  near(bonds.limitOf(w, A), 2600);
  assert.equal(nat.spell[A], 0);
  nat.treasury[A] = -500;                                           // 100 sells, 400 is over the limit
  const ctx = ctxOf(sim, 2);
  bonds.weekly(ctx);
  assert.equal(nat.spell[A], 1);
  const why = ctx.reasons.find((r) => r.act === 'default_spell');
  assert.equal(why.because.find((f) => f.factor === 'cause').value, 'credit_limit');
  assert.equal(w.credit.defaults.length, 1);
  assert.equal(w.credit.defaults[0].kind, 'reschedule');
  near(nat.debt[A], 0.8 * 2600);
  assert.ok(ctx.alerts.some((a) => a.kind === 'forced-budget'));
  assert.ok(nat.treasury[A] <= -400 + 1e-9);                       // 400 unsold (plus week 2's coupon on the 2,500)
  // in the spell: works, named and deficit bonds sell nothing; months of unpaid weeks and a failed service test
  // (no revenue, F4) add no second default
  const d0 = nat.debt[A];
  bonds.issue(ctxOf(sim, 3), A, { face: 100, kind: '20y', purpose: 'works' });
  bonds.issue(ctxOf(sim, 3), A, { face: 100, kind: '10y', purpose: 'named' });
  for (let k = 3; k <= 60; k++) { nat.treasury[A] = -50; bonds.weekly(ctxOf(sim, k)); }
  near(nat.debt[A], d0);
  assert.equal(w.credit.defaults.length, 1);
  assert.equal(nat.spell[A], 1);                                    // the treasury never got back to 0
});

test('answer K: the spell ends at a month end once debt <= 0.9 x limit and treasury >= 0, not before', () => {
  const sim = fresh(), w = sim.world, nat = w.nations;
  for (const b of w.buildings) b.cash = 0;
  giveOutput(w, A, 100);                                            // limit 2,600 once a week is recorded
  nat.treasury[A] = -4000;
  bonds.issue(ctxOf(sim, 0), A, { face: 4000 });                    // sold before the limit is known (the start)
  nat.treasury[A] = 0;
  bonds.weekly(ctxOf(sim, 0));                                      // no coupon in the week of sale (F3)
  nat.treasury[A] = -1;
  bonds.weekly(ctxOf(sim, 1));                                      // a short week over the limit: the spell
  assert.equal(nat.spell[A], 1);
  near(nat.debt[A], 3200);
  nat.treasury[A] = 1e6;                                            // cash enough: only the debt test holds it now
  for (let k = 2; k <= 7; k++) bonds.weekly(ctxOf(sim, k));
  assert.equal(nat.spell[A], 1, 'debt 3,200 > 0.9 x 2,600: still in default');
  giveOutput(w, A, 200);                                            // output doubles: the limit climbs to 5,200 over a year
  let out = -1;
  for (let k = 8; k <= 70 && out < 0; k++) {
    const ctx = ctxOf(sim, k);
    bonds.weekly(ctx);
    if (nat.spell[A] === 0) {
      out = k;
      assert.ok(ctx.date.monthEnd);
      assert.ok(nat.debt[A] <= bonds.SPELL_EXIT * bonds.limitOf(w, A) + 1e-9);
    }
  }
  assert.ok(out > 0, 'the spell ended');
  assert.ok(bonds.limitOf(w, A) * bonds.SPELL_EXIT >= 3200 - 1e-6);
  assert.equal(w.credit.defaults.length, 1);
  nat.treasury[A] = -10;
  bonds.weekly(ctxOf(sim, out + 1));                                // borrowing again after the spell
  assert.equal(nat.spell[A], 0);
  near(nat.treasury[A], 0);
});

test('answer M5: the revenue cap scales lines 0-7 by (A - Q) / P, so spending fits revenue in one month; Q > A cuts them to 0', () => {
  const sim = fresh(), w = sim.world, F = w.fiscal, W = 52;
  const ctx = ctxOf(sim, 11);
  for (let j = 0; j < 4; j++) F.taxRing[A * W + (11 - j)] = 100;    // R = 400
  w.nations.treasury[A] = 0;
  // P = 500 (lines 0-7 at level 1), sites 30 (on line 6, paid first), interest + works 150: S = 680
  F.spendMonth[A] = 680; F.lineMonth[A] = 530; F.siteMonth[A] = 30;
  for (let l = 0; l <= LINE.RELIEF; l++) F.level[A * N_LINE + l] = 1;
  capToRevenue(ctx, A, 4);
  const k = (400 - 180) / 500;
  for (let l = 0; l <= LINE.RELIEF; l++) near(F.level[A * N_LINE + l], k);
  assert.ok(k * 500 + 180 <= 400 + 1e-9);                           // next month: P' + Q <= A
  // interest alone over revenue: nothing left for lines 0-7
  F.spendMonth[A] = 600; F.lineMonth[A] = 100; F.siteMonth[A] = 0;
  capToRevenue(ctx, A, 4);
  for (let l = 0; l <= LINE.RELIEF; l++) assert.equal(F.level[A * N_LINE + l], 0);
  assert.equal(F.level[A * N_LINE + LINE.WORKS], 1);                // works, interest untouched
});

test('answer K: in a spell the works programme is paid first within revenue (month taxes - overdraft - interest), with no bond', () => {
  const sim = fresh(), w = sim.world, F = w.fiscal, nat = w.nations, W = 52;
  const site = { id: 'ws', state: 0, nation: A, type: 'wagons', owner: A, ownerType: HOLDER.TREASURY, purpose: 'works',
    done: false, abandoned: false, cost: 1000, weeks: 10, crewWeeks: 0, cash: 0 };
  w.sites = [...(w.sites ?? []), site];
  const ctx = ctxOf(sim, 11);                                       // a month end (April has 4 weeks: weeks 8-11)
  w.flows.taxWeek.fill(0); w.flows.taxWeek[A * 6] = 100;            // this week's head tax
  for (let j = 1; j < 4; j++) F.taxRing[A * W + (11 - j)] = 100;    // month taxes R = 400
  nat.treasury[A] = 1000;
  nat.spell[A] = 1;
  const d0 = nat.debt[A], paid0 = F.worksPaid[A];
  worksFund(ctx, A, 4);                                             // May: 4 weeks -> want 1.2 x 4 x 100 = 480
  near(site.cash, 400);
  near(F.worksPaid[A] - paid0, 400);
  assert.equal(nat.debt[A], d0);
  nat.treasury[A] = -100;                                           // an overdraft is paid back first
  site.cash = 0;
  worksFund(ctx, A, 4);
  near(site.cash, 300);
  nat.spell[A] = 0; site.cash = 0; nat.treasury[A] = 0;             // out of the spell: a works bond for the whole want
  worksFund(ctx, A, 4);
  near(site.cash, 480);
  assert.ok(nat.debt[A] > d0);
});

test('answer M6: the credit limit reads building reserves as their 52-week mean (one bad week moves it 1/52)', () => {
  const sim = fresh(), w = sim.world, nat = w.nations;
  const own = w.buildings.filter((b) => w.states.nation[b.state] === A && !b.plot && b.ownerType !== HOLDER.TREASURY);
  for (const b of w.buildings) b.cash = 0;
  own[0].cash = 5200;
  for (let k = 0; k < 52; k++) bonds.weekly(ctxOf(sim, k));
  const out = nat.outputYear[A];
  near(bonds.limitOf(w, A), 5200 + 0.5 * out);
  own[0].cash = 0;                                                  // a bad week drains the reserves
  bonds.weekly(ctxOf(sim, 52));
  near(bonds.limitOf(w, A), 5200 * 51 / 52 + 0.5 * nat.outputYear[A]);
  near(bonds.reservesMean(w, A), 5100);
});

test('answer M2: surplus cuts the highest rate when no hated tax can be cut; the deficit order reads the gap at the current rates', () => {
  const sim = fresh(), w = sim.world, F = w.fiscal, n = A;
  const v = { on: Uint8Array.of(1, 1, 0, 1, 0), rate: Float64Array.of(0.40, 0, 0, 0.05, 0), min: new Float64Array(5),
    max: Float64Array.of(0.5, 0.25, 0.5, 0.2, 0), weight: Float64Array.of(0, 0.3, 0, 0.2, 0), base: Float64Array.of(1, 1, 1, 1, 1) };
  // land (hated) is at its minimum, profit (hated) can be cut: the hated rule first
  assert.equal(taxPickCut(v), 3);
  v.rate[3] = 0;                                                    // no hated tax left above its minimum
  assert.equal(taxPickCut(v), -1);
  assert.equal(treasury.highestRate(v), 0);                         // the head tax, liked by no one, is cut
  // current-rate revenue: bases measured at month ends from revTotal; a rate raise counts at once, not after a year
  F.on[n * N_TAX + TAX.LAND] = 0;
  for (let k = 0; k < 20; k++) {
    w.week = k;
    F.revTotal[n * N_TAX_SLOTS + TAX.HEAD] += F.rate[n * N_TAX + TAX.HEAD] * 1000;   // base 1,000 a week
    treasury.trackBases(w, n, dateOf(k, w.startYear).monthEnd);
  }
  F.rate[n * N_TAX + TAX.HEAD] = 0.40;
  const view = treasury.taxView(w, n);
  near(treasury.currentRevenue(w, n, view), 52 * 0.40 * 1000);
  near(view.base[TAX.HEAD], 52 * 1000);
});

// ---------------------------------------------------------------- 5c. owner answers of 16 Dec 2026 to fiscal N1-N3

test('ANSWER N2 (b): the surplus order raises an underfunded line BEFORE it cuts the highest-rate tax; the cut comes once no line is short', () => {
  const sim = fresh(), w = sim.world, F = w.fiscal, n = A, d = dialsOf(w, T5, n), ai = w.ai;
  F.on.fill(0, n * N_TAX, n * N_TAX + N_TAX); F.on[n * N_TAX + TAX.HEAD] = 1; F.rate[n * N_TAX + TAX.HEAD] = 0.30;   // no hated tax open
  // 17 Dec 2026: the head tax has opponents now (TAX_STANCE head row); their clout 0 keeps it unhated for this check
  const HS = TAX_STANCE[TAX.HEAD], nG = HS.length;
  if (!w.politics) w.politics = { clout: Float64Array.from({ length: w.dims.nNations * nG }, () => 1 / nG) };
  for (let g = 0; g < nG; g++) if (HS[g] < 0) w.politics.clout[n * nG + g] = 0;
  ai.override.spend = { [n]: 100 };
  w.nations.treasury[n] = 1e6; w.nations.debt[n] = 0;
  F.need.fill(0); F.need[n * N_LINE + LINE.RELIEF] = 50; F.level[n * N_LINE + LINE.RELIEF] = 0.5;   // relief underfunded
  const step = (week) => {
    const ctx = ctxOf(sim, week);
    ai.surplusWeeks[n] = 20; ai.lastStep[n] = -1000;
    treasury.run(ctx, n, d, { works: false, lend: false });
    return ctx.sent.filter((c) => c.kind === 'set_spending' || c.kind === 'set_tax');
  };
  let sent = step(13);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].kind, 'set_spending', 'the underfunded line first (was: the highest-rate cut at step 2)');
  for (let l = 0; l <= LINE.RELIEF; l++) F.level[n * N_LINE + l] = 2;           // every line at or above the cap: none short
  sent = step(40);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].kind, 'set_tax');
  assert.equal(sent[0].args.tax, 'head');
  near(sent[0].args.rate, 0.29);
});

test('ANSWER N3 (b): an unsold week BELOW the credit limit (no buyer) is carried, no spell; only an unsold week AT the limit opens one', () => {
  const sim = fresh(), w = sim.world, nat = w.nations;
  noBankRoom(w, A);
  for (const b of w.buildings) b.cash = 0;
  giveOutput(w, A, 100);                                            // limit 2,600 once recorded
  nat.ownersCash[A] = 0;                                            // no buyer
  nat.treasury[A] = -1000;
  const ctx = ctxOf(sim, 1);
  bonds.weekly(ctx);
  assert.equal(nat.spell[A], 0, 'no spell below the limit');
  near(nat.treasury[A], -1000);                                     // carried to next week
  assert.equal(w.credit.defaults.length, 0);
  assert.ok(!ctx.alerts.some((a) => a.kind === 'forced-budget'));
  nat.ownersCash[A] = 1e6;                                          // a buyer returns: a later week's issue sells it
  bonds.weekly(ctxOf(sim, 4));                                      // (a new month: the owners' 15% base is taken afresh)
  near(nat.treasury[A], 0);
  near(nat.debt[A], 1000);
  nat.treasury[A] = -5000;                                          // 1,600 sells up to the limit, 3,400 unsold AT it
  const c8 = ctxOf(sim, 8);
  bonds.weekly(c8);
  assert.equal(nat.spell[A], 1);
  assert.equal(c8.reasons.find((r) => r.act === 'default_spell').because.find((f) => f.factor === 'cause').value, 'credit_limit');
});

test('ANSWER N1: in a spell, a month whose interest + works + sites exceed its revenue ends in ONE partial default (50%); not otherwise', () => {
  const sim = fresh(), w = sim.world, F = w.fiscal, nat = w.nations, W = 52;
  bonds.issue(ctxOf(sim, 0), A, { face: 10000 });
  const d0 = nat.debt[A];
  assert.ok(d0 > 0);
  nat.spell[A] = 1; nat.spellWeek[A] = 4;                           // a spell from week 4; the months judged end at weeks 11 and 15
  const month = (wk, R, Q) => {
    F.taxRing.fill(0, A * W, A * W + W);
    for (let j = 0; j < 4; j++) F.taxRing[A * W + (wk - j)] = R / 4;
    F.spendMonth[A] = Q + 200; F.lineMonth[A] = 200; F.siteMonth[A] = 0;     // lines 0-7 200 (not counted), paid first Q
    const ctx = ctxOf(sim, wk);
    return { did: spellPartialOf(ctx, A, 4), ctx };
  };
  // a month that began before the spell is not judged
  nat.spellWeek[A] = 9;
  assert.equal(month(11, 400, 600).did, false);
  nat.spellWeek[A] = 4;
  // paid-first spending within revenue: no default
  assert.equal(month(11, 400, 400).did, false);
  near(nat.debt[A], d0);
  // interest + works + sites 600 > revenue 400: partial default, holders lose 50%
  const r = month(11, 400, 600);
  assert.equal(r.did, true);
  near(nat.debt[A], 0.5 * d0);
  assert.equal(w.credit.defaults.at(-1).kind, 'partial');
  assert.ok(r.ctx.reasons.some((x) => x.act === 'spell_over_revenue'));
  // once per spell
  assert.equal(month(15, 400, 600).did, false);
  near(nat.debt[A], 0.5 * d0);
  // out of the spell: never
  nat.spell[A] = 0;
  assert.equal(month(19, 0, 600).did, false);
});

// ---------------------------------------------------------------- 5d. owner answers of 16 Dec 2026 to integration I1, I2

test('ANSWER I1 (b): an unsold overdraft carried BELOW the limit caps spending at revenue (month end) until it is paid', () => {
  const sim = fresh(), w = sim.world, F = w.fiscal, nat = w.nations;
  noBankRoom(w, A);
  for (const b of w.buildings) b.cash = 0;
  giveOutput(w, A, 100);                                            // limit 2,600 once recorded
  nat.ownersCash[A] = 0;                                            // no buyer
  assert.equal(nat.carry, undefined, 'no carry field before a nation carries one (hash unchanged)');
  nat.treasury[A] = -1000;
  bonds.weekly(ctxOf(sim, 1));
  assert.equal(nat.spell[A], 0, 'below the limit: no spell (N3)');
  assert.equal(bonds.carrying(w, A), true);
  assert.equal(capped(T5, w, A), true, 'carried: spending capped at revenue');
  assert.equal(capped(T5, w, B), false);
  // the month end's revenue cap runs for the carrying nation only (fiscalWeekly), and pays the overdraft from revenue
  let me = 2; while (!dateOf(me, w.startYear).monthEnd) me++;
  for (let l = 0; l <= LINE.RELIEF; l++) F.level[A * N_LINE + l] = F.level[B * N_LINE + l] = 1;
  const c = ctxOf(sim, me);
  fiscalWeekly(c);
  const cap = c.reasons.filter((r) => r.act === 'revenue_cap');
  assert.ok(cap.some((r) => r.actor.id === T5.nations.rows[A].id), 'A is capped at its month end');
  assert.ok(!cap.some((r) => r.actor.id === T5.nations.rows[B].id), 'B (no overdraft) is not');
  for (let l = 0; l <= LINE.RELIEF; l++) assert.ok(F.level[A * N_LINE + l] < 1 - 1e-9, `line ${l} cut`);
  // paid: a buyer returns, the bond sells, the cap ends
  nat.ownersCash[A] = 1e6;
  bonds.weekly(ctxOf(sim, me + 1));
  assert.ok(nat.treasury[A] >= -1e-9);
  assert.equal(bonds.carrying(w, A), false);
  assert.equal(capped(T5, w, A), false);
  // AT the limit the unsold week opens a spell instead (spell caps; no carry): the owners buy up to the limit
  nat.treasury[A] = -1e5;
  bonds.weekly(ctxOf(sim, me + 2));
  assert.equal(nat.spell[A], 1);
  assert.equal(bonds.carrying(w, A), false);
  assert.equal(capped(T5, w, A), true);
});

test('ANSWER I2 (a): one partial default per spell (as built): a second over-revenue month in the same spell does not default again; a new spell may', () => {
  const sim = fresh(), w = sim.world, F = w.fiscal, nat = w.nations, W = 52;
  bonds.issue(ctxOf(sim, 0), A, { face: 10000 });
  const d0 = nat.debt[A];
  const month = (wk) => {
    F.taxRing.fill(0, A * W, A * W + W);
    for (let j = 0; j < 4; j++) F.taxRing[A * W + ((wk - j) % W)] = 100;   // revenue 400
    F.spendMonth[A] = 800; F.lineMonth[A] = 200; F.siteMonth[A] = 0;      // paid first 600 > 400
    return spellPartialOf(ctxOf(sim, wk), A, 4);
  };
  nat.spell[A] = 1; nat.spellWeek[A] = 4;
  assert.deepEqual([11, 15, 19, 23, 27].map(month), [true, false, false, false, false], 'months 2-5 of the spell: no more');
  near(nat.debt[A], 0.5 * d0);
  nat.spell[A] = 0;                                                 // the spell ends; a later one starts at week 40
  nat.spell[A] = 1; nat.spellWeek[A] = 40;
  assert.equal(month(47), true, 'a new spell has its own one');
  near(nat.debt[A], 0.25 * d0);
  assert.equal(w.credit.defaults.filter((d) => d.kind === 'partial').length, 2);
});

test('BUG 7 central bank: the AI rate rule reads the nation\'s jobless share (cold above 8%: the target falls)', () => {
  const sim = fresh(), w = sim.world, H = w.households, nat = w.states.nation;
  w.nations.banking[A] = BANKING.CENTRAL;
  const r0 = w.central.rate[A];
  for (let s = 0; s < nat.length; s++) if (nat[s] === A) H.jobless[s] = 0.2 * H.labour[s];
  w.banks.conf[A] = 60;
  cb.weekly(ctxOf(sim, 0));
  assert.ok(w.central.rateTarget[A] < r0 - 1e-12, `target ${w.central.rateTarget[A]} vs ${r0}`);
  for (let s = 0; s < nat.length; s++) if (nat[s] === A) H.jobless[s] = 0.04 * H.labour[s];
  w.central.rate[A] = r0;
  cb.weekly(ctxOf(sim, 4));
  assert.ok(Math.abs(w.central.rateTarget[A] - r0) < 0.005, 'normal at 4% jobless (no cold cut)');
});

// ---------------------------------------------------------------- 6. banks: confidence, panic; central bank rate

test('confidence: moves 5% / 15% of the gap toward a fixed target, never overshoots, stays in [2, 95]; floor 20 outside a Panic', () => {
  for (const target of [banks.BANK.CONF_MIN, 35, 60, banks.BANK.CONF_MAX]) {
    for (const start of [2, 10, 60, 95]) {
      let c = start;
      for (let m = 0; m < 400; m++) {
        const nx = banks.stepConfidence(c, target, true);
        assert.ok(Math.abs(nx - target) <= Math.abs(c - target) + 1e-12);
        assert.ok((nx - target) * (c - target) >= -1e-12);           // same side: no overshoot
        c = nx;
      }
      near(c, target, 1e-6);
      assert.ok(banks.stepConfidence(5, 2, false) >= banks.BANK.CONF_FLOOR);
    }
  }
  assert.equal(banks.confidenceTarget(1e6, 0, 1), banks.BANK.CONF_MAX);
  assert.equal(banks.confidenceTarget(-1e6, 1e9, 1), banks.BANK.CONF_MIN);
});

test('panic: enters above 1/3 of normal capital, then with no new loss it ends after the 12-month loss record clears', () => {
  const sim = fresh(), w = sim.world, Bk = w.banks;
  const norm = banks.normalCapital(Bk.capital[A], banks.lendBook(Bk, A));
  Bk.lossRing[A * 12 + 11] = 0.4 * norm;
  const monthEnds = [];
  for (let k = 1; k < 60; k++) {
    const ctx = ctxOf(sim, k);
    banks.weekly(ctx);
    if (ctx.date.monthEnd) monthEnds.push({ panic: Bk.panic[A], conf: Bk.conf[A] });
  }
  assert.equal(monthEnds[0].panic, 1);
  assert.ok(monthEnds[0].conf <= banks.BANK.CONF_PANIC);
  const out = monthEnds.findIndex((m) => m.panic === 0);
  assert.ok(out > 0 && out <= 12, `panic left at month end ${out}`);
  assert.ok(monthEnds[out].conf >= banks.BANK.CONF_FLOOR);
  assert.ok(monthEnds.slice(out).every((m) => m.panic === 0));      // no echo panic without a new loss
});

test('central bank rate: stays in [2%, 10%] and moves at most 0.5 point a step, whatever the target', () => {
  let r = cb.CB.RATE_START;
  for (let k = 0; k < 500; k++) {
    const t = ((k * 7919) % 200) / 1000 - 0.05;                     // targets -5% .. 15%
    const nx = cb.stepRate(r, t);
    assert.ok(nx >= cb.CB.RATE_MIN && nx <= cb.CB.RATE_MAX);
    assert.ok(Math.abs(nx - r) <= cb.CB.RATE_STEP + 1e-12);
    r = nx;
  }
});

// ---------------------------------------------------------------- 7. money conservation (ledger checks)

test('F2 ledger tolerance: offsetting treasury / owners balances of 4e13 (question K) do not break money-banks or money-nation on rounding', () => {
  // The checks' tolerance is 1e-9 x the nation's NET cash (~1.5e6 here, so 1.5e-3); a treasury of -3.8e13 against
  // owners of +3.8e13 nets to the ordinary money stock, while each payment into either cell rounds at up to 0.004.
  // Every payment below is an exact transfer between holders of one nation: no money is made or lost.
  const sim = fresh(), w = sim.world, nat = w.nations;
  pay(w, HOLDER.TREASURY, A, HOLDER.OWNERS, A, 3.8e13);
  const m1 = moneyBanksCheck.begin(w), m2 = moneyNation.begin(w);
  for (let k = 0; k < 200; k++) {
    pay(w, HOLDER.HOUSEHOLDS, k % 3, HOLDER.TREASURY, A, 12.3456789 + k / 7);        // taxes
    pay(w, HOLDER.TREASURY, A, HOLDER.OWNERS, A, 1.234567891e9 + k);                 // coupons
    pay(w, HOLDER.OWNERS, A, HOLDER.TREASURY, A, 1.234567891e9 + k / 3);             // bond sales
    pay(w, HOLDER.TREASURY, A, HOLDER.HOUSEHOLDS, k % 3, 12.3456789 + k / 11);       // relief
  }
  assert.deepEqual(moneyBanksCheck.end(w, T5, m1), []);
  assert.deepEqual(moneyNation.end(w, T5, m2), []);
  assert.ok(nat.treasury[A] < 0);
});

test('money: a deficit issue, coupons and a redemption to the owners\' pool move money between holders only', () => {
  const sim = fresh(), w = sim.world, nat = w.nations;
  noBankRoom(w, A);
  giveOutput(w, A, 1000);                                           // credit limit 26,000 (owner answer K (a): the limit is hard)
  const memos = FINANCE_CHECKS.map((c) => c.begin(w, T5));
  nat.treasury[A] = -5000; nat.ownersCash[A] += 5000;               // a transfer (the memo is taken before it)
  for (let k = 1; k < 10; k++) bonds.weekly(ctxOf(sim, k));
  assert.ok(nat.debt[A] > 0);
  near(faceOf(w, A), nat.debt[A]);
  FINANCE_CHECKS.forEach((c, i) => assert.deepEqual(c.end(w, T5, memos[i]), [], c.id));
});

// ---------------------------------------------------------------- 7. warm-up money rescale (integration audit)

test('warm-up rescale scales the round-6 fiscal money memories with the cash (reserves ring, owners\' bond base, month lines / sites, AI tax bases)', async () => {
  const { rescale } = await import('../tools/warmup.js');
  const sim = fresh(), w = sim.world, nat = w.nations, F = w.fiscal;
  bonds.weekly(ctxOf(sim, 0));                                       // creates the book's fields (ensureBook) and records a week
  for (let n = 0; n < w.dims.nNations; n++) treasury.trackBases(w, n, true);   // creates the AI desk's measured bases
  const arrays = () => [nat.resRing, nat.resSum, nat.ownBondBase, nat.ownBondBought, F.lineMonth, F.siteMonth, w.ai.taxBaseE, w.ai.otherE];
  arrays().forEach((a, j) => { for (let i = 0; i < a.length; i++) a[i] = 1 + j + i / 7; });   // hand-set money in every cell
  const before = arrays().map((a) => Float64Array.from(a));
  const mean0 = bonds.reservesMean(w, A), lim0 = bonds.limitOf(w, A);
  const inj = rescale(w, 1.25);
  arrays().forEach((a, j) => a.forEach((x, i) => near(x, 1.25 * before[j][i])));
  near(bonds.reservesMean(w, A), 1.25 * mean0);                     // the credit limit's reserve part moves with the money
  assert.ok(bonds.limitOf(w, A) > lim0);
  assert.ok(inj.every(Number.isFinite));                            // injected money per nation is reported (booked by the warm-up)
});
