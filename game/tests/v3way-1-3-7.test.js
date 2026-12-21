import { economyFixture } from './economy-fixture.js';
// V3WAY-17DEC sections 1, 3 and 7: food guarantees and export subsidies as budget lines, yearly figures as 52 x a
// 13-week average, and no state-to-state loans. One small check per rule (specs/V3WAY-17DEC.md).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadTables } from '../data/load.js';
import { dateOf } from '../core/state.js';
import { createSim } from '../core/tick.js';
import { at } from '../core/state.js';
import { HOLDER } from '../core/money.js';
import { LINE, N_LINE, LINE_IDS } from '../core/fiscal/consts.js';
import { COMMANDS, fiscalWeekly } from '../core/fiscal/index.js';
import { COMMANDS as POL } from '../core/politics/commands.js';
import { COMMANDS as TRADE } from '../core/trade/tariffs.js';
import { noteObligations, oblAvg } from '../core/fiscal/budget.js';
import * as tariffs from '../core/trade/tariffs.js';
import * as traders from '../core/trade/traders.js';
import * as bonds from '../core/finance/bonds.js';
import * as treasury from '../core/ai/treasury.js';
import { restrideLines } from '../saves/migrations.js';

const MAPS = new URL('../maps/', import.meta.url);
const { tables: T5 } = await loadTables([new URL('testmodel/', MAPS), economyFixture('chain')]);
const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps * Math.max(1, Math.abs(b)), `${a} vs ${b}`);
const A = 0, B = 1;
const fresh = () => createSim({ tables: T5, tablesHash: 'h', seed: '1', startYear: 1836 });
function ctxOf(sim, week = sim.world.week) {
  sim.world.week = week;
  const alerts = [], reasons = [], issued = [];
  return { world: sim.world, tables: sim.tables, rng: sim.rng, date: dateOf(week, sim.world.startYear), scratch: {},
    alerts, reasons, issued, handlers: { ...COMMANDS, ...POL, ...TRADE }, issue(c) { issued.push(c); },
    reason(r) { reasons.push(r); }, alert(a) { alerts.push(a); sim.world.alerts.push(a); } };
}
const rejects = (ctx) => ctx.alerts.filter((a) => a.kind === 'command-rejected').map((a) => a.code);

// ---------------------------------------------------------------- 1. budget lines

test('s1: 18 budget lines, the obligations after REPAY, every nN x N_LINE array follows', () => {
  assert.equal(N_LINE, 18); assert.equal(LINE.FOOD_GUARANTEE, 11); assert.equal(LINE.EXPORT_SUBSIDY, 12);
  assert.deepEqual(LINE_IDS.slice(10), ['repay', 'food_guarantee', 'export_subsidy', 'politics', 'buyout', 'bank_rescue', 'licences', 'embassies']);
  const w = fresh().world, nN = w.dims.nNations;
  for (const a of [w.fiscal.level, w.fiscal.need, w.fiscal.spendTotal, w.flows.spendWeek]) assert.equal(a.length, nN * 18);
});

test('s1: paySubsidy books EXPORT_SUBSIDY in the payer\'s money (spendMonth yes, lineMonth no)', () => {
  const sim = fresh(), { world } = sim, ctx = ctxOf(sim, 1);
  const amt = tariffs.paySubsidy(ctx, A, B, 400, 0.1);
  near(amt, 40);
  near(world.flows.spendWeek[A * N_LINE + LINE.EXPORT_SUBSIDY], 40);
  near(world.fiscal.spendTotal[A * N_LINE + LINE.EXPORT_SUBSIDY], 40);
  near(world.fiscal.spendMonth[A], 40);
  assert.equal(world.fiscal.lineMonth?.[A] ?? 0, 0, 'obligation lines are not in lineMonth');
});

test('s1: a food guarantee is paid across in the guarantor\'s money, converted from the destination\'s, and booked', () => {
  const sim = fresh(), { world, tables } = sim, ctx = ctxOf(sim, 5);
  const g = tables.goods.rows.findIndex((r) => r.kind !== 'freight' && r.id !== 'haulage');
  const srcS = world.states.nation.indexOf(A), dstS = world.states.nation.indexOf(B);
  world.nations.par[B] = world.nations.par[A] * 0.5;                    // B's money is worth half of A's: loss x 0.5 in A's money
  const dstPrice = world.markets.price[at(world, dstS, g)];
  const route = { key: 'k', nation: A, good: g, src: srcS, dst: dstS, legs: [], dir: [], modes: [], sea: null, flow: 10, order: 10,
    waiting: 10, bought: 0, fill: [], guaranteed: A, tariff: 0, subsidy: 0, border: 0, costUnit: dstPrice + 3, srcPrice: dstPrice, seaUnits: 0 };
  world.trade.routes.length = 0; world.trade.routes.push(route);
  world.stocks.qty[at(world, srcS, g)] = 10;
  const t0 = world.nations.treasury[A];
  traders.dispatch(ctx);
  const loss = 3 * 10;                                                  // in B's money
  const paid = tariffs.convert(world, loss, B, A);
  assert.ok(paid > 0);
  near(world.flows.spendWeek[A * N_LINE + LINE.FOOD_GUARANTEE], paid);
  near(t0 - world.nations.treasury[A], paid);
  near(world.fiscal.spendMonth[A], paid);
});

