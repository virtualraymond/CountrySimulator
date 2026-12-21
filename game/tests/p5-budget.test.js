import { economyFixture } from './economy-fixture.js';
// P5-budget (specs/P5-budget.md s.10 tests): collection and ramp table, quarter lock, each tax's payer -> payee and the
// cap by cash, redeemEarly order (dearest first), weighted defaults30, save -> load -> 52 weeks hash equal (fiscal on).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadTables } from '../data/load.js';
import { hashWorld, dateOf } from '../core/state.js';
import { createSim, runWeek } from '../core/tick.js';
import { HOLDER, moneyTotal } from '../core/money.js';
import * as people from '../core/people.js';
import * as bonds from '../core/finance/bonds.js';
import { TAX, N_TAX, N_TAX_SLOTS, N_LINE, LINE, FISCAL } from '../core/fiscal/consts.js';
import { ramp, eff, collection, needPoints, collectWeekly, buildingTax, Wf } from '../core/fiscal/taxes.js';
import { reliefNeed } from '../core/fiscal/budget.js';
import { COMMANDS } from '../core/fiscal/index.js';
import { NG, MILL, SQ } from '../core/politics/consts.js';
import { HOOKS } from '../core/hooks.js';
import { makeEnvelope, serialiseSave, parseSave, openEnvelope } from '../saves/envelope.js';

const MAPS = new URL('../maps/', import.meta.url);
const { tables: T5 } = await loadTables([new URL('testmodel/', MAPS), economyFixture('chain')]);
const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps * Math.max(1, Math.abs(b)), `${a} vs ${b}`);
const S = (id) => T5.states.index.get(id);
const A = 0, B = 1;                                               // t5_a, t5_b

function fresh(seed = '1') { return createSim({ tables: T5, tablesHash: 'h', seed, startYear: 1836 }); }
function ctxOf(sim, week = sim.world.week) {
  sim.world.week = week;
  const alerts = [], reasons = [];
  return { world: sim.world, tables: sim.tables, rng: sim.rng, date: dateOf(week, sim.world.startYear), scratch: {},
    alerts, reasons, reason(r) { reasons.push(r); }, alert(a) { alerts.push(a); sim.world.alerts.push(a); } };
}
const cmd = (ctx, kind, args, nation = 't5_a') => COMMANDS[kind](ctx, { kind, nation, args });
const rejects = (ctx) => ctx.alerts.filter((a) => a.kind === 'command-rejected').map((a) => a.code);

test('start state: head, land, duty on (test gates); profit and income off; levels 1, repay 0', () => {
  const F = fresh().world.fiscal;
  assert.deepEqual([...F.on.subarray(0, N_TAX)], [1, 1, 1, 0, 0]);
  assert.deepEqual([...F.onWeek.subarray(0, N_TAX)], [-1, -1, -1, -1, -1]);
  near(F.rate[TAX.HEAD], 0.25); near(F.rate[TAX.LAND], 0.55); near(F.rate[TAX.PROFIT], 0.05);
  assert.equal(F.level[LINE.ADMIN], 1); assert.equal(F.level[LINE.WORKS], 1); assert.equal(F.level[LINE.REPAY], 0);
  near(F.pace[A], 0.015);
});

test('collection and ramp table (s.3.3): collect = 0.60 + 0.35 x min(1, cap / need); ramp 0.6 -> 1 over 52 weeks; eff = min', () => {
  const sim = fresh(), { world } = sim, F = world.fiscal, s = S('t5_a1');
  const need = needPoints(world, A, s);
  assert.equal(need, 3);                                          // head 1 + land 2 (no dutied good, no tariff point)
  for (const [cap, want] of [[0, 0.60], [1.5, 0.775], [3, 0.95], [100, 0.95]]) {
    F.capBonus[s] = cap;
    near(collection(world, T5, s), want);
  }
  F.on.fill(0, 0, N_TAX);                                         // nothing on: need 0 -> 0.95
  F.capBonus[s] = 0;
  near(collection(world, T5, s), 0.95);
  const t = TAX.PROFIT, i = A * N_TAX + t;
  F.onWeek[i] = -1; near(ramp(F, A, t, 10), 1);
  F.onWeek[i] = 0;
  for (const [wk, want] of [[0, 0.6], [13, 0.7], [26, 0.8], [52, 1], [70, 1]]) near(ramp(F, A, t, wk), want);
  F.collect[s] = 0.95;
  near(eff(world, A, s, t, 26), 0.8);                             // ramp binds
  near(eff(world, A, s, t, 51), 0.95);                            // collect binds (ramp 0.992)
});

