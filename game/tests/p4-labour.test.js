// P4-labour (specs/P4-labour.md): start groups, hiring with substitutes, going wage, needs and spending, plots,
// servants, the people façade's payments and the labour-groups check. Numbers hand-computed in the spec (s.11).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadTables } from '../data/load.js';
import { createSim, runWeek } from '../core/tick.js';
import { moneyTotal, HOLDER } from '../core/money.js';
import { dateOf } from '../core/state.js';
import * as P from '../core/production.js';
import * as LM from '../core/labour/market.js';
import * as HH from '../core/households.js';
import * as people from '../core/people.js';
import { labourParams, plotYieldOf, KEEP, STICKY, WF } from '../core/labour/params.js';
import { labourGroupsCheck } from '../core/labour/checks.js';

const MAPS = new URL('../maps/', import.meta.url);
const T5 = (await loadTables([new URL('testmodel/', MAPS), new URL('test5/', MAPS)])).tables;
const near = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) <= eps * Math.max(1, Math.abs(b)), `${a} vs ${b}`);
const W0 = 6.923076923076923;

function sim() { return createSim({ tables: T5, tablesHash: 'x', seed: '1', fiscal: false, pop: false }); }
function ctxOf(s, week = 0) {
  return { tables: s.tables, world: s.world, rng: s.rng, date: dateOf(week), scratch: {}, reason() {}, alert() {} };
}
const LP = labourParams(T5), nP = LP.nP;
const gi = (s, id) => s * nP + LP.ids.indexOf(id);
const S = (id) => T5.states.index.get(id);

test('start (s.9): test-model heads by jobs, Proprietors 1% in the capital, cash re-split, money unchanged', () => {
  const { world } = sim();
  const H = world.households;
  near(H.heads[gi(S('t5_a2'), 'hands')], 700 * 30 / 630);
  near(H.heads[gi(S('t5_a2'), 'operatives')], 700 * 300 / 630);
  near(H.heads[gi(S('t5_a1'), 'proprietors')], 27);
  assert.equal(H.heads[gi(S('t5_a2'), 'proprietors')], 0);
  near(H.pop[S('t5_a1')], 1027);
  // a2: 52,500 over 700 heads; Hands 33.33 -> 2,500; no money lost
  near(H.cash[gi(S('t5_a2'), 'hands')], 2500);
  let t = 0; for (let p = 0; p < nP; p++) t += H.cash[S('t5_a2') * nP + p];
  near(t, 52500);
  near(world.labour.wage[gi(0, 'servants')], 0.9 * W0);
  near(world.labour.wage[gi(0, 'operatives')], W0);
  near(H.svcWant[gi(S('t5_a1'), 'proprietors')], 0.6 * 27);      // Prosperous: 0.6 servants per head
  near(plotYieldOf(T5, LP, 0), 0.8 * W0 / 10);
  assert.equal(world.buildings.filter((b) => b.plot).length, 5);
  assert.deepEqual([...world.nations.landTenure, ...world.nations.combination], [2, 2, 0, 0]);
});

test('targetWage (s.4.4): gap over the smaller side, clamp [0.5w, 2w], empty sides', () => {
  near(LM.targetWage(10, 140, 126), 10 * (1 + 0.5 * 14 / 126));
  near(LM.targetWage(10, 300, 333.3333333), 10 * (1 - 0.5 * 33.3333333 / 300));
  near(LM.targetWage(10, 620, 310), 15);
  near(LM.targetWage(10, 1000, 10), 20);
  near(LM.targetWage(10, 0, 5), 5);
  near(LM.targetWage(10, 5, 0), 20);
  near(LM.targetWage(10, 0, 0), 10);
});