test('s1: need of the three obligation lines = the 4-week average of what was spent', () => {
  const sim = fresh(), { world } = sim;
  const F = world.fiscal, i = A * N_LINE;
  for (let k = 0; k < 4; k++) {
    world.week = k;
    world.flows.spendWeek[i + LINE.FOOD_GUARANTEE] = 100 * (k + 1);     // 100 200 300 400: mean 250
    world.flows.spendWeek[i + LINE.EXPORT_SUBSIDY] = 40;
    world.flows.spendWeek[i + LINE.SUBSIDIES] = k === 0 ? 80 : 0;       // a nudge week: mean 20
    noteObligations(world);
  }
  near(F.need[i + LINE.FOOD_GUARANTEE], 250); near(F.need[i + LINE.EXPORT_SUBSIDY], 40); near(F.need[i + LINE.SUBSIDIES], 20);
  world.week = 4; world.flows.spendWeek.fill(0); noteObligations(world);   // the oldest week drops out
  near(F.need[i + LINE.FOOD_GUARANTEE], (200 + 300 + 400) / 4);
  near(oblAvg(world, A, 2), 30);
});

test('s1: set_spending refuses the two obligation lines', () => {
  const sim = fresh(), ctx = ctxOf(sim, 1);
  COMMANDS.set_spending(ctx, { kind: 'set_spending', nation: 't5_a', args: { line: 'food_guarantee', level: 0.5 } });
  COMMANDS.set_spending(ctx, { kind: 'set_spending', nation: 't5_a', args: { line: 'export_subsidy', level: 0.5 } });
  assert.deepEqual(rejects(ctx), ['unknown_line', 'unknown_line']);
});

test('s1: treasury desk drops the costliest subvention (back to Low Tariffs) when obligations pass 10% of weekly revenue; never a guarantee', () => {
  const sim = fresh(), { world, tables } = sim, ctx = ctxOf(sim, 30), F = world.fiscal, n = A;
  const id = tables.nations.rows[n].id, [g1, g2] = tables.goods.rows.filter((r) => r.kind !== 'freight' && r.id !== 'haulage').slice(0, 2).map((r) => r.id);
  const nG = world.dims.nGoods;
  world.nations.tariffExp[n * nG + tables.goods.index.get(g1)] = -1; world.nations.tariffExp[n * nG + tables.goods.index.get(g2)] = -1;
  world.trade.book.year[(B * world.dims.nNations + n) * world.dims.nGoods + tables.goods.index.get(g2)] = 1000;   // g2 exports 1000 a year
  world.nations.revenueYear[n] = 52 * 1000;                                          // 1,000 a week
  F.need[n * N_LINE + LINE.EXPORT_SUBSIDY] = 60; F.need[n * N_LINE + LINE.FOOD_GUARANTEE] = 30;   // 9% of revenue: kept
  assert.equal(treasury.obligationStep(ctx, n), false);
  F.need[n * N_LINE + LINE.FOOD_GUARANTEE] = 50;                                     // 11%: drop one
  assert.equal(treasury.obligationStep(ctx, n), true);
  assert.deepEqual(ctx.issued.at(-1), { kind: 'setTariffLevel', nation: id, args: { good: g2, dir: 'export', level: 0 }, src: 'ai' });
  tariffs.applyTradeLaw(world, n, 2);
  assert.equal(treasury.obligationStep(ctx, n), true);
  assert.deepEqual(ctx.issued.at(-1), { kind: 'setTariffLevel', nation: id, args: { good: g2, dir: 'export', level: 1 }, src: 'ai' });
  F.need[n * N_LINE + LINE.EXPORT_SUBSIDY] = 0; F.need[n * N_LINE + LINE.FOOD_GUARANTEE] = 400;   // guarantee alone: never cancelled
  const k = ctx.issued.length;
  assert.equal(treasury.obligationStep(ctx, n), false);
  assert.equal(ctx.issued.length, k);
  assert.ok(ctx.reasons.some((r) => r.act === 'guarantee_cost'), 'a 40% guarantee line raises the note');
});