test('commands: rates change any time, range, gate, budget act, forced budget', () => {
  const sim = fresh(), F = sim.world.fiscal;
  let ctx = ctxOf(sim, 0);
  cmd(ctx, 'set_tax', { tax: 'head', rate: 0.3 });
  near(F.rate[TAX.HEAD], 0.3);
  ctx = ctxOf(sim, 5);
  cmd(ctx, 'set_tax', { tax: 'head', rate: 0.35 });                // same quarter: no lock (Victoria 3)
  cmd(ctx, 'set_tax', { tax: 'land', rate: 1.01 });                 // out of range (£0–£1)
  cmd(ctx, 'set_tax_on', { tax: 'profit', on: true });             // gate closed on the test map
  cmd(ctx, 'set_spending', { line: 'admin', level: 1.2 });         // Frugal cap 1.00
  assert.deepEqual(rejects(ctx), ['range', 'locked', 'cap']);
  near(F.rate[TAX.HEAD], 0.35);
  ctx = ctxOf(sim, 13);                                           // next quarter
  cmd(ctx, 'set_tax', { tax: 'head', rate: 0.4 });
  near(F.rate[TAX.HEAD], 0.4);
  F.testTech[A * N_TAX + TAX.PROFIT] = 1;
  // Exactly half opposed passes without a campaign. The map's clout is not a fixture.
  const clout = sim.world.politics.clout;
  clout.fill(0,A*NG,(A+1)*NG);
  clout[A*NG+MILL] = clout[A*NG+SQ] = .5;
  cmd(ctx, 'set_tax_on', { tax: 'profit', on: true });
  assert.equal(F.on[TAX.PROFIT], 1); assert.equal(F.passed[TAX.PROFIT], 1); assert.equal(F.onWeek[TAX.PROFIT], 13);
  // a budget act that goes to a campaign leaves the tax off until taxActPassed (R30)
  F.testTech[A * N_TAX + TAX.INCOME] = 1;
  const prev = HOOKS.budgetAct;
  HOOKS.budgetAct = () => 'campaign';
  try { cmd(ctx, 'set_tax_on', { tax: 'income', on: true }); } finally { HOOKS.budgetAct = prev; }
  assert.equal(F.on[TAX.INCOME], 0);
  HOOKS.taxActPassed(ctx, A, TAX.INCOME);
  assert.equal(F.on[TAX.INCOME], 1); assert.equal(F.onWeek[TAX.INCOME], 13);
  // forced budget: lines 0-7 at most 0.8, works on rejected
  F.forced[A] = 1;
  ctx = ctxOf(sim, 14);
  cmd(ctx, 'set_spending', { line: 'education', level: 0.9 });
  cmd(ctx, 'set_works', { on: true });
  cmd(ctx, 'set_repay', { pace: 0.05 });
  assert.deepEqual(rejects(ctx), ['forced', 'forced', 'range']);
});