test('hiring (s.4.2): own first, substitutes in order, fills, run = min(ru, staffFill x max(ru, KEEP)), wages by donors', () => {
  const s0 = sim(), { world } = s0, H = world.households, L = world.labour, a1 = S('t5_a1');
  H.heads[gi(a1, 'farmhands')] = 200; H.heads[gi(a1, 'operatives')] = 210; H.heads[gi(a1, 'hands')] = 215;
  const ctx = ctxOf(s0);
  P.beginWeek(ctx); P.plan(ctx);
  LM.openings(ctx); LM.hire(ctx);
  // Operatives: 620 openings, 210 own + 100 jobless Hands (the only donor with jobless) = 310 hired
  const op = gi(a1, 'operatives'), ha = gi(a1, 'hands');
  near(L.hired[op], 310);
  near(L.from[op * nP + LP.ids.indexOf('hands')], 100);
  near(L.fillProd[op], 0.5);
  near(H.employed[ha], 215);
  const mill = world.buildings.findIndex((b) => b.id === 't5_a1:mill');
  near(world.buildings[mill].run, 0.5);
  const cash0 = H.cash[ha], m0 = moneyTotal(world);
  LM.payWages(ctx);
  near(world.buildings[mill].acct.wages, 620 * 0.5 * W0);
  // Hands got their own wages (115 x w) and 100/310 of the mill's
  near(H.cash[ha] - cash0, 115 * W0 + 620 * 0.5 * W0 * 100 / 310);
  near(moneyTotal(world), m0);
  // building below KEEP keeps 35% of its staff
  const farm = world.buildings.findIndex((b) => b.id === 't5_a1:farm');
  world.buildings[farm].run = 0.1;
  LM.openings(ctx);
  near(L.openProd[gi(a1, 'farmhands')], 200 * KEEP);
});

test('wage step (s.4.4): rise by 25% of the gap, fall at once to t, never below 0.99 x wageMonth', () => {
  const s0 = sim(), { world } = s0, H = world.households, L = world.labour, a0 = S('t5_a0');
  H.heads[gi(a0, 'farmhands')] = 900; H.heads[gi(a0, 'operatives')] = 40; H.heads[gi(a0, 'hands')] = 126;
  const ctx = ctxOf(s0);
  P.beginWeek(ctx); P.plan(ctx); LM.monthStart(ctx); LM.openings(ctx); LM.hire(ctx); LM.updateWages(ctx);
  near(L.wage[gi(a0, 'hands')], W0 * (1 + 0.25 * 0.5 * 14 / 126));
  // a2 operatives: L > D -> t below the sticky floor
  near(L.wage[gi(S('t5_a2'), 'operatives')], STICKY * W0);
});

test('needs (s.5.3): test-model costs, level and orders of t5_a2 Hands (p4_basket numbers)', () => {
  const s0 = sim(), { world } = s0, H = world.households;
  const ctx = ctxOf(s0);
  runWeek(s0, { stages: [] });                       // nothing: just a week counter (setBudgets below is direct)
  const a2 = S('t5_a2'), g = gi(a2, 'hands');
  P.beginWeek(ctx); P.plan(ctx); LM.openings(ctx); LM.hire(ctx); LM.payWages(ctx);
  near(H.incomeAcc[g], 30 * W0);
  HH.setBudgets(ctx);
  near(H.spendPlan[g], 228.3077, 1e-6);
  const pr = HH.statePrices(world, T5, LP, a2);
  const Q = HH.groupQ(world, LP, a2, LP.ids.indexOf('hands'), 0);
  const C = HH.costs(LP, Q, pr.Pn, pr.Psv, 1);
  [14, 20.5, 35, 71.5].forEach((c, k) => near(C[k], c * WF));
  near(HH.levelOf(H.spendPlan[g], HH.costs(LP, Q, pr.Pn, pr.Psv, H.heads[g])), 2.6331, 1e-4);
  const nG = world.dims.nGoods, sc = ctx.scratch.hh;
  near(sc.qG[g * nG + T5.goods.index.get('grain')], 8.3204, 1e-4);
  near(sc.qG[g * nG + T5.goods.index.get('cloth')], 3.6276, 1e-4);
  assert.ok(H.budget[g] <= H.cash[g] + 1e-9);
  // below Subsistence: needs in table order, each in full until money ends
  const pl = HH.plan(LP, Q, pr.Pn, HH.costs(LP, Q, pr.Pn, pr.Psv, 1), 1, 12 * WF, 0.5);
  near(pl.lam, 12 / 14);
  near(pl.Qh[0], 1 * WF);                            // staple 1.0 a month in full (10)
  near(pl.Qh[1], 0.1 * WF * 2 / 4);                  // clothing: 2 of its 4
  // above Prosperous: half the extra on fine goods
  const C1 = HH.costs(LP, Q, pr.Pn, pr.Psv, 1), top = HH.plan(LP, Q, pr.Pn, C1, 1, C1[3] + 40, 0.5);
  near(top.lam, 4); near(top.spend, C1[3] + 20); near(top.Qh[2], 0.5 * WF + 20 / 40);
});