test('s1: an old save with 11-line arrays is re-strided on load, new lines at 0', () => {
  const nN = 3, old = (f) => Float64Array.from({ length: nN * 11 }, (_, i) => f(i));
  const world = { dims: { nNations: nN }, fiscal: { level: old((i) => i), need: old((i) => 2 * i), spendTotal: old((i) => 3 * i) }, flows: { spendWeek: old((i) => 4 * i) } };
  assert.equal(restrideLines(world).length, 4);
  for (const [a, k] of [[world.fiscal.level, 1], [world.fiscal.need, 2], [world.fiscal.spendTotal, 3], [world.flows.spendWeek, 4]]) {
    assert.equal(a.length, nN * 18);
    assert.equal(a[2 * 18 + 9], k * (2 * 11 + 9));
    for (const l of [11, 12, 13, 14, 15, 16, 17]) assert.equal(a[2 * 18 + l], 0);
  }
  assert.equal(restrideLines(world).length, 0, 'idempotent');
});

// ---------------------------------------------------------------- 3. yearly figures

test('s3: outputYear / revenueYear = 52 x a 13-week average; the first week sets it', () => {
  const sim = fresh(), { world } = sim, nat = world.nations;
  world.buildings.push({ state: world.states.nation.indexOf(A), cash: 0, acct: { revenue: 100, inputs: 0 } });
  const base = world.buildings.reduce((s, b) => s + (b.acct && world.states.nation[b.state] === A ? b.acct.revenue - b.acct.inputs : 0), 0);
  world.flows.taxWeek.fill(0); world.flows.levyWeek[A] = 0;
  const ctx = ctxOf(sim, 0);
  bonds.weekly(ctx);
  near(nat.outputYear[A], 52 * base);                                   // week 1: no ramp
  near(nat.revenueYear[A], 0);
  world.flows.levyWeek[A] = 260;                                        // revenue jumps to 260 a week
  bonds.weekly(ctxOf(sim, 1));
  near(nat.revenueYear[A], 52 * (260 / 13));
  for (let k = 2; k < 40; k++) bonds.weekly(ctxOf(sim, k));
  assert.ok(Math.abs(nat.revenueYear[A] - 52 * 260) < 52 * 260 * 0.05, 'converges to 52 x the week');
});

test('s3: a start with outputWeek / revenueWeek reads right at week 0; the credit limit is known from the start', () => {
  const rows = T5.startNations?.rows;
  const tables = { ...T5, startNations: { rows: [{ id: 't5_a', outputWeek: 1000, revenueWeek: 50 }], index: new Map([['t5_a', 0]]) } };
  void rows;
  const sim = createSim({ tables, tablesHash: 'h', seed: '1', startYear: 1836 }), nat = sim.world.nations;
  near(nat.outputYear[A], 52000); near(nat.revenueYear[A], 2600);
  assert.ok(Number.isFinite(bonds.limitOf(sim.world, A)), 'limit known at week 0');
  assert.equal(bonds.limitOf(sim.world, B), Infinity, 'no start figure and no week yet: unlimited, as before');
  near(sim.world.fiscal.taxYear[A], 2600);
});

test('s3: fiscal.taxYear / interestYear = 52 x a 13-week average; the rings stay for the month figures', () => {
  const sim = fresh(), { world } = sim, F = world.fiscal;
  world.flows.levyWeek[A] = 130;
  fiscalWeekly(ctxOf(sim, 0));
  const t0 = F.taxRing[A * 52 + 0];                                    // the week's taxes (levies in)
  assert.ok(t0 >= 130);
  near(F.taxYear[A], 52 * t0);                                         // first week: no ramp
  world.flows.taxWeek.fill(0); world.flows.levyWeek[A] = 0;
  fiscalWeekly(ctxOf(sim, 1));
  const t1 = F.taxRing[A * 52 + 1];
  near(F.taxYear[A], 52 * (t0 + (t1 - t0) / 13));                      // one 13-week step
  assert.ok(F.interestYear[A] >= 0 && F.intSet[A] === 1);
});

// ---------------------------------------------------------------- 7. no state loans

test('s7: lend_abroad is refused with no_state_loans; no loan starts', () => {
  const sim = fresh(), ctx = ctxOf(sim, 1);
  sim.world.nations.treasury[A] = 1e6; sim.world.nations.treasury[B] = -100;
  COMMANDS.lend_abroad(ctx, { kind: 'lend_abroad', nation: 't5_a', args: { to: 't5_b', amount: 1000 } });
  assert.deepEqual(rejects(ctx), ['no_state_loans']);
  assert.equal(sim.world.fiscal.govLoans?.length ?? 0, 0);
});

test('s7: the AI treasury desk no longer lends (no lendStep)', async () => {
  const gaps = await import('../core/ai/gaps.js');
  assert.equal(gaps.lendStep, undefined);
});