test('head tax, duty, income lower band: HOUSEHOLDS[s] -> TREASURY[n], paid = min(eff x due, cash)', () => {
  const sim = fresh(), { world } = sim, F = world.fiscal;
  const ctx = ctxOf(sim, 1);
  const s = S('t5_a1'), H = world.households;
  F.on[A * N_TAX + TAX.INCOME] = 1;
  F.band[A * 3] = 0.05;
  world.flows.wageBase[s] = 1000;
  world.flows.dutyBase[s] = 50;
  world.flows.taxWeek.fill(0);
  H.cash.fill(1e5);                                               // every group can pay in full (the cap is tested below)
  const total0 = moneyTotal(world, T5), tr0 = world.nations.treasury[A], hh0 = people.stateSums(world).cash;
  collectWeekly(ctx);
  const hh1 = people.stateSums(world).cash;
  const e = F.collect[s];                                         // no ramp: start taxes
  near(e, 0.6);
  let due = 0;
  for (const st of [S('t5_a0'), s, S('t5_a2')]) due += 0.25 * Wf(world, T5, st) / FISCAL.HEAD_FARMHAND_YEAR * people.adults(world, st);
  near(F.revTotal[A * N_TAX_SLOTS + TAX.HEAD], 0.6 * due);
  near(F.revTotal[A * N_TAX_SLOTS + TAX.DUTY], 0.6 * 50);
  near(F.revTotal[A * N_TAX_SLOTS + TAX.INCOME], 0.6 * 0.05 * 1000);
  let paid = 0;
  for (let k = 0; k < N_TAX_SLOTS; k++) paid += world.flows.taxWeek[A * N_TAX_SLOTS + k];
  near(world.nations.treasury[A] - tr0, paid);
  let hhOut = 0;
  for (const st of [S('t5_a0'), s, S('t5_a2')]) hhOut += hh0[st] - hh1[st];
  near(hhOut, paid);                                              // tariffs 0 at week 1 before any trade week ran
  near(moneyTotal(world, T5), total0);
  // cap by cash, per household group: the groups of a1 hold 0.01 each -> each pays min(its share of eff x due, 0.01)
  const nP = people.nProf(T5), g0 = s * nP;
  for (let p = 0; p < nP; p++) H.cash[g0 + p] = 0.01;
  F.revTotal.fill(0); F.baseTotal.fill(0);
  world.flows.wageBase.fill(0); world.flows.dutyBase.fill(0); world.flows.taxWeek.fill(0);
  const before = world.nations.treasury[A];
  collectWeekly(ctx);
  const dueA1 = 0.25 * Wf(world, T5, s) / FISCAL.HEAD_FARMHAND_YEAR * people.adults(world, s);
  assert.ok(0.6 * dueA1 > 0.01 * nP);
  const a0a2 = 0.6 * 0.25 / FISCAL.HEAD_FARMHAND_YEAR * (Wf(world, T5, S('t5_a0')) * people.adults(world, S('t5_a0'))
    + Wf(world, T5, S('t5_a2')) * people.adults(world, S('t5_a2')));
  const paidA1 = world.nations.treasury[A] - before - a0a2;
  assert.ok(paidA1 > 0 && paidA1 <= 0.01 * nP + 1e-12, `a1 paid ${paidA1}`);
  near(people.stateSums(world).cash[s], 0.01 * nP - paidA1);
  for (let p = 0; p < nP; p++) assert.ok(H.cash[g0 + p] >= 0);
});

test('profit tax: BUILDING -> TREASURY at month end, capped by the building cash; treasury plants pay none', () => {
  const sim = fresh(), { world } = sim, F = world.fiscal;
  const ctx = ctxOf(sim, 3);
  const b = world.buildings.findIndex((x) => x.id === 't5_a1:mill'), f = world.buildings.findIndex((x) => x.id === 't5_a1:farm');
  F.on[A * N_TAX + TAX.PROFIT] = 1;
  F.collect[S('t5_a1')] = 0.6;
  world.buildings[b].profitMonth = 1000; world.buildings[b].cash = 1e6;
  world.buildings[f].profitMonth = 1000; world.buildings[f].cash = 10;
  const tr0 = world.nations.treasury[A];
  buildingTax(ctx, b);                                            // mill: profit tax 0.6 x 5% x 1000 = 30
  buildingTax(ctx, f);                                            // farm: profit tax 0.6 x 5% x 1000 = 30, cash 10
  near(world.nations.treasury[A] - tr0, 30 + 10);
  near(F.revTotal[A * N_TAX_SLOTS + TAX.PROFIT], 40); near(F.baseTotal[A * N_TAX_SLOTS + TAX.PROFIT], 100);
  near(F.revTotal[A * N_TAX_SLOTS + TAX.LAND], 0); near(F.baseTotal[A * N_TAX_SLOTS + TAX.LAND], 0);
  assert.equal(world.buildings[b].profitMonth, 0);
  world.buildings[b].ownerType = HOLDER.TREASURY; world.buildings[b].profitMonth = 1000;
  const tr1 = world.nations.treasury[A];
  buildingTax(ctx, b);
  near(world.nations.treasury[A], tr1);
});