test('plots (s.6): made, eaten, offered, dues to the owners, the rest to the Cottagers; tier and wage', () => {
  const s0 = sim(), { world } = s0, H = world.households, a2 = S('t5_a2');
  H.heads[gi(a2, 'cottagers')] = 100;
  H.cash[gi(a2, 'cottagers')] = 1000; H.cash[gi(a2, 'farmhands')] -= 1000;
  world.nations.landTenure[0] = 1;                    // estates: dues 25%
  const plot = world.buildings.findIndex((b) => b.id === 't5_a2:plots');
  const m0 = moneyTotal(world), own0 = world.nations.ownersCash[0];
  runWeek(s0);
  const bd = world.buildings[plot];
  near(bd.acct.made, 0.8 * W0 / 10 * 100);
  assert.ok(bd.acct.eaten > 0 && bd.acct.eaten < bd.acct.made);
  assert.equal(bd.cash, 0);
  near(world.labour.wage[gi(a2, 'cottagers')], 0.8 * W0 * 0.75);   // V_plot / W at price 10 after 25% dues
  assert.equal(H.tier[a2], 0);                                       // r = 0.6 < 0.9: plot-bound
  assert.ok(world.nations.ownersCash[0] !== own0);
  void m0;
});

test('people façade: hhPayIn / hhPayOut split by basis, capped by cash, money conserved; stateSums', () => {
  const { world } = sim(), a0 = S('t5_a0'), H = world.households;
  const m0 = moneyTotal(world);
  const paid = people.hhPayIn(world, HOLDER.TREASURY, 0, a0, 1000, 'heads');
  near(paid, 1000);
  let inc = 0; for (let p = 0; p < nP; p++) inc += H.incomeAcc[a0 * nP + p];
  near(inc, 1000);
  near(H.incomeAcc[gi(a0, 'farmhands')], 1000 * H.heads[gi(a0, 'farmhands')] / H.pop[a0]);
  people.hhPayIn(world, HOLDER.TREASURY, 0, a0, 50, { prof: 'hands' });
  near(H.incomeAcc[gi(a0, 'hands')], 1000 * H.heads[gi(a0, 'hands')] / H.pop[a0] + 50);
  const out = people.hhPayOut(world, a0, HOLDER.TREASURY, 0, 1e9, 'cash');
  near(out, people.stateSums(world).cash[a0] + out);   // everything they had
  near(people.stateSums(world).cash[a0], 0);
  near(moneyTotal(world), m0);
  assert.equal(people.hhPayOut(world, a0, HOLDER.TREASURY, 0, 10, 'heads'), 0);
});

test('a year on test5: labour-groups check every week (finance off; gold from mines / overseas purses is the only new money, so no money test here)', () => {
  const s0 = createSim({ tables: T5, tablesHash: 'x', seed: '1', finance: false, fiscal: false, pop: false });
  for (let w = 0; w < 52; w++) {
    runWeek(s0);
    assert.deepEqual(labourGroupsCheck.end(s0.world, T5), [], `week ${w}`);
  }
  const u = people.unemployment(s0.world, 0);
  assert.ok(u >= 0 && u <= 1);
});