test('income upper band: OWNERS[n] -> TREASURY[n]; relief need >= k x Wf x u x L (plus top-ups of the low paid); reliefPerWorker hook = k x Wf', () => {
  const sim = fresh(), { world } = sim, F = world.fiscal;
  const ctx = ctxOf(sim, 1);
  F.on[A * N_TAX + TAX.INCOME] = 1;
  world.flows.payoutBase[A] = 2000;
  const own0 = world.nations.ownersCash[A];
  F.on[A * N_TAX + TAX.HEAD] = 0; F.on[A * N_TAX + TAX.DUTY] = 0;
  collectWeekly(ctx);
  near(own0 - world.nations.ownersCash[A], 0.6 * 0.05 * 2000);
  const s = S('t5_a0');
  const H = world.households, nP = T5.professions.rows.length, g = s * nP + 1;    // 10 of 100 Farmhands jobless
  world.labour.supply[g] = 100; H.employed[g] = 90; if (H.onPlot) H.onPlot[g] = 0;
  assert.ok(people.joblessGroup(world, s, 1) >= 10 - 1e-9);
  assert.ok(reliefNeed(world, T5, s) >= 0.4 * Wf(world, T5, s) * people.joblessIn(world, s) - 1e-9);   // parish relief covers every wage profession
  F.wf[s] = Wf(world, T5, s);
  near(HOOKS.reliefPerWorker(world, s, 1), 0.4 * F.wf[s]);
});

test('redeemEarly: dearest coupon first, ties by lower id; holders paid, debt cut', () => {
  const sim = fresh(), { world } = sim;
  const ctx = ctxOf(sim, 1);
  world.nations.treasury[A] = 1e6;
  const mk = (id, rate, face) => ({ id, issuer: A, kind: '10y', face, rate, start: 0, term: 520, holderType: 'owners', holder: A, purpose: 't' });
  world.credit.bonds.push(mk(901, 0.05, 100), mk(902, 0.07, 100), mk(903, 0.07, 100), mk(904, 0.06, 100));
  world.nations.debt[A] += 400;
  const own0 = world.nations.ownersCash[A], debt0 = world.nations.debt[A];
  const got = bonds.redeemEarly(ctx, A, 250);
  near(got, 250);
  const face = Object.fromEntries(world.credit.bonds.filter((x) => x.id > 900).map((x) => [x.id, x.face]));
  assert.deepEqual(face, { 901: 100, 902: 0, 903: 0, 904: 50 });
  near(world.nations.ownersCash[A] - own0, 250);
  near(debt0 - world.nations.debt[A], 250);
});

test('defaults30 weighted with the budget on (reschedule 1, partial 2, full 2); count without it', () => {
  const sim = fresh(), { world } = sim;
  world.week = 100;
  world.credit.defaults.push({ nation: A, week: 10, kind: 'reschedule' }, { nation: A, week: 20, kind: 'partial' },
    { nation: A, week: 30, kind: 'full' }, { nation: B, week: 30, kind: 'full' });
  assert.equal(bonds.defaults30(world, A), 5);
  const F = world.fiscal;
  delete world.fiscal;
  assert.equal(bonds.defaults30(world, A), 3);
  world.fiscal = F;
});

test('save -> load -> 52 weeks: same hash as the unbroken run (fiscal on, works running)', () => {
  const a = fresh('7');
  const F = a.world.fiscal;
  F.uOverride[S('t5_a0')] = 0.10;
  a.world.ai.override.nations = [1];   // t5_a is the player's: AI nations run no works programme (18 Dec 2026)
  a.inbox.push({ kind: 'set_works', nation: 't5_a', args: { on: true, level: 1 }, seq: 0 },
    { kind: 'issue_bond', nation: 't5_a', args: { face: 5000, kind: '20y' }, seq: 1 });
  for (let k = 0; k < 12; k++) runWeek(a);
  assert.ok(a.world.sites.some((x) => x.purpose === 'works'), 'a works site was started');
  const env = parseSave(serialiseSave(makeEnvelope(a)));
  const { sim: b } = openEnvelope(env, { tables: T5, tablesHash: 'h' });
  for (let k = 0; k < 52; k++) { runWeek(a); runWeek(b); }
  assert.equal(hashWorld(b.world), hashWorld(a.world));
  assert.ok(a.world.fiscal.revTotal[TAX.HEAD] > 0);
  assert.ok(a.world.fiscal.spendTotal[LINE.WORKS] > 0);
  assert.equal(a.world.fiscal.spendTotal.length, 2 * N_LINE);
});
